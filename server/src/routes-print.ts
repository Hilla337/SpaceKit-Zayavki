import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { canViewRequest } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import { MsError, type MsFormDoc } from './moysklad.js';
import { parseId } from './routes-companies.js';
import { companyInfo, loadRequest, requestInfo, type RequestRow } from './routes-requests.js';
import { addHistory, customersOfCompany, notifyUsers } from './services.js';

/** Печатные формы: печатает сам МойСклад по своим шаблонам, приложение только берёт готовый PDF и даёт ему понятное название. */

/**
 * Простые названия вместо технических (просьба хозяина 29.12.2026): так документ называется в списке, в имени файла,
 * в переписке, истории и уведомлениях. customer — можно ли отправить заказчику: 'vat' — только если он берёт счёт с НДС
 * (в форме печатается НДС, остальным его не показываем). Незнакомый шаблон остаётся со своим именем и считается внутренним.
 */
type Label = { title: string; customer: boolean | 'vat' };
const LABELS: Record<MsFormDoc, [RegExp, string, boolean | 'vat'][]> = {
  customerorder: [
    [/^заказ \(с лого.*с фото\)$/, 'Заказ покупателя с фото', true],
    [/^заказ \(с лого/, 'Заказ покупателя', true],
    [/^заказ \(без лого/, 'Заказ покупателя без логотипа', true],
    [/^курьерам$/, 'Лист курьеру', false],
    [/^сборщикам$/, 'Лист сборки', false],
  ],
  invoiceout: [
    [/^накладная без печати и подписи с фото$/, 'Счёт заказчику с фото', true],
    [/^накладная без печати и подписи$/, 'Счёт заказчику', true],
    [/^счет на оплату со скидкой$/, 'Счёт на оплату со скидкой', 'vat'],
    [/^счет на оплату$/, 'Счёт на оплату', 'vat'],
    [/^счет покупателю с печатью/, 'Счёт на оплату с печатью и подписью', 'vat'],
    [/^счет покупателю с qr$/, 'Счёт на оплату с QR-кодом', 'vat'],
  ],
  demand: [
    [/^расходная накладная$/, 'Накладная по отгрузке', 'vat'],
    [/^торг-12$/, 'Товарная накладная', 'vat'],
    [/^упд$/, 'Передаточный документ', 'vat'],
    [/^упд \(без прослеживаемости\)$/, 'Передаточный документ без прослеживаемости', 'vat'],
    [/^акт$/, 'Акт', 'vat'],
    [/^товарный чек$/, 'Товарный чек', 'vat'],
    [/^транспортная накладная \(с/, 'Транспортная накладная новая', true],
    [/^транспортная накладная$/, 'Транспортная накладная', true],
    [/^сборочный лист$/, 'Лист сборки по отгрузке', false],
    [/^коды маркировки/, 'Коды маркировки', false],
  ],
};
export function formLabel(doc: MsFormDoc, name: string): Label {
  const n = name.trim().toLowerCase().replace(/ё/g, 'е');
  const hit = LABELS[doc].find(([re]) => re.test(n));
  return hit ? { title: hit[1], customer: hit[2] } : { title: name.trim(), customer: false };
}
const canSend = (l: Label, vatInvoice: boolean): boolean => l.customer === true || (l.customer === 'vat' && vatInvoice);

const TTL_MS = 10 * 60_000;
const MAX_READY = 30;

export function registerPrintRoutes(app: FastifyInstance, deps: Deps, clock: () => Date): void {
  const { db } = deps;
  // Готовые файлы ждут скачивания в памяти: через шлюз Яндекса проходит до 2,5 МБ, поэтому отдаём частями (Range).
  const ready = new Map<string, { userId: number; name: string; data: Buffer; until: number }>();

  const canPrint = (u: AuthedUser, r: RequestRow) =>
    u.status === 'approved' && (u.role === 'admin' || u.role === 'logist' || u.role === 'picker' || (u.role === 'manager' && r.manager_id === u.id));

  async function printable(u: AuthedUser, rawId: string, reply: FastifyReply): Promise<RequestRow | null> {
    const id = parseId(rawId);
    const r = id ? await loadRequest(db, id) : undefined;
    if (!r || !canViewRequest(u, requestInfo(r), companyInfo(r))) { reply.code(404).send({ error: 'not_found' }); return null; }
    if (!canPrint(u, r)) { reply.code(403).send({ error: 'forbidden' }); return null; }
    if (!deps.msPrint) { reply.code(503).send({ error: 'moysklad_disabled' }); return null; }
    return r;
  }

  /** Документы заявки в МойСклад: заказ, счета (их видят менеджер и админ) и отгрузки. */
  type Doc = { key: string; title: string; number: string; entity: MsFormDoc; msId: string; sum?: number; orderSum?: number };
  async function docs(u: AuthedUser, r: RequestRow): Promise<Doc[]> {
    const ships = (await db.query<{ id: number; number: string; ms_shipment_id: string }>(
      'SELECT id, number, ms_shipment_id FROM shipments WHERE request_id = $1 AND ms_shipment_id IS NOT NULL ORDER BY id', [r.id])).rows;
    const inv = r.ms_order_id && (u.role === 'admin' || u.role === 'manager') ? await deps.msPrint!.invoices(r.ms_order_id) : null;
    const num = r.ms_order_name ?? '';
    return [
      ...(r.ms_order_id ? [{ key: 'order', title: `Заказ покупателя ${num}`.trim(), number: num, entity: 'customerorder' as const, msId: r.ms_order_id }] : []),
      ...(inv?.invoices ?? []).map((i) => ({ key: `invoice-${i.id}`, title: `Счёт заказчику ${i.name}`, number: i.name, entity: 'invoiceout' as const, msId: i.id, sum: i.sum, orderSum: inv!.orderSum })),
      ...ships.map((s) => ({ key: `ship-${s.id}`, title: `Отгрузка ${s.number}`, number: s.number, entity: 'demand' as const, msId: s.ms_shipment_id })),
    ];
  }

  type Body = { doc: string; form: string };
  const schema = {
    body: {
      type: 'object', required: ['doc', 'form'], additionalProperties: false,
      properties: { doc: { type: 'string', maxLength: 80 }, form: { type: 'string', maxLength: 80 } },
    },
  };

  async function find(u: AuthedUser, r: RequestRow, b: Body) {
    const doc = (await docs(u, r)).find((d) => d.key === b.doc);
    const form = doc && (await deps.msPrint!.forms(doc.entity)).find((f) => f.id === b.form);
    if (!doc || !form) return null;
    const label = formLabel(doc.entity, form.name);
    const title = `${label.title} ${doc.number}`.trim();
    return { doc, form, label, title, name: `${title}.pdf`.replace(/[\\/:*?"<>|]/g, ' ') };
  }
  const failed = (reply: FastifyReply, err: unknown) => {
    if (err instanceof MsError) return reply.code(502).send({ error: 'moysklad_failed', message: err.message });
    throw err;
  };

  app.get<{ Params: { id: string } }>('/requests/:id/forms', { preHandler: app.authenticate }, async (req, reply) => {
    const r = await printable(req.user!, req.params.id, reply);
    if (!r) return reply;
    try {
      const out = [];
      for (const d of await docs(req.user!, r)) {
        const forms = await deps.msPrint!.forms(d.entity);
        out.push({
          key: d.key, title: d.title, ...(d.sum === undefined ? {} : { sum: d.sum, orderSum: d.orderSum }),
          forms: forms.map((f) => { const l = formLabel(d.entity, f.name); return { id: f.id, name: l.title, forCustomer: canSend(l, r.vat_invoice), vat: l.customer === 'vat' }; }),
        });
      }
      return out;
    } catch (err) { return failed(reply, err); }
  });

  // Подготовить PDF для печати (сотруднику).
  app.post<{ Params: { id: string }; Body: Body }>('/requests/:id/print', { preHandler: app.authenticate, schema }, async (req, reply) => {
    const u = req.user!;
    const r = await printable(u, req.params.id, reply);
    if (!r) return reply;
    try {
      const x = await find(u, r, req.body);
      if (!x) return reply.code(404).send({ error: 'not_found' });
      const data = await deps.msPrint!.pdf(x.doc.entity, x.doc.msId, x.form);
      const now = clock().getTime();
      for (const [k, v] of ready) if (v.until < now) ready.delete(k);
      while (ready.size >= MAX_READY) ready.delete(ready.keys().next().value!);
      const key = randomBytes(18).toString('base64url');
      ready.set(key, { userId: u.id, name: x.name, data, until: now + TTL_MS });
      return { key, name: x.name, size: data.length };
    } catch (err) { return failed(reply, err); }
  });

  app.get<{ Params: { key: string } }>('/print/:key', { preHandler: app.authenticate }, async (req, reply) => {
    const f = ready.get(req.params.key);
    if (!f || f.userId !== req.user!.id || f.until < clock().getTime()) return reply.code(404).send({ error: 'not_found' });
    const size = f.data.length;
    const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    let from = 0;
    let to = size - 1;
    if (m) {
      from = Number(m[1]);
      to = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (from > to) return reply.code(416).header('content-range', `bytes */${size}`).send();
      reply.code(206).header('content-range', `bytes ${from}-${to}/${size}`);
    }
    reply.header('accept-ranges', 'bytes').header('content-type', 'application/pdf').header('cache-control', 'no-store').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    return f.data.subarray(from, to + 1);
  });

  // Электронная накладная: PDF уходит заказчику в переписку заявки.
  app.post<{ Params: { id: string }; Body: Body }>('/requests/:id/print/send', { preHandler: app.authenticate, schema }, async (req, reply) => {
    const u = req.user!;
    const r = await printable(u, req.params.id, reply);
    if (!r) return reply;
    if (u.role === 'picker') return reply.code(403).send({ error: 'forbidden' }); // переписку с заказчиком кладовщик не ведёт
    try {
      const x = await find(u, r, req.body);
      if (!x) return reply.code(404).send({ error: 'not_found' });
      if (!canSend(x.label, r.vat_invoice)) return reply.code(422).send({ error: 'internal_form' });
      // Цены заказчик видит только после отправки на подтверждение; заказ в МойСклад появляется ещё позже, но проверяем явно.
      if (!['assembly', 'partial', 'shipped'].includes(r.status)) return reply.code(409).send({ error: 'not_confirmed' });
      const data = await deps.msPrint!.pdf(x.doc.entity, x.doc.msId, x.form);
      await db.tx(async (q) => {
        const a = (await q.query<{ id: number }>(
          `INSERT INTO attachments (request_id, uploader_id, kind, mime, name, size, data) VALUES ($1, $2, 'file', 'application/pdf', $3, $4, $5) RETURNING id`,
          [r.id, u.id, x.name, data.length, data])).rows[0]!;
        await q.query('INSERT INTO messages (request_id, author_id, text, attachment_id) VALUES ($1, $2, $3, $4)', [r.id, u.id, x.title, a.id]);
        await addHistory(q, r.id, u.id, `${u.name} отправил(а) документ: ${x.title}`);
        await notifyUsers(q, await customersOfCompany(q, r.company_id), r.id, `Заявка №${r.id}: вам отправлен документ (${x.title})`);
      });
      return { ok: true };
    } catch (err) { return failed(reply, err); }
  });
}
