import type { FastifyInstance } from 'fastify';
import { canApproveCompany, canViewCompany } from './access.js';
import type { Deps } from './app.js';
import { normalizePhone } from './auth.js';
import type { Queryable } from './db.js';
import { findHintManager } from './hints.js';
import { parseId, phoneTaken } from './routes-companies.js';
import { notifyUsers } from './services.js';
import type { AccountStatus } from './types.js';

/**
 * Заявка на ведение (решение хозяина 30.12.2026): заказчик заводит логин и пароль, затем указывает компанию и выбирает менеджера.
 * Компания сразу числится за выбранным менеджером и ждёт его решения; заявки на товар открываются после «Принять».
 */
interface AppRow { name: string; phone: string | null; position: string | null; company_id: number | null; company: string | null; manager_id: number | null; manager_name: string | null; declined_name: string | null; decline_reason: string | null }

/** Что видит заказчик, пока его не приняли: ещё не подавал, ждёт ответа или получил отказ. */
export async function loadApplication(q: Queryable, userId: number) {
  const a = (
    await q.query<AppRow>(
      `SELECT u.name, u.phone, u.position, u.company_id, c.name AS company, c.manager_id, m.name AS manager_name, d.name AS declined_name, c.decline_reason
       FROM users u LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN users m ON m.id = c.manager_id LEFT JOIN users d ON d.id = c.declined_by
       WHERE u.id = $1`,
      [userId],
    )
  ).rows[0]!;
  const declined = a.manager_id === null && a.declined_name !== null;
  return {
    state: a.company_id === null ? 'none' : declined ? 'declined' : 'sent',
    name: a.company_id === null ? '' : a.name, phone: a.phone, position: a.position, company: a.company,
    managerId: a.manager_id, managerName: a.manager_name,
    declinedBy: declined ? a.declined_name : null, reason: declined ? a.decline_reason : null,
  };
}

