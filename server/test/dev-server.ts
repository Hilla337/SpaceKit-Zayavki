/**
 * Сервер для пробы интерфейса без PostgreSQL и без МойСклад: база в памяти (PGlite), тестовые данные,
 * поддельный МойСклад (заказы и отгрузки только печатаются). У всех тестовых людей пароль 123456.
 *   npm run dev:memory     → http://localhost:8080
 * Телефоны: менеджер Филипп +79990000001, Татьяна +79990000002, сборщик +79990000008, админ +79990000009,
 * заказчик «Профит Рум» +79991110001, логист +79990000020, водитель +79990000021. Новый номер — кнопка «Регистрация».
 */
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import type { MsGateway, MsPrint } from '../src/moysklad.js';
import { createTestDb } from './db-helper.js';
import { FakePurchases } from './fake-purchases.js';

const db = await createTestDb();
let n = 2400;
const ms: MsGateway = {
  async getCounterparty(id) { return { id, name: `Контрагент ${id.slice(0, 8)}` }; },
  async searchCounterparties(q) { return [{ id: '00000000-0000-4000-8000-000000000001', name: `ООО «${q}»` }, { id: '00000000-0000-4000-8000-000000000002', name: `ИП ${q}` }]; },
  async ensureProject(p) { console.log('[МойСклад] проект', p.name); return `proj-${p.key}`; },
  async createOrder(o) { console.log('[МойСклад] заказ', o.key, o.positions.length, 'поз.'); return { id: `ord-${o.key}`, name: `0${++n}` }; },
  async createDemand(d) { console.log('[МойСклад] отгрузка', d.key, d.positions.length, 'поз.'); return { id: `dem-${d.key}`, name: `0${++n}` }; },
};
// Адрес → точка без внешнего сервиса: детерминированно вокруг Москвы.
const geocode = async (a: string) => { let h = 0; for (const ch of a) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return { lat: 55.6 + (h % 300) / 1000, lon: 37.4 + ((h >> 9) % 400) / 1000 }; };
// Печатные формы: вместо МойСклад простой PDF.
const pdfText = (t: string) => Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj
4 0 obj<</Length ${t.length + 35}>>stream
BT /F 24 Tf 60 760 Td (${t}) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`);
const msPrint: MsPrint = {
  forms: async (d) => (d === 'invoiceout' ? ['Накладная без печати и подписи', 'Счет на оплату'] : d === 'demand' ? ['Расходная накладная', 'ТОРГ-12', 'УПД', 'Сборочный лист'] : ['Заказ (с лого, без печати и подписи)', 'Курьерам', 'Сборщикам']).map((name, i) => ({ id: `${d}${i}`, name, meta: {} })),
  invoices: async () => ({ orderSum: 33800, invoices: [{ id: 'dev-inv', name: '01131', sum: 40560 }] }),
  pdf: async (d, id) => pdfText(`${d} ${id}`.replace(/[^\x20-\x7e]/g, '')),
};
const app = buildApp({ db, pepper: 'dev', trustProxy: 0, ms, msPrint, msPurchases: new FakePurchases(), logger: false, geocode });

await db.query(`UPDATE users SET phone = '+79990000001' WHERE name = 'Филипп Инилеев'`);
await db.query(`UPDATE users SET phone = '+79990000002' WHERE name = 'Татьяна Чех'`);
await db.query(`INSERT INTO users (phone, name, role, status) VALUES ('+79990000008', 'Сборщик Иван', 'picker', 'approved'), ('+79990000009', 'Илья', 'admin', 'approved')`);
await db.query(`INSERT INTO catalog (ms_id, store, store_code, name, price) VALUES
  ('p1', 'Петрович', '155351', 'Краска моющаяся Marshall Export 7 база BW белая 9 л', 4297),
  ('p2', 'Петрович', '100101', 'Штукатурка гипсовая Ротбанд 30 кг', 620),
  ('p3', '', NULL, 'Профиль ПП 60×27, 3 м', 245),
  ('p4', '', NULL, 'Грунтовка глубокого проникновения 10 л', 980),
  ('p5', '', NULL, 'Гипсокартон влагостойкий 12,5 мм 2500×1200', 690),
  ('p6', '', NULL, 'Коллектор STOUT 3/4″ на 3 выхода 1/2″', 1640),
  ('p7', '', NULL, 'Коллектор STOUT 3/4″ на 4 выхода 1/2″', 1980),
  ('p8', '', NULL, 'Коллектор Valtec 1″ на 4 выхода с расходомерами', 8450),
  ('p9', '', NULL, 'Автоматический выключатель ABB SH201 B10 1P 6кА', 540),
  ('p10', '', NULL, 'Автоматический выключатель ABB SH201 C16 1P 6кА', 560),
  ('p11', '', NULL, 'Выключатель автоматический IEK ВА47-29 С25 1P', 210)`);
const c = (await db.query<{ id: number }>(`INSERT INTO companies (name, status, manager_id, ms_counterparty_id) VALUES ('Профит Рум', 'approved', 1, '00000000-0000-4000-8000-0000000000aa') RETURNING id`)).rows[0]!.id;
await db.query(`INSERT INTO users (phone, name, role, status, company_id) VALUES ('+79991110001', 'Эрнест', 'customer', 'approved', $1)`, [c]);
await db.query(`INSERT INTO companies (name, status) VALUES ('Новый клиент без менеджера', 'pending')`);

// Логистика: логист, водители, машины, склад, заявки на сборке с адресами, отгрузки МойСклад для долгов.
await db.query(`INSERT INTO users (phone, name, role, status) VALUES ('+79990000020', 'Логист Олег', 'logist', 'approved'), ('+79990000021', 'Водитель Иван', 'driver', 'approved'), ('+79990000022', 'Водитель Пётр', 'driver', 'approved')`);
await db.query(`INSERT INTO vehicles (plate, model, driver_id) SELECT 'А123ВС 77', 'Газель Next', id FROM users WHERE phone = '+79990000021'`);
await db.query(`INSERT INTO vehicles (plate, model, driver_id) SELECT 'М456ОР 50', 'Валдай', id FROM users WHERE phone = '+79990000022'`);
await db.query(`INSERT INTO vehicles (plate, model, kind) VALUES ('Е789КХ 199', 'Наёмная Газель', 'hired')`);
await db.query(`INSERT INTO app_settings (key, value) VALUES ('log.rate_trip', '1500'), ('log.rate_km', '20'), ('log.wh_address', 'Москва, Складская 1'), ('log.wh_lat', '55.70'), ('log.wh_lon', '37.45')`);
const cust = (await db.query<{ id: number }>(`SELECT id FROM users WHERE phone = '+79991110001'`)).rows[0]!.id;
const streets = ['Профсоюзная', 'Ленинградский проспект', 'Варшавское шоссе', 'Мичуринский проспект', 'Алтуфьевское шоссе', 'Новорязанская'];
for (let i = 0; i < streets.length; i++) {
  const o = (await db.query<{ id: number }>(`INSERT INTO objects (company_id, jk, street, house, floor, apt, lift, resp_name, resp_phone, parking, pass) VALUES ($1, $2, $3, $4, '7', $5, 'грузовой', 'Артур', '+7 968 996-03-33', 'есть', $6) RETURNING id`,
    [c, i % 2 ? 'Символ' : null, streets[i], String(10 + i), String(40 + i), i % 3 ? 'нужен' : 'не нужен'])).rows[0]!.id;
  const r = (await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by, status, object_id, want_date, want_window, created_at)
    VALUES ($1, $2, 'assembly', $3, (now() + interval '3 hours')::date + $4::int, $5, now() - interval '2 days') RETURNING id`, [c, cust, o, i % 3, i % 2 ? '9:00–12:00' : 'в течение дня'])).rows[0]!.id;
  // Для сводки: заявка прошла путь «новая → в работе → на подтверждении → на сборке», менеджер ответил через 10–40 минут.
  await db.query(`UPDATE request_status_log SET to_status = 'assembly', from_status = 'confirm', at = now() - interval '1 day' WHERE request_id = $1`, [r]);
  await db.query(`INSERT INTO request_status_log (request_id, from_status, to_status, at) VALUES ($1, NULL, 'new', now() - interval '2 days'), ($1, 'new', 'work', now() - interval '2 days' + $2::int * interval '1 minute'), ($1, 'work', 'confirm', now() - interval '36 hours')`, [r, 10 + i * 6]);
  await db.query(`INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price) SELECT $1, name, 3, 'шт', 'found', id, price FROM catalog WHERE ms_id = $2`, [r, `p${(i % 8) + 1}`]);
}
// Сводка: зависшая новая заявка у Филиппа и «спящий» клиент (последний заказ 45 дней назад).
const stuckR = (await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by) VALUES ($1, $2) RETURNING id`, [c, cust])).rows[0]!.id;
await db.query(`INSERT INTO request_items (request_id, name, qty, unit) VALUES ($1, 'Плиточный клей Ceresit CM 11, 25 кг', 20, 'меш')`, [stuckR]);
await db.query(`UPDATE request_status_log SET at = now() - interval '5 hours' WHERE request_id = $1`, [stuckR]);
const sleepC = (await db.query<{ id: number }>(`INSERT INTO companies (name, status, manager_id) VALUES ('Ремонт Плюс', 'approved', 1) RETURNING id`)).rows[0]!.id;
const sleepU = (await db.query<{ id: number }>(`INSERT INTO users (phone, name, role, status, company_id) VALUES ('+79991110005', 'Сергей', 'customer', 'approved', $1) RETURNING id`, [sleepC])).rows[0]!.id;
const oldR = (await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by, status, created_at, no_delivery) VALUES ($1, $2, 'shipped', now() - interval '45 days', true) RETURNING id`, [sleepC, sleepU])).rows[0]!.id;
await db.query(`INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price) SELECT $1, name, 40, 'шт', 'found', id, price FROM catalog WHERE ms_id = 'p5'`, [oldR]);

