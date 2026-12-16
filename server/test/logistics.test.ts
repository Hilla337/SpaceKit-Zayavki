import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { syncDemands } from '../src/moysklad.js';
import { distribute, orderStops, parseCoords, tourKm, type Pt } from '../src/routing.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

let db: Db;
let app: FastifyInstance;
const now = new Date('2026-12-16T07:00:00Z'); // 10:00 по Москве
const DAY = '2026-12-16';
const PH = { admin: '+79990000009', logist: '+79990000020', driver: '+79990000021', driver2: '+79990000022', picker: '+79990000008', ann: '+79991110001', phil: '+79990000001' };
const geocoded: string[] = [];

const call = (t: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${t}` } });

let admin: string, logist: string, driver: string, picker: string, ann: string, phil: string;
let company: number;
const req: number[] = [];

// Склад на западе Москвы, объекты: два на севере, два на юге.
const DEPOT: Pt = { lat: 55.75, lon: 37.45 };
const OBJ: Pt[] = [{ lat: 55.88, lon: 37.5 }, { lat: 55.62, lon: 37.6 }, { lat: 55.86, lon: 37.55 }, { lat: 55.6, lon: 37.52 }];

before(async () => {
  db = await createTestDb();
  // Геокодер-подстановка: находит только «Тверская».
  app = buildApp({ db, pepper: 'test', clock: () => now, trustProxy: 1, geocode: async (a) => { geocoded.push(a); return /Тверская/.test(a) ? { lat: 55.76, lon: 37.61 } : null; } });
  await db.query(`UPDATE users SET phone = $1 WHERE name = 'Филипп Инилеев'`, [PH.phil]);
  await db.query(`INSERT INTO users (phone, name, role, status) VALUES ($1, 'Админ', 'admin', 'approved'), ($2, 'Сборщик', 'picker', 'approved')`, [PH.admin, PH.picker]);
  company = (await db.query<{ id: number }>(`INSERT INTO companies (name, status, manager_id, ms_counterparty_id) VALUES ('Профит Рум', 'approved', 1, 'cp-1') RETURNING id`)).rows[0]!.id;
  const annId = (await db.query<{ id: number }>(`INSERT INTO users (phone, name, role, status, company_id) VALUES ($1, 'Анна', 'customer', 'approved', $2) RETURNING id`, [PH.ann, company])).rows[0]!.id;
  for (let i = 0; i < 5; i++) {
    const p = OBJ[i];
    const o = (await db.query<{ id: number }>(
      `INSERT INTO objects (company_id, street, house, floor, lift, resp_name, resp_phone, parking, pass, lat, lon) VALUES ($1, $2, $3, '5', 'грузовой', 'Артур', '+79689960333', 'есть', 'нужен', $4, $5) RETURNING id`,
      [company, i === 4 ? 'Тверская' : `Улица ${i}`, String(i + 1), p?.lat ?? null, p?.lon ?? null])).rows[0]!.id;
    req.push((await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by, status, object_id) VALUES ($1, $3, 'assembly', $2) RETURNING id`, [company, o, annId])).rows[0]!.id);
  }
  // Старая отгруженная заявка до логистики не должна попадать в «ждут доставки».
  await db.query(`INSERT INTO requests (company_id, created_by, status, no_delivery) VALUES ($1, $2, 'shipped', true)`, [company, annId]);
  admin = await loginAs(app, db, PH.admin);
  picker = await loginAs(app, db, PH.picker);
  ann = await loginAs(app, db, PH.ann);
  phil = await loginAs(app, db, PH.phil);
});
after(async () => { await app.close(); await db.close(); });

