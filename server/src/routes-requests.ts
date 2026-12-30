import type { FastifyInstance } from 'fastify';
import { canViewRequest } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import type { Queryable } from './db.js';
import { parseId } from './routes-companies.js';
import { addressOf } from './routes-logistics.js';
import { MsError } from './moysklad.js';
import { MsPrecondition, pushOrder } from './ms-orders.js';
import { addHistory, customersOfCompany, notifyCustomers, notifyUsers, staffOfCompany } from './services.js';
import { checkTransition } from './statuses.js';
import type { AccountStatus, CompanyInfo, RequestInfo, RequestStatus } from './types.js';
import { catalogIndex, confident, memoKey, type CatalogIndex, type Suggestion } from './matcher.js';

const UNITS = ['шт', 'м²', 'м', 'уп', 'меш', 'кг', 'л', 'рул', 'лист', 'пар', 'компл'];
const LIFTS = ['грузовой', 'пассажирский', 'нет'];
/** Желаемое время доставки (в списке нет «не выбрано»: сразу первое значение). */
export const WINDOWS = ['в течение дня', '9:00–12:00', '12:00–15:00', '15:00–18:00'];
const DATE_RE = '^\\d{4}-\\d{2}-\\d{2}$';

/** Поля объекта в API совпадают с демо; здесь они сопоставляются со столбцами базы. */
const OBJECT_COLUMNS: Record<string, string> = {
  jk: 'jk',
  street: 'street',
  house: 'house',
  entrance: 'entrance',
  floor: 'floor',
  apt: 'apt',
  height: 'height_limit',
  lift: 'lift',
  resp: 'resp_name',
  respPhone: 'resp_phone',
  district: 'district',
  parking: 'parking',
  pass: 'pass',
  dominfo: 'extra_info',
};
const OBJECT_REQUIRED = ['street', 'house', 'floor', 'apt', 'lift', 'resp', 'respPhone', 'parking', 'pass'];

/** Заказчик видит цены, начиная с «На подтверждении». Для отдельных компаний можно открыть цены раньше. */
const PRICE_STATUSES: RequestStatus[] = ['confirm', 'assembly', 'partial', 'shipped'];

export interface RequestRow {
  id: number;
  company_id: number;
  status: RequestStatus;
  created_by: number;
  object_id: number | null;
  change_comment: string | null;
  ms_order_id: string | null;
  ms_order_name: string | null;
  ms_counterparty_id: string | null;
  vat_invoice: boolean;
  want_date: string | null;
  want_window: string | null;
  pass_name: string | null;
  pass_plate: string | null;
  created_at: Date;
  updated_at: Date;
  company_name: string;
  company_status: AccountStatus;
  manager_id: number | null;
  show_prices_early: boolean;
}

interface ItemRow {
  id: number;
  store: string | null;
  url: string | null;
  store_code: string | null;
  name: string;
  qty: string;
  unit: string | null;
  note: string | null;
  match_state: 'none' | 'found' | 'created';
  sku_id: number | null;
  price: string | null;
  picked: boolean;
  shipped: boolean;
  auto_match?: boolean;
  sku_name?: string | null;
}

export const companyInfo = (r: RequestRow): CompanyInfo => ({ id: r.company_id, status: r.company_status, managerId: r.manager_id });
export const requestInfo = (r: RequestRow): RequestInfo => ({ id: r.id, companyId: r.company_id, status: r.status });

function canSeePrices(actor: AuthedUser, r: RequestRow): boolean {
  return actor.role !== 'customer' || r.show_prices_early || PRICE_STATUSES.includes(r.status);
}

/** Записи истории для заказчика: без НДС, внутренних статусов МойСклад и номеров рейсов. */
export function customerHistory(rows: { text: string; created_at: Date }[]): { text: string; created_at: Date }[] {
  return rows
    .filter((h) => !/НДС|^Статус заказа в МойСклад|позиции не совпали|^Закупка:/.test(h.text))
    .map((h) => ({
      created_at: h.created_at,
      text: h.text.replace(/^В МойСклад оформлена отгрузка/, 'Оформлена отгрузка').replace('Заказ отменён в МойСклад, заявка отменена', 'Заявка отменена')
        .replace(/, рейс №\d+, точка \d+$/, '').replace(/ \(рейс №\d+\)$/, ''),
    }));
}

function presentItem(i: ItemRow, staff: boolean, prices: boolean, suggest?: Suggestion[]) {
  const qty = Number(i.qty);
  const price = i.price === null ? null : Number(i.price);
  // skuName — подобранный товар из каталога: его видят все сотрудники (сборщик ищет на складе именно его),
  // заказчик — вместе с ценами: до отправки на подтверждение подбор черновой, менеджер его ещё проверяет.
  const base = { id: i.id, name: i.name, skuName: staff || prices ? i.sku_name ?? null : null, qty, unit: i.unit, note: i.note, url: i.url, store: i.store };
  const priced = prices ? { price, total: price === null ? null : Math.round(price * qty * 100) / 100 } : {};
  const internal = staff
    ? { storeCode: i.store_code, matchState: i.match_state, skuId: i.sku_id, picked: i.picked, shipped: i.shipped, autoMatch: !!i.auto_match, ...(suggest ? { suggest } : {}) }
    : {};
  return { ...base, ...priced, ...internal };
}

