import type { FastifyInstance, FastifyReply } from 'fastify';
import { canViewRequest, isOwnerManager } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import type { Queryable } from './db.js';
import { MsError } from './moysklad.js';
import type { MsPurchaseDoc } from './ms-purchases.js';
import { parseId } from './routes-companies.js';
import { companyInfo, loadRequest, requestInfo, type RequestRow } from './routes-requests.js';
import { addHistory } from './services.js';

/**
 * Закупки из заявки: заказы поставщикам и приёмки создаются в МойСклад.
 * Выключено, пока админ не включит в настройках: 'admin' — видит только админ (проба), 'all' — менеджеры и склад.
 * Документы у нас не храним и перед каждым созданием сверяемся с МойСклад: заведённое там руками не задвоится.
 * Заказчику раздел недоступен, записи истории начинаются с «Закупка:» и ему не отдаются (customerHistory).
 */
export type PurchaseMode = 'off' | 'admin' | 'all';

export async function purchaseMode(q: Queryable): Promise<PurchaseMode> {
  const v = (await q.query<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'purchase.mode'`)).rows[0]?.value;
  return v === 'admin' || v === 'all' ? v : 'off';
}

/** Показывать ли этому человеку раздел «Закупка». */
export async function seesPurchases(deps: Deps, u: AuthedUser, q: Queryable = deps.db): Promise<boolean> {
  if (!deps.msPurchases || u.status !== 'approved' || !['admin', 'manager', 'picker', 'logist'].includes(u.role)) return false;
  const mode = await purchaseMode(q);
  return mode === 'all' || (mode === 'admin' && u.role === 'admin');
}

interface NeedRow { product_id: string; name: string; unit: string | null; stock: string | null; sale: string | null; qty: string; shipped: string }
interface PriceRow { product_id: string; supplier_id: string; supplier_name: string; price: string; moment: Date }

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const sumBy = (docs: MsPurchaseDoc[], id: string, f: 'qty' | 'received'): number =>
  r3(docs.filter((d) => d.applicable).reduce((s, d) => s + d.lines.filter((l) => l.productId === id).reduce((x, l) => x + l[f], 0), 0));

/** Сколько докупить: нужно минус уже заказанное, минус отгруженное со склада, минус свободный остаток (без того, что приняли под эту же заявку). */
export function toBuy(x: { qty: number; shipped: number; stock: number; ordered: number; received: number }): number {
  const free = Math.max(0, x.stock - Math.max(0, x.received - x.shipped));
  const fromStock = Math.max(0, x.shipped - x.received);
  return r3(Math.max(0, x.qty - x.ordered - fromStock - free));
}

export function registerPurchaseRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;

  // ---------- включение (админ) ----------
  async function settingsView() {
    const s = (await db.query<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'purchase.synced_at'`)).rows[0]?.value ?? null;
    return { mode: await purchaseMode(db), available: Boolean(deps.msPurchases), syncedAt: s };
  }
  app.get('/settings/purchases', { preHandler: app.authenticate }, async (req, reply) =>
    req.user!.role === 'admin' ? settingsView() : reply.code(403).send({ error: 'forbidden' }));
  app.patch<{ Body: { mode: PurchaseMode } }>('/settings/purchases', {
    preHandler: app.authenticate,
    schema: { body: { type: 'object', required: ['mode'], additionalProperties: false, properties: { mode: { type: 'string', enum: ['off', 'admin', 'all'] } } } },
  }, async (req, reply) => {
    if (req.user!.role !== 'admin') return reply.code(403).send({ error: 'forbidden' });
    if (req.body.mode !== 'off' && !deps.msPurchases) return reply.code(409).send({ error: 'moysklad_disabled' });
    await db.query(`INSERT INTO app_settings (key, value) VALUES ('purchase.mode', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [req.body.mode]);
    if (req.body.mode !== 'off') deps.syncPurchases?.();
    return settingsView();
  });

  // ---------- закупка по заявке ----------
  const full = (u: AuthedUser, r: RequestRow) => u.role === 'admin' || isOwnerManager(u, companyInfo(r));

  /** Заявка, если человеку можно видеть её закупку; иначе ответ уже отправлен. */
  async function open(q: Queryable, u: AuthedUser, rawId: string, reply: FastifyReply, lock = false): Promise<RequestRow | null> {
    const id = parseId(rawId);
    const r = id && (await seesPurchases(deps, u, q)) ? await loadRequest(q, id, lock) : undefined;
    if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) { reply.code(404).send({ error: 'not_found' }); return null; }
    if (u.role === 'manager' && !full(u, r)) { reply.code(403).send({ error: 'forbidden' }); return null; }
    if (!r.ms_order_id || !['assembly', 'partial', 'shipped'].includes(r.status)) { reply.code(409).send({ error: 'no_ms_order' }); return null; }
    return r;
  }
  const canOrder = (u: AuthedUser, r: RequestRow) => full(u, r) && (r.status === 'assembly' || r.status === 'partial');

  const needs = async (q: Queryable, requestId: number): Promise<NeedRow[]> => (await q.query<NeedRow>(
    `SELECT c.ms_id AS product_id, c.name, min(i.unit) AS unit, c.stock, min(i.price) AS sale, sum(i.qty) AS qty, coalesce(sum(i.qty) FILTER (WHERE i.shipped), 0) AS shipped
     FROM request_items i JOIN catalog c ON c.id = i.sku_id WHERE i.request_id = $1 GROUP BY c.id ORDER BY min(i.id)`, [requestId])).rows;

  const failed = (reply: FastifyReply, err: unknown) => {
    if (err instanceof MsError) return reply.code(502).send({ error: 'moysklad_failed', message: err.message });
    throw err;
  };

  app.get<{ Params: { id: string } }>('/requests/:id/purchases', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const r = await open(db, u, req.params.id, reply);
    if (!r) return reply;
    let docs: MsPurchaseDoc[];
    try { docs = await deps.msPurchases!.forOrder(r.ms_order_id!); } catch (err) { return failed(reply, err); }
    const prices = full(u, r); // закупочные цены — менеджеру клиента и админу, складу только количество
    const out = {
      docs: docs.map((d) => ({
        id: d.id, name: d.name, supplier: d.supplierName, moment: d.moment, posted: d.applicable,
        lines: d.lines.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, received: l.received, ...(prices ? { price: Math.round(l.price * 100) / 100 } : {}) })),
      })),
      canOrder: canOrder(u, r),
    };
    if (!out.canOrder) return out;

    const need = await needs(db, r.id);
    // По каждому товару: последняя цена у каждого поставщика, последние закупки первыми.
    const hist = (await db.query<PriceRow>(
      `SELECT DISTINCT ON (product_id, supplier_id) product_id, supplier_id, supplier_name, price, moment
       FROM ms_supply_prices WHERE product_id = ANY($1::text[]) ORDER BY product_id, supplier_id, moment DESC, supply_id`, [need.map((n) => n.product_id)])).rows
      .sort((a, b) => b.moment.getTime() - a.moment.getTime());
    const suppliers = (await db.query<{ id: string; name: string }>(
      `SELECT supplier_id AS id, (array_agg(supplier_name ORDER BY moment DESC))[1] AS name FROM ms_supply_prices GROUP BY supplier_id ORDER BY count(DISTINCT supply_id) DESC, 1`)).rows;
    return {
      ...out, suppliers,
      ready: Boolean((await settingsView()).syncedAt),
      lines: need.map((n) => {
        const x = { qty: Number(n.qty), shipped: Number(n.shipped), stock: Number(n.stock ?? 0), ordered: sumBy(docs, n.product_id, 'qty'), received: sumBy(docs, n.product_id, 'received') };
        return {
          productId: n.product_id, name: n.name, unit: n.unit, ...x, salePrice: n.sale === null ? null : Number(n.sale), buy: toBuy(x),
          options: hist.filter((h) => h.product_id === n.product_id).slice(0, 6).map((h) => ({ id: h.supplier_id, price: Math.round(Number(h.price) * 100) / 100, at: h.moment })),
        };
      }),
    };
  });

  const ID = { type: 'string', pattern: '^[0-9a-zA-Z-]{1,64}$' };
  const NONCE = { type: 'string', pattern: '^[0-9a-z]{8,40}$' };
  const QTY = { type: 'number', exclusiveMinimum: 0, maximum: 1_000_000 };

  type OrderBody = { nonce: string; seen: string[]; receive?: boolean; orders: { supplierId: string; lines: { productId: string; qty: number; price: number }[] }[] };
  app.post<{ Params: { id: string }; Body: OrderBody }>('/requests/:id/purchases', {
    preHandler: app.authenticate,
    schema: {
      body: {
        type: 'object', required: ['nonce', 'seen', 'orders'], additionalProperties: false,
        properties: {
          nonce: NONCE, seen: { type: 'array', maxItems: 200, items: ID }, receive: { type: 'boolean' },
          orders: {
            type: 'array', minItems: 1, maxItems: 20,
            items: {
              type: 'object', required: ['supplierId', 'lines'], additionalProperties: false,
              properties: {
                supplierId: ID,
                lines: { type: 'array', minItems: 1, maxItems: 300, items: { type: 'object', required: ['productId', 'qty', 'price'], additionalProperties: false, properties: { productId: ID, qty: QTY, price: { type: 'number', minimum: 0.01, maximum: 10_000_000 } } } },
              },
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    const u = req.user!;
    const b = req.body;
    const res = await db.tx(async (q) => {
      const r = await open(q, u, req.params.id, reply, true);
      if (!r) return null;
      if (!canOrder(u, r)) return { status: 403, body: { error: 'forbidden' } };
      const mine = new Set((await needs(q, r.id)).map((n) => n.product_id));
      const known = new Set((await q.query<{ id: string }>('SELECT DISTINCT supplier_id AS id FROM ms_supply_prices WHERE supplier_id = ANY($1::text[])', [b.orders.map((o) => o.supplierId)])).rows.map((x) => x.id));
      const dup = (l: string[]) => new Set(l).size !== l.length;
      if (dup(b.orders.map((o) => o.supplierId)) || b.orders.some((o) => !known.has(o.supplierId) || dup(o.lines.map((l) => l.productId)) || o.lines.some((l) => !mine.has(l.productId)))) {
        return { status: 422, body: { error: 'bad_purchase' } };
      }
      const created: { id: string; name: string; supply?: string }[] = [];
      try {
        // Пока окно было открыто, коллега мог завести заказ (в приложении или прямо в МойСклад) — тогда показываем свежее.
        const now = (await deps.msPurchases!.forOrder(r.ms_order_id!)).map((d) => d.id);
        if (now.length !== b.seen.length || now.some((x) => !b.seen.includes(x))) return { status: 409, body: { error: 'purchases_changed' } };
        for (const o of b.orders) {
          const key = `zayavki-po-${r.id}-${b.nonce}-${o.supplierId.slice(0, 8)}`;
          const p = await deps.msPurchases!.createPurchase({ key, orderId: r.ms_order_id!, supplierId: o.supplierId, lines: o.lines });
          const rec: (typeof created)[number] = { id: p.id, name: p.name };
          created.push(rec);
          await addHistory(q, r.id, u.id, `Закупка: ${u.name} создал(а) заказ поставщику ${p.name}, ${o.lines.length} поз.`);
          if (!b.receive) continue;
          rec.supply = (await deps.msPurchases!.createSupply({ key: `${key}-in`, purchaseId: p.id, lines: o.lines })).name;
          await addHistory(q, r.id, u.id, `Закупка: ${u.name} оформил(а) приёмку ${rec.supply} по заказу поставщику ${p.name}`);
        }
      } catch (err) {
        if (!(err instanceof MsError)) throw err;
        // Часть документов уже в МойСклад: говорим об этом прямо, повтор увидит их и не задвоит.
        if (created.length) return { status: 200, body: { created, failed: err.message } };
        return { status: 502, body: { error: 'moysklad_failed', message: err.message } };
      }
      return { status: 201, body: { created } };
    });
    return res ? reply.code(res.status).send(res.body) : reply;
  });

  type ReceiveBody = { nonce: string; lines: { productId: string; qty: number; received: number }[] };
  app.post<{ Params: { id: string; po: string }; Body: ReceiveBody }>('/requests/:id/purchases/:po/receive', {
    preHandler: app.authenticate,
    schema: {
      body: {
        type: 'object', required: ['nonce', 'lines'], additionalProperties: false,
        properties: { nonce: NONCE, lines: { type: 'array', minItems: 1, maxItems: 300, items: { type: 'object', required: ['productId', 'qty', 'received'], additionalProperties: false, properties: { productId: ID, qty: QTY, received: { type: 'number', minimum: 0 } } } } },
      },
    },
  }, async (req, reply) => {
    const u = req.user!;
    const b = req.body;
    const res = await db.tx(async (q) => {
      const r = await open(q, u, req.params.id, reply, true);
      if (!r) return null;
      try {
        const d = (await deps.msPurchases!.forOrder(r.ms_order_id!)).find((x) => x.id === req.params.po);
        if (!d) return { status: 404, body: { error: 'not_found' } };
        const at = new Map(d.lines.map((l) => [l.productId, l]));
        // received — сколько было принято, когда человек открыл окно: если изменилось, приёмку уже сделал кто-то другой.
        if (!d.applicable || new Set(b.lines.map((l) => l.productId)).size !== b.lines.length || b.lines.some((l) => !at.has(l.productId) || Math.abs(at.get(l.productId)!.received - l.received) > 1e-6)) {
          return { status: 409, body: { error: 'purchases_changed' } };
        }
        if (b.lines.some((l) => l.qty > r3(at.get(l.productId)!.qty - l.received))) return { status: 422, body: { error: 'too_much' } };
        const s = await deps.msPurchases!.createSupply({ key: `zayavki-in-${r.id}-${b.nonce}`, purchaseId: d.id, lines: b.lines.map((l) => ({ productId: l.productId, qty: l.qty })) });
        await addHistory(q, r.id, u.id, `Закупка: ${u.name} оформил(а) приёмку ${s.name} по заказу поставщику ${d.name}, ${b.lines.length} поз.`);
        return { status: 201, body: { supply: s.name } };
      } catch (err) {
        if (err instanceof MsError) return { status: 502, body: { error: 'moysklad_failed', message: err.message } };
        throw err;
      }
    });
    return res ? reply.code(res.status).send(res.body) : reply;
  });
}
