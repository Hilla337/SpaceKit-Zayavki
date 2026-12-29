import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp, type Deps } from '../src/app.js';
import type { Db } from '../src/db.js';
import { MoySklad } from '../src/moysklad.js';
import { MsPurchaser, syncSupplies } from '../src/ms-purchases.js';
import { toBuy } from '../src/routes-purchases.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';
import { FakePurchases } from './fake-purchases.js';

const ms = new FakePurchases();
let synced = 0;
let db: Db, app: FastifyInstance;
let admin: string, phil: string, tanya: string, ann: string, picker: string, driver: string;
let rq: number, rqWork: number;
const call = (t: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${t}` } });
const one = async (sql: string, p: unknown[] = []) => Number((await db.query<{ id: number }>(sql, p)).rows[0]!.id);
const order = (nonce: string, seen: string[], qty = 6, extra = {}) => ({ nonce, seen, orders: [{ supplierId: 'sup-b', lines: [{ productId: 'p1', qty, price: 400 }] }], ...extra });

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 'test', trustProxy: 1, msPurchases: ms, syncPurchases: () => { synced++; } });
  await db.query(`UPDATE users SET phone = '+79990000001' WHERE name = 'Филипп Инилеев'`);
  await db.query(`UPDATE users SET phone = '+79990000002' WHERE name = 'Татьяна Чех'`);
  await db.query(`INSERT INTO users (phone, name, role, status) VALUES ('+79990000009', 'Админ', 'admin', 'approved'), ('+79990000008', 'Кладовщик', 'picker', 'approved'), ('+79990000021', 'Водитель', 'driver', 'approved')`);
  const co = await one(`INSERT INTO companies (name, status, manager_id) VALUES ('Альфа', 'approved', (SELECT id FROM users WHERE name = 'Филипп Инилеев')) RETURNING id`);
  const a = await one(`INSERT INTO users (phone, name, role, status, company_id) VALUES ('+79991110001', 'Анна', 'customer', 'approved', $1) RETURNING id`, [co]);
  const s1 = await one(`INSERT INTO catalog (ms_id, store, name, price, stock) VALUES ('p1', '', 'Ротбанд', 500, 4) RETURNING id`);
  const s2 = await one(`INSERT INTO catalog (ms_id, store, name, price, stock) VALUES ('p2', '', 'ГКЛ', 600, 100) RETURNING id`);
  rq = await one(`INSERT INTO requests (company_id, created_by, status, ms_order_id, ms_order_name) VALUES ($1, $2, 'assembly', 'ord-1', '02401') RETURNING id`, [co, a]);
  // Один и тот же товар двумя строками: закупаем вместе.
  await db.query(`INSERT INTO request_items (request_id, name, qty, unit, sku_id, match_state, price) VALUES ($1, 'ротбанд', 7, 'меш', $2, 'found', 500), ($1, 'ротбанд ещё', 3, 'меш', $2, 'found', 500), ($1, 'гкл', 20, 'лист', $3, 'found', 600)`, [rq, s1, s2]);
  rqWork = await one(`INSERT INTO requests (company_id, created_by, status) VALUES ($1, $2, 'work') RETURNING id`, [co, a]);
  await db.query(`INSERT INTO ms_supply_prices VALUES ('s1', 'p1', 'sup-a', 'Альфа-снаб', 350, now() - interval '20 days'), ('s2', 'p1', 'sup-b', 'База', 410, now() - interval '2 days'), ('s3', 'p1', 'sup-b', 'База', 390, now() - interval '9 days')`);
  [admin, phil, tanya, ann, picker, driver] = (await Promise.all(['+79990000009', '+79990000001', '+79990000002', '+79991110001', '+79990000008', '+79990000021'].map((p) => loginAs(app, db, p)))) as [string, string, string, string, string, string];
});
after(async () => { await app.close(); await db.close(); });

test('сколько докупить', () => {
  const f = (qty: number, shipped: number, stock: number, ordered: number, received: number) => toBuy({ qty, shipped, stock, ordered, received });
  assert.equal(f(10, 0, 4, 0, 0), 6);
  assert.equal(f(10, 0, 100, 0, 0), 0);
  assert.equal(f(10, 0, 5, 5, 5), 5); // на складе лежит то, что приняли под эту же заявку
  assert.equal(f(10, 5, 0, 5, 0), 0); // пять отгрузили со склада, пять уже заказаны
  assert.equal(f(10, 5, 0, 5, 5), 5);
  assert.equal(f(10, 10, 0, 0, 0), 0);
});

test('по умолчанию выключено; включает только админ: сначала для себя, потом для всех', async () => {
  const on = async (t: string) => (await call(t, 'GET', '/me')).json().purchases;
  for (const t of [admin, phil, picker, ann]) { assert.equal(await on(t), false); assert.equal((await call(t, 'GET', `/requests/${rq}/purchases`)).statusCode, 404); }
  assert.equal((await call(phil, 'PATCH', '/settings/purchases', { mode: 'all' })).statusCode, 403);
  assert.equal((await call(phil, 'GET', '/settings/purchases')).statusCode, 403);
  assert.equal((await call(admin, 'PATCH', '/settings/purchases', { mode: 'admin' })).json().mode, 'admin');
  assert.equal(synced, 1);
  assert.deepEqual([await on(admin), await on(phil), await on(picker), await on(ann)], [true, false, false, false]);
  assert.equal((await call(phil, 'POST', `/requests/${rq}/purchases`, order('aaaaaaaa1', []))).statusCode, 404);
  assert.equal(ms.docs.length, 0);
  await call(admin, 'PATCH', '/settings/purchases', { mode: 'all' });
  assert.deepEqual([await on(phil), await on(picker), await on(ann), await on(driver)], [true, true, false, false]);
  for (const t of [ann, driver]) assert.equal((await call(t, 'GET', `/requests/${rq}/purchases`)).statusCode, 404);
  assert.equal((await call(tanya, 'GET', `/requests/${rq}/purchases`)).statusCode, 404); // чужой клиент
});

test('подсказка: последний поставщик и цена, сколько не хватает; складу — без цен', async () => {
  const x = (await call(phil, 'GET', `/requests/${rq}/purchases`)).json();
  assert.deepEqual(x.lines.map((l: any) => [l.productId, l.qty, l.buy, l.options.map((o: any) => [o.id, o.price])]), [['p1', 10, 6, [['sup-b', 410], ['sup-a', 350]]], ['p2', 20, 0, []]]);
  assert.deepEqual(x.suppliers.map((s: any) => s.name), ['База', 'Альфа-снаб']);
  const p = (await call(picker, 'GET', `/requests/${rq}/purchases`)).json();
  assert.deepEqual(p, { docs: [], canOrder: false });
  assert.equal((await call(picker, 'POST', `/requests/${rq}/purchases`, order('aaaaaaaa2', []))).statusCode, 403);
  assert.equal((await call(phil, 'GET', `/requests/${rqWork}/purchases`)).json().error, 'no_ms_order');
});

test('заказ поставщику: один раз, чужие товары и поставщики не проходят, по частям принимает склад', async () => {
  const bad = (b: object) => call(phil, 'POST', `/requests/${rq}/purchases`, b);
  assert.equal((await bad({ nonce: 'aaaaaaaa3', seen: [], orders: [{ supplierId: 'nobody', lines: [{ productId: 'p1', qty: 1, price: 1 }] }] })).json().error, 'bad_purchase');
  assert.equal((await bad({ nonce: 'aaaaaaaa3', seen: [], orders: [{ supplierId: 'sup-b', lines: [{ productId: 'zzz', qty: 1, price: 1 }] }] })).json().error, 'bad_purchase');
  assert.equal((await bad({ nonce: 'aaaaaaaa3', seen: [], orders: [{ supplierId: 'sup-b', lines: [{ productId: 'p1', qty: 1, price: 0 }] }] })).statusCode, 400);

  // Двойное нажатие: оба запроса одновременно, документ один.
  const two = await Promise.all([bad(order('aaaaaaaa4', [])), bad(order('aaaaaaaa4', []))]);
  assert.deepEqual(two.map((r) => r.statusCode).sort(), [201, 409]);
  assert.equal(ms.docs.length, 1);
  const x = (await call(phil, 'GET', `/requests/${rq}/purchases`)).json();
  assert.deepEqual([x.docs[0].lines[0].price, x.lines[0].ordered, x.lines[0].buy], [400, 6, 0]);

  const po = x.docs[0].id;
  const take = (t: string, nonce: string, qty: number, received: number) => call(t, 'POST', `/requests/${rq}/purchases/${po}/receive`, { nonce, lines: [{ productId: 'p1', qty, received }] });
  assert.equal('price' in (await call(picker, 'GET', `/requests/${rq}/purchases`)).json().docs[0].lines[0], false);
  assert.equal((await take(picker, 'bbbbbbbb1', 7, 0)).json().error, 'too_much');
  assert.equal((await take(picker, 'bbbbbbbb2', 4, 0)).statusCode, 201);
  assert.equal((await take(phil, 'bbbbbbbb3', 6, 0)).json().error, 'purchases_changed'); // уже приняли 4
  assert.equal((await take(phil, 'bbbbbbbb4', 2, 4)).statusCode, 201);
  assert.equal(ms.docs[0]!.lines[0]!.received, 6);
  assert.equal((await call(phil, 'POST', `/requests/${rq}/purchases/po-999/receive`, { nonce: 'bbbbbbbb5', lines: [{ productId: 'p1', qty: 1, received: 0 }] })).statusCode, 404);
});

test('сбой МойСклад: созданное не теряется и не задваивается; заведённое руками видно', async () => {
  const seen = ms.docs.map((d) => d.id);
  const body = { nonce: 'cccccccc1', seen, orders: [{ supplierId: 'sup-a', lines: [{ productId: 'p2', qty: 1, price: 5 }] }, { supplierId: 'sup-b', lines: [{ productId: 'p2', qty: 2, price: 5 }] }] };
  ms.failAfter = 0;
  assert.equal((await call(phil, 'POST', `/requests/${rq}/purchases`, body)).statusCode, 502);
  assert.equal(ms.docs.length, 1);
  ms.failAfter = 1;
  const r = await call(phil, 'POST', `/requests/${rq}/purchases`, body);
  assert.deepEqual([r.statusCode, r.json().created.length, /сбой/.test(r.json().failed)], [200, 1, true]);
  assert.equal((await call(phil, 'POST', `/requests/${rq}/purchases`, body)).json().error, 'purchases_changed');
  assert.equal(ms.docs.length, 2);
  // Сразу с приёмкой.
  const now = ms.docs.map((d) => d.id);
  const w = await call(phil, 'POST', `/requests/${rq}/purchases`, order('cccccccc2', now, 1, { receive: true }));
  assert.equal(w.statusCode, 201, w.body);
  assert.ok(w.json().created[0].supply);
  assert.equal(ms.docs.at(-1)!.lines[0]!.received, 1);
});

test('заказчик о закупке не узнаёт: ни в истории, ни в уведомлениях', async () => {
  const staff = (await call(phil, 'GET', `/requests/${rq}`)).json();
  assert.ok(staff.history.some((h: any) => /^Закупка: .*заказ поставщику/.test(h.text)));
  const mine = await call(ann, 'GET', `/requests/${rq}`);
  assert.doesNotMatch(mine.body, /Закупка|поставщик|приёмк/i);
  assert.equal((await db.query('SELECT 1 FROM notifications')).rows.length, 0);
});

test('МойСклад: заказ поставщику и приёмка — связи, проект, скидка, НДС из заказа, повтор по ключу', async () => {
  const posts: { path: string; body: any }[] = [];
  const M = (t: string, id: string) => ({ meta: { href: `https://api.moysklad.ru/api/remap/1.2/entity/${t}/${id}`, type: t } });
  const f = (async (url: string, init: RequestInit) => {
    const u = new URL(url); const p = u.pathname.replace('/api/remap/1.2', '');
    if (init.method === 'POST') { posts.push({ path: p, body: JSON.parse(String(init.body)) }); return Response.json({ id: 'new', name: '00777' }); }
    if (u.searchParams.get('filter')?.startsWith('externalCode=dup')) return Response.json({ rows: [{ id: 'old', name: '00500' }] });
    if (u.searchParams.get('filter')) return Response.json({ rows: [] });
    if (p === '/entity/customerorder/o1') return Response.json({ id: 'o1', organization: M('organization', 'org'), project: M('project', 'pr'), purchaseOrders: [M('purchaseorder', 'po1')] });
    if (p === '/entity/purchaseorder/po1') return Response.json({ id: 'po1', name: '00100', moment: '2026-12-29 10:00:00.000', applicable: true, vatEnabled: true, vatIncluded: true, agent: { ...M('counterparty', 'sup'), name: 'Петрович' }, organization: M('organization', 'org'), project: M('project', 'pr') });
    if (p === '/entity/purchaseorder/po1/positions') return Response.json({ meta: { size: 2 }, rows: [{ quantity: 5, shipped: 3, price: 10000, discount: 15, vat: 5, vatEnabled: true, assortment: { ...M('product', 'p1'), name: 'Ротбанд' } }, { quantity: 4, shipped: 0, price: 10000, discount: 15, vat: 5, vatEnabled: true, assortment: { ...M('product', 'p1'), name: 'Ротбанд' } }] });
    if (p === '/entity/supply/metadata') return Response.json({ states: [{ name: 'Не оплачен', meta: 'st' }] });
    throw new Error(p);
  }) as unknown as typeof fetch;
  const w = new MsPurchaser(new MoySklad('T', f, 1), { organizationId: 'org', storeId: 'main' });
  const [d] = await w.forOrder('o1');
  assert.deepEqual([d!.supplierId, d!.supplierName, d!.lines], ['sup', 'Петрович', [{ productId: 'p1', name: 'Ротбанд', qty: 9, received: 3, price: 85 }]]);

  assert.equal((await w.createPurchase({ key: 'dup', orderId: 'o1', supplierId: 'sup', lines: [] })).name, '00500');
  assert.equal(posts.length, 0);
  await w.createPurchase({ key: 'k', orderId: 'o1', supplierId: 'sup', lines: [{ productId: 'p1', qty: 2.5, price: 99.99 }] });
  const a = posts[0]!.body;
  assert.equal(posts[0]!.path, '/entity/purchaseorder');
  assert.match(a.customerOrders[0].meta.href, /customerorder\/o1$/);
  assert.match(a.project.meta.href, /project\/pr$/);
  assert.match(a.store.meta.href, /store\/main$/);
  assert.deepEqual([a.externalCode, a.vatEnabled, a.positions[0].quantity, a.positions[0].price], ['k', false, 2.5, 9999]);

  await w.createSupply({ key: 's', purchaseId: 'po1', lines: [{ productId: 'p1', qty: 5 }] });
  const s = posts[1]!.body;
  assert.match(s.purchaseOrder.meta.href, /purchaseorder\/po1$/);
  assert.deepEqual(s.positions.map((x: any) => [x.quantity, x.price, x.discount, x.vat]), [[2, 10000, 15, 5], [3, 10000, 15, 5]]);
  assert.deepEqual([s.vatEnabled, s.vatIncluded, s.state], [true, true, { meta: 'st' }]);
  await assert.rejects(w.createSupply({ key: 's2', purchaseId: 'po1', lines: [{ productId: 'p1', qty: 7 }] }), /меньше товара/);
  assert.equal(posts.length, 2);
});

