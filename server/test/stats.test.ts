import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { notifyStuck } from '../src/routes-stats.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

let db: Db;
let app: FastifyInstance;
const PH = { admin: '+79990000009', phil: '+79990000001', tanya: '+79990000002', ann: '+79991110001', bob: '+79991110002' };
let admin: string, phil: string, tanya: string, ann: string, bob: string;
let coA: number, coB: number, annId: number, bobId: number, rq: number;

const call = (t: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${t}` } });
const id = async (sql: string, p: unknown[]) => Number((await db.query<{ id: number }>(sql, p)).rows[0]!.id);

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 'test', trustProxy: 1 });
  await db.query(`UPDATE users SET phone = $1 WHERE name = 'Филипп Инилеев'`, [PH.phil]);
  await db.query(`UPDATE users SET phone = $1 WHERE name = 'Татьяна Чех'`, [PH.tanya]);
  await db.query(`INSERT INTO users (phone, name, role, status) VALUES ($1, 'Админ', 'admin', 'approved')`, [PH.admin]);
  const m = async (name: string) => id(`SELECT id FROM users WHERE name = $1`, [name]);
  coA = await id(`INSERT INTO companies (name, status, manager_id) VALUES ('Альфа', 'approved', $1) RETURNING id`, [await m('Филипп Инилеев')]);
  coB = await id(`INSERT INTO companies (name, status, manager_id) VALUES ('Бета', 'approved', $1) RETURNING id`, [await m('Татьяна Чех')]);
  annId = await id(`INSERT INTO users (phone, name, role, status, company_id) VALUES ($1, 'Анна', 'customer', 'approved', $2) RETURNING id`, [PH.ann, coA]);
  bobId = await id(`INSERT INTO users (phone, name, role, status, company_id) VALUES ($1, 'Борис', 'customer', 'approved', $2) RETURNING id`, [PH.bob, coB]);
  await db.query(`INSERT INTO catalog (ms_id, name, price) VALUES ('sku-1', 'Ротбанд 30 кг', 500)`);
  admin = await loginAs(app, db, PH.admin);
  phil = await loginAs(app, db, PH.phil);
  tanya = await loginAs(app, db, PH.tanya);
  ann = await loginAs(app, db, PH.ann);
  bob = await loginAs(app, db, PH.bob);
});
after(async () => { await app.close(); await db.close(); });

const OBJ = { street: 'Ленина', house: '1', floor: '3', apt: '5', lift: 'нет', resp: 'Артур', respPhone: '+79990001122', parking: 'есть', pass: 'не нужен' };

test('желаемая дата доставки: при создании, правка заказчиком, чужим не видно', async () => {
  const sku = await id(`SELECT id FROM catalog WHERE ms_id = 'sku-1'`, []);
  const r = await call(ann, 'POST', '/requests', { object: OBJ, wantDate: '2027-01-10', items: [{ name: 'Ротбанд', qty: 10, skuId: sku }, { name: 'Что-то своё', qty: 2, unit: 'уп' }] });
  assert.equal(r.statusCode, 201, r.body);
  rq = r.json().id;
  const g = (await call(ann, 'GET', `/requests/${rq}`)).json();
  assert.equal(g.wantDate, '2027-01-10');
  assert.equal(g.wantWindow, 'в течение дня');
  assert.equal((await call(ann, 'PUT', `/requests/${rq}/want`, { date: '2027-01-11', window: '9:00–12:00' })).statusCode, 200);
  assert.equal((await call(ann, 'PUT', `/requests/${rq}/want`, { date: '2027-01-11', window: 'ночью' })).statusCode, 400);
  assert.equal((await call(tanya, 'PUT', `/requests/${rq}/want`, { date: null })).statusCode, 404);
  const g2 = (await call(phil, 'GET', `/requests/${rq}`)).json();
  assert.equal(g2.wantWindow, '9:00–12:00');
  assert.ok(g2.history.some((h: { text: string }) => /желаемая доставка 11\.01, 9:00–12:00/.test(h.text)));
  // Менеджер получил уведомление о смене даты.
  const notes = (await call(phil, 'GET', '/notifications')).json();
  assert.ok(notes.some((n: { text: string }) => /желаемая доставка/.test(n.text)));
});

test('повторить заказ: подобранные позиции нашим товаром, остальное строкой; только своему заказчику', async () => {
  // Пока менеджер не показал цены, подбор черновой: заказчику возвращается его собственная строка.
  assert.deepEqual((await call(ann, 'GET', `/requests/${rq}/repeat`)).json().items[0].skuId, undefined);
  const early = (v: boolean) => db.query('UPDATE companies SET show_prices_early = $2 WHERE id = (SELECT company_id FROM requests WHERE id = $1)', [rq, v]);
  await early(true);
  const r = await call(ann, 'GET', `/requests/${rq}/repeat`);
  await early(false);
  assert.equal(r.statusCode, 200, r.body);
  const d = r.json();
  assert.ok(d.objectId);
  assert.equal(d.items[0].name, 'Ротбанд 30 кг');
  assert.ok(d.items[0].skuId);
  assert.deepEqual(d.items[1], { name: 'Что-то своё', qty: 2, unit: 'уп' });
  assert.equal((await call(bob, 'GET', `/requests/${rq}/repeat`)).statusCode, 404);
  assert.equal((await call(phil, 'GET', `/requests/${rq}/repeat`)).statusCode, 404);
  // Черновик сразу принимается как новая заявка.
  assert.equal((await call(ann, 'POST', '/requests', { objectId: d.objectId, items: d.items })).statusCode, 201);
});

test('сводка: деньги, воронка, скорость ответа, зависшие, спящие; менеджер видит только своих', async () => {
  // Филипп отвечает и проводит заявку до сборки.
  assert.equal((await call(phil, 'POST', `/requests/${rq}/status`, { to: 'work' })).statusCode, 200);
  await db.query(`UPDATE request_items SET price = 100, match_state = 'found' WHERE request_id = $1 AND price IS NULL`, [rq]);
  await db.query(`UPDATE requests SET status = 'confirm' WHERE id = $1`, [rq]);
  await db.query(`UPDATE requests SET status = 'assembly' WHERE id = $1`, [rq]);
  // У Татьяны новая заявка висит 3 часа без ответа.
  const stuck = await id(`INSERT INTO requests (company_id, created_by) VALUES ($1, $2) RETURNING id`, [coB, bobId]);
  await db.query(`UPDATE request_status_log SET at = now() - interval '3 hours' WHERE request_id = $1`, [stuck]);
  // Спящий клиент Филиппа: последний заказ 40 дней назад.
  const coC = await id(`INSERT INTO companies (name, status, manager_id) VALUES ('Гамма', 'approved', (SELECT id FROM users WHERE name = 'Филипп Инилеев')) RETURNING id`, []);
  const cust = await id(`INSERT INTO users (phone, name, role, status, company_id) VALUES ('+79991110003', 'Гена', 'customer', 'approved', $1) RETURNING id`, [coC]);
  await db.query(`INSERT INTO requests (company_id, created_by, status, created_at) VALUES ($1, $2, 'shipped', now() - interval '40 days')`, [coC, cust]);

  const a = await call(admin, 'GET', '/stats/sales');
  assert.equal(a.statusCode, 200, a.body);
  const s = a.json();
  assert.equal(s.money.count, 1);
  assert.equal(s.money.sum, 10 * 500 + 2 * 100);
  assert.equal(s.funnel.created, 3);
  assert.equal(s.funnel.confirmed, 1);
  assert.equal(s.response.waiting, 2);
  assert.ok(s.response.medianMin !== null && s.response.medianMin < 5);
  assert.deepEqual(s.stuck.map((x: { id: number }) => x.id), [stuck]);
  assert.equal(s.stuck[0].manager, 'Татьяна Чех');
  assert.deepEqual(s.sleeping.map((x: { name: string }) => x.name), ['Гамма']);
  const fil = s.managers.find((x: { name: string }) => x.name === 'Филипп Инилеев');
  assert.equal(fil.confirmed, 1);
  assert.equal(s.managers.find((x: { name: string }) => x.name === 'Татьяна Чех').stuck, 1);
  assert.ok(s.pipeline.some((x: { status: string; count: number }) => x.status === 'assembly' && x.count === 1));

  // Филипп видит только своих: без чужой зависшей заявки и без таблицы менеджеров.
  const p = (await call(phil, 'GET', '/stats/sales')).json();
  assert.equal(p.stuck.length, 0);
  assert.equal(p.managers, undefined);
  assert.equal(p.money.count, 1);
  assert.equal((await call(tanya, 'GET', '/stats/sales')).json().money.count, 0);
  assert.equal((await call(ann, 'GET', '/stats/sales')).statusCode, 403);
  // Админ может выбрать менеджера.
  const t = (await call(admin, 'GET', `/stats/sales?manager=${(await db.query<{ id: number }>(`SELECT id FROM users WHERE name = 'Татьяна Чех'`)).rows[0]!.id}`)).json();
  assert.equal(t.stuck.length, 1);
  assert.equal(t.money.count, 0);

  // Напоминание о зависшей: днём, один раз, только менеджеру клиента.
  assert.equal(await notifyStuck(db, new Date('2026-12-16T23:00:00Z')), 0); // 2 часа ночи по Москве
  assert.equal(await notifyStuck(db, new Date('2026-12-16T09:00:00Z')), 1);
  assert.equal(await notifyStuck(db, new Date('2026-12-16T09:10:00Z')), 0);
  const tn = (await call(tanya, 'GET', '/notifications')).json();
  assert.ok(tn.some((n: { text: string }) => n.text.startsWith(`Заявка №${stuck}: новая заявка без ответа`)));
  const pn = (await call(phil, 'GET', '/notifications')).json();
  assert.ok(!pn.some((n: { text: string }) => /без ответа/.test(n.text)));
});