// Претензии: отгруженная заявка Эрнеста, по ней можно сообщить о проблеме.
const shippedR = (await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by, status, object_id, no_delivery) VALUES ($1, $2, 'shipped', (SELECT max(id) FROM objects), true) RETURNING id`, [c, cust])).rows[0]!.id;
await db.query(`INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price, shipped) SELECT $1, name, 40, 'лист', 'found', id, price, true FROM catalog WHERE ms_id = 'p5'`, [shippedR]);
await db.query(`INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price, shipped) SELECT $1, name, 10, 'меш', 'found', id, price, true FROM catalog WHERE ms_id = 'p2'`, [shippedR]);

await db.query(`UPDATE requests SET ms_order_id = 'dev-order', ms_order_name = '02401' WHERE id = $1`, [shippedR]);
await db.query(`INSERT INTO shipments (request_id, number, ms_shipment_id) VALUES ($1, '01980', 'dev-demand')`, [shippedR]);

await db.query(`INSERT INTO ms_demands (ms_id, name, moment, counterparty_id, counterparty_name, sum, payed) VALUES
  ('d1', '00101', now() - interval '16 days', '00000000-0000-4000-8000-0000000000aa', 'Профит Рум', 409949, 66044),
  ('d2', '00102', now() - interval '3 days', '00000000-0000-4000-8000-0000000000bb', 'Плаза', 8800, 0),
  ('d3', '00103', now() - interval '20 days', '00000000-0000-4000-8000-0000000000cc', 'Сити Строй', 12000, 12000)`);

for (const [phone, login] of [['+79990000009', 'admin'], ['+79990000008', 'sklad'], ['+79990000020', 'logist'], ['+79990000021', 'ivan'], ['+79990000022', 'petr'], ['+79991110001', 'ernest'], ['+79991110005', 'sergey']])
  await db.query('UPDATE users SET login = $2 WHERE phone = $1', [phone, login]);
await db.query('UPDATE users SET password_hash = $1 WHERE phone IS NOT NULL', [await hashPassword('123456')]);

// Закупка: заявка на сборке с заказом в МойСклад, история поставщиков. Включается у админа в настройках.
const buyR = (await db.query<{ id: number }>(`INSERT INTO requests (company_id, created_by, status, ms_order_id, ms_order_name) VALUES ($1, $2, 'assembly', 'buy-order', '02402') RETURNING id`, [c, cust])).rows[0]!.id;
await db.query(`INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price) SELECT $1, name, 10, 'шт', 'found', id, price FROM catalog WHERE ms_id IN ('p1', 'p2', 'p5', 'p6')`, [buyR]);
await db.query(`UPDATE catalog SET stock = CASE ms_id WHEN 'p5' THEN 100 WHEN 'p2' THEN 4 ELSE 0 END`);
await db.query(`INSERT INTO ms_supply_prices (supply_id, product_id, supplier_id, supplier_name, price, moment) VALUES
  ('s1', 'p1', 'sup-pet', 'Петрович', 3652.45, now() - interval '9 days'), ('s2', 'p1', 'sup-baza', 'СтройБаза', 3900, now() - interval '30 days'), ('s3', 'p2', 'sup-baza', 'СтройБаза', 410, now() - interval '3 days'), ('s4', 'p5', 'sup-pet', 'Петрович', 300, now() - interval '3 days')`);
await db.query(`INSERT INTO app_settings (key, value) VALUES ('purchase.synced_at', now()::text)`);
console.log('Закупка: заявка №' + buyR);

const port = Number(process.env.PORT ?? 8080);
await app.listen({ port, host: '0.0.0.0' });
console.log(`Интерфейс: http://localhost:${port}  (база в памяти, всё пропадёт после остановки). Пароль у всех: 123456`);