export async function loadRequest(q: Queryable, id: number, lock = false): Promise<RequestRow | undefined> {
  const r = await q.query<RequestRow>(
    `SELECT r.id, r.company_id, r.status, r.created_by, r.object_id, r.change_comment, r.ms_order_id, r.ms_order_name, r.vat_invoice, to_char(r.want_date, 'YYYY-MM-DD') AS want_date, r.want_window, r.pass_name, r.pass_plate, r.created_at, r.updated_at,
            c.name AS company_name, c.ms_counterparty_id, c.status AS company_status, c.manager_id, c.show_prices_early
     FROM requests r JOIN companies c ON c.id = r.company_id
     WHERE r.id = $1 ${lock ? 'FOR UPDATE OF r' : ''}`,
    [id],
  );
  return r.rows[0];
}

const STATUS_LABEL: Partial<Record<RequestStatus, string>> = {
  work: 'взял(а) заявку в работу',
  confirm: 'отправил(а) заявку заказчику на подтверждение',
  assembly: 'передал(а) заявку на сборку',
  new: 'вернул(а) заявку менеджеру на изменение',
  cancelled: 'отменил(а) заявку',
};

/** Расшифровка строки заказчика: наш код → код Петровича → прошлый выбор менеджера → явный победитель по названию. */
async function matchItem(
  q: Queryable,
  index: CatalogIndex | null,
  it: { name: string; store?: string; code?: string; skuId?: number },
): Promise<{ skuId: number; price: number; auto: boolean } | null> {
  const one = async (sql: string, params: unknown[], auto: boolean) => {
    const c = (await q.query<{ id: number; price: string }>(sql, params)).rows[0];
    return c ? { skuId: c.id, price: Number(c.price), auto } : null;
  };
  const BY_ID = 'SELECT id, price FROM catalog WHERE id = $1 AND active';
  // Товар, выбранный заказчиком из нашего каталога, подобран сразу.
  if (it.skuId !== undefined) return one(BY_ID, [it.skuId], false);
  if (it.store && it.code) {
    const byCode = await one('SELECT id, price FROM catalog WHERE store = $1 AND store_code = $2 AND active', [it.store, it.code], false);
    if (byCode) return byCode;
  }
  // Память: так эту строку уже сопоставлял менеджер.
  const k = memoKey(it.name);
  if (k) {
    const known = await one('SELECT c.id, c.price FROM match_memory m JOIN catalog c ON c.id = m.sku_id WHERE m.key = $1 AND c.active', [k], true);
    if (known) return known;
  }
  // По названию берём только явного победителя; менеджер видит пометку и проверяет.
  const s = index ? index.suggest(it.name) : [];
  return confident(s) ? one(BY_ID, [s[0]!.skuId], true) : null;
}

/** Сколько товаров отдаём за один поиск; если нашлось больше, интерфейс просит дописать слово. */
const CATALOG_LIMIT = 100;

