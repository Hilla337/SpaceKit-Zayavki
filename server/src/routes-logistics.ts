import type { FastifyInstance, FastifyReply } from 'fastify';
import { isLogistics } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import { normalizePhone } from './auth.js';
import type { Queryable } from './db.js';
import { createStaff, CREDENTIALS, parseId } from './routes-companies.js';
import { distribute, orderStops, parseCoords, tourKm, yandexRouteUrl, type Pt } from './routing.js';
import { addHistory, customersOfCompany, notifyUsers, staffOfCompany } from './services.js';

/**
 * Логистика: рейсы, точки, водители, машины, подтверждение доставки, зарплата водителей, архив, долги, панель.
 * Логист и админ управляют всем; кладовщик (picker) видит рейсы дня и отмечает погрузку; водитель — только свои рейсы.
 */

type TripStatus = 'plan' | 'route' | 'done' | 'cancelled';
type StopStatus = 'wait' | 'arrived' | 'done' | 'partial' | 'failed';
export const FAIL_REASONS = ['нет приёмщика', 'нет пропуска', 'не проехать', 'отказ клиента', 'не тот товар', 'повреждение', 'нет товара', 'другое'];

interface StopRow {
  stop_id: number | null;
  trip_id: number | null;
  seq: number | null;
  stop_status: StopStatus | null;
  reason: string | null;
  receiver: string | null;
  stop_note: string | null;
  media: number | null;
  arrived_at: Date | null;
  done_at: Date | null;
  request_id: number;
  request_status: string;
  company_id: number;
  company_name: string;
  manager_name: string | null;
  object_id: number | null;
  jk: string | null;
  street: string | null;
  house: string | null;
  entrance: string | null;
  floor: string | null;
  apt: string | null;
  height_limit: string | null;
  lift: string | null;
  resp_name: string | null;
  resp_phone: string | null;
  district: string | null;
  parking: string | null;
  pass: string | null;
  extra_info: string | null;
  lat: number | null;
  lon: number | null;
  items: number;
  unshipped: number;
  created_at: Date;
  want_date: string | null;
  want_window: string | null;
  pass_name: string | null;
  pass_plate: string | null;
}

const STOP_SELECT = `
  SELECT s.id AS stop_id, s.trip_id, s.seq, s.status AS stop_status, s.reason, s.receiver, s.note AS stop_note, s.media, s.arrived_at, s.done_at,
         r.id AS request_id, r.status::text AS request_status, r.company_id, c.name AS company_name, m.name AS manager_name, r.created_at, to_char(r.want_date, 'YYYY-MM-DD') AS want_date, r.want_window, r.pass_name, r.pass_plate,
         o.id AS object_id, o.jk, o.street, o.house, o.entrance, o.floor, o.apt, o.height_limit, o.lift, o.resp_name, o.resp_phone, o.district,
         o.parking, o.pass, o.extra_info, o.lat, o.lon,
         (SELECT count(*)::int FROM request_items i WHERE i.request_id = r.id) AS items,
         (SELECT count(*)::int FROM request_items i WHERE i.request_id = r.id AND NOT i.shipped) AS unshipped
  FROM requests r
  JOIN companies c ON c.id = r.company_id
  LEFT JOIN users m ON m.id = c.manager_id
  LEFT JOIN objects o ON o.id = r.object_id`;

export function addressOf(o: { jk?: string | null; street?: string | null; house?: string | null; entrance?: string | null; floor?: string | null; apt?: string | null }): string {
  return [o.jk ? `ЖК ${o.jk}` : '', [o.street, o.house].filter(Boolean).join(', '), o.entrance ? `подъезд ${o.entrance}` : '', o.floor ? `этаж ${o.floor}` : '', o.apt ? `кв. ${o.apt}` : '']
    .filter(Boolean)
    .join(', ');
}

function card(r: StopRow) {
  return {
    requestId: r.request_id,
    requestStatus: r.request_status,
    companyId: r.company_id,
    companyName: r.company_name,
    managerName: r.manager_name,
    createdAt: r.created_at,
    wantDate: r.want_date,
    wantWindow: r.want_window,
    items: Number(r.items),
    unshipped: Number(r.unshipped),
    address: addressOf(r),
    object: r.object_id
      ? {
          id: r.object_id, jk: r.jk, street: r.street, house: r.house, entrance: r.entrance, floor: r.floor, apt: r.apt, height: r.height_limit,
          lift: r.lift, resp: r.resp_name, respPhone: r.resp_phone, district: r.district, parking: r.parking, pass: r.pass, passName: r.pass_name, passPlate: r.pass_plate, info: r.extra_info,
          lat: r.lat, lon: r.lon,
        }
      : null,
  };
}
const stopView = (r: StopRow) => ({
  id: r.stop_id,
  seq: r.seq,
  status: r.stop_status,
  reason: r.reason,
  receiver: r.receiver,
  note: r.stop_note,
  media: r.media ?? 0,
  arrivedAt: r.arrived_at,
  doneAt: r.done_at,
  ...card(r),
});

interface TripRow {
  id: number;
  day: string;
  status: TripStatus;
  vehicle_id: number | null;
  plate: string | null;
  model: string | null;
  vkind: string | null;
  driver_id: number | null;
  driver_name: string | null;
  driver_phone: string | null;
  ext_driver: string | null;
  ext_phone: string | null;
  ext_plate: string | null;
  km_plan: string | null;
  km_fact: string | null;
  pay: string | null;
  ext_cost: string | null;
  note: string | null;
  loaded_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
}
const TRIP_SELECT = `
  SELECT t.id, to_char(t.day, 'YYYY-MM-DD') AS day, t.status, t.vehicle_id, v.plate, v.model, v.kind AS vkind, t.driver_id, d.name AS driver_name, d.phone AS driver_phone,
         t.ext_driver, t.ext_phone, t.ext_plate, t.km_plan, t.km_fact, t.pay, t.ext_cost, t.note, t.loaded_at, t.started_at, t.finished_at
  FROM trips t LEFT JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN users d ON d.id = t.driver_id`;

const num = (v: string | null) => (v === null ? null : Number(v));
const isHired = (t: TripRow) => !t.driver_id || t.vkind === 'hired';

