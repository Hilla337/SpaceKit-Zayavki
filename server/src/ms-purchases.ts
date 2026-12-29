import type { Db } from './db.js';
import { idFromHref, meta, MsError, type MoySklad, type MsWriterOptions } from './moysklad.js';

/** Закупки в МойСклад: заказы поставщикам по заказу покупателя и приёмки по ним. */
export interface MsPurchaseLine { productId: string; name: string; qty: number; received: number; /** С учётом скидки, в рублях. */ price: number }
export interface MsPurchaseDoc { id: string; name: string; supplierId: string; supplierName: string; applicable: boolean; moment: string; lines: MsPurchaseLine[] }
export interface MsPurchases {
  /** Все заказы поставщикам по заказу покупателя, в том числе заведённые в МойСклад руками. */
  forOrder(orderId: string): Promise<MsPurchaseDoc[]>;
  createPurchase(p: { key: string; orderId: string; supplierId: string; lines: { productId: string; qty: number; price: number }[] }): Promise<{ id: string; name: string }>;
  /** Приёмка на основании заказа поставщику: цены, скидки, НДС и проект берутся из него. */
  createSupply(s: { key: string; purchaseId: string; lines: { productId: string; qty: number }[] }): Promise<{ id: string; name: string }>;
}

type Ref = { meta: { href: string } };
interface RawPos { quantity: number; shipped?: number; price: number; discount?: number; vat?: number; vatEnabled?: boolean; assortment: Ref & { name?: string } }
interface RawDoc {
  id: string; name: string; moment: string; applicable?: boolean; vatEnabled?: boolean; vatIncluded?: boolean;
  agent: Ref & { name?: string }; organization: Ref; store?: Ref; project?: Ref; purchaseOrders?: Ref[];
}

const PAGE = 100; // больше МойСклад не раскрывает (expand)
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const net = (p: { price: number; discount?: number }): number => (p.price * (1 - (p.discount ?? 0) / 100)) / 100;
const ref = (r: Ref) => ({ meta: r.meta });

export class MsPurchaser implements MsPurchases {
  private unpaid?: unknown;
  constructor(private readonly ms: MoySklad, private readonly opts: Pick<MsWriterOptions, 'organizationId' | 'storeId'>) {}

  private async byKey(entity: string, key: string): Promise<{ id: string; name: string } | null> {
    const r = await this.ms.get<{ rows: { id: string; name: string }[] }>(`/entity/${entity}?filter=externalCode=${encodeURIComponent(key)}&limit=1`);
    return r.rows[0] ? { id: r.rows[0].id, name: r.rows[0].name } : null;
  }

  private async positions(purchaseId: string): Promise<RawPos[]> {
    const out: RawPos[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const p = await this.ms.get<{ rows: RawPos[]; meta: { size: number } }>(`/entity/purchaseorder/${encodeURIComponent(purchaseId)}/positions?limit=${PAGE}&offset=${offset}&expand=assortment`);
      out.push(...p.rows);
      if (p.rows.length === 0 || offset + PAGE >= p.meta.size) return out;
    }
  }

  async forOrder(orderId: string): Promise<MsPurchaseDoc[]> {
    const o = await this.ms.get<RawDoc>(`/entity/customerorder/${encodeURIComponent(orderId)}`);
    const docs: MsPurchaseDoc[] = [];
    for (const x of o.purchaseOrders ?? []) {
      const id = idFromHref(x.meta.href)!;
      const d = await this.ms.get<RawDoc>(`/entity/purchaseorder/${id}?expand=agent`);
      const lines = new Map<string, MsPurchaseLine>();
      for (const p of await this.positions(id)) {
        const productId = idFromHref(p.assortment.meta.href)!;
        const l = lines.get(productId);
        if (l) { l.qty = round3(l.qty + p.quantity); l.received = round3(l.received + (p.shipped ?? 0)); }
        else lines.set(productId, { productId, name: p.assortment.name ?? '', qty: p.quantity, received: p.shipped ?? 0, price: net(p) });
      }
      docs.push({ id, name: d.name, supplierId: idFromHref(d.agent.meta.href)!, supplierName: d.agent.name ?? '', applicable: d.applicable !== false, moment: d.moment, lines: [...lines.values()] });
    }
    return docs;
  }

  async createPurchase(p: { key: string; orderId: string; supplierId: string; lines: { productId: string; qty: number; price: number }[] }): Promise<{ id: string; name: string }> {
    const found = await this.byKey('purchaseorder', p.key);
    if (found) return found;
    const o = await this.ms.get<RawDoc>(`/entity/customerorder/${encodeURIComponent(p.orderId)}`);
    const c = await this.ms.post<{ id: string; name: string }>('/entity/purchaseorder', {
      externalCode: p.key,
      organization: o.organization ? ref(o.organization) : meta('organization', this.opts.organizationId),
      agent: meta('counterparty', p.supplierId),
      store: o.store ? ref(o.store) : meta('store', this.opts.storeId),
      ...(o.project ? { project: ref(o.project) } : {}),
      customerOrders: [meta('customerorder', p.orderId)],
      vatEnabled: false, // НДС в закупке сотрудники ставят по ситуации, приложение его не угадывает
      positions: p.lines.map((l) => ({ quantity: l.qty, price: Math.round(l.price * 100), assortment: meta('product', l.productId) })),
    });
    return { id: c.id, name: c.name };
  }

