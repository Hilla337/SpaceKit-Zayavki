import type { FastifyInstance, FastifyReply } from 'fastify';
import { canViewRequest } from './access.js';
import type { AuthedUser, Deps } from './app.js';
import type { Queryable } from './db.js';
import { parseId } from './routes-companies.js';
import { companyInfo, loadRequest, requestInfo, type RequestRow } from './routes-requests.js';
import { addHistory, customersOfCompany, notifyUsers, staffOfCompany } from './services.js';

/**
 * Претензии по доставленному товару: повреждено, не тот товар, не всё привезли, другое.
 * Создаёт заказчик (или менеджер, админ, логист за него), фото/видео обязательны для «повреждено» и «не тот товар».
 * Разбирают менеджер клиента, админ, логист и кладовщик: «В работе» → «Решена» / «Отклонена» (с ответом заказчику).
 */
export const CLAIM_KINDS = { damaged: 'Повреждён товар', wrong: 'Привезли не тот товар', missing: 'Привезли не всё', other: 'Другое' } as const;
export type ClaimKind = keyof typeof CLAIM_KINDS;
export type ClaimStatus = 'open' | 'work' | 'resolved' | 'rejected';
const STATUS_TEXT: Record<ClaimStatus, string> = { open: 'новая', work: 'в работе', resolved: 'решена', rejected: 'отклонена' };
const NEED_PHOTO: ClaimKind[] = ['damaged', 'wrong'];

interface ClaimRow {
  id: number; request_id: number; company_id: number; company_name: string; manager_name: string | null; created_by: number; author: string; author_role: string;
  kind: ClaimKind; text: string; status: ClaimStatus; resolution: string | null; resolver: string | null; resolved_at: Date | null; created_at: Date; updated_at: Date;
}
const CLAIM_SELECT = `
  SELECT cl.id, cl.request_id, r.company_id, c.name AS company_name, m.name AS manager_name, cl.created_by, a.name AS author, a.role::text AS author_role,
         cl.kind, cl.text, cl.status, cl.resolution, rb.name AS resolver, cl.resolved_at, cl.created_at, cl.updated_at
  FROM claims cl JOIN requests r ON r.id = cl.request_id JOIN companies c ON c.id = r.company_id
  LEFT JOIN users m ON m.id = c.manager_id JOIN users a ON a.id = cl.created_by LEFT JOIN users rb ON rb.id = cl.resolved_by`;

const isHandler = (u: AuthedUser) => u.status === 'approved' && ['admin', 'logist', 'picker', 'manager'].includes(u.role);
/** Разбирать претензию: админ, логист, кладовщик — любые; менеджер — своих клиентов. */
const canHandle = (u: AuthedUser, r: Pick<RequestRow, 'manager_id'>) =>
  u.status === 'approved' && (['admin', 'logist', 'picker'].includes(u.role) || (u.role === 'manager' && r.manager_id === u.id));
/** Сообщить о проблеме: заказчик этой компании, менеджер клиента, админ, логист (у кладовщика нет загрузки файлов в переписку). */
const canCreate = (u: AuthedUser, r: Pick<RequestRow, 'manager_id'>) =>
  u.status === 'approved' && (u.role === 'customer' || u.role === 'admin' || u.role === 'logist' || (u.role === 'manager' && r.manager_id === u.id));

async function present(q: Queryable, rows: ClaimRow[], staff: boolean) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = (await q.query<{ claim_id: number; item_id: number; qty: string | null; name: string; unit: string | null }>(
    `SELECT ci.claim_id, ci.item_id, ci.qty, coalesce(cat.name, i.name) AS name, i.unit FROM claim_items ci JOIN request_items i ON i.id = ci.item_id
     LEFT JOIN catalog cat ON cat.id = i.sku_id WHERE ci.claim_id = ANY($1::bigint[]) ORDER BY i.id`, [ids])).rows;
  const media = (await q.query<{ claim_id: number; message_id: number; attachment_id: number; kind: string; mime: string; name: string }>(
    `SELECT cm.claim_id, cm.message_id, f.id AS attachment_id, f.kind, f.mime, f.name FROM claim_messages cm JOIN messages m ON m.id = cm.message_id
     JOIN attachments f ON f.id = m.attachment_id WHERE cm.claim_id = ANY($1::bigint[]) AND m.deleted_at IS NULL ORDER BY cm.message_id`, [ids])).rows;
  return rows.map((r) => ({
    id: r.id, requestId: r.request_id, companyName: r.company_name, ...(staff ? { managerName: r.manager_name } : {}),
    author: r.author, authorRole: r.author_role, kind: r.kind, kindLabel: CLAIM_KINDS[r.kind], text: r.text, status: r.status,
    resolution: r.resolution, resolver: r.resolver, resolvedAt: r.resolved_at, createdAt: r.created_at, updatedAt: r.updated_at,
    items: items.filter((x) => Number(x.claim_id) === Number(r.id)).map((x) => ({ id: x.item_id, name: x.name, qty: x.qty === null ? null : Number(x.qty), unit: x.unit })),
    media: media.filter((x) => Number(x.claim_id) === Number(r.id)).map((x) => ({ id: x.attachment_id, messageId: x.message_id, kind: x.kind, mime: x.mime, name: x.name })),
  }));
}