export function registerRequestRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;

  /** Поиск по каталогу: тот же набор, что в МойСклад (см. CatalogIndex.find). Возвращает id по порядку. */
  async function findCatalog(q: string | undefined): Promise<number[]> {
    const text = (q ?? '').trim().slice(0, 200);
    if (text.replace(/\s/g, '').length < 2) return [];
    return (await catalogIndex(db)).find(text, CATALOG_LIMIT);
  }

  // ---- создание заявки (заказчик) ----
  const objectSchema = {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(Object.keys(OBJECT_COLUMNS).map((k) => [k, { type: 'string', maxLength: 300 }])),
  };

  app.post<{
    Body: {
      object?: Record<string, string>;
      objectId?: number;
      wantDate?: string;
      wantWindow?: string;
      passName?: string;
      passPlate?: string;
      comment?: string;
      hasFiles?: boolean;
      items: { name: string; qty: number; unit?: string; url?: string; store?: string; code?: string; note?: string; skuId?: number }[];
    };
  }>(
    '/requests',
    {
      preHandler: app.authenticate,
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            object: objectSchema,
            objectId: { type: 'integer', minimum: 1 },
            wantDate: { type: 'string', pattern: DATE_RE },
            wantWindow: { type: 'string', enum: WINDOWS },
            passName: { type: 'string', maxLength: 200 },
            passPlate: { type: 'string', maxLength: 40 },
            // Ссылки на корзины и сметы, которые программа не открывает.
            comment: { type: 'string', maxLength: 4000 },
            // Следом придут файлы в переписку: заявку можно отправить и без позиций (рукописный список на фото).
            hasFiles: { type: 'boolean' },
            items: {
              type: 'array',
              maxItems: 200,
              items: {
                type: 'object',
                required: ['name', 'qty'],
                additionalProperties: false,
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 300 },
                  qty: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 },
                  unit: { type: 'string', enum: UNITS },
                  url: { type: 'string', maxLength: 1000 },
                  store: { type: 'string', maxLength: 100 },
                  code: { type: 'string', maxLength: 100 },
                  note: { type: 'string', maxLength: 500 },
                  skuId: { type: 'integer', minimum: 1 },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const u = req.user!;
      if (u.role !== 'customer' || u.status !== 'approved' || u.companyId === null) return reply.code(403).send({ error: 'forbidden' });
      const companyId = u.companyId;
      const { object, objectId, items, wantDate, wantWindow, passName, passPlate, comment, hasFiles } = req.body;
      if (items.length === 0 && !hasFiles && !comment?.trim()) return reply.code(422).send({ error: 'no_items' });

      if (objectId === undefined && !object) return reply.code(400).send({ error: 'object_required' });
      if (object) {
        const missing = OBJECT_REQUIRED.filter((k) => !object[k]?.trim());
        if (missing.length > 0) return reply.code(422).send({ error: 'object_incomplete', fields: missing });
        if (!LIFTS.includes(object.lift ?? '')) return reply.code(422).send({ error: 'bad_lift' });
      }

      // Индекс каталога строим до транзакции: он общий и живёт в памяти.
      const index = items.some((it) => it.skuId === undefined) ? await catalogIndex(db) : null;
      const result = await db.tx(async (q) => {
        let objId = objectId ?? null;
        if (objId !== null) {
          const own = await q.query('SELECT id FROM objects WHERE id = $1 AND company_id = $2', [objId, companyId]);
          if (!own.rows[0]) return { error: 'object_not_found' as const };
        } else if (object) {
          const keys = Object.keys(object).filter((k) => k in OBJECT_COLUMNS);
          const cols = keys.map((k) => OBJECT_COLUMNS[k]!);
          const placeholders = keys.map((_, i) => `$${i + 2}`);
          const ins = await q.query<{ id: number }>(
            `INSERT INTO objects (company_id, ${cols.join(', ')}) VALUES ($1, ${placeholders.join(', ')}) RETURNING id`,
            [companyId, ...keys.map((k) => object[k]!.trim())],
          );
          objId = ins.rows[0]!.id;
        }

        const rq = await q.query<{ id: number }>(
          `INSERT INTO requests (company_id, created_by, object_id, vat_invoice, want_date, want_window, pass_name, pass_plate)
           SELECT $1, $2, $3, vat_invoice, $4, $5, $6, $7 FROM companies WHERE id = $1 RETURNING id`,
          [companyId, u.id, objId, wantDate ?? null, wantDate ? (wantWindow ?? WINDOWS[0]) : null, passName?.trim() || null, passPlate?.trim().toUpperCase() || null],
        );
        const requestId = rq.rows[0]!.id;

        const unclear: string[] = [];
        for (const it of items) {
          const m = await matchItem(q, index, it);
          if (!m) unclear.push(`${it.name.trim()} — ${it.qty} ${it.unit ?? 'шт'}${it.url ? `\n${it.url}` : ''}`);
          await q.query(
            `INSERT INTO request_items (request_id, store, url, store_code, name, qty, unit, note, match_state, sku_id, price, auto_match)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
            [requestId, it.store ?? null, it.url ?? null, it.code ?? null, it.name.trim(), it.qty, it.unit ?? 'шт', it.note ?? null, m ? 'found' : 'none', m?.skuId ?? null, m?.price ?? null, m?.auto ?? false],
          );
        }

        await addHistory(q, requestId, u.id, `${u.name} создал(а) заявку`);
        // Что не расшифровалось — сразу в переписку: там заказчик и менеджер это согласуют.
        const parts = [
          unclear.length ? `Нужно уточнить:\n${unclear.slice(0, 60).map((x, i) => `${i + 1}. ${x}`).join('\n')}${unclear.length > 60 ? `\n…и ещё ${unclear.length - 60}` : ''}` : '',
          comment?.trim() ?? '',
        ].filter(Boolean);
        if (parts.length) await q.query('INSERT INTO messages (request_id, author_id, text) VALUES ($1, $2, $3)', [requestId, u.id, parts.join('\n\n')]);
        await notifyUsers(q, await staffOfCompany(q, companyId), requestId, `Новая заявка №${requestId}`);
        return { id: requestId };
      });

      if ('error' in result) return reply.code(404).send({ error: result.error });
      return reply.code(201).send({ id: result.id });
    },
  );

  // ---- расшифровка списка до отправки: что нашлось в каталоге, а что уйдёт на уточнение ----
  app.post<{ Body: { items: { name: string; store?: string; code?: string }[] } }>(
    '/catalog/recognize',
    {
      preHandler: app.authenticate,
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              maxItems: 200,
              items: {
                type: 'object',
                required: ['name'],
                additionalProperties: false,
                properties: { name: { type: 'string', minLength: 1, maxLength: 300 }, store: { type: 'string', maxLength: 100 }, code: { type: 'string', maxLength: 100 } },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const u = req.user!;
      if (u.role !== 'customer' || u.status !== 'approved') return reply.code(403).send({ error: 'forbidden' });
      const index = await catalogIndex(db);
      const found: boolean[] = [];
      for (const it of req.body.items) found.push((await matchItem(db, index, it)) !== null);
      return { found };
    },
  );

  // ---- объекты своей компании (заказчик выбирает объект из прошлых заявок) ----
  app.get('/objects', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.role !== 'customer' || u.status !== 'approved' || u.companyId === null) return reply.code(403).send({ error: 'forbidden' });
    const r = await db.query<Record<string, string | number | null>>(
      `SELECT id, jk, street, house, entrance, floor, apt, height_limit, lift, resp_name, resp_phone, district, parking, pass, extra_info
       FROM objects WHERE company_id = $1 ORDER BY id DESC LIMIT 50`,
      [u.companyId],
    );
    return r.rows.map((o) => ({
      id: o.id, jk: o.jk, street: o.street, house: o.house, entrance: o.entrance, floor: o.floor, apt: o.apt, height: o.height_limit, lift: o.lift,
      resp: o.resp_name, respPhone: o.resp_phone, district: o.district, parking: o.parking, pass: o.pass, dominfo: o.extra_info,
    }));
  });

  // ---- список заявок: что видно, зависит от роли ----
  app.get<{ Querystring: { status?: string } }>('/requests', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved') return reply.code(403).send({ error: 'forbidden' });

    let scope: string;
    const params: unknown[] = [];
    switch (u.role) {
      case 'customer':
        if (u.companyId === null) return reply.code(403).send({ error: 'forbidden' });
        scope = `r.company_id = $1 AND c.status = 'approved'`;
        params.push(u.companyId);
        break;
      case 'manager':
        scope = `(c.manager_id = $1 OR c.manager_id IS NULL)`;
        params.push(u.id);
        break;
      case 'picker':
        scope = `r.status IN ('assembly', 'partial')`;
        break;
      case 'admin':
        scope = 'true';
        break;
      case 'logist':
        scope = `r.status IN ('assembly', 'partial', 'shipped')`;
        break;
      default:
        return reply.code(403).send({ error: 'forbidden' });
    }
    if (req.query.status) {
      params.push(req.query.status);
      scope += ` AND r.status::text = $${params.length}`;
    }

    // Непрочитанные сообщения считаем тем, кто ведёт переписку: заказчику и менеджеру.
    let unread = '0';
    if (u.role === 'customer' || u.role === 'manager') {
      params.push(u.id);
      const me = `$${params.length}`;
      unread = `(SELECT count(*)::int FROM messages m WHERE m.request_id = r.id AND m.author_id <> ${me} AND m.deleted_at IS NULL
                 AND m.id > COALESCE((SELECT cr.last_read_id FROM chat_reads cr WHERE cr.request_id = r.id AND cr.user_id = ${me}), 0))`;
    }
    const rows = await db.query<{
      id: number;
      status: RequestStatus;
      company_id: number;
      company_name: string;
      manager_id: number | null;
      manager_name: string | null;
      created_at: Date;
      updated_at: Date;
      items_count: number;
      total: string | null;
      show_prices_early: boolean;
      want_date: string | null;
      want_window: string | null;
      unread: number;
      jk: string | null;
      street: string | null;
      house: string | null;
      entrance: string | null;
      floor: string | null;
      apt: string | null;
    }>(
      `SELECT r.id, r.status, r.company_id, c.name AS company_name, c.manager_id, mg.name AS manager_name, c.show_prices_early,
              r.created_at, r.updated_at, to_char(r.want_date, 'YYYY-MM-DD') AS want_date, r.want_window,
              it.n AS items_count, it.total, ${unread} AS unread, o.jk, o.street, o.house, o.entrance, o.floor, o.apt
       FROM requests r
       JOIN companies c ON c.id = r.company_id
       LEFT JOIN users mg ON mg.id = c.manager_id
       LEFT JOIN objects o ON o.id = r.object_id
       LEFT JOIN LATERAL (SELECT count(*)::int AS n, sum(round(i.price * i.qty, 2)) AS total FROM request_items i WHERE i.request_id = r.id) it ON true
       WHERE ${scope}
       ORDER BY r.updated_at DESC, r.id DESC LIMIT 1000`,
      params,
    );
    const money = u.role === 'admin' || u.role === 'manager' || u.role === 'customer';
    return rows.rows.map((r) => ({
      id: r.id,
      status: r.status,
      companyId: r.company_id,
      companyName: r.company_name,
      ...(u.role === 'customer' ? {} : { managerId: r.manager_id, managerName: r.manager_name }),
      address: addressOf(r),
      wantDate: r.want_date,
      wantWindow: r.want_window,
      // Заказчик видит сумму по тем же правилам, что и цены в заявке; складу и логисту деньги не показываем.
      ...(money && (u.role !== 'customer' || r.show_prices_early || PRICE_STATUSES.includes(r.status)) ? { total: r.total === null ? null : Number(r.total) } : {}),
      unread: r.unread,
      itemsCount: r.items_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  });

  // ---- карточка заявки ----
  app.get<{ Params: { id: string } }>('/requests/:id', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });

    const r = await loadRequest(db, id);
    // Чужую заявку не отличаем от несуществующей.
    if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return reply.code(404).send({ error: 'not_found' });

    const staff = u.role !== 'customer';
    const prices = canSeePrices(u, r);
    const items = await db.query<ItemRow>('SELECT i.*, c.name AS sku_name FROM request_items i LEFT JOIN catalog c ON c.id = i.sku_id WHERE i.request_id = $1 ORDER BY i.id', [id]);
    const obj = r.object_id
      ? (await db.query<Record<string, string | null>>('SELECT * FROM objects WHERE id = $1', [r.object_id])).rows[0]
      : undefined;
    const history = await db.query<{ text: string; created_at: Date }>(
      'SELECT text, created_at FROM request_history WHERE request_id = $1 ORDER BY id',
      [id],
    );

    const ships = await db.query<{ id: number; number: string; created_at: Date }>(
      'SELECT id, number, created_at FROM shipments WHERE request_id = $1 ORDER BY id',
      [id],
    );
    const shipItems = await db.query<{ shipment_id: number; item_id: number }>(
      'SELECT si.shipment_id, si.item_id FROM shipment_items si JOIN shipments s ON s.id = si.shipment_id WHERE s.request_id = $1 ORDER BY si.item_id',
      [id],
    );
    // Сотрудникам к неподобранным позициям — до трёх похожих товаров из каталога.
    const needSuggest = staff && items.rows.some((i) => i.match_state === 'none');
    const index = needSuggest ? await catalogIndex(db) : null;
    const presented = items.rows.map((i) =>
      presentItem(i, staff, prices, index && i.match_state === 'none' ? index.suggest(i.name).filter((x) => x.score >= 0.4) : undefined),
    );
    const total = prices ? items.rows.reduce((s, i) => s + (i.price === null ? 0 : Number(i.price) * Number(i.qty)), 0) : undefined;

    return {
      id: r.id,
      status: r.status,
      companyId: r.company_id,
      companyName: r.company_name,
      ...(staff ? { managerId: r.manager_id } : {}),
      changeComment: r.change_comment,
      wantDate: r.want_date,
      wantWindow: r.want_window,
      ...(staff ? { vatInvoice: r.vat_invoice, msOrder: r.ms_order_name } : {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      object: obj
        ? {
            jk: obj.jk,
            street: obj.street,
            house: obj.house,
            entrance: obj.entrance,
            floor: obj.floor,
            apt: obj.apt,
            height: obj.height_limit,
            lift: obj.lift,
            resp: obj.resp_name,
            respPhone: obj.resp_phone,
            district: obj.district,
            parking: obj.parking,
            pass: obj.pass,
            passName: r.pass_name,
            passPlate: r.pass_plate,
            dominfo: obj.extra_info,
          }
        : null,
      items: presented,
      total: total === undefined ? undefined : Math.round(total * 100) / 100,
      shipments: ships.rows.map((x) => ({
        number: x.number,
        at: x.created_at,
        itemIds: shipItems.rows.filter((si) => si.shipment_id === x.id).map((si) => si.item_id),
      })),
      history: (staff ? history.rows : customerHistory(history.rows)).map((h) => ({ text: h.text, at: h.created_at })),
    };
  });

  // ---- смена статуса: все правила в statuses.ts ----
  app.post<{ Params: { id: string }; Body: { to: RequestStatus; comment?: string } }>(
    '/requests/:id/status',
    {
      preHandler: app.authenticate,
      schema: {
        body: {
          type: 'object',
          required: ['to'],
          additionalProperties: false,
          properties: {
            to: { type: 'string', enum: ['new', 'work', 'confirm', 'assembly', 'partial', 'shipped', 'cancelled'] },
            comment: { type: 'string', maxLength: 1000 },
          },
        },
      },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      const { to, comment } = req.body;

      type Out =
        | { ok: true }
        | { ok: false; status: number; body: Record<string, unknown> };

      const out = await db.tx<Out>(async (q) => {
        // Блокируем строку заявки, чтобы два одновременных действия не прошли по устаревшему статусу.
        const r = await loadRequest(q, id, true);
        if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return { ok: false, status: 404, body: { error: 'not_found' } };

        // Отгрузки (частичные и полные) пойдут через отдельную операцию с выбором позиций.
        if (to === 'partial' || to === 'shipped') return { ok: false, status: 400, body: { error: 'use_shipments' } };

        const check = checkTransition(u, requestInfo(r), companyInfo(r), to, comment);
        if (!check.ok) {
          const status = check.code === 'forbidden' ? 403 : check.code === 'comment_required' ? 422 : 409;
          return { ok: false, status, body: { error: check.code, message: check.reason } };
        }

        if (r.status === 'work' && to === 'confirm') {
          const any = await q.query('SELECT 1 FROM request_items WHERE request_id = $1 LIMIT 1', [id]);
          if (!any.rows[0]) return { ok: false, status: 409, body: { error: 'no_items' } };
          const bad = await q.query<{ id: number }>(
            `SELECT id FROM request_items WHERE request_id = $1 AND (match_state = 'none' OR price IS NULL OR price <= 0) ORDER BY id`,
            [id],
          );
          if (bad.rows.length > 0) return { ok: false, status: 409, body: { error: 'unpriced_items', itemIds: bad.rows.map((x) => x.id) } };
          // Заказ в МойСклад создаётся на контрагента компании, поэтому без него на подтверждение не отправляем.
          if (deps.ms && !r.ms_counterparty_id) return { ok: false, status: 409, body: { error: 'no_counterparty', message: 'У компании не указан контрагент в МойСклад' } };
        }

        // Подтверждение создаёт заказ покупателя в МойСклад. Не получилось — статус не меняется.
        if (to === 'assembly' && deps.ms) {
          try {
            await pushOrder(q, deps.ms, id);
          } catch (err) {
            if (err instanceof MsPrecondition) return { ok: false, status: 409, body: { error: err.code, message: err.message } };
            if (err instanceof MsError) return { ok: false, status: 502, body: { error: 'moysklad_failed', message: err.message } };
            throw err;
          }
        }

        const note = comment?.trim() || null;
        const newComment = to === 'new' ? note : to === 'work' ? null : r.change_comment;
        await q.query('UPDATE requests SET status = $2, change_comment = $3 WHERE id = $1', [id, to, newComment]);
        await addHistory(q, id, u.id, `${u.name} ${STATUS_LABEL[to] ?? `изменил(а) статус на «${to}»`}${note ? `: ${note}` : ''}`);

        const byCustomer = u.role === 'customer';
        const staff = (await staffOfCompany(q, r.company_id)).filter((x) => x !== u.id);
        const customers = (await customersOfCompany(q, r.company_id)).filter((x) => x !== u.id);
        // SMS уходит заказчику только там, где ему нужно что-то сделать или важно узнать: подтвердить и отмена менеджером.
        if (to === 'confirm') await notifyCustomers(q, customers, id, `Заявка №${id} ждёт вашего подтверждения`);
        else if (to === 'assembly') await notifyUsers(q, byCustomer ? staff : customers, id, byCustomer ? `Заказчик подтвердил заявку №${id}, она передана на сборку` : `Заявка №${id} подтверждена и передана на сборку`);
        else if (to === 'new') await notifyUsers(q, staff, id, `Заказчик просит изменить заявку №${id}: ${note}`);
        else if (to === 'cancelled') {
          if (byCustomer) await notifyUsers(q, staff, id, `Заявка №${id} отменена`);
          else await notifyCustomers(q, customers, id, `Заявка №${id} отменена`);
        }

        return { ok: true };
      });

      if (!out.ok) return reply.code(out.status).send(out.body);
      return { ok: true };
    },
  );

  // ---- желаемая дата доставки: заказчик, менеджер клиента, админ, логистика; пока заявка не отгружена полностью ----
  app.put<{ Params: { id: string }; Body: { date: string | null; window?: string } }>(
    '/requests/:id/want',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['date'], additionalProperties: false, properties: {
        date: { anyOf: [{ type: 'string', pattern: DATE_RE }, { type: 'null' }] }, window: { type: 'string', enum: WINDOWS } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      const r = id ? await loadRequest(db, id) : undefined;
      if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return reply.code(404).send({ error: 'not_found' });
      const logistics = u.status === 'approved' && ['admin', 'logist', 'picker'].includes(u.role);
      const can = u.status === 'approved' && (u.role === 'customer' || logistics || (u.role === 'manager' && r.manager_id === u.id));
      if (!can) return reply.code(403).send({ error: 'forbidden' });
      if (r.status === 'shipped' || r.status === 'cancelled') return reply.code(409).send({ error: 'closed' });
      const date = req.body.date;
      const win = date ? (req.body.window ?? WINDOWS[0]!) : null;
      if (date === r.want_date && win === r.want_window) return { ok: true, wantDate: date, wantWindow: win };
      const label = date ? `${date.slice(8, 10)}.${date.slice(5, 7)}, ${win}` : 'не указано';
      await db.tx(async (q) => {
        await q.query('UPDATE requests SET want_date = $2, want_window = $3 WHERE id = $1', [id, date, win]);
        await addHistory(q, id!, u.id, `${u.name}: желаемая доставка ${label}`);
        const other = u.role === 'customer' ? await staffOfCompany(q, r.company_id) : await customersOfCompany(q, r.company_id);
        await notifyUsers(q, other.filter((x) => x !== u.id), id!, `Заявка №${id}: желаемая доставка ${label}`);
      });
      return { ok: true, wantDate: date, wantWindow: win };
    },
  );

  // ---- повторить заказ: черновик новой заявки из прошлой (заказчик правит и отправляет сам) ----
  app.get<{ Params: { id: string } }>('/requests/:id/repeat', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    const r = id ? await loadRequest(db, id) : undefined;
    if (!r || u.role !== 'customer' || !canViewRequest(u, requestInfo(r), companyInfo(r))) return reply.code(404).send({ error: 'not_found' });
    const items = (await db.query<{ name: string; qty: string; unit: string | null; url: string | null; store: string | null; store_code: string | null; sku_id: number | null; sku_name: string | null }>(
      `SELECT i.name, i.qty, i.unit, i.url, i.store, i.store_code, c.id AS sku_id, c.name AS sku_name
       FROM request_items i LEFT JOIN catalog c ON c.id = i.sku_id AND c.active AND ($2 OR c.name = i.name) WHERE i.request_id = $1 ORDER BY i.id`, [id, canSeePrices(u, r)])).rows;
    return {
      objectId: r.object_id,
      // Подобранный товар повторяем нашим товаром из каталога (сразу с ценой продажи), остальное — строкой, как писал заказчик.
      items: items.map((i) => (i.sku_id
        ? { name: i.sku_name!, qty: Number(i.qty), unit: i.unit ?? 'шт', skuId: Number(i.sku_id) }
        : { name: i.name, qty: Number(i.qty), unit: i.unit ?? 'шт', ...(i.url ? { url: i.url } : {}), ...(i.store ? { store: i.store } : {}), ...(i.store_code ? { code: i.store_code } : {}) })),
    };
  });

  // ---- счёт с НДС в этой заявке (менеджер клиента или админ, пока заказ в МойСклад не создан) ----
  app.patch<{ Params: { id: string }; Body: { vatInvoice: boolean } }>(
    '/requests/:id',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['vatInvoice'], additionalProperties: false, properties: { vatInvoice: { type: 'boolean' } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      type Out = { ok: true } | { ok: false; status: number; body: Record<string, unknown> };
      const out = await db.tx<Out>(async (q) => {
        const r = await loadRequest(q, id, true);
        if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return { ok: false, status: 404, body: { error: 'not_found' } };
        const canEdit = u.status === 'approved' && (u.role === 'admin' || (u.role === 'manager' && r.manager_id === u.id));
        if (!canEdit) return { ok: false, status: 403, body: { error: 'forbidden' } };
        // После подтверждения заказ уже в МойСклад с выбранной ставкой; менять там.
        if (!['new', 'work', 'confirm'].includes(r.status) || r.ms_order_id) return { ok: false, status: 409, body: { error: 'order_created' } };
        if (r.vat_invoice !== req.body.vatInvoice) {
          await q.query('UPDATE requests SET vat_invoice = $2 WHERE id = $1', [id, req.body.vatInvoice]);
          await addHistory(q, id, u.id, `${u.name} ${req.body.vatInvoice ? 'включил(а)' : 'выключил(а)'} счёт с НДС`);
        }
        return { ok: true };
      });
      if (!out.ok) return reply.code(out.status).send(out.body);
      return { ok: true, vatInvoice: req.body.vatInvoice };
    },
  );

  // ---- состав заявки в работе: менеджер добавляет и убирает позиции (то, что согласовали в переписке) ----
  type Edited = { ok: true; id?: number } | { ok: false; status: number; error: string };
  async function editable(q: Queryable, u: AuthedUser, rawId: string): Promise<{ r: RequestRow } | { ok: false; status: number; error: string }> {
    const id = parseId(rawId);
    const r = id ? await loadRequest(q, id, true) : undefined;
    if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return { ok: false, status: 404, error: 'not_found' };
    if (!((u.role === 'admin' || (u.role === 'manager' && r.manager_id === u.id)) && u.status === 'approved')) return { ok: false, status: 403, error: 'forbidden' };
    if (r.status !== 'work') return { ok: false, status: 409, error: 'not_in_work' };
    return { r };
  }
  app.post<{ Params: { id: string }; Body: { skuId: number; qty?: number } }>(
    '/requests/:id/items',
    {
      preHandler: app.authenticate,
      schema: {
        body: { type: 'object', required: ['skuId'], additionalProperties: false, properties: { skuId: { type: 'integer', minimum: 1 }, qty: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 } } },
      },
    },
    async (req, reply) => {
      const u = req.user!;
      const out = await db.tx<Edited>(async (q) => {
        const e = await editable(q, u, req.params.id);
        if (!('r' in e)) return e;
        const c = (await q.query<{ id: number; name: string; price: string }>('SELECT id, name, price FROM catalog WHERE id = $1 AND active', [req.body.skuId])).rows[0];
        if (!c) return { ok: false, status: 422, error: 'sku_not_found' };
        const ins = await q.query<{ id: number }>(
          `INSERT INTO request_items (request_id, name, qty, unit, match_state, sku_id, price) VALUES ($1, $2, $3, 'шт', 'found', $4, $5) RETURNING id`,
          [e.r.id, c.name.slice(0, 300), req.body.qty ?? 1, c.id, Number(c.price)],
        );
        await addHistory(q, e.r.id, u.id, `${u.name} добавил(а) позицию «${c.name}»`);
        return { ok: true, id: ins.rows[0]!.id };
      });
      if (!out.ok) return reply.code(out.status).send({ error: out.error });
      return reply.code(201).send({ id: out.id });
    },
  );
  app.delete<{ Params: { id: string; itemId: string } }>('/requests/:id/items/:itemId', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const out = await db.tx<Edited>(async (q) => {
      const e = await editable(q, u, req.params.id);
      if (!('r' in e)) return e;
      const itemId = parseId(req.params.itemId);
      const del = itemId ? (await q.query<{ name: string }>('DELETE FROM request_items WHERE id = $1 AND request_id = $2 RETURNING name', [itemId, e.r.id])).rows[0] : undefined;
      if (!del) return { ok: false, status: 404, error: 'not_found' };
      await addHistory(q, e.r.id, u.id, `${u.name} убрал(а) позицию «${del.name}»`);
      return { ok: true };
    });
    if (!out.ok) return reply.code(out.status).send({ error: out.error });
    return { ok: true };
  });

  // ---- подбор позиции из каталога и цена (менеджер своей заявки в работе) ----
  app.patch<{ Params: { id: string; itemId: string }; Body: { skuId?: number | null; price?: number; qty?: number } }>(
    '/requests/:id/items/:itemId',
    {
      preHandler: app.authenticate,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { skuId: { type: ['integer', 'null'], minimum: 1 }, price: { type: 'number', minimum: 0, maximum: 100000000 }, qty: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 } },
        },
      },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      const itemId = parseId(req.params.itemId);
      if (!id || !itemId) return reply.code(404).send({ error: 'not_found' });
      if (req.body.skuId === undefined && req.body.price === undefined && req.body.qty === undefined) return reply.code(400).send({ error: 'nothing_to_change' });

      type Out = { ok: true } | { ok: false; status: number; body: Record<string, unknown> };
      const out = await db.tx<Out>(async (q) => {
        const r = await loadRequest(q, id, true);
        if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return { ok: false, status: 404, body: { error: 'not_found' } };

        // Править позиции может тот же, кто имеет право взять заявку «в работу», и только пока она в работе.
        const canEdit = (u.role === 'admin' || (u.role === 'manager' && r.manager_id === u.id)) && u.status === 'approved';
        if (!canEdit) return { ok: false, status: 403, body: { error: 'forbidden' } };
        if (r.status !== 'work') return { ok: false, status: 409, body: { error: 'not_in_work' } };

        const item = (await q.query<ItemRow>('SELECT * FROM request_items WHERE id = $1 AND request_id = $2 FOR UPDATE', [itemId, id])).rows[0];
        if (!item) return { ok: false, status: 404, body: { error: 'not_found' } };

        let match = item.match_state;
        let sku = item.sku_id;
        let price = item.price === null ? null : Number(item.price);

        if (req.body.skuId !== undefined) {
          if (req.body.skuId === null) {
            match = 'none';
            sku = null;
            price = null;
          } else {
            const c = (await q.query<{ id: number; price: string }>('SELECT id, price FROM catalog WHERE id = $1 AND active', [req.body.skuId])).rows[0];
            if (!c) return { ok: false, status: 422, body: { error: 'sku_not_found' } };
            match = 'found';
            sku = c.id;
            price = Number(c.price);
          }
        }
        if (req.body.price !== undefined) {
          if (match === 'none') return { ok: false, status: 409, body: { error: 'not_matched' } };
          price = req.body.price;
        }

        // Запоминаем выбор менеджера для таких же строк в следующих заявках; «не тот товар» — забываем.
        if (req.body.skuId !== undefined) {
          const k = memoKey(item.name);
          if (k && sku !== null) {
            await q.query(
              `INSERT INTO match_memory (key, sku_id) VALUES ($1, $2)
               ON CONFLICT (key) DO UPDATE SET sku_id = EXCLUDED.sku_id, hits = CASE WHEN match_memory.sku_id = EXCLUDED.sku_id THEN match_memory.hits + 1 ELSE 1 END, updated_at = now()`,
              [k, sku],
            );
          } else if (k && item.sku_id !== null) {
            await q.query('DELETE FROM match_memory WHERE key = $1 AND sku_id = $2', [k, item.sku_id]);
          }
        }
        if (req.body.qty !== undefined) await q.query('UPDATE request_items SET qty = $2 WHERE id = $1', [itemId, req.body.qty]);
        if (req.body.skuId === undefined && req.body.price === undefined) return { ok: true };
        // Менеджер посмотрел позицию — пометка «подобрано автоматически» больше не нужна.
        await q.query('UPDATE request_items SET match_state = $2, sku_id = $3, price = $4, auto_match = false WHERE id = $1', [itemId, match, sku, price]);
        return { ok: true };
      });

      if (!out.ok) return reply.code(out.status).send(out.body);
      return { ok: true };
    },
  );

  // ---- каталог для заказчика: выбор товара при создании заявки, без цен и точных остатков ----
  app.get<{ Querystring: { q?: string } }>('/catalog/pick', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved') return reply.code(403).send({ error: 'forbidden' });
    const ids = await findCatalog(req.query.q);
    if (!ids.length) return [];
    const r = await db.query<{ id: number; name: string; stock: string | null }>('SELECT id, name, stock FROM catalog WHERE id = ANY($1::bigint[])', [ids]);
    r.rows.sort((x, y) => ids.indexOf(Number(x.id)) - ids.indexOf(Number(y.id)));
    return r.rows.map((c) => ({ id: c.id, name: c.name, inStock: c.stock === null ? null : Number(c.stock) > 0 }));
  });

  // ---- поиск по каталогу для подбора (менеджер, админ) ----
  app.get<{ Querystring: { q?: string } }>('/catalog', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved' || (u.role !== 'manager' && u.role !== 'admin')) return reply.code(403).send({ error: 'forbidden' });
    type Row = { id: number; store: string; store_code: string | null; code: string | null; article: string | null; name: string; price: string; stock: string | null };
    let r;
    if (!(req.query.q ?? '').trim()) {
      r = await db.query<Row>('SELECT id, store, store_code, code, article, name, price, stock FROM catalog WHERE active ORDER BY (stock > 0) DESC NULLS LAST, name LIMIT 30');
    } else {
      const ids = await findCatalog(req.query.q);
      r = await db.query<Row>('SELECT id, store, store_code, code, article, name, price, stock FROM catalog WHERE id = ANY($1::bigint[])', [ids]);
      r.rows.sort((x, y) => ids.indexOf(Number(x.id)) - ids.indexOf(Number(y.id)));
    }
    return r.rows.map((c) => ({ id: c.id, store: c.store, storeCode: c.store_code, code: c.code, article: c.article, name: c.name, price: Number(c.price), stock: c.stock === null ? null : Number(c.stock) }));
  });
}