test('маршрут: порядок объезда без петель, распределение по направлениям, координаты из ссылок', () => {
  const order = orderStops(DEPOT, OBJ.map((pt, i) => ({ key: i, pt })));
  // Север вместе и юг вместе, а не зигзагом.
  const keys = order.map((s) => s.key).join('');
  assert.ok(['0213', '2031', '1302', '3120', '0231', '2013', '1320', '3102'].some((k) => keys === k), keys);
  assert.ok(tourKm(DEPOT, order.map((s) => s.pt!)) < tourKm(DEPOT, OBJ));
  const groups = distribute(DEPOT, OBJ.map((pt, i) => ({ key: i, pt })), 2).map((g) => g.map((s) => s.key).sort().join(''));
  assert.deepEqual(groups.sort(), ['02', '13']);
  assert.deepEqual(parseCoords('https://yandex.ru/maps/?ll=37.617635%2C55.755814&z=17'), { lat: 55.755814, lon: 37.617635 });
  assert.deepEqual(parseCoords('55,7558; 37,6176'), { lat: 55.7558, lon: 37.6176 });
  assert.deepEqual(parseCoords('https://www.google.com/maps/@55.75,37.61,15z'), { lat: 55.75, lon: 37.61 });
  assert.equal(parseCoords('Тверская 1'), null);
});

test('админ добавляет логиста; логист — водителей, машины, ставки и склад', async () => {
  assert.equal((await call(admin, 'POST', '/staff', { role: 'logist', name: 'Логист Олег', phone: PH.logist })).statusCode, 201);
  logist = await loginAs(app, db, PH.logist);
  assert.equal((await call(phil, 'POST', '/log/drivers', { name: 'Никто', phone: '+79990000099' })).statusCode, 403);
  const d = await call(logist, 'POST', '/log/drivers', { name: 'Водитель Иван', phone: PH.driver });
  assert.equal(d.statusCode, 201, d.body);
  await call(logist, 'POST', '/log/drivers', { name: 'Водитель Пётр', phone: PH.driver2 });
  driver = await loginAs(app, db, PH.driver);
  // Код сброса пароля водителю выдаёт логист.
  assert.equal((await call(logist, 'POST', `/users/${d.json().id}/reset-code`)).statusCode, 200);

  const v1 = await call(logist, 'POST', '/log/vehicles', { plate: 'а123вс 77', model: 'Газель Next', driverId: d.json().id });
  assert.equal(v1.statusCode, 201, v1.body);
  await call(logist, 'POST', '/log/vehicles', { plate: 'В456ОР 50', model: 'Валдай', kind: 'hired' });
  const list = (await call(logist, 'GET', '/log/vehicles')).json();
  assert.equal(list[0].plate, 'А123ВС 77');
  assert.equal(list[0].driverName, 'Водитель Иван');

  assert.equal((await call(logist, 'PUT', '/log/settings', { rateTrip: 1500, rateKm: 20, whAddress: 'Склад', whCoords: '55.75, 37.45' })).statusCode, 200);
  assert.deepEqual((await call(logist, 'GET', '/log/settings')).json().depot, DEPOT);
  assert.equal((await call(phil, 'GET', '/log/settings')).statusCode, 403);
});

let trips: { id: number; vehicle: { plate: string }; stops: { id: number; requestId: number }[] }[];

