import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { MoySklad, MsPrinter, MsWriter } from '../src/moysklad.js';
import { formLabel } from '../src/routes-print.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

const PDF = Buffer.from('%PDF-1.4 ' + 'x'.repeat(500));
const seen: { url: string; auth: boolean; body: any }[] = [];
let badHost = false;
const tpl = (id: string, name: string) => ({ id, name, meta: { href: `https://api.moysklad.ru/t/${id}`, type: 'customtemplate' } });
const f = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(url);
  seen.push({ url, auth: 'Authorization' in ((init.headers ?? {}) as object), body: init.body ? JSON.parse(String(init.body)) : null });
  if (u.pathname.endsWith('/customerorder/metadata/customtemplate')) return Response.json({ rows: [tpl('z1', 'Заказ (с лого, без печати и подписи)'), tpl('z2', 'Сборщикам')] });
  if (u.pathname.endsWith('/demand/metadata/embeddedtemplate')) return Response.json({ rows: [tpl('d1', 'ТОРГ-12'), tpl('d2', 'Сборочный лист')] });
  if (u.pathname.endsWith('/invoiceout/metadata/customtemplate')) return Response.json({ rows: [tpl('i1', 'Накладная без печати и подписи'), tpl('i2', 'Счет на оплату')] });
  if (u.pathname.endsWith('/customerorder/ord-1')) return Response.json({ sum: 100000, invoicesOut: [{ id: 'inv-1', name: '01131', sum: 120000, applicable: true }, { id: 'inv-2', name: '01132', sum: 5, applicable: false }] });
  if (u.pathname.includes('/metadata/')) return Response.json({ rows: [] });
  if (u.pathname.endsWith('/export/')) return new Response(null, { status: 303, headers: { location: badHost ? 'https://evil.example/x.pdf' : 'https://print-prod.moysklad.ru/x.pdf' } });
  return new Response(new Uint8Array(PDF));
}) as unknown as typeof fetch;

