import { MsError } from '../src/moysklad.js';
import type { MsPurchaseDoc, MsPurchases } from '../src/ms-purchases.js';

/** Поддельные закупки МойСклад в памяти: те же правила идемпотентности по ключу. */
export class FakePurchases implements MsPurchases {
  docs: (MsPurchaseDoc & { orderId: string })[] = [];
  keys = new Map<string, { id: string; name: string }>();
  /** Через сколько вызовов создания МойСклад «сломается» (null — не ломается). */
  failAfter: number | null = null;
  private n = 100;
  private step(): void {
    if (this.failAfter === null) return;
    if (this.failAfter-- <= 0) { this.failAfter = null; throw new MsError('МойСклад 500 на /entity/x: сбой'); }
  }
  async forOrder(orderId: string) { return structuredClone(this.docs.filter((d) => d.orderId === orderId)); }
  async createPurchase(p: Parameters<MsPurchases['createPurchase']>[0]) {
    const had = this.keys.get(p.key);
    if (had) return had;
    this.step();
    const r = { id: `po-${++this.n}`, name: `00${this.n}` };
    this.docs.push({ ...r, orderId: p.orderId, supplierId: p.supplierId, supplierName: `Поставщик ${p.supplierId}`, applicable: true, moment: '2026-12-29 10:00:00', lines: p.lines.map((l) => ({ ...l, name: `Товар ${l.productId}`, received: 0 })) });
    this.keys.set(p.key, r);
    return r;
  }
  async createSupply(s: Parameters<MsPurchases['createSupply']>[0]) {
    const had = this.keys.get(s.key);
    if (had) return had;
    this.step();
    const d = this.docs.find((x) => x.id === s.purchaseId)!;
    for (const l of s.lines) d.lines.find((x) => x.productId === l.productId)!.received += l.qty;
    const r = { id: `in-${++this.n}`, name: `00${this.n}` };
    this.keys.set(s.key, r);
    return r;
  }
}