test('день: заявки ждут доставки; распределение по двум машинам; адрес без координат ищется', async () => {
  const b = (await call(logist, 'GET', `/log/board?day=${DAY}`)).json();
  assert.deepEqual(b.pending.map((p: { requestId: number }) => p.requestId).sort(), [...req].sort());
  assert.equal(b.pending[0].object.lift, 'грузовой');
  const vehicles = (await call(logist, 'GET', '/log/vehicles')).json().map((v: { id: number }) => v.id);
  const plan = await call(logist, 'POST', '/log/plan', { day: DAY, requestIds: req, vehicleIds: vehicles });
  assert.equal(plan.statusCode, 200, plan.body);
  assert.deepEqual(plan.json().noGeo, []);
  assert.ok(geocoded.some((a) => /Тверская/.test(a)));
  // Повторно запланировать ту же заявку нельзя.
  assert.equal((await call(logist, 'POST', '/log/plan', { day: DAY, requestIds: [req[0]], vehicleIds: [vehicles[0]] })).statusCode, 409);

  const after = (await call(logist, 'GET', `/log/board?day=${DAY}`)).json();
  assert.equal(after.pending.length, 0);
  trips = after.trips;
  assert.equal(trips.length, 2);
  assert.equal(trips.reduce((a, t) => a + t.stops.length, 0), 5);
  for (const t of after.trips) {
    assert.ok(t.kmPlan > 0);
    assert.match(t.routeUrl, /^https:\/\/yandex\.ru\/maps\/\?rtext=55\.750000,37\.450000~/);
  }
  // Кладовщик ведёт логистику наравне с логистом.
  const pb = (await call(picker, 'GET', `/log/board?day=${DAY}`)).json();
  assert.equal(pb.trips.length, 2);
  assert.equal((await call(picker, 'POST', '/log/plan', { day: DAY, requestIds: req, vehicleIds: vehicles })).statusCode, 409);
  assert.equal((await call(picker, 'GET', '/log/dashboard')).statusCode, 200);
});

test('водитель: свои рейсы, погрузка, выезд, фото доставки уходят в переписку, оплата за рейс и км', async () => {
  const my = (await call(driver, 'GET', '/log/my')).json();
  assert.equal(my.trips.length, 1);
  const t = my.trips[0];
  assert.equal(t.vehicle.plate, 'А123ВС 77');
  // Чужой рейс водитель не видит и не трогает.
  const other = trips.find((x) => x.id !== t.id)!;
  assert.equal((await call(driver, 'POST', `/log/trips/${other.id}/start`)).statusCode, 404);
  // Заявки водитель через общий список не видит.
  assert.equal((await call(driver, 'GET', '/requests')).statusCode, 403);

  assert.equal((await call(picker, 'POST', `/log/trips/${t.id}/loaded`)).statusCode, 200);
  assert.equal((await call(driver, 'POST', `/log/stops/${t.stops[0].id}/arrived`)).statusCode, 409); // ещё не выехал
  assert.equal((await call(driver, 'POST', `/log/trips/${t.id}/start`)).statusCode, 200);
  const notes = (await call(ann, 'GET', '/notifications')).json();
  assert.ok(notes.some((n: { text: string }) => /машина выехала к вам, Газель Next А123ВС 77/.test(n.text)), JSON.stringify(notes));

  const s0 = t.stops[0];
  assert.equal((await call(driver, 'POST', `/log/stops/${s0.id}/arrived`)).statusCode, 200);
  // Без фото «доставлено» не закрыть, без принявшего тоже.
  assert.equal((await call(driver, 'POST', `/log/stops/${s0.id}/done`, { result: 'done', receiver: 'Артур' })).json().error, 'photo_required');
  const up = await app.inject({ method: 'POST', url: `/requests/${s0.requestId}/attachments?name=photo.jpg`, payload: Buffer.from('jpeg'),
    headers: { authorization: `Bearer ${driver}`, 'content-type': 'application/octet-stream', 'x-file-type': 'image/jpeg' } });
  assert.equal(up.statusCode, 201, up.body);
  // На чужую заявку водитель загрузить не может.
  const foreign = other.stops[0]!.requestId;
  assert.equal((await app.inject({ method: 'POST', url: `/requests/${foreign}/attachments?name=x.jpg`, payload: Buffer.from('x'),
    headers: { authorization: `Bearer ${driver}`, 'content-type': 'application/octet-stream', 'x-file-type': 'image/jpeg' } })).statusCode, 404);
  assert.equal((await call(driver, 'POST', `/log/stops/${s0.id}/done`, { result: 'done' })).json().error, 'receiver_required');
  const done = await call(driver, 'POST', `/log/stops/${s0.id}/done`, { result: 'done', receiver: 'Артур', attachmentIds: [up.json().id], note: 'Подняли на 5 этаж' });
  assert.equal(done.statusCode, 200, done.body);
  const chat = (await call(ann, 'GET', `/requests/${s0.requestId}/messages`)).json();
  assert.match(chat[0].text, /Доставлено, принял\(а\): Артур/);
  assert.equal(chat[0].attachment.kind, 'photo');

  // Остальные точки: одна не доставлена (нужна причина), остальные доставлены.
  for (const s of t.stops.slice(1)) {
    if (s === t.stops[1]) {
      assert.equal((await call(driver, 'POST', `/log/stops/${s.id}/done`, { result: 'failed' })).json().error, 'reason_required');
      assert.equal((await call(driver, 'POST', `/log/stops/${s.id}/done`, { result: 'failed', reason: 'нет пропуска' })).statusCode, 200);
      continue;
    }
    const a = await app.inject({ method: 'POST', url: `/requests/${s.requestId}/attachments?name=v.mp4`, payload: Buffer.from('mp4'),
      headers: { authorization: `Bearer ${driver}`, 'content-type': 'application/octet-stream', 'x-file-type': 'video/mp4' } });
    assert.equal((await call(driver, 'POST', `/log/stops/${s.id}/done`, { result: 'done', receiver: 'Охрана', attachmentIds: [a.json().id] })).statusCode, 200);
  }
  const fin = await call(driver, 'POST', `/log/trips/${t.id}/finish`, { kmFact: 50 });
  assert.equal(fin.statusCode, 200, fin.body);
  const f = (await call(logist, 'GET', `/log/finance?from=${DAY}&to=${DAY}`)).json();
  const ivan = f.drivers.find((d: { name: string }) => d.name === 'Водитель Иван');
  assert.equal(ivan.pay, 1500 + 20 * 50);
  assert.equal(ivan.km, 50);

  // Недоставленная заявка снова ждёт доставки.
  const b = (await call(logist, 'GET', `/log/board?day=${DAY}`)).json();
  assert.deepEqual(b.pending.map((p: { requestId: number }) => p.requestId), [t.stops[1].requestId]);
});