export function registerLogisticsRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;
  const clock = deps.clock ?? (() => new Date());
  // Сегодня по Москве.
  const today = () => new Date(clock().getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  const dayOk = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : today());

  const forbid = (reply: FastifyReply) => reply.code(403).send({ error: 'forbidden' });
  const canLoad = (u: AuthedUser) => isLogistics(u) || (u.role === 'picker' && u.status === 'approved');
  const isDriver = (u: AuthedUser) => u.role === 'driver' && u.status === 'approved';

  async function settings(q: Queryable = db) {
    const r = await q.query<{ key: string; value: string }>(`SELECT key, value FROM app_settings WHERE key LIKE 'log.%'`);
    const m = new Map(r.rows.map((x) => [x.key, x.value]));
    const n = (k: string) => (m.has(k) ? Number(m.get(k)) : null);
    const lat = n('log.wh_lat');
    const lon = n('log.wh_lon');
    return {
      rateTrip: n('log.rate_trip') ?? 0,
      rateKm: n('log.rate_km') ?? 0,
      whAddress: m.get('log.wh_address') ?? '',
      depot: lat !== null && lon !== null ? ({ lat, lon } as Pt) : null,
    };
  }
  const setSetting = (q: Queryable, key: string, value: string) =>
    q.query('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, value]);

  async function stopsOf(q: Queryable, tripIds: number[]): Promise<StopRow[]> {
    if (tripIds.length === 0) return [];
    return (await q.query<StopRow>(`${STOP_SELECT} JOIN trip_stops s ON s.request_id = r.id WHERE s.trip_id = ANY($1::bigint[]) ORDER BY s.trip_id, s.seq, s.id`, [tripIds])).rows;
  }

  async function tripsView(q: Queryable, where: string, params: unknown[]) {
    const trips = (await q.query<TripRow>(`${TRIP_SELECT} WHERE ${where} ORDER BY t.day, t.id`, params)).rows;
    const stops = await stopsOf(q, trips.map((t) => t.id));
    const { depot } = await settings(q);
    return trips.map((t) => {
      const own = stops.filter((s) => s.trip_id === t.id);
      const pts = own.filter((s) => s.lat !== null && s.lon !== null).map((s) => ({ lat: s.lat!, lon: s.lon! }));
      return {
        id: t.id,
        day: t.day,
        status: t.status,
        vehicle: t.vehicle_id ? { id: t.vehicle_id, plate: t.plate, model: t.model, kind: t.vkind } : null,
        driver: t.driver_id ? { id: t.driver_id, name: t.driver_name, phone: t.driver_phone } : null,
        ext: t.ext_driver || t.ext_phone || t.ext_plate ? { driver: t.ext_driver, phone: t.ext_phone, plate: t.ext_plate } : null,
        hired: isHired(t),
        kmPlan: num(t.km_plan),
        kmFact: num(t.km_fact),
        pay: num(t.pay),
        extCost: num(t.ext_cost),
        note: t.note,
        loadedAt: t.loaded_at,
        startedAt: t.started_at,
        finishedAt: t.finished_at,
        routeUrl: yandexRouteUrl(depot, pts),
        stops: own.map(stopView),
      };
    });
  }

  async function loadTrip(q: Queryable, id: number, lock = false) {
    return (await q.query<TripRow & { created_by: number | null }>(`${TRIP_SELECT} WHERE t.id = $1 ${lock ? 'FOR UPDATE OF t' : ''}`, [id])).rows[0];
  }

  /** Координаты объекта: уже есть — берём; нет — ищем по адресу (сначала в Москве, потом шире). */
  async function ensureGeo(q: Queryable, objectId: number): Promise<Pt | null> {
    const o = (await q.query<{ lat: number | null; lon: number | null; street: string | null; house: string | null; district: string | null }>(
      'SELECT lat, lon, street, house, district FROM objects WHERE id = $1', [objectId])).rows[0];
    if (!o) return null;
    if (o.lat !== null && o.lon !== null) return { lat: o.lat, lon: o.lon };
    if (!deps.geocode || !o.street) return null;
    const base = [o.street, o.house].filter(Boolean).join(', ');
    for (const variant of [`Москва, ${base}`, o.district ? `${o.district}, ${base}` : '', base].filter(Boolean)) {
      const p = await deps.geocode(variant);
      if (p) {
        await q.query(`UPDATE objects SET lat = $2, lon = $3, geo_source = 'адрес' WHERE id = $1`, [objectId, p.lat, p.lon]);
        return p;
      }
    }
    return null;
  }

  async function reorder(q: Queryable, tripId: number): Promise<void> {
    const { depot } = await settings(q);
    const rows = (await q.query<{ id: number; lat: number | null; lon: number | null; status: StopStatus }>(
      `SELECT s.id, o.lat, o.lon, s.status FROM trip_stops s JOIN requests r ON r.id = s.request_id LEFT JOIN objects o ON o.id = r.object_id WHERE s.trip_id = $1 ORDER BY s.seq, s.id`,
      [tripId])).rows;
    // Пройденные точки остаются впереди как есть, переставляем только оставшиеся.
    const passed = rows.filter((r) => r.status !== 'wait');
    const rest = orderStops(depot, rows.filter((r) => r.status === 'wait').map((r) => ({ key: r.id, pt: r.lat !== null && r.lon !== null ? { lat: r.lat, lon: r.lon } : null })));
    const order = [...passed.map((r) => r.id), ...rest.map((s) => s.key)];
    for (let i = 0; i < order.length; i++) await q.query('UPDATE trip_stops SET seq = $2 WHERE id = $1', [order[i], i + 1]);
    await updateKm(q, tripId);
  }
  async function updateKm(q: Queryable, tripId: number): Promise<void> {
    const { depot } = await settings(q);
    const pts = (await q.query<{ lat: number | null; lon: number | null }>(
      `SELECT o.lat, o.lon FROM trip_stops s JOIN requests r ON r.id = s.request_id LEFT JOIN objects o ON o.id = r.object_id WHERE s.trip_id = $1 ORDER BY s.seq, s.id`, [tripId])).rows
      .filter((p) => p.lat !== null && p.lon !== null).map((p) => ({ lat: p.lat!, lon: p.lon! }));
    await q.query('UPDATE trips SET km_plan = $2 WHERE id = $1', [tripId, pts.length ? tourKm(depot, pts) : null]);
  }

  /** Заявка уже стоит в живом рейсе или доставлена. */
  const busyRequest = async (q: Queryable, requestId: number) =>
    !!(await q.query(`SELECT 1 FROM trip_stops s JOIN trips t ON t.id = s.trip_id WHERE s.request_id = $1 AND t.status <> 'cancelled' AND s.status IN ('wait', 'arrived', 'done')`, [requestId])).rows[0];

  // ---------- настройки: ставки водителей и склад ----------
  app.get('/log/settings', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const s = await settings();
    return { rateTrip: s.rateTrip, rateKm: s.rateKm, whAddress: s.whAddress, depot: s.depot, reasons: FAIL_REASONS };
  });
  app.put<{ Body: { rateTrip?: number; rateKm?: number; whAddress?: string; whCoords?: string } }>(
    '/log/settings',
    { preHandler: app.authenticate, schema: { body: { type: 'object', additionalProperties: false, properties: {
      rateTrip: { type: 'number', minimum: 0, maximum: 1e6 }, rateKm: { type: 'number', minimum: 0, maximum: 1e5 },
      whAddress: { type: 'string', maxLength: 300 }, whCoords: { type: 'string', maxLength: 500 } } } } },
    async (req, reply) => {
      if (!isLogistics(req.user!)) return forbid(reply);
      const b = req.body;
      if (b.rateTrip !== undefined) await setSetting(db, 'log.rate_trip', String(b.rateTrip));
      if (b.rateKm !== undefined) await setSetting(db, 'log.rate_km', String(b.rateKm));
      if (b.whAddress !== undefined) await setSetting(db, 'log.wh_address', b.whAddress.trim());
      // Координаты склада: из ссылки/цифр или по адресу.
      const p = b.whCoords?.trim() ? parseCoords(b.whCoords) : b.whAddress?.trim() && deps.geocode ? await deps.geocode(b.whAddress.trim()) : undefined;
      if (b.whCoords?.trim() && !p) return reply.code(422).send({ error: 'bad_coords' });
      if (p) { await setSetting(db, 'log.wh_lat', String(p.lat)); await setSetting(db, 'log.wh_lon', String(p.lon)); }
      if (b.whAddress?.trim() && !b.whCoords?.trim() && !p) return { ok: true, geo: false };
      return { ok: true, geo: true };
    },
  );

  // ---------- машины и водители ----------
  app.get('/log/vehicles', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canLoad(req.user!)) return forbid(reply);
    const r = await db.query<{ id: number; plate: string; model: string | null; kind: string; capacity_kg: number | null; driver_id: number | null; driver_name: string | null; active: boolean }>(
      'SELECT v.id, v.plate, v.model, v.kind, v.capacity_kg, v.driver_id, d.name AS driver_name, v.active FROM vehicles v LEFT JOIN users d ON d.id = v.driver_id ORDER BY v.active DESC, v.plate');
    return r.rows.map((v) => ({ id: v.id, plate: v.plate, model: v.model, kind: v.kind, capacityKg: v.capacity_kg, driverId: v.driver_id, driverName: v.driver_name, active: v.active }));
  });
  const vehicleSchema = { type: 'object', additionalProperties: false, properties: {
    plate: { type: 'string', minLength: 1, maxLength: 20 }, model: { type: 'string', maxLength: 80 }, kind: { type: 'string', enum: ['own', 'hired'] },
    capacityKg: { type: ['integer', 'null'], minimum: 0, maximum: 100000 }, driverId: { type: ['integer', 'null'], minimum: 1 }, active: { type: 'boolean' } } } as const;
  type VehicleBody = { plate?: string; model?: string; kind?: 'own' | 'hired'; capacityKg?: number | null; driverId?: number | null; active?: boolean };
  const plateNorm = (p: string) => p.toUpperCase().replace(/\s+/g, ' ').trim();
  const driverExists = async (id: number | null | undefined) => id === null || id === undefined || !!(await db.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'driver'`, [id])).rows[0];
  app.post<{ Body: VehicleBody }>('/log/vehicles', { preHandler: app.authenticate, schema: { body: { ...vehicleSchema, required: ['plate'] } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const b = req.body;
    if (!(await driverExists(b.driverId))) return reply.code(422).send({ error: 'bad_driver' });
    const r = await db.query<{ id: number }>('INSERT INTO vehicles (plate, model, kind, capacity_kg, driver_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [plateNorm(b.plate!), b.model?.trim() || null, b.kind ?? 'own', b.capacityKg ?? null, b.driverId ?? null]);
    return reply.code(201).send({ id: r.rows[0]!.id });
  });
  app.patch<{ Params: { id: string }; Body: VehicleBody }>('/log/vehicles/:id', { preHandler: app.authenticate, schema: { body: vehicleSchema } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const b = req.body;
    if (!id) return reply.code(404).send({ error: 'not_found' });
    if (!(await driverExists(b.driverId))) return reply.code(422).send({ error: 'bad_driver' });
    const sets: string[] = [];
    const vals: unknown[] = [id];
    const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (b.plate !== undefined) set('plate', plateNorm(b.plate));
    if (b.model !== undefined) set('model', b.model.trim() || null);
    if (b.kind !== undefined) set('kind', b.kind);
    if (b.capacityKg !== undefined) set('capacity_kg', b.capacityKg);
    if (b.driverId !== undefined) set('driver_id', b.driverId);
    if (b.active !== undefined) set('active', b.active);
    if (!sets.length) return { ok: true };
    const r = await db.query(`UPDATE vehicles SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, vals);
    return r.rows[0] ? { ok: true } : reply.code(404).send({ error: 'not_found' });
  });

  app.get('/log/drivers', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canLoad(req.user!)) return forbid(reply);
    const r = await db.query<{ id: number; name: string; login: string | null; phone: string | null; status: string; has_password: boolean }>(
      `SELECT id, name, login, phone, status, password_hash IS NOT NULL AS has_password FROM users WHERE role = 'driver' ORDER BY status, name`);
    return r.rows.map((d) => ({ id: d.id, name: d.name, login: d.login, phone: d.phone, active: d.status === 'approved', hasPassword: d.has_password }));
  });
  // Водителя добавляет логист или админ; пароль водитель задаёт по коду сброса (код выдаёт логист).
  // Водителя добавляет логист: телефон обязателен (заказчику нужно, кому звонить), логин и пароль логист передаёт водителю.
  app.post<{ Body: { name: string; phone: string; login?: string; password?: string } }>('/log/drivers', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['name', 'phone'], additionalProperties: false,
    properties: { name: { type: 'string', minLength: 1, maxLength: 120 }, ...CREDENTIALS } } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    if (!normalizePhone(req.body.phone)) return reply.code(400).send({ error: 'bad_phone' });
    const out = await createStaff(db, { ...req.body, role: 'driver' });
    return 'error' in out ? reply.code(out.code).send({ error: out.error }) : reply.code(201).send(out);
  });
  app.patch<{ Params: { id: string }; Body: { active?: boolean; name?: string } }>('/log/drivers/:id', { preHandler: app.authenticate, schema: { body: { type: 'object', additionalProperties: false,
    properties: { active: { type: 'boolean' }, name: { type: 'string', minLength: 1, maxLength: 120 } } } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const r = await db.query(`UPDATE users SET status = CASE WHEN $2::boolean IS NULL THEN status WHEN $2 THEN 'approved'::account_status ELSE 'blocked'::account_status END,
      name = coalesce($3, name) WHERE id = $1 AND role = 'driver' RETURNING id`, [id, req.body.active ?? null, req.body.name?.trim() ?? null]);
    if (!r.rows[0]) return reply.code(404).send({ error: 'not_found' });
    if (req.body.active === false) await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    return { ok: true };
  });

  // ---------- день: что везти и рейсы ----------
  app.get<{ Querystring: { day?: string } }>('/log/board', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!canLoad(u)) return forbid(reply);
    const day = dayOk(req.query.day);
    const trips = await tripsView(db, `t.day = $1 AND t.status <> 'cancelled'`, [day]);
    // Ждут доставки: собираются или отгружены, доставка нужна, и нет живой или выполненной точки.
    const pending = isLogistics(u)
      ? (await db.query<StopRow>(`${STOP_SELECT} LEFT JOIN trip_stops s ON false
          WHERE r.status IN ('assembly', 'partial', 'shipped') AND NOT r.no_delivery
            AND NOT EXISTS (SELECT 1 FROM trip_stops x JOIN trips t ON t.id = x.trip_id WHERE x.request_id = r.id AND t.status <> 'cancelled' AND x.status IN ('wait', 'arrived', 'done'))
          ORDER BY r.want_date NULLS LAST, r.updated_at`)).rows.map(card)
      : [];
    const s = await settings();
    return { day, depot: s.depot, whAddress: s.whAddress, trips, pending };
  });

  // Умное распределение: выбранные заявки по выбранным машинам (секторами от склада, поровну), порядок объезда в каждой.
  app.post<{ Body: { day: string; requestIds: number[]; vehicleIds: number[] } }>('/log/plan', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['day', 'requestIds', 'vehicleIds'], additionalProperties: false,
    properties: { day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, requestIds: { type: 'array', minItems: 1, maxItems: 300, items: { type: 'integer', minimum: 1 } },
      vehicleIds: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'integer', minimum: 1 } } } } } }, async (req, reply) => {
    const u = req.user!;
    if (!isLogistics(u)) return forbid(reply);
    const { day } = req.body;
    const requestIds = [...new Set(req.body.requestIds)];
    const vehicleIds = [...new Set(req.body.vehicleIds)];
    const vehicles = (await db.query<{ id: number; driver_id: number | null }>('SELECT id, driver_id FROM vehicles WHERE id = ANY($1::bigint[]) AND active', [vehicleIds])).rows;
    if (vehicles.length !== vehicleIds.length) return reply.code(422).send({ error: 'bad_vehicle' });
    const reqs = (await db.query<{ id: number; object_id: number | null }>(
      `SELECT id, object_id FROM requests WHERE id = ANY($1::bigint[]) AND status IN ('assembly', 'partial', 'shipped')`, [requestIds])).rows;
    if (reqs.length !== requestIds.length) return reply.code(422).send({ error: 'bad_request_ids' });
    for (const r of reqs) if (await busyRequest(db, r.id)) return reply.code(409).send({ error: 'already_planned', requestId: r.id });
    // Координаты ищем до транзакции: внешний сервис отвечает не мгновенно.
    const pts = new Map<number, Pt | null>();
    for (const r of reqs) pts.set(r.id, r.object_id ? await ensureGeo(db, r.object_id) : null);
    const { depot } = await settings();
    const groups = distribute(depot, reqs.map((r) => ({ key: r.id, pt: pts.get(r.id) ?? null })), vehicles.length);
    const ids = await db.tx(async (q) => {
      const out: number[] = [];
      for (let i = 0; i < vehicles.length; i++) {
        const g = groups[i] ?? [];
        if (!g.length) continue;
        const v = vehicles[i]!;
        // Если у машины уже есть рейс на этот день в плане — добавляем туда.
        let tripId = (await q.query<{ id: number }>(`SELECT id FROM trips WHERE day = $1 AND vehicle_id = $2 AND status = 'plan' ORDER BY id LIMIT 1`, [day, v.id])).rows[0]?.id;
        if (!tripId) tripId = (await q.query<{ id: number }>('INSERT INTO trips (day, vehicle_id, driver_id, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [day, v.id, v.driver_id, u.id])).rows[0]!.id;
        const start = Number((await q.query<{ n: number }>('SELECT coalesce(max(seq), 0) AS n FROM trip_stops WHERE trip_id = $1', [tripId])).rows[0]!.n);
        for (let k = 0; k < g.length; k++) await q.query('INSERT INTO trip_stops (trip_id, request_id, seq) VALUES ($1, $2, $3)', [tripId, g[k]!.key, start + k + 1]);
        await reorder(q, tripId);
        out.push(tripId);
        if (v.driver_id) await notifyUsers(q, [v.driver_id], null, `Рейс на ${day.slice(8, 10)}.${day.slice(5, 7)}: точек добавлено ${g.length}. Откройте «Мои рейсы»`);
      }
      return out;
    });
    return { tripIds: ids, noGeo: reqs.filter((r) => !pts.get(r.id)).map((r) => r.id) };
  });

  type TripBody = { day?: string; vehicleId?: number | null; driverId?: number | null; extDriver?: string | null; extPhone?: string | null; extPlate?: string | null; extCost?: number | null; note?: string | null; kmFact?: number | null };
  const tripSchema = { type: 'object', additionalProperties: false, properties: {
    day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, vehicleId: { type: ['integer', 'null'], minimum: 1 }, driverId: { type: ['integer', 'null'], minimum: 1 },
    extDriver: { type: ['string', 'null'], maxLength: 120 }, extPhone: { type: ['string', 'null'], maxLength: 40 }, extPlate: { type: ['string', 'null'], maxLength: 20 },
    extCost: { type: ['number', 'null'], minimum: 0, maximum: 1e7 }, note: { type: ['string', 'null'], maxLength: 1000 }, kmFact: { type: ['number', 'null'], minimum: 0, maximum: 5000 } } } as const;
  async function applyTrip(q: Queryable, id: number, b: TripBody): Promise<string | null> {
    if (b.vehicleId && !(await q.query('SELECT 1 FROM vehicles WHERE id = $1', [b.vehicleId])).rows[0]) return 'bad_vehicle';
    if (b.driverId && !(await q.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'driver'`, [b.driverId])).rows[0]) return 'bad_driver';
    const cols: [keyof TripBody, string][] = [['day', 'day'], ['vehicleId', 'vehicle_id'], ['driverId', 'driver_id'], ['extDriver', 'ext_driver'], ['extPhone', 'ext_phone'],
      ['extPlate', 'ext_plate'], ['extCost', 'ext_cost'], ['note', 'note'], ['kmFact', 'km_fact']];
    const sets: string[] = [];
    const vals: unknown[] = [id];
    for (const [k, col] of cols) {
      if (b[k] === undefined) continue;
      const v = typeof b[k] === 'string' ? ((b[k] as string).trim() || null) : b[k];
      vals.push(k === 'extPlate' && typeof v === 'string' ? plateNorm(v) : v);
      sets.push(`${col} = $${vals.length}`);
    }
    if (sets.length) await q.query(`UPDATE trips SET ${sets.join(', ')} WHERE id = $1`, vals);
    // Водитель по умолчанию — закреплённый за машиной.
    if (b.vehicleId && b.driverId === undefined) await q.query('UPDATE trips SET driver_id = coalesce(driver_id, (SELECT driver_id FROM vehicles WHERE id = $2)) WHERE id = $1', [id, b.vehicleId]);
    return null;
  }
  app.post<{ Body: TripBody }>('/log/trips', { preHandler: app.authenticate, schema: { body: tripSchema } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = await db.tx(async (q) => {
      const t = (await q.query<{ id: number }>('INSERT INTO trips (day, created_by) VALUES ($1, $2) RETURNING id', [dayOk(req.body.day), req.user!.id])).rows[0]!.id;
      const err = await applyTrip(q, t, req.body);
      if (err) throw Object.assign(new Error(err), { code422: err });
      return t;
    }).catch((e: Error & { code422?: string }) => (e.code422 ? e.code422 : Promise.reject(e)));
    if (typeof id === 'string') return reply.code(422).send({ error: id });
    return reply.code(201).send({ id });
  });
  app.patch<{ Params: { id: string }; Body: TripBody }>('/log/trips/:id', { preHandler: app.authenticate, schema: { body: tripSchema } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || t.status === 'cancelled') return reply.code(404).send({ error: 'not_found' });
    const err = await applyTrip(db, t.id, req.body);
    if (err) return reply.code(422).send({ error: err });
    // Логист поправил км или оплату у завершённого рейса — пересчитываем зарплату.
    if (t.status === 'done') await computePay(db, t.id, false);
    return { ok: true };
  });
  // Удалить рейс: в плане — целиком; в пути — отмена, недоставленные заявки снова ждут доставки.
  app.delete<{ Params: { id: string } }>('/log/trips/:id', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || t.status === 'cancelled') return reply.code(404).send({ error: 'not_found' });
    if (t.status === 'done') return reply.code(409).send({ error: 'trip_done' });
    await db.tx(async (q) => {
      if (t.status === 'plan') await q.query('DELETE FROM trips WHERE id = $1', [t.id]);
      else {
        await q.query(`DELETE FROM trip_stops WHERE trip_id = $1 AND status IN ('wait', 'arrived')`, [t.id]);
        await q.query(`UPDATE trips SET status = 'cancelled' WHERE id = $1`, [t.id]);
      }
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string }; Body: { requestId: number } }>('/log/trips/:id/stops', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['requestId'], additionalProperties: false,
    properties: { requestId: { type: 'integer', minimum: 1 } } } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || t.status === 'cancelled' || t.status === 'done') return reply.code(404).send({ error: 'not_found' });
    const r = (await db.query<{ id: number; object_id: number | null }>(`SELECT id, object_id FROM requests WHERE id = $1 AND status IN ('assembly', 'partial', 'shipped')`, [req.body.requestId])).rows[0];
    if (!r) return reply.code(422).send({ error: 'bad_request_ids' });
    if (await busyRequest(db, r.id)) return reply.code(409).send({ error: 'already_planned', requestId: r.id });
    if (r.object_id) await ensureGeo(db, r.object_id);
    await db.tx(async (q) => {
      const n = Number((await q.query<{ n: number }>('SELECT coalesce(max(seq), 0) AS n FROM trip_stops WHERE trip_id = $1', [t.id])).rows[0]!.n);
      await q.query('INSERT INTO trip_stops (trip_id, request_id, seq) VALUES ($1, $2, $3)', [t.id, r.id, n + 1]);
      await updateKm(q, t.id);
    });
    return reply.code(201).send({ ok: true });
  });
  app.delete<{ Params: { id: string } }>('/log/stops/:id', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const s = (await db.query<{ trip_id: number }>(`SELECT trip_id FROM trip_stops WHERE id = $1 AND status IN ('wait', 'arrived')`, [id])).rows[0];
    if (!s) return reply.code(404).send({ error: 'not_found' });
    await db.tx(async (q) => {
      await q.query('DELETE FROM trip_stops WHERE id = $1', [id]);
      await updateKm(q, s.trip_id);
    });
    return { ok: true };
  });
  // Сдвинуть точку вверх/вниз (логист знает, что этот прораб принимает только утром).
  app.post<{ Params: { id: string }; Body: { dir: number } }>('/log/stops/:id/move', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['dir'], additionalProperties: false,
    properties: { dir: { type: 'integer', enum: [-1, 1] } } } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const s = (await db.query<{ trip_id: number }>('SELECT trip_id FROM trip_stops WHERE id = $1', [id])).rows[0];
    if (!s) return reply.code(404).send({ error: 'not_found' });
    await db.tx(async (q) => {
      const ids = (await q.query<{ id: number }>('SELECT id FROM trip_stops WHERE trip_id = $1 ORDER BY seq, id', [s.trip_id])).rows.map((x) => x.id);
      const i = ids.indexOf(id!);
      const j = i + req.body.dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
      for (let k = 0; k < ids.length; k++) await q.query('UPDATE trip_stops SET seq = $2 WHERE id = $1', [ids[k], k + 1]);
      await updateKm(q, s.trip_id);
    });
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/log/trips/:id/optimize', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || t.status === 'cancelled' || t.status === 'done') return reply.code(404).send({ error: 'not_found' });
    const objs = (await db.query<{ object_id: number }>('SELECT r.object_id FROM trip_stops s JOIN requests r ON r.id = s.request_id WHERE s.trip_id = $1 AND r.object_id IS NOT NULL', [t.id])).rows;
    for (const o of objs) await ensureGeo(db, o.object_id);
    await db.tx((q) => reorder(q, t.id));
    return { ok: true };
  });

  // Координаты объекта вручную: ссылка Яндекс/Google Карт, «55.75, 37.62» или уточнённый адрес.
  app.put<{ Params: { id: string }; Body: { text: string } }>('/log/objects/:id/geo', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['text'], additionalProperties: false,
    properties: { text: { type: 'string', minLength: 1, maxLength: 1000 } } } } }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const id = parseId(req.params.id);
    if (!id || !(await db.query('SELECT 1 FROM objects WHERE id = $1', [id])).rows[0]) return reply.code(404).send({ error: 'not_found' });
    const p = parseCoords(req.body.text) ?? (deps.geocode ? await deps.geocode(req.body.text) : null);
    if (!p) return reply.code(422).send({ error: 'bad_coords' });
    await db.query(`UPDATE objects SET lat = $2, lon = $3, geo_source = 'логист' WHERE id = $1`, [id, p.lat, p.lon]);
    const trips = (await db.query<{ trip_id: number }>(`SELECT DISTINCT s.trip_id FROM trip_stops s JOIN requests r ON r.id = s.request_id JOIN trips t ON t.id = s.trip_id
      WHERE r.object_id = $1 AND t.status IN ('plan', 'route')`, [id])).rows;
    for (const t of trips) await updateKm(db, t.trip_id);
    return { ok: true, lat: p.lat, lon: p.lon };
  });

  // Доставка не нужна (самовывоз) или снова нужна.
  app.put<{ Params: { id: string }; Body: { noDelivery: boolean } }>('/log/requests/:id/delivery', { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['noDelivery'], additionalProperties: false,
    properties: { noDelivery: { type: 'boolean' } } } } }, async (req, reply) => {
    const u = req.user!;
    if (!isLogistics(u)) return forbid(reply);
    const id = parseId(req.params.id);
    const r = await db.query('UPDATE requests SET no_delivery = $2 WHERE id = $1 RETURNING id', [id, req.body.noDelivery]);
    if (!r.rows[0]) return reply.code(404).send({ error: 'not_found' });
    await addHistory(db, id!, u.id, `${u.name}: ${req.body.noDelivery ? 'доставка не нужна (самовывоз)' : 'доставка нужна'}`);
    return { ok: true };
  });

  // ---------- погрузка (кладовщик) ----------
  app.post<{ Params: { id: string } }>('/log/trips/:id/loaded', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!canLoad(u)) return forbid(reply);
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || t.status === 'cancelled' || t.status === 'done') return reply.code(404).send({ error: 'not_found' });
    await db.query('UPDATE trips SET loaded_at = coalesce(loaded_at, now()), loaded_by = coalesce(loaded_by, $2) WHERE id = $1', [t.id, u.id]);
    if (t.driver_id) await notifyUsers(db, [t.driver_id], null, `Рейс №${t.id} погружен, можно выезжать`);
    return { ok: true };
  });

  // ---------- водитель ----------
  const canDrive = (u: AuthedUser, t: TripRow) => isLogistics(u) || (isDriver(u) && t.driver_id === u.id);

  app.get('/log/my', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!isDriver(u)) return forbid(reply);
    // Рейсы с вчерашнего дня: незавершённые и сегодняшние завершённые.
    const from = new Date(new Date(`${today()}T00:00:00Z`).getTime() - 86400_000).toISOString().slice(0, 10);
    const trips = await tripsView(db, `t.driver_id = $1 AND t.status <> 'cancelled' AND (t.day >= $2 OR t.status IN ('plan', 'route'))`, [u.id, from]);
    const s = await settings();
    return { today: today(), trips, reasons: FAIL_REASONS, depot: s.depot, rateTrip: s.rateTrip, rateKm: s.rateKm };
  });

  app.post<{ Params: { id: string } }>('/log/trips/:id/start', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || !canDrive(u, t)) return reply.code(404).send({ error: 'not_found' });
    if (t.status !== 'plan') return reply.code(409).send({ error: 'bad_trip_status' });
    const stops = await stopsOf(db, [t.id]);
    if (!stops.length) return reply.code(409).send({ error: 'empty_trip' });
    await db.tx(async (q) => {
      await q.query(`UPDATE trips SET status = 'route', started_at = now() WHERE id = $1`, [t.id]);
      const who = t.driver_name ?? t.ext_driver ?? 'водитель';
      const car = [t.model, t.plate ?? t.ext_plate].filter(Boolean).join(' ');
      for (const s of stops) {
        await addHistory(q, s.request_id, u.id, `Доставка: ${who} выехал(а)${car ? ` (${car})` : ''}, рейс №${t.id}, точка ${s.seq}`);
        await notifyUsers(q, await customersOfCompany(q, s.company_id), s.request_id, `Заявка №${s.request_id}: машина выехала к вам${car ? `, ${car}` : ''}. Водитель ${who}${t.driver_phone ?? t.ext_phone ? `, ${t.driver_phone ?? t.ext_phone}` : ''}`);
      }
    });
    return { ok: true };
  });

  async function stopForDriver(u: AuthedUser, rawId: string) {
    const id = parseId(rawId);
    const s = id ? (await db.query<{ id: number; trip_id: number; request_id: number; status: StopStatus }>('SELECT id, trip_id, request_id, status FROM trip_stops WHERE id = $1', [id])).rows[0] : undefined;
    const t = s ? await loadTrip(db, s.trip_id) : undefined;
    return s && t && canDrive(u, t) && t.status !== 'cancelled' ? { s, t } : null;
  }
  app.post<{ Params: { id: string } }>('/log/stops/:id/arrived', { preHandler: app.authenticate }, async (req, reply) => {
    const x = await stopForDriver(req.user!, req.params.id);
    if (!x) return reply.code(404).send({ error: 'not_found' });
    if (x.t.status !== 'route') return reply.code(409).send({ error: 'trip_not_started' });
    await db.query(`UPDATE trip_stops SET status = 'arrived', arrived_at = coalesce(arrived_at, now()) WHERE id = $1 AND status = 'wait'`, [x.s.id]);
    return { ok: true };
  });

  // Подтверждение доставки: итог, причина, кто принял, заметка, фото/видео (уже загружены во вложения заявки) и место.
  // Фото уходят сообщением в переписку заявки: заказчик и менеджер сразу видят, что привезли.
  app.post<{ Params: { id: string }; Body: { result: 'done' | 'partial' | 'failed'; reason?: string; receiver?: string; note?: string; attachmentIds?: number[]; lat?: number; lon?: number } }>(
    '/log/stops/:id/done',
    { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['result'], additionalProperties: false, properties: {
      result: { type: 'string', enum: ['done', 'partial', 'failed'] }, reason: { type: 'string', maxLength: 200 }, receiver: { type: 'string', maxLength: 120 },
      note: { type: 'string', maxLength: 1000 }, attachmentIds: { type: 'array', maxItems: 30, items: { type: 'integer', minimum: 1 } },
      lat: { type: 'number', minimum: -90, maximum: 90 }, lon: { type: 'number', minimum: -180, maximum: 180 } } } } },
    async (req, reply) => {
      const u = req.user!;
      const x = await stopForDriver(u, req.params.id);
      if (!x) return reply.code(404).send({ error: 'not_found' });
      if (x.t.status !== 'route') return reply.code(409).send({ error: 'trip_not_started' });
      if (x.s.status !== 'wait' && x.s.status !== 'arrived') return reply.code(409).send({ error: 'stop_closed' });
      const b = req.body;
      const reason = b.reason?.trim() || null;
      if (b.result !== 'done' && !reason) return reply.code(422).send({ error: 'reason_required' });
      if (b.result !== 'failed' && !b.receiver?.trim()) return reply.code(422).send({ error: 'receiver_required' });
      const atts = [...new Set(b.attachmentIds ?? [])];
      if (b.result === 'done' && atts.length === 0) return reply.code(422).send({ error: 'photo_required' });
      const ok = (await db.query<{ id: number }>(
        `SELECT id FROM attachments f WHERE id = ANY($1::bigint[]) AND request_id = $2 AND uploader_id = $3 AND octet_length(data) = size
         AND NOT EXISTS (SELECT 1 FROM messages WHERE attachment_id = f.id)`, [atts, x.s.request_id, u.id])).rows.map((r) => r.id);
      if (ok.length !== atts.length) return reply.code(422).send({ error: 'bad_attachment' });

      const label = b.result === 'done' ? 'Доставлено' : b.result === 'partial' ? 'Доставлено частично' : 'Не доставлено';
      const text = [`${label}${b.receiver?.trim() ? `, принял(а): ${b.receiver.trim()}` : ''}`, reason ? `Причина: ${reason}` : '', b.note?.trim() ? b.note.trim() : '']
        .filter(Boolean).join('\n');
      await db.tx(async (q) => {
        const r = (await q.query<{ company_id: number }>('SELECT company_id FROM requests WHERE id = $1', [x.s.request_id])).rows[0]!;
        const msgIds: number[] = [];
        const items = atts.length ? atts : [null];
        for (let i = 0; i < items.length; i++) {
          const m = await q.query<{ id: number }>('INSERT INTO messages (request_id, author_id, text, attachment_id) VALUES ($1, $2, $3, $4) RETURNING id',
            [x.s.request_id, u.id, i === 0 ? text : null, items[i]]);
          msgIds.push(m.rows[0]!.id);
        }
        for (const mid of msgIds) await q.query('INSERT INTO trip_stop_messages (stop_id, message_id) VALUES ($1, $2)', [x.s.id, mid]);
        await q.query(`UPDATE trip_stops SET status = $2, reason = $3, receiver = $4, note = $5, media = $6, done_at = now(), arrived_at = coalesce(arrived_at, now()), lat = $7, lon = $8 WHERE id = $1`,
          [x.s.id, b.result, reason, b.receiver?.trim() || null, b.note?.trim() || null, atts.length, b.lat ?? null, b.lon ?? null]);
        await addHistory(q, x.s.request_id, u.id, `${label}${b.receiver?.trim() ? `, принял(а) ${b.receiver.trim()}` : ''}${reason ? `. Причина: ${reason}` : ''} (рейс №${x.t.id})`);
        const notice = `Заявка №${x.s.request_id}: ${label.toLowerCase()}${reason ? ` (${reason})` : ''}`;
        await notifyUsers(q, await customersOfCompany(q, r.company_id), x.s.request_id, notice);
        const logists = (await q.query<{ id: number }>(`SELECT id FROM users WHERE role = 'logist' AND status = 'approved'`)).rows.map((z) => z.id);
        await notifyUsers(q, [...(await staffOfCompany(q, r.company_id)), ...(b.result === 'done' ? [] : logists)], x.s.request_id, notice);
      });
      return { ok: true };
    },
  );

  async function computePay(q: Queryable, tripId: number, snapshot: boolean): Promise<void> {
    const t = (await q.query<TripRow & { rate_trip: string | null; rate_km: string | null }>(`${TRIP_SELECT.replace('t.note,', 't.note, t.rate_trip, t.rate_km,')} WHERE t.id = $1`, [tripId])).rows[0];
    if (!t) return;
    if (isHired(t)) {
      await q.query('UPDATE trips SET pay = ext_cost WHERE id = $1', [tripId]);
      return;
    }
    const s = await settings(q);
    const rt = snapshot || t.rate_trip === null ? s.rateTrip : Number(t.rate_trip);
    const rk = snapshot || t.rate_km === null ? s.rateKm : Number(t.rate_km);
    const kmv = num(t.km_fact) ?? num(t.km_plan) ?? 0;
    await q.query('UPDATE trips SET rate_trip = $2, rate_km = $3, pay = $4 WHERE id = $1', [tripId, rt, rk, Math.round((rt + rk * kmv) * 100) / 100]);
  }

  // Завершить рейс: км по одометру (иначе берём расчётные), считаем оплату водителю.
  app.post<{ Params: { id: string }; Body: { kmFact?: number } }>('/log/trips/:id/finish', { preHandler: app.authenticate, schema: { body: { type: 'object', additionalProperties: false,
    properties: { kmFact: { type: 'number', minimum: 0, maximum: 5000 } } } } }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    const t = id ? await loadTrip(db, id) : undefined;
    if (!t || !canDrive(u, t)) return reply.code(404).send({ error: 'not_found' });
    if (t.status !== 'route') return reply.code(409).send({ error: 'bad_trip_status' });
    const open = (await db.query(`SELECT 1 FROM trip_stops WHERE trip_id = $1 AND status IN ('wait', 'arrived')`, [t.id])).rows[0];
    if (open) return reply.code(409).send({ error: 'stops_open' });
    await db.tx(async (q) => {
      await q.query(`UPDATE trips SET status = 'done', finished_at = now(), km_fact = coalesce($2, km_fact) WHERE id = $1`, [t.id, req.body?.kmFact ?? null]);
      await computePay(q, t.id, true);
    });
    return { ok: true };
  });

  // ---------- архив доставок ----------
  const range = (from?: string, to?: string) => {
    const t = today();
    const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : `${t.slice(0, 8)}01`;
    return { from: f, to: to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : t };
  };
  async function archive(from: string, to: string, qtext?: string) {
    const params: unknown[] = [from, to];
    let extra = '';
    if (qtext?.trim()) {
      params.push(`%${qtext.trim().toLowerCase()}%`);
      extra = ` AND (lower(c.name) LIKE $3 OR lower(coalesce(o.street, '')) LIKE $3 OR r.id::text = trim($3, '%') OR EXISTS (SELECT 1 FROM shipments sh WHERE sh.request_id = r.id AND sh.number LIKE $3))`;
    }
    const rows = (await db.query<StopRow & { day: string; driver: string | null; plate: string | null; shipments: string | null }>(
      `${STOP_SELECT.replace('FROM requests r', `, to_char(t.day, 'YYYY-MM-DD') AS day, coalesce(d.name, t.ext_driver) AS driver, coalesce(v.plate, t.ext_plate) AS plate,
         (SELECT string_agg(sh.number, ', ' ORDER BY sh.id) FROM shipments sh WHERE sh.request_id = r.id) AS shipments FROM requests r`)}
       JOIN trip_stops s ON s.request_id = r.id JOIN trips t ON t.id = s.trip_id LEFT JOIN users d ON d.id = t.driver_id LEFT JOIN vehicles v ON v.id = t.vehicle_id
       WHERE s.status IN ('done', 'partial', 'failed') AND t.day BETWEEN $1 AND $2${extra}
       ORDER BY t.day DESC, s.done_at DESC LIMIT 1000`, params)).rows;
    const stopIds = rows.map((r) => r.stop_id!);
    const media = stopIds.length
      ? (await db.query<{ stop_id: number; id: number; kind: string; name: string }>(
          `SELECT sm.stop_id, f.id, f.kind, f.name FROM trip_stop_messages sm JOIN messages m ON m.id = sm.message_id JOIN attachments f ON f.id = m.attachment_id
           WHERE sm.stop_id = ANY($1::bigint[]) ORDER BY f.id`, [stopIds])).rows
      : [];
    return rows.map((r) => ({
      ...stopView(r), day: r.day, driver: r.driver, plate: r.plate, shipments: r.shipments,
      files: media.filter((m) => m.stop_id === r.stop_id).map((m) => ({ id: m.id, kind: m.kind, name: m.name })),
    }));
  }
  app.get<{ Querystring: { from?: string; to?: string; q?: string } }>('/log/archive', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const { from, to } = range(req.query.from, req.query.to);
    return { from, to, rows: await archive(from, to, req.query.q) };
  });

  // ---------- финансы: зарплата водителей и наёмные перевозчики ----------
  async function finance(from: string, to: string) {
    const trips = (await db.query<TripRow & { stops: number; delivered: number }>(
      `${TRIP_SELECT.replace('FROM trips t', `, (SELECT count(*)::int FROM trip_stops s WHERE s.trip_id = t.id) AS stops,
         (SELECT count(*)::int FROM trip_stops s WHERE s.trip_id = t.id AND s.status IN ('done', 'partial')) AS delivered FROM trips t`)}
       WHERE t.status = 'done' AND t.day BETWEEN $1 AND $2 ORDER BY t.day, t.id`, [from, to])).rows;
    const drivers = new Map<string, { driverId: number | null; name: string; hired: boolean; trips: number; stops: number; km: number; pay: number }>();
    for (const t of trips) {
      const hired = isHired(t);
      const key = hired ? `h:${t.ext_driver ?? t.driver_name ?? t.ext_plate ?? t.plate ?? '?'}` : `d:${t.driver_id}`;
      const name = hired ? [t.ext_driver ?? t.driver_name, t.ext_plate ?? t.plate].filter(Boolean).join(', ') || 'наёмный перевозчик' : t.driver_name ?? '—';
      const row = drivers.get(key) ?? { driverId: hired ? null : t.driver_id, name, hired, trips: 0, stops: 0, km: 0, pay: 0 };
      row.trips += 1;
      row.stops += Number(t.delivered);
      row.km += num(t.km_fact) ?? num(t.km_plan) ?? 0;
      row.pay += num(t.pay) ?? 0;
      drivers.set(key, row);
    }
    const list = [...drivers.values()].map((d) => ({ ...d, km: Math.round(d.km * 10) / 10, pay: Math.round(d.pay * 100) / 100 }));
    const pay = list.filter((d) => !d.hired).reduce((a, d) => a + d.pay, 0);
    const hiredCost = list.filter((d) => d.hired).reduce((a, d) => a + d.pay, 0);
    const delivered = list.reduce((a, d) => a + d.stops, 0);
    return {
      from, to, drivers: list,
      trips: trips.map((t) => ({ id: t.id, day: t.day, driver: t.driver_name ?? t.ext_driver, plate: t.plate ?? t.ext_plate, hired: isHired(t), km: num(t.km_fact) ?? num(t.km_plan), pay: num(t.pay), stops: Number(t.stops), delivered: Number(t.delivered) })),
      totals: { trips: trips.length, delivered, km: Math.round(list.reduce((a, d) => a + d.km, 0) * 10) / 10, pay: Math.round(pay * 100) / 100, hired: Math.round(hiredCost * 100) / 100,
        perDelivery: delivered ? Math.round(((pay + hiredCost) / delivered) * 100) / 100 : null },
    };
  }
  app.get<{ Querystring: { from?: string; to?: string } }>('/log/finance', { preHandler: app.authenticate }, async (req, reply) => {
    if (!isLogistics(req.user!)) return forbid(reply);
    const { from, to } = range(req.query.from, req.query.to);
    return finance(from, to);
  });

  // ---------- долги заказчиков по отгрузкам МойСклад ----------
  async function debts(u: AuthedUser) {
    const own = u.role === 'manager';
    const rows = (await db.query<{ cp: string; name: string; manager: string | null; shipped: string; payed: string; debt: string; last: Date; oldest: Date | null; n: number }>(
      `SELECT d.counterparty_id AS cp, coalesce(max(c.name), max(d.counterparty_name), '—') AS name, max(m.name) AS manager,
              sum(d.sum) AS shipped, sum(d.payed) AS payed, sum(greatest(d.sum - d.payed, 0)) AS debt, max(d.moment) AS last,
              min(d.moment) FILTER (WHERE d.sum - d.payed > 0.5) AS oldest, count(*)::int AS n
       FROM ms_demands d LEFT JOIN companies c ON c.ms_counterparty_id = d.counterparty_id LEFT JOIN users m ON m.id = c.manager_id
       WHERE d.counterparty_id IS NOT NULL ${own ? 'AND c.manager_id = $1' : ''}
       GROUP BY d.counterparty_id ORDER BY sum(greatest(d.sum - d.payed, 0)) DESC, max(d.moment) DESC`, own ? [u.id] : [])).rows;
    const now = clock().getTime();
    const list = rows.map((r) => {
      const debt = Math.round(Number(r.debt) * 100) / 100;
      const days = r.oldest && debt > 0.5 ? Math.floor((now - new Date(r.oldest).getTime()) / 86400_000) : null;
      return { counterpartyId: r.cp, name: r.name, manager: r.manager, shipped: Number(r.shipped), payed: Number(r.payed), debt, last: r.last, days, demands: r.n,
        risk: debt <= 0.5 ? 'green' : (days ?? 0) >= 7 ? 'red' : 'yellow' };
    });
    return { total: Math.round(list.reduce((a, r) => a + r.debt, 0) * 100) / 100, red: list.filter((r) => r.risk === 'red').length, rows: list };
  }
  const canDebts = (u: AuthedUser) => u.status === 'approved' && (u.role === 'admin' || u.role === 'manager');
  app.get('/debts', { preHandler: app.authenticate }, async (req, reply) => (canDebts(req.user!) ? debts(req.user!) : forbid(reply)));
  app.get<{ Params: { cp: string } }>('/debts/:cp', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!canDebts(u)) return forbid(reply);
    if (u.role === 'manager' && !(await db.query('SELECT 1 FROM companies WHERE ms_counterparty_id = $1 AND manager_id = $2', [req.params.cp, u.id])).rows[0]) return reply.code(404).send({ error: 'not_found' });
    const r = await db.query<{ name: string; moment: Date; sum: string; payed: string }>('SELECT name, moment, sum, payed FROM ms_demands WHERE counterparty_id = $1 ORDER BY moment DESC LIMIT 500', [req.params.cp]);
    const now = clock().getTime();
    return r.rows.map((d) => {
      const debt = Math.max(0, Number(d.sum) - Number(d.payed));
      return { number: d.name, moment: d.moment, sum: Number(d.sum), payed: Number(d.payed), debt, days: debt > 0.5 ? Math.floor((now - new Date(d.moment).getTime()) / 86400_000) : null };
    });
  });

  // ---------- панель руководителя логистики ----------
  app.get('/log/dashboard', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!isLogistics(u)) return forbid(reply);
    const day = today();
    const week = new Date(new Date(`${day}T00:00:00Z`).getTime() - 6 * 86400_000).toISOString().slice(0, 10);
    const month = `${day.slice(0, 8)}01`;
    const n = async (sql: string, p: unknown[] = []) => Number((await db.query<{ n: number }>(sql, p)).rows[0]?.n ?? 0);
    const todayTrips = (await db.query<{ status: TripStatus; n: number }>(`SELECT status, count(*)::int AS n FROM trips WHERE day = $1 AND status <> 'cancelled' GROUP BY status`, [day])).rows;
    const todayStops = (await db.query<{ status: StopStatus; n: number }>(
      `SELECT s.status, count(*)::int AS n FROM trip_stops s JOIN trips t ON t.id = s.trip_id WHERE t.day = $1 AND t.status <> 'cancelled' GROUP BY s.status`, [day])).rows;
    const pending = await n(`SELECT count(*)::int AS n FROM requests r WHERE r.status IN ('assembly', 'partial', 'shipped') AND NOT r.no_delivery
      AND NOT EXISTS (SELECT 1 FROM trip_stops x JOIN trips t ON t.id = x.trip_id WHERE x.request_id = r.id AND t.status <> 'cancelled' AND x.status IN ('wait', 'arrived', 'done'))`);
    const stale = await n(`SELECT count(*)::int AS n FROM trips WHERE status IN ('plan', 'route') AND day < $1`, [day]);
    const monthStops = (await db.query<{ status: StopStatus; n: number }>(
      `SELECT s.status, count(*)::int AS n FROM trip_stops s JOIN trips t ON t.id = s.trip_id WHERE t.day BETWEEN $1 AND $2 AND s.status IN ('done', 'partial', 'failed') GROUP BY s.status`, [month, day])).rows;
    const by = (l: { status: string; n: number }[], s: string) => l.find((x) => x.status === s)?.n ?? 0;
    const closed = by(monthStops, 'done') + by(monthStops, 'partial') + by(monthStops, 'failed');
    const problems = (await db.query<StopRow & { day: string; driver: string | null }>(
      `${STOP_SELECT.replace('FROM requests r', `, to_char(t.day, 'YYYY-MM-DD') AS day, coalesce(d.name, t.ext_driver) AS driver FROM requests r`)}
       JOIN trip_stops s ON s.request_id = r.id JOIN trips t ON t.id = s.trip_id LEFT JOIN users d ON d.id = t.driver_id
       WHERE t.day BETWEEN $1 AND $2 AND (s.status IN ('partial', 'failed') OR (s.status = 'done' AND s.media = 0)) ORDER BY t.day DESC LIMIT 30`, [week, day])).rows
      .map((r) => ({ ...stopView(r), day: r.day, driver: r.driver }));
    const reasons = (await db.query<{ reason: string; n: number }>(
      `SELECT s.reason, count(*)::int AS n FROM trip_stops s JOIN trips t ON t.id = s.trip_id WHERE t.day BETWEEN $1 AND $2 AND s.status IN ('partial', 'failed') AND s.reason IS NOT NULL GROUP BY s.reason ORDER BY n DESC`, [month, day])).rows;
    const fin = await finance(month, day);
    return {
      day,
      today: { trips: Object.fromEntries(todayTrips.map((x) => [x.status, x.n])), stops: Object.fromEntries(todayStops.map((x) => [x.status, x.n])), pending, stale },
      month: { from: month, delivered: by(monthStops, 'done'), partial: by(monthStops, 'partial'), failed: by(monthStops, 'failed'),
        completePct: closed ? Math.round((by(monthStops, 'done') / closed) * 1000) / 10 : null, reasons, finance: fin.totals },
      problems,
    };
  });

  // ---------- выгрузка в таблицу (CSV для Excel и Google Таблиц) ----------
  app.get<{ Querystring: { kind?: string; from?: string; to?: string } }>('/log/export.csv', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const kind = req.query.kind ?? 'deliveries';
    if (kind === 'debts' ? !canDebts(u) : !isLogistics(u)) return forbid(reply);
    const { from, to } = range(req.query.from, req.query.to);
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 16).replace('T', ' ') : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const money = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
    let head: string[] = [];
    let rows: unknown[][] = [];
    if (kind === 'deliveries') {
      head = ['Дата', 'Заявка', 'Клиент', 'Адрес', 'Накладные', 'Итог', 'Причина', 'Принял', 'Фото/видео', 'Водитель', 'Машина', 'Время'];
      rows = (await archive(from, to)).map((r) => [r.day, r.requestId, r.companyName, r.address, r.shipments, r.status === 'done' ? 'доставлено' : r.status === 'partial' ? 'частично' : 'не доставлено',
        r.reason, r.receiver, r.media, r.driver, r.plate, r.doneAt]);
    } else if (kind === 'salary') {
      const f = await finance(from, to);
      head = ['Водитель / перевозчик', 'Наёмный', 'Рейсов', 'Доставок', 'Км', 'К оплате, ₽'];
      rows = f.drivers.map((d) => [d.name, d.hired ? 'да' : '', d.trips, d.stops, money(d.km), money(d.pay)]);
    } else if (kind === 'trips') {
      const f = await finance(from, to);
      head = ['Рейс', 'Дата', 'Водитель', 'Машина', 'Наёмный', 'Точек', 'Доставлено', 'Км', 'Оплата, ₽'];
      rows = f.trips.map((t) => [t.id, t.day, t.driver, t.plate, t.hired ? 'да' : '', t.stops, t.delivered, money(t.km), money(t.pay)]);
    } else if (kind === 'debts') {
      const d = await debts(u);
      head = ['Контрагент', 'Менеджер', 'Отгружено, ₽', 'Оплачено, ₽', 'Долг, ₽', 'Последняя отгрузка', 'Дней без оплаты', 'Риск'];
      rows = d.rows.map((r) => [r.name, r.manager, money(r.shipped), money(r.payed), money(r.debt), r.last, r.days, r.risk === 'red' ? 'Красный' : r.risk === 'yellow' ? 'Жёлтый' : 'Зелёный']);
    } else return reply.code(400).send({ error: 'bad_kind' });
    const csv = '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${kind}-${from}-${to}.csv`)}`)
      .send(csv);
  });
}
