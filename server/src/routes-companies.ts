import type { FastifyInstance } from 'fastify';
import { canApproveCompany, canClaimCompany, canReassignCompany, canViewCompany } from './access.js';
import type { Deps } from './app.js';
import type { Queryable } from './db.js';
import { hashPassword, normalizeLogin, normalizePhone, PASSWORD_MIN } from './auth.js';
import { applyHints, findHintManager, loadHints, suggestHints } from './hints.js';
import { notifyCustomers } from './services.js';
import type { AccountStatus, CompanyInfo } from './types.js';

interface CompanyRow {
  id: number;
  name: string;
  status: AccountStatus;
  manager_id: number | null;
  manager_name: string | null;
  show_prices_early: boolean;
  ms_counterparty_id: string | null;
  vat_invoice: boolean;
  requested_at?: Date | null;
  decline_reason?: string | null;
  declined_name?: string | null;
  person?: string | null;
}

const STAFF_ROLES = ['manager', 'picker', 'admin', 'driver', 'logist'] as const;
type StaffRole = (typeof STAFF_ROLES)[number];
export const CREDENTIALS = {
  login: { type: 'string', maxLength: 60 }, password: { type: 'string', minLength: PASSWORD_MIN, maxLength: 200 }, phone: { type: 'string', maxLength: 40 },
} as const;

/** Новый сотрудник: нужен логин или телефон, чтобы было чем войти. Общее для админа (/staff) и логиста (/log/drivers). */
export async function createStaff(q: Queryable, b: { role: StaffRole; name: string; login?: string; password?: string; phone?: string }): Promise<{ id: number } | { code: number; error: string }> {
  const login = b.login?.trim() ? normalizeLogin(b.login) : undefined;
  if (login === null) return { code: 400, error: 'bad_login' };
  const phone = b.phone?.trim() ? normalizePhone(b.phone) : undefined;
  if (phone === null) return { code: 400, error: 'bad_phone' };
  if (!login && !phone) return { code: 422, error: 'no_login' };
  if (login && (await loginTaken(q, login))) return { code: 409, error: 'login_taken' };
  if (phone && (await phoneTaken(q, phone))) return { code: 409, error: 'phone_taken' };
  const hash = b.password === undefined ? null : await hashPassword(b.password);
  const r = await q.query<{ id: number }>(
    `INSERT INTO users (login, phone, name, role, status, password_hash) VALUES ($1, $2, $3, $4::user_role, 'approved', $5) RETURNING id`,
    [login ?? null, phone ?? null, b.name.trim(), b.role, hash],
  );
  return { id: r.rows[0]!.id };
}

