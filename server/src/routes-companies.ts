import type { FastifyInstance } from 'fastify';
import { canApproveCompany, canClaimCompany, canReassignCompany, canViewCompany } from './access.js';
import type { Deps } from './app.js';
import type { Queryable } from './db.js';
import { normalizePhone } from './auth.js';
import { applyHints, loadHints, suggestHints } from './hints.js';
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
}

export function parseId(s: string): number | null {
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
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
      `SELECT c.id, c.name, c.status, c.manager_id, m.name AS manager_name, c.show_prices_early, c.ms_counterparty_id, c.vat_invoice
       FROM companies c LEFT JOIN users m ON m.id = c.manager_id
       WHERE $1 = 'admin' OR c.manager_id = $2 OR c.manager_id IS NULL
       ORDER BY c.created_at DESC LIMIT 500`,
      [u.role, u.id],
    );
    return r.rows.map(present);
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

      await q.query('UPDATE companies SET manager_id = $1 WHERE id = $2', [u.id, id]);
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
    const r = await db.query<{ id: number; name: string; phone: string | null; status: string; position: string | null }>(`SELECT id, name, phone, status, position FROM users WHERE company_id = $1 ORDER BY id`, [id]);
    return r.rows;
  });

  // Сотрудники (для кода сброса пароля). Только админ.
  app.get('/staff', { preHandler: app.authenticate }, async (req, reply) => {
    if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
    const r = await db.query<{ id: number; name: string; phone: string | null; role: string; has_password: boolean }>(
      `SELECT id, name, phone, role, password_hash IS NOT NULL AS has_password FROM users WHERE role <> 'customer' ORDER BY role, name`,
    );
    return r.rows.map((x) => ({ id: x.id, name: x.name, phone: x.phone, role: x.role, hasPassword: x.has_password }));
  });

  // Добавить сотрудника (менеджера, сборщика, админа). Только админ. Пароль сотрудник задаст по коду сброса.
  app.post<{ Body: { role: 'manager' | 'picker' | 'admin' | 'driver' | 'logist'; name: string; phone: string } }>(
    '/staff',
    {
      preHandler: app.authenticate,
      schema: {
        body: {
          type: 'object',
          required: ['role', 'name', 'phone'],
          additionalProperties: false,
          properties: { role: { type: 'string', enum: ['manager', 'picker', 'admin', 'driver', 'logist'] }, name: { type: 'string', minLength: 1, maxLength: 120 }, phone: { type: 'string', maxLength: 40 } },
        },
      },
    },
    async (req, reply) => {
      if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
      const phone = normalizePhone(req.body.phone);
      if (!phone) return reply.code(400).send({ error: 'bad_phone' });
      if ((await db.query('SELECT 1 FROM users WHERE phone = $1', [phone])).rows[0]) return reply.code(409).send({ error: 'phone_taken' });
      const r = await db.query<{ id: number }>(`INSERT INTO users (phone, name, role, status) VALUES ($1, $2, $3::user_role, 'approved') RETURNING id`, [phone, req.body.name.trim(), req.body.role]);
      return reply.code(201).send({ id: r.rows[0]!.id });
    },
  );

  // Телефон сотрудника (например, у четырёх менеджеров из начальных данных его нет). Только админ.
  // Телефон и роль сотрудника (меняет только админ; свою роль сменить нельзя, чтобы не остаться без админа).
  app.patch<{ Params: { id: string }; Body: { phone?: string; role?: 'manager' | 'picker' | 'admin' | 'driver' | 'logist' } }>(
    '/staff/:id',
    {
      preHandler: app.authenticate,
      schema: { body: { type: 'object', minProperties: 1, additionalProperties: false, properties: {
        phone: { type: 'string', maxLength: 40 }, role: { type: 'string', enum: ['manager', 'picker', 'admin', 'driver', 'logist'] } } } },
    },
    async (req, reply) => {
      if (!canReassignCompany(req.user!)) return reply.code(403).send({ error: 'forbidden' });
      const id = parseId(req.params.id);
      if (!id) return reply.code(404).send({ error: 'not_found' });
      const cur = (await db.query<{ role: string }>(`SELECT role FROM users WHERE id = $1 AND role <> 'customer'`, [id])).rows[0];
      if (!cur) return reply.code(404).send({ error: 'not_found' });
      if (req.body.phone !== undefined) {
        const phone = normalizePhone(req.body.phone);
        if (!phone) return reply.code(400).send({ error: 'bad_phone' });
        if ((await db.query('SELECT 1 FROM users WHERE phone = $1 AND id <> $2', [phone, id])).rows[0]) return reply.code(409).send({ error: 'phone_taken' });
        await db.query('UPDATE users SET phone = $2 WHERE id = $1', [id, phone]);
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

        await q.query('UPDATE companies SET manager_id = $1 WHERE id = $2', [req.body.managerId, id]);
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
