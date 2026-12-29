import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { canViewRequest } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import { MsError, type MsFormDoc } from './moysklad.js';
import { parseId } from './routes-companies.js';
import { companyInfo, loadRequest, requestInfo, type RequestRow } from './routes-requests.js';
import { addHistory, customersOfCompany, notifyUsers } from './services.js';

/**
 * Печатные формы: печатает сам МойСклад по своим шаблонам, приложение только берёт готовый PDF.
 * Формы счёта покупателю сюда намеренно не входят (см. CLAUDE.md, «ОТКАЗАНО»).
 */

/** Заказчику можно отправить только эти формы. Всё незнакомое — внутреннее (в «Сборщикам», например, видны поставщики). */
export const customerForm = (name: string, vatInvoice: boolean): boolean =>
  /^(заказ|расходная накладная|транспортная накладная)(?![а-яё])/i.test(name.trim()) ||
  // В этих формах печатается НДС: только клиентам, которые берут счёт с НДС, остальным НДС не показываем.
  (vatInvoice && /^(торг-12|упд|товарный чек|акт)(?![а-яё])/i.test(name.trim()));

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

  /** Документы заявки в МойСклад: заказ и отгрузки. */
  async function docs(r: RequestRow): Promise<{ key: string; title: string; entity: MsFormDoc; msId: string }[]> {
    const ships = (await db.query<{ id: number; number: string; ms_shipment_id: string }>(
      'SELECT id, number, ms_shipment_id FROM shipments WHERE request_id = $1 AND ms_shipment_id IS NOT NULL ORDER BY id', [r.id])).rows;
    return [
      ...(r.ms_order_id ? [{ key: 'order', title: `Заказ ${r.ms_order_name ?? ''}`.trim(), entity: 'customerorder' as const, msId: r.ms_order_id }] : []),
      ...ships.map((s) => ({ key: `ship-${s.id}`, title: `Отгрузка ${s.number}`, entity: 'demand' as const, msId: s.ms_shipment_id })),
    ];
  }

  type Body = { doc: string; form: string };
  const schema = {
    body: {
      type: 'object', required: ['doc', 'form'], additionalProperties: false,
      properties: { doc: { type: 'string', maxLength: 40 }, form: { type: 'string', maxLength: 80 } },
    },
  };

  async function find(r: RequestRow, b: Body) {
    const doc = (await docs(r)).find((d) => d.key === b.doc);
    const form = doc && (await deps.msPrint!.forms(doc.entity)).find((f) => f.id === b.form);
    return doc && form ? { doc, form, name: `${form.name} — ${doc.title}.pdf`.replace(/[\\/:*?"<>|]/g, ' ') } : null;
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
      for (const d of await docs(r)) {
        const forms = await deps.msPrint!.forms(d.entity);
        out.push({ key: d.key, title: d.title, forms: forms.map((f) => ({ id: f.id, name: f.name, forCustomer: customerForm(f.name, r.vat_invoice) })) });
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
      const x = await find(r, req.body);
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
      const x = await find(r, req.body);
      if (!x) return reply.code(404).send({ error: 'not_found' });
      if (!customerForm(x.form.name, r.vat_invoice)) return reply.code(422).send({ error: 'internal_form' });
      // Цены заказчик видит только после отправки на подтверждение; заказ в МойСклад появляется ещё позже, но проверяем явно.
      if (!['assembly', 'partial', 'shipped'].includes(r.status)) return reply.code(409).send({ error: 'not_confirmed' });
      const data = await deps.msPrint!.pdf(x.doc.entity, x.doc.msId, x.form);
      await db.tx(async (q) => {
        const a = (await q.query<{ id: number }>(
          `INSERT INTO attachments (request_id, uploader_id, kind, mime, name, size, data) VALUES ($1, $2, 'file', 'application/pdf', $3, $4, $5) RETURNING id`,
          [r.id, u.id, x.name, data.length, data])).rows[0]!;
        await q.query('INSERT INTO messages (request_id, author_id, text, attachment_id) VALUES ($1, $2, $3, $4)', [r.id, u.id, x.doc.title, a.id]);
        await addHistory(q, r.id, u.id, `${u.name} отправил(а) документ: ${x.doc.title}`);
        await notifyUsers(q, await customersOfCompany(q, r.company_id), r.id, `Заявка №${r.id}: вам отправлен документ (${x.doc.title})`);
      });
      return { ok: true };
    } catch (err) { return failed(reply, err); }
  });
}