  async createSupply(s: { key: string; purchaseId: string; lines: { productId: string; qty: number }[] }): Promise<{ id: string; name: string }> {
    const found = await this.byKey('supply', s.key);
    if (found) return found;
    const d = await this.ms.get<RawDoc>(`/entity/purchaseorder/${encodeURIComponent(s.purchaseId)}`);
    const raw = await this.positions(s.purchaseId);
    const left = new Map(s.lines.map((l) => [l.productId, l.qty]));
    const positions = [];
    for (const p of raw) {
      const id = idFromHref(p.assortment.meta.href)!;
      const take = round3(Math.min(left.get(id) ?? 0, p.quantity - (p.shipped ?? 0)));
      if (take <= 0) continue;
      left.set(id, round3(left.get(id)! - take));
      positions.push({ quantity: take, price: p.price, discount: p.discount ?? 0, vat: p.vat ?? 0, vatEnabled: p.vatEnabled ?? false, assortment: ref(p.assortment) });
    }
    if (positions.length === 0 || [...left.values()].some((q) => q > 0)) throw new MsError('в заказе поставщику осталось меньше товара, чем вы принимаете');
    if (this.unpaid === undefined) {
      const m = await this.ms.get<{ states?: { name: string; meta: unknown }[] }>('/entity/supply/metadata');
      this.unpaid = m.states?.find((x) => x.name === 'Не оплачен')?.meta ?? null;
    }
    const c = await this.ms.post<{ id: string; name: string }>('/entity/supply', {
      externalCode: s.key,
      organization: ref(d.organization),
      agent: ref(d.agent),
      store: d.store ? ref(d.store) : meta('store', this.opts.storeId),
      ...(d.project ? { project: ref(d.project) } : {}),
      purchaseOrder: meta('purchaseorder', s.purchaseId),
      ...(this.unpaid ? { state: { meta: this.unpaid } } : {}),
      vatEnabled: d.vatEnabled ?? false,
      ...(d.vatEnabled ? { vatIncluded: d.vatIncluded ?? true } : {}),
      positions,
    });
    return { id: c.id, name: c.name };
  }
}

/** Дата для фильтров МойСклад: московское время. */
const msk = (d: Date): string => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

interface SupplyRow { id: string; moment: string; applicable?: boolean; agent: Ref & { name?: string }; positions?: { rows?: RawPos[] } }

/**
 * История закупок: первый раз — приёмки за полгода, дальше только изменённые с прошлого раза. Только чтение МойСклад.
 * В приёмке берутся первые 100 позиций: для подсказки поставщика и цены этого достаточно.
 */
export async function syncSupplies(db: Db, ms: MoySklad, now = new Date(), pauseMs = 300): Promise<{ supplies: number }> {
  const cursor = (await db.query<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'purchase.synced_at'`)).rows[0]?.value;
  const filter = cursor ? `updated>=${msk(new Date(Date.parse(cursor) - 600_000))}` : `moment>=${msk(new Date(now.getTime() - 183 * 86400_000))}`;
  let supplies = 0;
  for (let offset = 0; ; offset += PAGE) {
    const page = await ms.get<{ rows: SupplyRow[]; meta: { size: number } }>(
      `/entity/supply?limit=${PAGE}&offset=${offset}&order=created,asc&expand=agent,positions&filter=${encodeURIComponent(filter)}`);
    const cols: [string[], string[], string[], string[], number[], string[]] = [[], [], [], [], [], []];
    for (const s of page.rows) {
      const seen = new Set<string>();
      for (const p of s.applicable === false ? [] : s.positions?.rows ?? []) {
        const id = idFromHref(p.assortment.meta.href)!;
        const price = net(p);
        if (seen.has(id) || !(price > 0)) continue;
        seen.add(id);
        [s.id, id, idFromHref(s.agent.meta.href)!, s.agent.name ?? ''].forEach((v, i) => (cols[i] as string[]).push(v));
        cols[4].push(price);
        cols[5].push(`${s.moment.replace(' ', 'T').replace(/\.\d+$/, '')}+03:00`);
      }
    }
    await db.tx(async (q) => {
      await q.query('DELETE FROM ms_supply_prices WHERE supply_id = ANY($1::text[])', [page.rows.map((s) => s.id)]);
      await q.query(
        `INSERT INTO ms_supply_prices (supply_id, product_id, supplier_id, supplier_name, price, moment)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::numeric[], $6::timestamptz[])
         ON CONFLICT (supply_id, product_id) DO NOTHING`, cols);
    });
    supplies += page.rows.length;
    if (page.rows.length === 0 || offset + PAGE >= page.meta.size) break;
    await new Promise((r) => setTimeout(r, pauseMs));
  }
  await db.query(`INSERT INTO app_settings (key, value) VALUES ('purchase.synced_at', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [now.toISOString()]);
  return { supplies };
}