export function parseId(s: string): number | null {
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Занят ли логин или телефон другим человеком. */
export async function loginTaken(q: Queryable, login: string, exceptId = 0): Promise<boolean> {
  return (await q.query('SELECT 1 FROM users WHERE login = $1 AND id <> $2', [login, exceptId])).rows.length > 0;
}
export async function phoneTaken(q: Queryable, phone: string, exceptId = 0): Promise<boolean> {
  return (await q.query('SELECT 1 FROM users WHERE phone = $1 AND id <> $2', [phone, exceptId])).rows.length > 0;
}

const toInfo = (c: CompanyRow): CompanyInfo => ({ id: c.id, status: c.status, managerId: c.manager_id });

async function loadCompany(q: Queryable, id: number, lock = false): Promise<CompanyRow | undefined> {
  const r = await q.query<CompanyRow>(
    `SELECT c.id, c.name, c.status, c.manager_id, m.name AS manager_name, c.show_prices_early, c.ms_counterparty_id, c.vat_invoice
     FROM companies c LEFT JOIN users m ON m.id = c.manager_id
     WHERE c.id = $1 ${lock ? 'FOR UPDATE OF c' : ''}`,
    [id],
  );
  return r.rows[0];
}

const present = (c: CompanyRow) => ({
  id: c.id,
  name: c.name,
  status: c.status,
  managerId: c.manager_id,
  managerName: c.manager_name,
  showPricesEarly: c.show_prices_early,
  msCounterpartyId: c.ms_counterparty_id,
  vatInvoice: c.vat_invoice,
});

export function registerCompanyRoutes(app: FastifyInstance, deps: Deps, _clock: () => Date): void {
  const { db } = deps;

  // Список клиентов: менеджер видит своих и ещё никем не взятых, админ видит всех.
  app.get('/companies', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved' || (u.role !== 'manager' && u.role !== 'admin')) return reply.code(403).send({ error: 'forbidden' });

    const r = await db.query<CompanyRow>(
      `SELECT c.id, c.name, c.status, c.manager_id, m.name AS manager_name, c.show_prices_early, c.ms_counterparty_id, c.vat_invoice, c.requested_at, c.decline_reason, d.name AS declined_name,
              CASE WHEN c.status = 'pending' THEN (SELECT concat_ws(', ', p.name, p.phone) FROM users p WHERE p.company_id = c.id ORDER BY p.id LIMIT 1) END AS person
       FROM companies c LEFT JOIN users m ON m.id = c.manager_id LEFT JOIN users d ON d.id = c.declined_by
       WHERE $1 = 'admin' OR c.manager_id = $2 OR c.manager_id IS NULL
       ORDER BY c.created_at DESC LIMIT 500`,
      [u.role, u.id],
    );
    // У ждущих решения показываем, кто ведёт клиента по списку хозяина, если выбран другой менеджер.
    return Promise.all(r.rows.map(async (c) => {
      const hint = c.status === 'pending' ? await findHintManager(db, c.name) : null;
      return {
        ...present(c), requestedAt: c.requested_at ?? null, person: c.person ?? null,
        declined: c.manager_id === null && c.declined_name ? { by: c.declined_name, reason: c.decline_reason } : null,
        listManager: hint && hint.managerId !== c.manager_id ? hint.managerName : null,
      };
    }));
  });

  // Менеджер берёт клиента, которого пока никто не ведёт. Дальше клиент только его.
  app.post<{ Params: { id: string } }>('/companies/:id/claim', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });

    const result = await db.tx(async (q) => {
      const c = await loadCompany(q, id, true);
      if (!c || !canViewCompany(u, toInfo(c))) return 'not_found' as const;
      if (!canClaimCompany(u, toInfo(c))) return c.manager_id !== null ? ('taken' as const) : ('forbidden' as const);

      await q.query('UPDATE companies SET manager_id = $1, declined_by = NULL, decline_reason = NULL WHERE id = $2', [u.id, id]);
      await q.query('INSERT INTO company_manager_history (company_id, from_manager_id, to_manager_id, changed_by) VALUES ($1, NULL, $2, $2)', [id, u.id]);
      return 'ok' as const;
    });

    if (result === 'not_found') return reply.code(404).send({ error: 'not_found' });
    if (result === 'taken') return reply.code(409).send({ error: 'already_assigned' });
    if (result === 'forbidden') return reply.code(403).send({ error: 'forbidden' });
    return { ok: true };
  });

  // Подтверждение компании открывает вход её сотрудникам. Менеджер подтверждает только своих клиентов.
  app.post<{ Params: { id: string } }>('/companies/:id/approve', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });

    const result = await db.tx(async (q) => {
      const c = await loadCompany(q, id, true);
      if (!c || !canViewCompany(u, toInfo(c))) return 'not_found' as const;
      if (!canApproveCompany(u, toInfo(c))) return 'forbidden' as const;

      await q.query(`UPDATE companies SET status = 'approved' WHERE id = $1`, [id]);
      const members = await q.query<{ id: number }>(
        `UPDATE users SET status = 'approved' WHERE company_id = $1 AND role = 'customer' AND status = 'pending' RETURNING id`,
        [id],
      );
      await notifyCustomers(q, members.rows.map((m) => m.id), null, 'Ваша компания подтверждена, можно создавать заявки');
      return 'ok' as const;
    });

    if (result === 'not_found') return reply.code(404).send({ error: 'not_found' });
    if (result === 'forbidden') return reply.code(403).send({ error: 'forbidden' });
    return { ok: true };
  });

  // Поиск контрагента в МойСклад по названию, чтобы выбрать его для компании. Менеджер, админ.
  app.get<{ Querystring: { q?: string } }>('/ms/counterparties', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved' || (u.role !== 'manager' && u.role !== 'admin')) return reply.code(403).send({ error: 'forbidden' });
    if (!deps.ms) return reply.code(503).send({ error: 'moysklad_disabled' });
    const q = (req.query.q ?? '').trim().slice(0, 100);
    if (q.length < 2) return [];
    try {
      return await deps.ms.searchCounterparties(q);
    } catch (err) {
      return reply.code(502).send({ error: 'moysklad_failed', message: err instanceof Error ? err.message : String(err) });
    }
  });

  // Связать компанию с контрагентом в МойСклад (на него создаются заказы и отгрузки). Менеджер клиента или админ.
  app.post<{ Params: { id: string }; Body: { msId: string } }>(
    '/companies/:id/ms-counterparty',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['msId'], additionalProperties: false, properties: { msId: { type: 'string', pattern: '^[0-9a-f-]{36}$' } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      if (!deps.ms) return reply.code(503).send({ error: 'moysklad_disabled' });

      const c = await loadCompany(db, id);
      if (!c || !canViewCompany(u, toInfo(c))) return reply.code(404).send({ error: 'not_found' });
      if (!canApproveCompany(u, toInfo(c))) return reply.code(403).send({ error: 'forbidden' });

      let cp: { id: string; name: string } | null;
      try {
        cp = await deps.ms.getCounterparty(req.body.msId);
      } catch (err) {
        return reply.code(502).send({ error: 'moysklad_failed', message: err instanceof Error ? err.message : String(err) });
      }
      if (!cp) return reply.code(422).send({ error: 'counterparty_not_found' });

      const taken = await db.query<{ id: number }>('SELECT id FROM companies WHERE ms_counterparty_id = $1 AND id <> $2', [cp.id, id]);
      if (taken.rows[0]) return reply.code(409).send({ error: 'counterparty_taken' });
      await db.query('UPDATE companies SET ms_counterparty_id = $2 WHERE id = $1', [id, cp.id]);
      return { ok: true, counterparty: cp };
    },
  );

  // Клиент берёт счёт с НДС: новые заявки компании оформляются в МойСклад с НДС 5%. Менеджер клиента или админ.
  app.patch<{ Params: { id: string }; Body: { vatInvoice: boolean } }>(
    '/companies/:id',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['vatInvoice'], additionalProperties: false, properties: { vatInvoice: { type: 'boolean' } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      const c = await loadCompany(db, id);
      if (!c || !canViewCompany(u, toInfo(c))) return reply.code(404).send({ error: 'not_found' });
      if (!canApproveCompany(u, toInfo(c))) return reply.code(403).send({ error: 'forbidden' });
      await db.query('UPDATE companies SET vat_invoice = $2 WHERE id = $1', [id, req.body.vatInvoice]);
      return { ok: true, vatInvoice: req.body.vatInvoice };
    },
  );

  // Люди компании-заказчика (для кода сброса пароля). Менеджер клиента или админ.
  app.get<{ Params: { id: string } }>('/companies/:id/users', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    const id = parseId(req.params.id);
    if (!id) return reply.code(404).send({ error: 'not_found' });
    const c = await loadCompany(db, id);
    if (!c || !canViewCompany(u, toInfo(c))) return reply.code(404).send({ error: 'not_found' });
    if (!canApproveCompany(u, toInfo(c))) return reply.code(403).send({ error: 'forbidden' });
    const r = await db.query<{ id: number; name: string; login: string | null; phone: string | null; status: string; position: string | null }>(`SELECT id, name, login, phone, status, position FROM users WHERE company_id = $1 ORDER BY id`, [id]);
    return r.rows;
  });

  // Сотрудники (для кода сброса пароля). Только админ.
  app.get('/staff', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
    const r = await db.query<{ id: number; name: string; login: string | null; phone: string | null; role: string; has_password: boolean }>(
      `SELECT id, name, login, phone, role, password_hash IS NOT NULL AS has_password FROM users WHERE role <> 'customer' ORDER BY role, name`,
    );
    return r.rows.map((x) => ({ id: x.id, name: x.name, login: x.login, phone: x.phone, role: x.role, hasPassword: x.has_password }));
  });

  // Добавить сотрудника. Только админ: задаёт логин и пароль и передаёт их человеку. Телефон — для связи (водителю нужен обязательно).
  app.post<{ Body: { role: StaffRole; name: string; login?: string; password?: string; phone?: string } }>(
    '/staff',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['role', 'name'], additionalProperties: false, properties: { role: { type: 'string', enum: STAFF_ROLES }, name: { type: 'string', minLength: 1, maxLength: 120 }, ...CREDENTIALS } } },
    },
    async (req, reply) => {
      if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
      const out = await createStaff(db, req.body);
      return 'error' in out ? reply.code(out.code).send({ error: out.error }) : reply.code(201).send(out);
    },
  );

  // Логин, пароль, телефон и роль сотрудника (меняет только админ; свою роль сменить нельзя, чтобы не остаться без админа).
  app.patch<{ Params: { id: string }; Body: { login?: string; password?: string; phone?: string; role?: StaffRole } }>(
    '/staff/:id',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', minProperties: 1, additionalProperties: false, properties: { ...CREDENTIALS, role: { type: 'string', enum: STAFF_ROLES } } } },
    },
    async (req, reply) => {
      if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      const cur = (await db.query<{ role: string }>(`SELECT role FROM users WHERE id = $1 AND role <> 'customer'`, [id])).rows[0];
      if (!cur) return reply.code(404).send({ error: 'not_found' });
      // Сначала всё проверяем, потом меняем: логин с занятым именем не должен оставить полдела.
      const login = req.body.login === undefined ? undefined : normalizeLogin(req.body.login);
      if (login === null) return reply.code(400).send({ error: 'bad_login' });
      if (login && (await loginTaken(db, login, id))) return reply.code(409).send({ error: 'login_taken' });
      const phone = req.body.phone === undefined ? undefined : normalizePhone(req.body.phone);
      if (phone === null) return reply.code(400).send({ error: 'bad_phone' });
      if (phone && (await phoneTaken(db, phone, id))) return reply.code(409).send({ error: 'phone_taken' });
      if (login) await db.query('UPDATE users SET login = $2 WHERE id = $1', [id, login]);
      if (phone) await db.query('UPDATE users SET phone = $2 WHERE id = $1', [id, phone]);
      if (req.body.password !== undefined) {
        const hash = await hashPassword(req.body.password);
        await db.tx(async (q) => {
          await q.query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1', [id, hash]);
          // Новый пароль закрывает прежние входы (свой собственный вход админа не трогаем).
          if (id !== req.user!.id) await q.query('DELETE FROM sessions WHERE user_id = $1', [id]);
        });
      }
      const role = req.body.role;
      if (role !== undefined && role !== cur.role) {
        if (id === req.user!.id) return reply.code(409).send({ error: 'own_role' });
        // Менеджер с клиентами: сначала передать клиентов, иначе они останутся без менеджера.
        if (cur.role === 'manager' && (await db.query('SELECT 1 FROM companies WHERE manager_id = $1', [id])).rows[0]) return reply.code(409).send({ error: 'has_clients' });
        await db.tx(async (q) => {
          await q.query('UPDATE users SET role = $2::user_role WHERE id = $1', [id, role]);
          // Новая роль — новые права: старые входы закрываем.
          await q.query('DELETE FROM sessions WHERE user_id = $1', [id]);
        });
      }
      return { ok: true };
    },
  );

  // Список «менеджер;клиент» вставкой текста (то же, что clients:load-hints + clients:apply-hints). Только админ.
  app.post<{ Body: { text: string } }>(
    '/hints',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', maxLength: 200000 } } } },
    },
    async (req, reply) => {
      if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
      const lines = req.body.text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const pairs: [string, string][] = [];
      for (const l of lines) {
        const i = l.indexOf(';');
        if (i < 1) return reply.code(422).send({ error: 'bad_line', line: l });
        pairs.push([l.slice(0, i).trim(), l.slice(i + 1).trim()]);
      }
      try {
        const out = await db.tx(async (q) => {
          const { saved } = await loadHints(q, pairs);
          const assigned = await applyHints(q);
          return { saved, assigned };
        });
        return { ...out, suggestions: await suggestHints(db) };
      } catch (err) {
        // Ошибка в списке (например, неизвестный менеджер): ничего не сохраняется, человеку — понятный текст.
        return reply.code(422).send({ error: 'bad_hints', message: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // Менеджеры, на которых можно переназначить клиента. Только админ.
  app.get('/staff/managers', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
    const r = await db.query<{ id: number; name: string }>(`SELECT id, name FROM users WHERE role = 'manager' AND status = 'approved' ORDER BY name`);
    return r.rows;
  });

  // Переназначение клиента другому менеджеру. Только админ.
  app.post<{ Params: { id: string }; Body: { managerId: number } }>(
    '/companies/:id/reassign',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', required: ['managerId'], additionalProperties: false, properties: { managerId: { type: 'integer', minimum: 1 } } } },
    },
    async (req, reply) => {
      const u = req.user!;
      if (!canReassignCompany(u)) return reply.code(403).send({ error: 'forbidden' });
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });

      const result = await db.tx(async (q) => {
        const c = await loadCompany(q, id, true);
        if (!c) return 'not_found' as const;
        const target = await q.query<{ id: number }>(`SELECT id FROM users WHERE id = $1 AND role = 'manager' AND status = 'approved'`, [req.body.managerId]);
        if (!target.rows[0]) return 'bad_manager' as const;

        await q.query('UPDATE companies SET manager_id = $1, declined_by = NULL, decline_reason = NULL WHERE id = $2', [req.body.managerId, id]);
        await q.query('INSERT INTO company_manager_history (company_id, from_manager_id, to_manager_id, changed_by) VALUES ($1, $2, $3, $4)', [
          id,
          c.manager_id,
          req.body.managerId,
          u.id,
        ]);
        return 'ok' as const;
      });

      if (result === 'not_found') return reply.code(404).send({ error: 'not_found' });
      if (result === 'bad_manager') return reply.code(422).send({ error: 'bad_manager' });
      return { ok: true };
    },
  );
}