test('история закупок: полгода, затем только изменённое; непроведённые убираются', async () => {
  const seen: string[] = [];
  let rows: object[] = [];
  const doc = (id: string, price: number, extra = {}) => ({ id, moment: '2026-12-20 12:00:00.000', agent: { meta: { href: 'x/sup-n' }, name: 'Новый' }, positions: { rows: [{ quantity: 1, price, discount: 20, assortment: { meta: { href: 'x/pn' } } }] }, ...extra });
  const m = new MoySklad('T', (async (url: string) => { seen.push(new URL(url).searchParams.get('filter')!); return Response.json({ rows, meta: { size: rows.length } }); }) as unknown as typeof fetch, 1);
  const get = async () => (await db.query<{ supply_id: string; price: string; moment: Date }>(`SELECT supply_id, price, moment FROM ms_supply_prices WHERE product_id = 'pn' ORDER BY 1`)).rows.map((r) => [r.supply_id, Number(r.price), r.moment.toISOString()]);
  const now = new Date('2026-12-29T00:00:00Z');
  rows = [doc('n1', 10000), doc('n2', 20000)];
  await syncSupplies(db, m, now, 1);
  assert.deepEqual(await get(), [['n1', 80, '2026-12-20T09:00:00.000Z'], ['n2', 160, '2026-12-20T09:00:00.000Z']]);
  rows = [doc('n1', 12500), doc('n2', 20000, { applicable: false })];
  await syncSupplies(db, m, new Date('2026-12-29T01:00:00Z'), 1);
  assert.deepEqual(await get(), [['n1', 100, '2026-12-20T09:00:00.000Z']]);
  assert.deepEqual(seen, ['moment>=2026-06-29 03:00:00', 'updated>=2026-12-29 02:50:00']);
});

test('без записи в МойСклад раздел включить нельзя', async () => {
  const other = buildApp({ db, pepper: 'test', trustProxy: 1 } as Deps);
  const r = await other.inject({ method: 'PATCH', url: '/settings/purchases', payload: { mode: 'all' }, headers: { authorization: `Bearer ${admin}` } });
  assert.equal(r.json().error, 'moysklad_disabled');
  assert.equal((await other.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${admin}` } })).json().purchases, false);
  await other.close();
});