/** Кому сообщать о претензии со стороны компании: менеджер клиента и логисты. */
async function claimStaff(q: Queryable, companyId: number): Promise<number[]> {
  const logists = (await q.query<{ id: number }>(`SELECT id FROM users WHERE role = 'logist' AND status = 'approved'`)).rows.map((x) => x.id);
  return [...(await staffOfCompany(q, companyId)), ...logists];
}

export function registerClaimRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;
  const nf = (reply: FastifyReply) => reply.code(404).send({ error: 'not_found' });

  async function viewable(u: AuthedUser, rawId: string) {
    const id = parseId(rawId);
    const r = id ? await loadRequest(db, id) : undefined;
    return r && canViewRequest(u, requestInfo(r), companyInfo(r)) ? r : undefined;
  }

  app.get<{ Params: { id: string } }>('/requests/:id/claims', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const r = await viewable(u, req.params.id);
    if (!r || u.role === 'driver') return nf(reply);
    const rows = (await db.query<ClaimRow>(`${CLAIM_SELECT} WHERE cl.request_id = $1 ORDER BY cl.id DESC`, [r.id])).rows;
    return present(db, rows, u.role !== 'customer');
  });

  app.post<{ Params: { id: string }; Body: { kind: ClaimKind; text: string; items?: { id: number; qty?: number }[]; attachmentIds?: number[] } }>(
    '/requests/:id/claims',
    { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['kind', 'text'], additionalProperties: false, properties: {
      kind: { type: 'string', enum: Object.keys(CLAIM_KINDS) }, text: { type: 'string', maxLength: 2000 },
      items: { type: 'array', maxItems: 200, items: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'integer', minimum: 1 }, qty: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 } } } },
      attachmentIds: { type: 'array', maxItems: 30, items: { type: 'integer', minimum: 1 } } } } } },
    async (req, reply) => {
      const u = req.user!;
      const r = await viewable(u, req.params.id);
      if (!r) return nf(reply);
      if (!canCreate(u, r)) return reply.code(403).send({ error: 'forbidden' });
      // Претензия — по привезённому: заявка отгружена (целиком или частично) или доставка по ней уже закрыта.
      const delivered = ['partial', 'shipped'].includes(r.status) || !!(await db.query(
        `SELECT 1 FROM trip_stops WHERE request_id = $1 AND status IN ('done', 'partial')`, [r.id])).rows[0];
      if (!delivered) return reply.code(409).send({ error: 'not_delivered' });
      const b = req.body;
      const text = b.text.trim();
      if (!text) return reply.code(422).send({ error: 'text_required' });
      const atts = [...new Set(b.attachmentIds ?? [])];
      if (NEED_PHOTO.includes(b.kind) && !atts.length) return reply.code(422).send({ error: 'photo_required' });
      const ok = (await db.query<{ id: number }>(
        `SELECT id FROM attachments f WHERE id = ANY($1::bigint[]) AND request_id = $2 AND uploader_id = $3 AND octet_length(data) = size
         AND NOT EXISTS (SELECT 1 FROM messages WHERE attachment_id = f.id)`, [atts, r.id, u.id])).rows;
      if (ok.length !== atts.length) return reply.code(422).send({ error: 'bad_attachment' });
      const itemIds = [...new Map((b.items ?? []).map((x) => [x.id, x])).values()];
      if (itemIds.length) {
        const own = (await db.query<{ id: number }>('SELECT id FROM request_items WHERE request_id = $1 AND id = ANY($2::bigint[])', [r.id, itemIds.map((x) => x.id)])).rows;
        if (own.length !== itemIds.length) return reply.code(422).send({ error: 'bad_items' });
      }

      const id = await db.tx(async (q) => {
        const cid = (await q.query<{ id: number }>('INSERT INTO claims (request_id, created_by, kind, text) VALUES ($1, $2, $3, $4) RETURNING id', [r.id, u.id, b.kind, text])).rows[0]!.id;
        for (const it of itemIds) await q.query('INSERT INTO claim_items (claim_id, item_id, qty) VALUES ($1, $2, $3)', [cid, it.id, it.qty ?? null]);
        // В переписку: текст претензии и файлы (по одному сообщению на файл, как в чате).
        const msgText = `Претензия №${cid}: ${CLAIM_KINDS[b.kind].toLowerCase()}\n${text}`;
        const list = atts.length ? atts : [null];
        for (let i = 0; i < list.length; i++) {
          const m = await q.query<{ id: number }>('INSERT INTO messages (request_id, author_id, text, attachment_id) VALUES ($1, $2, $3, $4) RETURNING id',
            [r.id, u.id, i === 0 ? msgText : null, list[i]]);
          await q.query('INSERT INTO claim_messages (claim_id, message_id) VALUES ($1, $2)', [cid, m.rows[0]!.id]);
        }
        await addHistory(q, r.id, u.id, `${u.name}: претензия №${cid} (${CLAIM_KINDS[b.kind].toLowerCase()})`);
        const notice = `Заявка №${r.id}: претензия №${cid} — ${CLAIM_KINDS[b.kind].toLowerCase()}`;
        const others = u.role === 'customer' ? await claimStaff(q, r.company_id) : [...(await customersOfCompany(q, r.company_id)), ...(await claimStaff(q, r.company_id))];
        await notifyUsers(q, others.filter((x) => x !== u.id), r.id, notice);
        return cid;
      });
      return reply.code(201).send({ id });
    },
  );

  // Список претензий для разбора: админ, логист, кладовщик — все; менеджер — своих клиентов.
  app.get<{ Querystring: { status?: string } }>('/claims', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (!isHandler(u)) return reply.code(403).send({ error: 'forbidden' });
    const st = req.query.status;
    const params: unknown[] = [];
    const where: string[] = [];
    if (u.role === 'manager') { params.push(u.id); where.push(`c.manager_id = $${params.length}`); }
    if (st === 'active') where.push(`cl.status IN ('open', 'work')`);
    else if (st === 'closed') where.push(`cl.status IN ('resolved', 'rejected')`);
    const rows = (await db.query<ClaimRow>(`${CLAIM_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY (cl.status IN ('open', 'work')) DESC, cl.id DESC LIMIT 300`, params)).rows;
    return present(db, rows, true);
  });

  app.patch<{ Params: { id: string }; Body: { status: ClaimStatus; resolution?: string } }>(
    '/claims/:id',
    { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['status'], additionalProperties: false, properties: {
      status: { type: 'string', enum: ['open', 'work', 'resolved', 'rejected'] }, resolution: { type: 'string', maxLength: 2000 } } } } },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      const cl = id ? (await db.query<{ id: number; request_id: number; status: ClaimStatus }>('SELECT id, request_id, status FROM claims WHERE id = $1', [id])).rows[0] : undefined;
      const r = cl ? await loadRequest(db, cl.request_id) : undefined;
      if (!cl || !r || !canViewRequest(u, requestInfo(r), companyInfo(r))) return nf(reply);
      if (!canHandle(u, r)) return reply.code(403).send({ error: 'forbidden' });
      const { status } = req.body;
      const resolution = req.body.resolution?.trim() || null;
      const closing = status === 'resolved' || status === 'rejected';
      if (closing && !resolution) return reply.code(422).send({ error: 'resolution_required' });
      if (status === cl.status && !closing) return { ok: true };
      await db.tx(async (q) => {
        await q.query(
          `UPDATE claims SET status = $2, resolution = CASE WHEN $3::text IS NULL THEN resolution ELSE $3 END, updated_at = now(),
             resolved_by = CASE WHEN $4 THEN $5::bigint ELSE NULL END, resolved_at = CASE WHEN $4 THEN now() ELSE NULL END WHERE id = $1`,
          [cl.id, status, resolution, closing, u.id]);
        const label = `претензия №${cl.id} ${STATUS_TEXT[status]}${closing ? `: ${resolution}` : ''}`;
        await addHistory(q, r.id, u.id, `${u.name}: ${label}`);
        await notifyUsers(q, (await customersOfCompany(q, r.company_id)).filter((x) => x !== u.id), r.id, `Заявка №${r.id}: ${label}`);
        if (closing) await q.query('INSERT INTO messages (request_id, author_id, text) VALUES ($1, $2, $3)', [r.id, u.id, `Претензия №${cl.id} ${STATUS_TEXT[status]}: ${resolution}`]);
      });
      return { ok: true };
    },
  );
}

/** Для сводки: претензии по клиентам в области видимости (scope — условие на компанию c, как в routes-stats). */
export async function claimStats(q: Queryable, scope: string, params: unknown[], tsFrom: string, tsTo: string, periodParams: unknown[]) {
  const open = Number((await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM claims cl JOIN requests r ON r.id = cl.request_id JOIN companies c ON c.id = r.company_id WHERE ${scope} AND cl.status IN ('open', 'work')`, params)).rows[0]!.n);
  const period = (await q.query<{ kind: ClaimKind; n: number }>(
    `SELECT cl.kind, count(*)::int AS n FROM claims cl JOIN requests r ON r.id = cl.request_id JOIN companies c ON c.id = r.company_id
     WHERE ${scope} AND cl.created_at BETWEEN ${tsFrom} AND ${tsTo} GROUP BY cl.kind`, [...params, ...periodParams])).rows;
  return { open, created: period.reduce((a, x) => a + x.n, 0), byKind: period.map((x) => ({ kind: x.kind, label: CLAIM_KINDS[x.kind], count: x.n })) };
}
