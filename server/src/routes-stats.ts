import type { FastifyInstance } from 'fastify';
import type { Deps } from './app.js';
import type { Queryable } from './db.js';
import { notifyUsers, staffOfCompany } from './services.js';
import { claimStats } from './routes-claims.js';
import type { RequestStatus } from './types.js';

/**
 * Сводка руководителя и менеджера (docs/research-logistics-crm.md, раздел 3): деньги, воронка, скорость ответа,
 * зависшие заявки и «спящие» клиенты. Всё считается из заявок и журнала статусов (миграция 018), ничего вручную.
 * Админ видит всех (можно выбрать менеджера), менеджер — только своих клиентов.
 */

/** Сколько часов заявка может стоять в статусе, прежде чем считается зависшей. */
export const STUCK_HOURS: Partial<Record<RequestStatus, number>> = { new: 2, work: 24, confirm: 48, assembly: 72 };
const STUCK_TEXT: Partial<Record<RequestStatus, string>> = {
  new: 'новая заявка без ответа',
  work: 'заявка в работе без движения',
  confirm: 'заказчик не подтверждает, позвоните',
  assembly: 'заявка на сборке без отгрузки',
};
/** Клиент «спит», если не заказывал столько дней. */
export const SLEEP_DAYS = 30;

const SUM = `(SELECT coalesce(sum(i.qty * i.price), 0) FROM request_items i WHERE i.request_id = r.id)`;
/** Когда заявка вошла в текущий статус. */
const SINCE = `(SELECT max(l.at) FROM request_status_log l WHERE l.request_id = r.id)`;
const STUCK_COND = `(${Object.entries(STUCK_HOURS).map(([s, h]) => `(r.status = '${s}' AND ${SINCE} < now() - interval '${h} hours')`).join(' OR ')})`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const msk = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
const median = (l: number[]) => {
  if (!l.length) return null;
  const s = [...l].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Зависшие заявки (для сводки и напоминаний). scope — условие на компанию c. */
async function stuckList(q: Queryable, scope: string, params: unknown[]) {
  return (await q.query<{ id: number; status: RequestStatus; company: string; manager: string | null; since: Date; sum: string }>(
    `SELECT r.id, r.status, c.name AS company, m.name AS manager, ${SINCE} AS since, ${SUM} AS sum
     FROM requests r JOIN companies c ON c.id = r.company_id LEFT JOIN users m ON m.id = c.manager_id
     WHERE ${STUCK_COND} AND ${scope} ORDER BY since LIMIT 100`, params)).rows;
}

export function registerStatsRoutes(app: FastifyInstance, deps: Deps): void {
  const { db } = deps;
  const clock = deps.clock ?? (() => new Date());

  app.get<{ Querystring: { from?: string; to?: string; manager?: string } }>('/stats/sales', { preHandler: app.authenticate }, async (req, reply) => {
    const u = req.user!;
    if (u.status !== 'approved' || (u.role !== 'admin' && u.role !== 'manager')) return reply.code(403).send({ error: 'forbidden' });
    const now = clock();
    const today = msk(now);
    const from = req.query.from && DAY.test(req.query.from) ? req.query.from : `${today.slice(0, 8)}01`;
    const to = req.query.to && DAY.test(req.query.to) && req.query.to >= from ? req.query.to : today;
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400_000) + 1;
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(from, -days);
    // Менеджер видит только своих клиентов; админ — всех или выбранного менеджера.
    const managerId = u.role === 'manager' ? u.id : req.query.manager && /^\d+$/.test(req.query.manager) ? Number(req.query.manager) : null;
    const scope = managerId === null ? 'TRUE' : 'c.manager_id = $1';
    const base: unknown[] = managerId === null ? [] : [managerId];
    const p = (...more: unknown[]) => [...base, ...more];
    const n0 = base.length;
    // Границы периода по московскому времени.
    const tsFrom = (k: number) => `($${n0 + k}::date - interval '3 hours')`;
    const tsTo = (k: number) => `($${n0 + k}::date + interval '21 hours')`;

    // Деньги: подтверждённые за период (первый переход на сборку), без отменённых потом.
    const money = async (f: string, t: string) => {
      const r = (await db.query<{ n: number; sum: string }>(
        `SELECT count(*)::int AS n, coalesce(sum(${SUM}), 0) AS sum FROM requests r JOIN companies c ON c.id = r.company_id
         WHERE ${scope} AND r.status <> 'cancelled'
           AND (SELECT min(l.at) FROM request_status_log l WHERE l.request_id = r.id AND l.to_status = 'assembly') BETWEEN ${tsFrom(1)} AND ${tsTo(2)}`,
        p(f, t))).rows[0]!;
      return { count: r.n, sum: r2(Number(r.sum)), avg: r.n ? r2(Number(r.sum) / r.n) : null };
    };
    const cur = await money(from, to);
    const prev = await money(prevFrom, prevTo);
    const shipped = Number((await db.query<{ sum: string }>(
      `SELECT coalesce(sum(i.qty * i.price), 0) AS sum FROM shipments s JOIN shipment_items si ON si.shipment_id = s.id JOIN request_items i ON i.id = si.item_id
       JOIN requests r ON r.id = s.request_id JOIN companies c ON c.id = r.company_id
       WHERE ${scope} AND s.created_at BETWEEN ${tsFrom(1)} AND ${tsTo(2)}`, p(from, to))).rows[0]!.sum);

    // В работе сейчас: по статусам.
    const pipeline = (await db.query<{ status: RequestStatus; n: number; sum: string }>(
      `SELECT r.status, count(*)::int AS n, coalesce(sum(${SUM}), 0) AS sum FROM requests r JOIN companies c ON c.id = r.company_id
       WHERE ${scope} AND r.status IN ('new', 'work', 'confirm', 'assembly', 'partial') GROUP BY r.status`, p())).rows
      .map((x) => ({ status: x.status, count: x.n, sum: r2(Number(x.sum)) }));

    // Воронка по заявкам, созданным за период, и скорость первого ответа менеджера.
    const created = (await db.query<{ id: number; manager_id: number | null; status: RequestStatus; created_at: Date; reached: RequestStatus[]; answered: Date | null; shipped_at: Date | null }>(
      `SELECT r.id, c.manager_id, r.status, r.created_at,
              (SELECT array_agg(DISTINCT l.to_status::text) FROM request_status_log l WHERE l.request_id = r.id) AS reached,
              LEAST(
                (SELECT min(l.at) FROM request_status_log l WHERE l.request_id = r.id AND l.from_status = 'new' AND l.to_status <> 'cancelled'),
                (SELECT min(m.created_at) FROM messages m JOIN users a ON a.id = m.author_id WHERE m.request_id = r.id AND a.role IN ('manager', 'admin'))
              ) AS answered,
              (SELECT min(l.at) FROM request_status_log l WHERE l.request_id = r.id AND l.to_status = 'shipped') AS shipped_at
       FROM requests r JOIN companies c ON c.id = r.company_id
       WHERE ${scope} AND r.created_at BETWEEN ${tsFrom(1)} AND ${tsTo(2)}`, p(from, to))).rows;
    const has = (r: { reached: RequestStatus[] | null }, s: RequestStatus) => (r.reached ?? []).includes(s);
    const funnel = {
      created: created.length,
      sent: created.filter((r) => has(r, 'confirm')).length,
      confirmed: created.filter((r) => has(r, 'assembly')).length,
      shipped: created.filter((r) => r.status === 'shipped').length,
      cancelled: created.filter((r) => r.status === 'cancelled').length,
    };
    const respMin = (l: typeof created) => l.filter((r) => r.answered).map((r) => (new Date(r.answered!).getTime() - new Date(r.created_at).getTime()) / 60000);
    const resp = respMin(created);
    const response = {
      medianMin: resp.length ? Math.round(median(resp)!) : null,
      within30: resp.length ? Math.round((resp.filter((m) => m <= 30).length / resp.length) * 100) : null,
      waiting: created.filter((r) => !r.answered && r.status === 'new').length,
    };
    // Цикл: от создания до полной отгрузки (по заявкам, отгруженным за период).
    const cyc = (await db.query<{ d: number }>(
      `SELECT EXTRACT(EPOCH FROM (l.at - r.created_at)) / 86400 AS d FROM request_status_log l JOIN requests r ON r.id = l.request_id JOIN companies c ON c.id = r.company_id
       WHERE ${scope} AND l.to_status = 'shipped' AND l.at BETWEEN ${tsFrom(1)} AND ${tsTo(2)}`, p(from, to))).rows.map((x) => Number(x.d));
    const cycleDays = cyc.length ? Math.round(median(cyc)! * 10) / 10 : null;

    // Зависшие и «спящие».
    const stuck = (await stuckList(db, scope, p())).map((r) => ({
      id: r.id, status: r.status, company: r.company, manager: r.manager, hours: Math.floor((now.getTime() - new Date(r.since).getTime()) / 3600_000), sum: r2(Number(r.sum)),
    }));
    const sleeping = (await db.query<{ id: number; name: string; manager: string | null; last: Date; orders: number; total: string }>(
      `SELECT c.id, c.name, m.name AS manager, max(r.created_at) AS last, count(*)::int AS orders, coalesce(sum(${SUM}), 0) AS total
       FROM companies c JOIN requests r ON r.company_id = c.id LEFT JOIN users m ON m.id = c.manager_id
       WHERE ${scope} AND c.status = 'approved' AND r.status <> 'cancelled'
       GROUP BY c.id, c.name, m.name HAVING max(r.created_at) < now() - interval '${SLEEP_DAYS} days'
       ORDER BY total DESC LIMIT 30`, p())).rows
      .map((x) => ({ id: x.id, name: x.name, manager: x.manager, last: x.last, days: Math.floor((now.getTime() - new Date(x.last).getTime()) / 86400_000), orders: x.orders, total: r2(Number(x.total)) }));

    // По менеджерам (только админу и только когда менеджер не выбран).
    let managers: unknown[] | undefined;
    if (u.role === 'admin' && managerId === null) {
      const ms = (await db.query<{ id: number; name: string; clients: number }>(
        `SELECT u.id, u.name, (SELECT count(*)::int FROM companies c WHERE c.manager_id = u.id) AS clients
         FROM users u WHERE u.role = 'manager' AND u.status = 'approved' ORDER BY u.name`)).rows;
      const conf = (await db.query<{ mid: number | null; n: number; sum: string }>(
        `SELECT c.manager_id AS mid, count(*)::int AS n, coalesce(sum(${SUM}), 0) AS sum FROM requests r JOIN companies c ON c.id = r.company_id
         WHERE r.status <> 'cancelled' AND (SELECT min(l.at) FROM request_status_log l WHERE l.request_id = r.id AND l.to_status = 'assembly') BETWEEN ($1::date - interval '3 hours') AND ($2::date + interval '21 hours')
         GROUP BY c.manager_id`, [from, to])).rows;
      managers = ms.map((m) => {
        const c = conf.find((x) => Number(x.mid) === Number(m.id));
        const mine = created.filter((r) => Number(r.manager_id) === Number(m.id));
        const rm = respMin(mine);
        const n = c?.n ?? 0;
        const sum = r2(Number(c?.sum ?? 0));
        return {
          id: m.id, name: m.name, clients: m.clients, created: mine.length, confirmed: n, sum, avg: n ? r2(sum / n) : null,
          responseMin: rm.length ? Math.round(median(rm)!) : null, stuck: stuck.filter((s) => s.manager === m.name).length,
        };
      });
    }

    const claims = await claimStats(db, scope, base, tsFrom(1), tsTo(2), [from, to]);

    return { from, to, prevFrom, prevTo, managerId, claims, money: cur, prev, shipped: r2(shipped), pipeline, funnel, response, cycleDays, stuck, sleeping, managers, stuckHours: STUCK_HOURS, sleepDays: SLEEP_DAYS };
  });
}

/**
 * Напоминания о зависших заявках: менеджеру клиента один раз на каждый статус (повтор — только если заявка
 * сменила статус и снова зависла). Ночью не беспокоим: только с 9 до 20 по Москве.
 */
export async function notifyStuck(db: Queryable, now: Date = new Date()): Promise<number> {
  const h = (now.getUTCHours() + 3) % 24;
  if (h < 9 || h >= 20) return 0;
  const rows = (await db.query<{ id: number; company_id: number; status: RequestStatus; since: Date }>(
    `SELECT r.id, r.company_id, r.status, ${SINCE} AS since FROM requests r
     WHERE ${STUCK_COND} AND r.stuck_notified IS DISTINCT FROM r.status::text LIMIT 200`)).rows;
  for (const r of rows) {
    const hours = Math.floor((now.getTime() - new Date(r.since).getTime()) / 3600_000);
    await notifyUsers(db, await staffOfCompany(db, r.company_id), r.id, `Заявка №${r.id}: ${STUCK_TEXT[r.status] ?? 'без движения'} (${hours} ч)`);
    await db.query('UPDATE requests SET stuck_notified = $2 WHERE id = $1', [r.id, r.status]);
  }
  return rows.length;
}