test('наёмная машина: оплата перевозчику суммой; архив с фото; панель; выгрузка в таблицу', async () => {
  const t = trips.find((x) => x.vehicle.plate === 'В456ОР 50')!;
  assert.equal((await call(logist, 'PATCH', `/log/trips/${t.id}`, { extDriver: 'Яндекс Доставка', extPhone: '+79000000000', extCost: 3200 })).statusCode, 200);
  assert.equal((await call(logist, 'POST', `/log/trips/${t.id}/start`)).statusCode, 200);
  for (const s of t.stops) assert.equal((await call(logist, 'POST', `/log/stops/${s.id}/done`, { result: 'partial', reason: 'повреждение', receiver: 'Прораб' })).statusCode, 200);
  assert.equal((await call(logist, 'POST', `/log/trips/${t.id}/finish`, {})).statusCode, 200);
  const f = (await call(logist, 'GET', `/log/finance?from=${DAY}&to=${DAY}`)).json();
  assert.equal(f.totals.hired, 3200);
  assert.equal(f.totals.pay, 2500);

  const arch = (await call(logist, 'GET', `/log/archive?from=${DAY}&to=${DAY}`)).json();
  assert.equal(arch.rows.length, 5);
  assert.ok(arch.rows.some((r: { files: unknown[] }) => r.files.length === 1));
  // Логист открывает фото доставки.
  const file = arch.rows.find((r: { files: { id: number }[] }) => r.files.length)!.files[0].id;
  assert.equal((await call(logist, 'GET', `/attachments/${file}`)).statusCode, 200);
  assert.equal((await call(logist, 'GET', `/log/archive?from=${DAY}&to=${DAY}&q=профит`)).json().rows.length, 5);

  const dash = (await call(logist, 'GET', '/log/dashboard')).json();
  assert.equal(dash.month.failed, 1);
  assert.equal(dash.month.partial, trips.find((x) => x.vehicle.plate === 'В456ОР 50')!.stops.length);
  assert.ok(dash.problems.length >= 2);
  assert.equal(dash.today.pending, 3); // недоставленная и две частичные ждут довоза

  const csv = await call(logist, 'GET', `/log/export.csv?kind=salary&from=${DAY}&to=${DAY}`);
  assert.equal(csv.statusCode, 200);
  assert.match(csv.body, /Водитель Иван;;1;\d;50;2500/);
  assert.match(csv.headers['content-type'] as string, /text\/csv/);
});