export function registerJoinRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;

  // Кого можно выбрать: только имена, без телефонов.
  app.get('/managers', { preHandler: app.authenticate }, async () =>
    (await db.query<{ id: number; name: string }>(`SELECT id, name FROM users WHERE role = 'manager' AND status = 'approved' ORDER BY name`)).rows);

  // Подать заявку на ведение или поменять её, пока менеджер не ответил. managerId = null — «не знаю, кто мой менеджер»: увидят все.
  app.post<{ Body: { name: string; company: string; phone: string; position: 'company_head' | 'project_head'; managerId: number | null } }>(
    '/me/application',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['name', 'company', 'phone', 'position', 'managerId'], additionalProperties: false, properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 }, company: { type: 'string', minLength: 1, maxLength: 160 }, phone: { type: 'string', maxLength: 40 },
        position: { type: 'string', enum: ['company_head', 'project_head'] }, managerId: { type: ['integer', 'null'], minimum: 1 } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      if (u.role !== 'customer' || u.status !== 'pending') return reply.code(409).send({ error: 'already_approved' });
      const name = req.body.name.trim(), company = req.body.company.trim();
      if (!name || !company) return reply.code(422).send({ error: 'profile_required' });
      const phone = normalizePhone(req.body.phone);
      if (!phone) return reply.code(400).send({ error: 'bad_phone' });
      if (await phoneTaken(db, phone, u.id)) return reply.code(409).send({ error: 'phone_taken' });

      const out = await db.tx(async (q) => {
        // «Не знаю, кто мой менеджер»: если клиент есть в списке хозяина под точно таким названием, отдаём его менеджеру.
        const hint = await findHintManager(q, company);
        const managerId = req.body.managerId ?? hint?.managerId ?? null;
        // Блокируем человека: двойное нажатие не создаст две компании.
        const me = (await q.query<{ company_id: number | null; status: AccountStatus }>('SELECT company_id, status FROM users WHERE id = $1 FOR UPDATE', [u.id])).rows[0]!;
        if (me.status !== 'pending') return 'already_approved' as const;
        if (managerId !== null && !(await q.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'manager' AND status = 'approved'`, [managerId])).rows[0]) return 'bad_manager' as const;
        let companyId = me.company_id, before: number | null = null, fresh = true;
        if (companyId === null) {
          // Новая компания — всегда отдельная запись: по названию к существующей не привязываем, иначе можно увидеть чужие заявки.
          companyId = (await q.query<{ id: number }>(`INSERT INTO companies (name, status, manager_id, requested_at) VALUES ($1, 'pending', $2, now()) RETURNING id`, [company, managerId])).rows[0]!.id;
        } else {
          const c = (await q.query<{ status: AccountStatus; manager_id: number | null; declined_by: number | null }>('SELECT status, manager_id, declined_by FROM companies WHERE id = $1 FOR UPDATE', [companyId])).rows[0]!;
          if (c.status !== 'pending') return 'already_approved' as const;
          before = c.manager_id;
          fresh = c.declined_by !== null || c.manager_id !== managerId;
          await q.query('UPDATE companies SET name = $2, manager_id = $3, requested_at = now(), declined_by = NULL, decline_reason = NULL WHERE id = $1', [companyId, company, managerId]);
        }
        await q.query('UPDATE users SET name = $2, phone = $3, position = $4, company_id = $5 WHERE id = $1', [u.id, name, phone, req.body.position, companyId]);
        if (before !== managerId) await q.query('INSERT INTO company_manager_history (company_id, from_manager_id, to_manager_id, changed_by) VALUES ($1, $2, $3, $4)', [companyId, before, managerId, req.body.managerId === null ? null : u.id]);
        if (fresh) {
          const to = managerId !== null ? [managerId] : (await q.query<{ id: number }>(`SELECT id FROM users WHERE role = 'manager' AND status = 'approved'`)).rows.map((x) => x.id);
          await notifyUsers(q, to, null, `Заявка на ведение: «${company}», ${name}, ${phone}. Откройте «Клиенты»`);
          // По списку хозяина этого клиента ведёт другой менеджер: пусть админ увидит сразу.
          if (hint && managerId !== null && hint.managerId !== managerId) {
            const admins = (await q.query<{ id: number }>(`SELECT id FROM users WHERE role = 'admin' AND status = 'approved'`)).rows.map((x) => x.id);
            await notifyUsers(q, admins, null, `«${company}» просится к другому менеджеру: по списку клиента ведёт ${hint.managerName}. Проверьте в «Клиентах»`);
          }
        }
        return 'ok' as const;
      });
      if (out === 'already_approved') return reply.code(409).send({ error: out });
      if (out === 'bad_manager') return reply.code(422).send({ error: out });
      return loadApplication(db, u.id);
    },
  );

  // Отказать в ведении: заказчик видит причину и выбирает другого менеджера. Менеджер, к которому пришла заявка, или админ.
  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/companies/:id/decline',
    { preHandler: app.authenticate, schema: { body: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } } } },
    async (req, reply) => {
      const u = req.user!, id = parseId(req.params.id), reason = req.body.reason.trim();
      if (!id) return reply.code(404).send({ error: 'not_found' });
      if (!reason) return reply.code(422).send({ error: 'reason_required' });
      const out = await db.tx(async (q) => {
        const c = (await q.query<{ status: AccountStatus; manager_id: number | null }>('SELECT status, manager_id FROM companies WHERE id = $1 FOR UPDATE', [id])).rows[0];
        const info = c && { id, status: c.status, managerId: c.manager_id };
        if (!info || !canViewCompany(u, info)) return 'not_found' as const;
        if (!canApproveCompany(u, info)) return 'forbidden' as const;
        if (c.status !== 'pending') return 'already_approved' as const;
        await q.query('UPDATE companies SET manager_id = NULL, declined_by = $2, decline_reason = $3 WHERE id = $1', [id, u.id, reason]);
        await q.query('INSERT INTO company_manager_history (company_id, from_manager_id, to_manager_id, changed_by) VALUES ($1, $2, NULL, $3)', [id, c.manager_id, u.id]);
        const people = (await q.query<{ id: number }>(`SELECT id FROM users WHERE company_id = $1 AND role = 'customer'`, [id])).rows.map((x) => x.id);
        await notifyUsers(q, people, null, `${u.name} не сможет вести вашу компанию: ${reason}. Выберите другого менеджера`);
        return 'ok' as const;
      });
      if (out === 'ok') return { ok: true };
      return reply.code(out === 'not_found' ? 404 : out === 'forbidden' ? 403 : 409).send({ error: out });
    },
  );
}
