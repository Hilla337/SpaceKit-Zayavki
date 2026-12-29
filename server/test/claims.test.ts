import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

let db: Db;
let app: FastifyInstance;
const PH = { admin: '+79990000009', phil: '+79990000001', tanya: '+79990000002', ann: '+79991110001', logist: '+79990000020', picker: '+79990000008' };
let admin: string, phil: string, tanya: string, ann: string, logist: string, picker: string;
let rq: number, rqNew: number, item1: number;

const call = (t: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${t}` } });
const upload = (t: string, req: number) => app.inject({ method: 'POST', url: `/requests/${req}/attachments?name=bitoe.jpg`, payload: Buffer.from('jpeg'),
  headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream', 'x-file-type': 'image/jpeg' } });
const one = async (sql: string, p: unknown[] = []) => Number((await db.query<{ id: number }>(sql, p)).rows[0]!.id);

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 'test', trustProxy: 1 });
  await db.query(`UPDATE users SET phone = $1 WHERE name = 'Филипп Инилеев'`, [PH.phil]);
  await db.query(`UPDATE users SET phone = $1 WHERE name = 'Татьяна Чех'`, [PH.tanya]);
  await db.query(`INSERT INTO users (phone, name, role, status) VALUES ($1, 'Админ', 'admin', 'approved'), ($2, 'Логист', 'logist', 'approved'), ($3, 'Кладовщик', 'picker', 'approved')`, [PH.admin, PH.logist, PH.picker]);
  const co = await one(`INSERT INTO companies (name, status, manager_id) VALUES ('Альфа', 'approved', (SELECT id FROM users WHERE name = 'Филипп Инилеев')) RETURNING id`);
  const ann0 = await one(`INSERT INTO users (phone, name, role, status, company_id) VALUES ($1, 'Анна', 'customer', 'approved', $2) RETURNING id`, [PH.ann, co]);
  rq = await one(`INSERT INTO requests (company_id, created_by, status) VALUES ($1, $2, 'shipped') RETURNING id`, [co, ann0]);
  item1 = await one(`INSERT INTO request_items (request_id, name, qty, unit) VALUES ($1, 'Гипсокартон', 40, 'лист') RETURNING id`, [rq]);
  await db.query(`INSERT INTO request_items (request_id, name, qty, unit) VALUES ($1, 'Ротбанд', 10, 'меш')`, [rq]);
  rqNew = await one(`INSERT INTO requests (company_id, created_by) VALUES ($1, $2) RETURNING id`, [co, ann0]);
  admin = await loginAs(app, db, PH.admin);
  phil = await loginAs(app, db, PH.phil);
  tanya = await loginAs(app, db, PH.tanya);
  ann = await loginAs(app, db, PH.ann);
  logist = await loginAs(app, db, PH.logist);
  picker = await loginAs(app, db, PH.picker);
});
after(async () => { await app.close(); await db.close(); });

test('претензия: заказчик с фото, файлы в переписке, уведомления менеджеру и логисту', async () => {
  // До доставки претензию не подать; «повреждено» без фото нельзя.
  assert.equal((await call(ann, 'POST', `/requests/${rqNew}/claims`, { kind: 'other', text: 'x' })).json().error, 'not_delivered');
  assert.equal((await call(ann, 'POST', `/requests/${rq}/claims`, { kind: 'damaged', text: 'Битые листы' })).json().error, 'photo_required');
  assert.equal((await call(ann, 'POST', `/requests/${rq}/claims`, { kind: 'damaged', text: '  ' })).json().error, 'text_required');
  const up = await upload(ann, rq);
  assert.equal(up.statusCode, 201, up.body);
  const att = up.json().id;
  const r = await call(ann, 'POST', `/requests/${rq}/claims`, { kind: 'damaged', text: 'Три листа с отбитыми углами', items: [{ id: item1, qty: 3 }], attachmentIds: [att] });
  assert.equal(r.statusCode, 201, r.body);
  // Тот же файл второй раз не прикрепить; чужой менеджер не видит.
  assert.equal((await call(ann, 'POST', `/requests/${rq}/claims`, { kind: 'damaged', text: 'ещё', attachmentIds: [att] })).json().error, 'bad_attachment');
  assert.equal((await call(tanya, 'GET', `/requests/${rq}/claims`)).statusCode, 404);
  // «Не всё привезли» можно без фото.
  assert.equal((await call(ann, 'POST', `/requests/${rq}/claims`, { kind: 'missing', text: 'Нет двух мешков Ротбанда' })).statusCode, 201);

  const list = (await call(ann, 'GET', `/requests/${rq}/claims`)).json();
  assert.equal(list.length, 2);
  const c = list.find((x: { kind: string }) => x.kind === 'damaged');
  assert.equal(c.status, 'open');
  assert.deepEqual(c.items, [{ id: item1, name: 'Гипсокартон', qty: 3, unit: 'лист' }]);
  assert.equal(c.media.length, 1);
  assert.equal(c.managerName, undefined, 'заказчику внутреннее не показываем');
  const msgs = (await call(phil, 'GET', `/requests/${rq}/messages`)).json();
  assert.ok(msgs.some((m: { text: string }) => /^Претензия №\d+: повреждён товар/.test(m.text)));
  for (const t of [phil, logist]) {
    const n = (await call(t, 'GET', '/notifications')).json();
    assert.ok(n.some((x: { text: string }) => /претензия №\d+ — повреждён товар/.test(x.text)), 'уведомление');
  }
});

test('разбор претензии: в работе → решена с ответом; заказчику уведомление; список и сводка', async () => {
  const all = (await call(logist, 'GET', '/claims?status=active')).json();
  assert.equal(all.length, 2);
  const id = all.find((x: { kind: string }) => x.kind === 'damaged').id;
  assert.equal((await call(tanya, 'GET', '/claims')).json().length, 0, 'менеджер видит только своих клиентов');
  assert.equal((await call(ann, 'GET', '/claims')).statusCode, 403);
  assert.equal((await call(ann, 'PATCH', `/claims/${id}`, { status: 'resolved', resolution: 'сам решил' })).statusCode, 403);
  assert.equal((await call(tanya, 'PATCH', `/claims/${id}`, { status: 'work' })).statusCode, 404);
  assert.equal((await call(picker, 'PATCH', `/claims/${id}`, { status: 'work' })).statusCode, 200);
  assert.equal((await call(phil, 'PATCH', `/claims/${id}`, { status: 'resolved' })).json().error, 'resolution_required');
  assert.equal((await call(phil, 'PATCH', `/claims/${id}`, { status: 'resolved', resolution: 'Заменим 3 листа в следующей доставке' })).statusCode, 200);
  const c = (await call(ann, 'GET', `/requests/${rq}/claims`)).json().find((x: { id: number }) => x.id === id);
  assert.equal(c.status, 'resolved');
  assert.equal(c.resolution, 'Заменим 3 листа в следующей доставке');
  assert.equal(c.resolver, 'Филипп Инилеев');
  const n = (await call(ann, 'GET', '/notifications')).json();
  assert.ok(n.some((x: { text: string }) => x.text === `Заявка №${rq}: претензия №${id} решена: Заменим 3 листа в следующей доставке`));
  assert.equal((await call(admin, 'GET', '/claims?status=active')).json().length, 1);
  const s = (await call(admin, 'GET', '/stats/sales')).json();
  assert.equal(s.claims.open, 1);
  assert.equal(s.claims.created, 2);
  assert.equal((await call(tanya, 'GET', '/stats/sales')).json().claims.created, 0);
});