test('долги заказчиков из отгрузок МойСклад: лесенка, риск, менеджер видит только своих', async () => {
  const since = new Date('2026-06-01T00:00:00Z');
  await db.tx((q) => syncDemands(q, [
    { id: 'd1', name: '00101', moment: '2026-11-30 12:00:00.000', sum: 409949_00, payedSum: 66044_00, agent: { meta: { href: '.../counterparty/cp-1' } } },
    { id: 'd2', name: '00102', moment: '2026-12-12 12:00:00.000', sum: 10000_00, payedSum: 10000_00, agent: { meta: { href: '.../counterparty/cp-1' } } },
    { id: 'd3', name: '00103', moment: '2026-12-12 12:00:00.000', sum: 8800_00, payedSum: 0, agent: { meta: { href: '.../counterparty/cp-2' } } },
    { id: 'd4', name: '00104', moment: '2026-12-13 12:00:00.000', sum: 500_00, applicable: false, agent: { meta: { href: '.../counterparty/cp-2' } } },
  ], new Map([['cp-2', 'Плаза']]), since));
  const d = (await call(admin, 'GET', '/debts')).json();
  assert.equal(d.total, 343905 + 8800);
  assert.equal(d.rows[0].name, 'Профит Рум');
  assert.equal(d.rows[0].risk, 'red');
  assert.equal(d.rows[0].days, 15);
  assert.equal(d.rows[1].name, 'Плаза');
  assert.equal(d.rows[1].risk, 'yellow');
  // Филипп ведёт только «Профит Рум».
  assert.deepEqual((await call(phil, 'GET', '/debts')).json().rows.map((r: { name: string }) => r.name), ['Профит Рум']);
  assert.equal((await call(phil, 'GET', '/debts/cp-2')).statusCode, 404);
  assert.equal((await call(admin, 'GET', '/debts/cp-1')).json().length, 2);
  assert.equal((await call(logist, 'GET', '/debts')).statusCode, 403);
  assert.equal((await call(ann, 'GET', '/debts')).statusCode, 403);
});

test('админ меняет роль сотрудника: логист становится кладовщиком', async () => {
  const id = (await db.query<{ id: number }>(`SELECT id FROM users WHERE phone = $1`, [PH.logist])).rows[0]!.id;
  const me = (await db.query<{ id: number }>(`SELECT id FROM users WHERE phone = $1`, [PH.admin])).rows[0]!.id;
  assert.equal((await call(logist, 'PATCH', `/staff/${id}`, { role: 'picker' })).statusCode, 403);
  assert.equal((await call(admin, 'PATCH', `/staff/${me}`, { role: 'picker' })).json().error, 'own_role');
  assert.equal((await call(admin, 'PATCH', '/staff/1', { role: 'picker' })).json().error, 'has_clients'); // у Филиппа есть клиент
  assert.equal((await call(admin, 'PATCH', `/staff/${id}`, { role: 'picker' })).statusCode, 200);
  assert.equal((await call(logist, 'GET', '/me')).statusCode, 401); // старый вход закрыт
  const again = await loginAs(app, db, PH.logist);
  assert.equal((await call(again, 'GET', '/me')).json().role, 'picker');
  assert.equal((await call(again, 'GET', `/log/board?day=${DAY}`)).statusCode, 200);
});
