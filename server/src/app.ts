import { readFile } from 'node:fs/promises';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { hashToken } from './auth.js';
import type { Db } from './db.js';
import { registerAuthRoutes } from './routes-auth.js';
import { registerChatRoutes } from './routes-chat.js';
import { registerCompanyRoutes } from './routes-companies.js';
import { registerJoinRoutes } from './routes-join.js';
import { registerOcrRoutes } from './routes-ocr.js';
import { registerLogisticsRoutes } from './routes-logistics.js';
import { registerStatsRoutes } from './routes-stats.js';
import { registerClaimRoutes } from './routes-claims.js';
import { registerPrintRoutes } from './routes-print.js';
import { registerPurchaseRoutes } from './routes-purchases.js';
import type { MsPurchases } from './ms-purchases.js';
import type { Geocoder } from './routing.js';
import { registerRequestRoutes } from './routes-requests.js';
import { registerShipRoutes } from './routes-ship.js';
import type { MsEvents, MsGateway, MsPrint } from './moysklad.js';
import { handleMsEvent, webhookSecret, type MsWebhookEvent } from './ms-webhook.js';
import type { Actor, Role } from './types.js';

export interface AuthedUser extends Actor {
  name: string;
  phone: string | null;
}

export interface Deps {
  db: Db;
  /** Секрет для хэшей одноразовых кодов сброса пароля. */
  pepper: string;
  /** Часы вынесены, чтобы в тестах проверять истечение кодов, блокировок и сессий. */
  clock?: () => Date;
  logger?: boolean;
  /** Сколько прокси-серверов стоит перед приложением (балансировщик и т.п.). 0, если запросы идут напрямую. */
  trustProxy?: number;
  /** Запись в МойСклад (заказ при подтверждении, отгрузка). Если не задано, приложение работает без МойСклад. */
  ms?: MsGateway;
  /** Отгрузки в МойСклад создавать из приложения (по умолчанию да). На стенде выключено, чтобы не списывать настоящие остатки. */
  msDemands?: boolean;
  /** Чтение МойСклад для вебхуков (обратная связь: отгрузки и статусы заказов). */
  msEvents?: MsEvents;
  /** Печатные формы МойСклад (заказ, отгрузка). Нужен только токен. */
  msPrint?: MsPrint;
  /** Закупки: заказы поставщикам и приёмки. Нужна запись в МойСклад; включает админ в настройках. */
  msPurchases?: MsPurchases;
  /** Обновить историю закупок в фоне (сразу после включения). */
  syncPurchases?: () => void;
  /** Координаты по адресу объекта для маршрутов (на сервере — OpenStreetMap, в тестах — подстановка). */
  geocode?: Geocoder;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthedUser;
  }
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export function buildApp(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, // Доверяем только ближайшим N прокси: так подставленный клиентом X-Forwarded-For не подменяет его адрес.
    trustProxy: (_addr: string, hop: number) => hop < (deps.trustProxy ?? 0) });
  const clock = deps.clock ?? (() => new Date());

  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return reply.code(401).send({ error: 'unauthorized' });

    const r = await deps.db.query<{
      id: number;
      name: string;
      phone: string | null;
      role: Role;
      status: AuthedUser['status'];
      company_id: number | null;
    }>(
      `SELECT u.id, u.name, u.phone, u.role, u.status, u.company_id
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > $2`,
      [hashToken(token), clock()],
    );
    const u = r.rows[0];
    if (!u || u.status === 'blocked') return reply.code(401).send({ error: 'unauthorized' });
    req.user = { id: u.id, name: u.name, phone: u.phone, role: u.role, status: u.status, companyId: u.company_id };
  });

  // Интерфейс: три статических файла из web/, без сборки. API и страница на одном адресе.
  const WEB = new URL('../web/', import.meta.url);
  const STATIC: Record<string, [string, string]> = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/app.css': ['app.css', 'text/css; charset=utf-8'],
    '/sheet.js': ['sheet.js', 'text/javascript; charset=utf-8'],
    '/logistics.js': ['logistics.js', 'text/javascript; charset=utf-8'],
    '/crm.js': ['crm.js', 'text/javascript; charset=utf-8'],
    '/logo.png': ['logo.png', 'image/png'],
    '/icon-192.png': ['icon-192.png', 'image/png'],
    '/icon-512.png': ['icon-512.png', 'image/png'],
    '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
    '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  };
  for (const [path, [file, type]] of Object.entries(STATIC)) {
    app.get(path, async (_req, reply) => {
      reply.header('cache-control', 'no-cache').type(type);
      return readFile(new URL(file, WEB));
    });
  }

  // Инструкция с картинками: /guide/ — для заказчика, /guide/staff.html — для сотрудников.
  // Шлюз Яндекса срезает «/» в конце адреса, поэтому ведём на сам файл, иначе переадресация ходит по кругу.
  app.get('/guide', async (_req, reply) => reply.redirect('/guide/index.html'));
  app.get<{ Params: { '*': string } }>('/guide/*', async (req, reply) => {
    const file = req.params['*'] || 'index.html';
    const type = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', webp: 'image/webp', png: 'image/png' }[file.split('.').pop() ?? ''];
    if (!type || !/^(img\/)?[a-z0-9-]+\.[a-z]+$/.test(file)) return reply.code(404).send({ error: 'not_found' });
    const body = await readFile(new URL(`guide/${file}`, WEB)).catch(() => null);
    if (!body) return reply.code(404).send({ error: 'not_found' });
    return reply.header('cache-control', 'no-cache').type(type).send(body);
  });

  // Вебхук МойСклад: адрес с секретом, отвечаем сразу, события разбираем следом (МойСклад ждёт ответ недолго).
  app.post<{ Params: { secret: string }; Body: { events?: MsWebhookEvent[] } }>('/ms/webhook/:secret', async (req, reply) => {
    if (!deps.msEvents || req.params.secret !== webhookSecret(deps.pepper)) return reply.code(404).send({ error: 'not_found' });
    const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 100) : [];
    const ms = deps.msEvents;
    void (async () => {
      for (const ev of events) {
        try {
          const out = await handleMsEvent(deps.db, ms, ev);
          req.log.info({ type: ev.meta?.type, action: ev.action, out }, 'событие МойСклад');
        } catch (err) {
          req.log.error({ err }, 'не удалось обработать событие МойСклад');
        }
      }
    })();
    return { ok: true };
  });

  // version — тег образа (APP_VERSION задаёт стенд): сценарий обновления ждёт, пока ответит именно новая версия.
  app.get('/health', async () => ({ ok: true, version: process.env.APP_VERSION ?? 'dev' }));
  // Какой IP сервер считает адресом пользователя (для проверки входа через прокси и API-шлюз). Показывает только адрес самого спрашивающего.
  app.get('/health/ip', async (req) => ({ ip: req.ip, chain: req.ips ?? [] }));
  app.get('/health/db', async (_req, reply) => {
    try {
      await deps.db.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  registerAuthRoutes(app, deps, clock);
  registerCompanyRoutes(app, deps, clock);
  registerJoinRoutes(app, deps);
  registerRequestRoutes(app, deps);
  registerShipRoutes(app, deps);
  registerChatRoutes(app, deps, clock);
  registerOcrRoutes(app);
  registerLogisticsRoutes(app, deps);
  registerStatsRoutes(app, deps);
  registerClaimRoutes(app, deps);
  registerPrintRoutes(app, deps, clock);
  registerPurchaseRoutes(app, deps);

  return app;
}