let db: Db, app: FastifyInstance;
let phil: string, tanya: string, ann: string, picker: string;
let rq: number, rqWork: number;
const call = (t: string, method: 'GET' | 'POST', url: string, payload?: unknown, headers = {}) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${t}`, ...headers } });
const one = async (sql: string, p: unknown[] = []) => Number((await db.query<{ id: number }>(sql, p)).rows[0]!.id);

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 'test', trustProxy: 1, msPrint: new MsPrinter(new MoySklad('T', f, 1)) });
  await db.query(`UPDATE users SET phone = '+79990000001' WHERE name = 'Филипп Инилеев'`);
  await db.query(`UPDATE users SET phone = '+79990000002' WHERE name = 'Татьяна Чех'`);
  await db.query(`INSERT INTO users (phone, name, role, status) VALUES ('+79990000008', 'Кладовщик', 'picker', 'approved')`);
  const co = await one(`INSERT INTO companies (name, status, manager_id) VALUES ('Альфа', 'approved', (SELECT id FROM users WHERE name = 'Филипп Инилеев')) RETURNING id`);
  const a = await one(`INSERT INTO users (phone, name, role, status, company_id) VALUES ('+79991110001', 'Анна', 'customer', 'approved', $1) RETURNING id`, [co]);
  rq = await one(`INSERT INTO requests (company_id, created_by, status, ms_order_id, ms_order_name) VALUES ($1, $2, 'shipped', 'ord-1', '02401') RETURNING id`, [co, a]);
  await db.query(`INSERT INTO shipments (request_id, number, ms_shipment_id) VALUES ($1, '01980', 'dem-1'), ($1, 'ОТ-0002', NULL)`, [rq]);
  rqWork = await one(`INSERT INTO requests (company_id, created_by, status) VALUES ($1, $2, 'work') RETURNING id`, [co, a]);
  const sku = await one(`INSERT INTO catalog (ms_id, store, name, price) VALUES ('p1', '', 'Ротбанд 30 кг Knauf', 500) RETURNING id`);
  await db.query(`INSERT INTO request_items (request_id, name, qty, unit, sku_id, match_state, price, auto_match) VALUES ($1, 'ротбанд', 10, 'меш', $2, 'found', 500, true)`, [rqWork, sku]);
  for (const t of ['Филипп отправил(а) заявку заказчику на подтверждение', 'Филипп выключил(а) счёт с НДС', 'Статус заказа в МойСклад: Разобраться', 'В МойСклад оформлена отгрузка 01980, но её позиции не совпали с неотгруженными позициями заявки',
    'В МойСклад оформлена отгрузка 01980: 1 поз.', 'Доставка: Олег выехал(а) (Газель), рейс №7, точка 2', 'Доставлено, принял(а) Артур (рейс №7)']) {
    await db.query('INSERT INTO request_history (request_id, text) VALUES ($1, $2)', [rq, t]);
  }
  phil = await loginAs(app, db, '+79990000001');
  tanya = await loginAs(app, db, '+79990000002');
  ann = await loginAs(app, db, '+79991110001');
  picker = await loginAs(app, db, '+79990000008');
});
after(async () => { await app.close(); await db.close(); });

test('формы: заказ, счёт и отгрузка с понятными названиями, внутренние помечены; чужим и заказчику закрыто', async () => {
  const l = (await call(phil, 'GET', `/requests/${rq}/forms`)).json();
  assert.deepEqual(l.map((d: any) => [d.title, d.forms.map((x: any) => [x.name, x.forCustomer])]), [
    ['Заказ покупателя 02401', [['Заказ покупателя', true], ['Лист сборки', false]]],
    ['Счёт заказчику 01131', [['Счёт заказчику', true], ['Счёт на оплату', false]]],
    ['Отгрузка 01980', [['Товарная накладная', false], ['Лист сборки по отгрузке', false]]],
  ]);
  assert.deepEqual([l[1].sum, l[1].orderSum], [1200, 1000]);
  // Кладовщику счета не показываем и не печатаем.
  assert.deepEqual((await call(picker, 'GET', `/requests/${rq}/forms`)).json().map((d: any) => d.key.split('-')[0]), ['order', 'ship']);
  assert.equal((await call(picker, 'POST', `/requests/${rq}/print`, { doc: 'invoice-inv-1', form: 'i1' })).statusCode, 404);
  assert.equal((await call(tanya, 'GET', `/requests/${rq}/forms`)).statusCode, 404);
  assert.equal((await call(ann, 'GET', `/requests/${rq}/forms`)).statusCode, 403);
  assert.equal((await call(ann, 'POST', `/requests/${rq}/print`, { doc: 'order', form: 'z2' })).statusCode, 403);
  for (const n of ['Курьерам', 'Сборщикам', 'Новый шаблон', 'Накладная без печати и подписи']) assert.equal(formLabel('customerorder', n).customer, false, n);
  assert.deepEqual(formLabel('demand', 'ТОРГ-12'), { title: 'Товарная накладная', customer: 'vat' });
  assert.deepEqual(formLabel('customerorder', 'Новый шаблон'), { title: 'Новый шаблон', customer: false });
});

test('печать: PDF частями, только тому, кто его запросил; токен на файловый сервер не уходит', async () => {
  const p = await call(picker, 'POST', `/requests/${rq}/print`, { doc: 'order', form: 'z2' });
  assert.equal(p.statusCode, 200, p.body);
  const { key, size } = p.json();
  assert.equal(size, PDF.length);
  assert.deepEqual(seen.at(-2)!.body, { template: { meta: tpl('z2', '').meta }, extension: 'pdf' });
  assert.deepEqual([seen.at(-1)!.url, seen.at(-1)!.auth], ['https://print-prod.moysklad.ru/x.pdf', false]);
  const part = await call(picker, 'GET', `/print/${key}`, undefined, { range: 'bytes=0-99' });
  assert.equal(part.statusCode, 206);
  assert.equal(part.headers['content-range'], `bytes 0-99/${size}`);
  assert.deepEqual(part.rawPayload, PDF.subarray(0, 100));
  assert.equal((await call(phil, 'GET', `/print/${key}`)).statusCode, 404);
  badHost = true;
  assert.equal((await call(phil, 'POST', `/requests/${rq}/print`, { doc: 'order', form: 'z1' })).statusCode, 502);
  badHost = false;
});

test('электронная форма: заказчик получает PDF в переписку, внутреннюю отправить нельзя', async () => {
  assert.equal((await call(phil, 'POST', `/requests/${rq}/print/send`, { doc: 'order', form: 'z2' })).json().error, 'internal_form');
  assert.equal((await call(picker, 'POST', `/requests/${rq}/print/send`, { doc: 'order', form: 'z1' })).statusCode, 403);
  const ship = (await call(phil, 'GET', `/requests/${rq}/forms`)).json()[2].key;
  assert.equal((await call(phil, 'POST', `/requests/${rq}/print/send`, { doc: 'invoice-inv-1', form: 'i1' })).statusCode, 200);
  const inv = (await call(ann, 'GET', `/requests/${rq}/messages`)).json().at(-1);
  assert.deepEqual([inv.text, inv.attachment.name], ['Счёт заказчику 01131', 'Счёт заказчику 01131.pdf']);
  assert.ok((await call(ann, 'GET', `/requests/${rq}`)).json().history.some((h: any) => /отправил\(а\) документ: Счёт заказчику 01131/.test(h.text)));
  // ТОРГ-12 печатает НДС: только тем, кто берёт счёт с НДС.
  assert.equal((await call(phil, 'POST', `/requests/${rq}/print/send`, { doc: ship, form: 'd1' })).json().error, 'internal_form');
  await db.query('UPDATE requests SET vat_invoice = true WHERE id = $1', [rq]);
  assert.equal((await call(phil, 'POST', `/requests/${rq}/print/send`, { doc: ship, form: 'd1' })).statusCode, 200);
  const m = (await call(ann, 'GET', `/requests/${rq}/messages`)).json().at(-1);
  assert.equal(m.attachment.name, 'Товарная накладная 01980.pdf');
  assert.deepEqual((await call(ann, 'GET', `/attachments/${m.attachment.id}`)).rawPayload, PDF);
  assert.ok((await call(ann, 'GET', '/notifications')).json().some((n: any) => /вам отправлен документ/.test(n.text)));
});

test('заказчик не видит НДС, внутренних статусов МойСклад, номеров рейсов и чернового подбора', async () => {
  const c = (await call(ann, 'GET', `/requests/${rq}`)).json();
  assert.deepEqual(c.history.map((h: any) => h.text).slice(0, 4), [
    'Филипп отправил(а) заявку заказчику на подтверждение', 'Оформлена отгрузка 01980: 1 поз.', 'Доставка: Олег выехал(а) (Газель)', 'Доставлено, принял(а) Артур',
  ]);
  for (const k of ['managerId', 'vatInvoice', 'msOrder']) assert.equal(k in c, false, k);
  assert.ok((await call(phil, 'GET', `/requests/${rq}`)).json().history.some((h: any) => /Разобраться/.test(h.text)));
  const w = (await call(ann, 'GET', `/requests/${rqWork}`)).json().items[0];
  assert.equal(w.skuName, null);
  assert.equal('price' in w, false);
  assert.equal((await call(phil, 'GET', `/requests/${rqWork}`)).json().items[0].skuName, 'Ротбанд 30 кг Knauf');
  assert.equal((await call(ann, 'GET', `/requests/${rqWork}/repeat`)).json().items[0].name, 'ротбанд');
});

test('проект: новые названия полей МойСклад и справочники; чего нет в справочнике, пропускаем', async () => {
  let body: any;
  const g = (async (url: string, init: RequestInit) => {
    const p = new URL(url).pathname;
    if (init.method === 'POST') { body = JSON.parse(String(init.body)); return Response.json({ id: 'pr' }); }
    if (p.endsWith('/attributes')) {
      return Response.json({ rows: [['Название объекта', 'string'], ['Лифт', 'customentity'], ['Район', 'customentity'], ['Ограничение по высоте, м', 'double'], ['Подземный паркинг', 'boolean'], ['Доп. инфо', 'text']]
        .map(([name, type]) => ({ name, type, meta: name, ...(type === 'customentity' ? { customEntityMeta: { href: 'https://x/customEntities/dict' } } : {}) })) });
    }
    if (p.endsWith('/customentity/dict')) return Response.json({ rows: [{ name: 'Грузовой', meta: 'm-gruz' }] });
    return Response.json({ rows: [] });
  }) as unknown as typeof fetch;
  await new MsWriter(new MoySklad('T', g, 1), { organizationId: 'o', storeId: 's' }).ensureProject({ key: 'k', name: 'X', fields: { jk: 'Прайм', lift: 'грузовой', district: 'Нет такого', height: '2,2 м', parking: 'есть', dominfo: 'звонить' } });
  assert.deepEqual(body.attributes, [
    { meta: 'Название объекта', value: 'Прайм' }, { meta: 'Ограничение по высоте, м', value: 2.2 }, { meta: 'Лифт', value: { meta: 'm-gruz' } },
    { meta: 'Подземный паркинг', value: true }, { meta: 'Доп. инфо', value: 'звонить' },
  ]);
});
