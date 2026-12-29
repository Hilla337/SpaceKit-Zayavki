import { buildApp } from './app.js';
import { ensureBootstrapAdmin } from './bootstrap.js';
import { config } from './config.js';
import { createPgDb } from './db.js';
import { MoySklad, MsPrinter, MsReader, MsWriter, syncCatalog, syncDemands, syncStock, type MsCounterparty, type MsDemandRow, type MsProduct, type MsStockRow } from './moysklad.js';
import { MsPurchaser, syncSupplies } from './ms-purchases.js';
import { purchaseMode } from './routes-purchases.js';
import { nominatimGeocoder } from './routing.js';
import { webhookSecret } from './ms-webhook.js';
import { startPushWorker, vapidKeys, WebPushSender } from './push.js';
import { ConsoleSmsSender, startSmsWorker } from './sms.js';
import { notifyStuck } from './routes-stats.js';

if (!['none', 'console'].includes(config.smsProvider)) {
  throw new Error(`Неизвестный SMS_PROVIDER «${config.smsProvider}». Доступны none и console.`);
}

const db = createPgDb(config.databaseUrl);
const ms = config.msWrite
  ? new MsWriter(new MoySklad(process.env.MS_TOKEN ?? ''), { organizationId: config.msOrganizationId, storeId: config.msStoreId, orderState: config.msOrderState })
  : undefined;
const msEvents = process.env.MS_TOKEN && config.msWebhooks ? new MsReader(new MoySklad(process.env.MS_TOKEN)) : undefined;
const msPrint = process.env.MS_TOKEN ? new MsPrinter(new MoySklad(process.env.MS_TOKEN)) : undefined;
const msPurchases = config.msWrite ? new MsPurchaser(new MoySklad(process.env.MS_TOKEN ?? ''), { organizationId: config.msOrganizationId, storeId: config.msStoreId }) : undefined;
// История закупок (кто и почём поставлял): только чтение и только если раздел «Закупка» включён.
let suppliesBusy = false;
const supplies = async (): Promise<void> => {
  if (!msPurchases || suppliesBusy || (await purchaseMode(db)) === 'off') return;
  suppliesBusy = true;
  try {
    const r = await syncSupplies(db, new MoySklad(process.env.MS_TOKEN ?? ''));
    msStatus.supplies = { ok: true, at: new Date().toISOString(), count: r.supplies };
  } catch (err) {
    msStatus.supplies = { ok: false, at: new Date().toISOString(), error: msErr(err) };
    app.log.error({ err }, 'не удалось загрузить приёмки из МойСклад');
  } finally { suppliesBusy = false; }
};
const app = buildApp({ db, pepper: config.authPepper, logger: true, trustProxy: config.trustProxyHops, ms, msDemands: config.msDemands, msEvents, msPrint, msPurchases, syncPurchases: () => { supplies().catch((err) => app.log.error({ err }, 'история закупок')); }, geocode: nominatimGeocoder() });
app.log.info(ms ? 'МойСклад: запись включена' : 'МойСклад: запись выключена (MS_WRITE не равен 1)');

// Связь с МойСклад: итог последней загрузки каталога и остатков. Без токена и личных данных,
// только время, количество и текст ошибки МойСклад (сценарий обновления стенда печатает это в журнал).
type MsRun = { ok: boolean; at: string; count?: number; error?: string } | null;
const msStatus: { token: boolean; write: boolean; webhooks: boolean; catalog: MsRun; stock: MsRun; demands: MsRun; supplies: MsRun } = {
  token: Boolean(process.env.MS_TOKEN), write: Boolean(ms), webhooks: Boolean(msEvents), catalog: null, stock: null, demands: null, supplies: null,
};
const msErr = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);
app.get('/health/ms', async () => msStatus);
// Есть ли на сервере распознавание фото (tesseract с русским): видно в журнале сценария стенда.
app.get('/health/ocr', async () => {
  try {
    const { execFileSync } = await import('node:child_process');
    const langs = execFileSync('tesseract', ['--list-langs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { ok: /\brus\b/.test(langs) };
  } catch {
    return { ok: false };
  }
});

if (config.smsProvider === 'console') {
  const stopSms = startSmsWorker(db, new ConsoleSmsSender(), { onError: (err) => app.log.error({ err }, 'ошибка отправки SMS') });
  app.addHook('onClose', async () => stopSms());
}

// Каталог и остатки из МойСклад: только чтение. Каталог — при запуске и раз в MS_SYNC_HOURS часов, остатки — раз в MS_STOCK_MINUTES минут.
if (config.msSyncHours > 0 && process.env.MS_TOKEN) {
  const reader = new MoySklad(process.env.MS_TOKEN);
  const syncAll = async () => {
    try {
      const products = await reader.all<MsProduct>('/entity/product');
      const r = await db.tx((q) => syncCatalog(q, products));
      app.log.info(`каталог МойСклад: ${r.upserted} товаров, с кодом Петровича ${r.petrovich}`);
      msStatus.catalog = { ok: true, at: new Date().toISOString(), count: r.upserted };
    } catch (err) {
      msStatus.catalog = { ok: false, at: new Date().toISOString(), error: msErr(err) };
      app.log.error({ err }, 'не удалось обновить каталог из МойСклад');
    }
    await stock();
  };
  const stock = async () => {
    try {
      const store = config.msStoreId ? `&filter=store=https://api.moysklad.ru/api/remap/1.2/entity/store/${config.msStoreId}` : '';
      const rows = await reader.all<MsStockRow>('/report/stock/all', store);
      const r = await db.tx((q) => syncStock(q, rows));
      app.log.info(`остатки МойСклад: ${r.updated} товаров в наличии`);
      msStatus.stock = { ok: true, at: new Date().toISOString(), count: r.updated };
    } catch (err) {
      msStatus.stock = { ok: false, at: new Date().toISOString(), error: msErr(err) };
      app.log.error({ err }, 'не удалось обновить остатки из МойСклад');
    }
    await demands();
  };
  // Отгрузки и оплаты за полгода: архив накладных и долги заказчиков (вместе с остатками, раз в MS_STOCK_MINUTES).
  const demands = async () => {
    try {
      const since = new Date(Date.now() - 183 * 86400_000);
      const m = since.toISOString().slice(0, 10);
      const rows = await reader.all<MsDemandRow>('/entity/demand', `&filter=moment>=${encodeURIComponent(m + ' 00:00:00')}`);
      const cps = await reader.all<MsCounterparty>('/entity/counterparty');
      const names = new Map(cps.map((c) => [c.id, c.name]));
      const r = await db.tx((q) => syncDemands(q, rows, names, since));
      msStatus.demands = { ok: true, at: new Date().toISOString(), count: r.upserted };
    } catch (err) {
      msStatus.demands = { ok: false, at: new Date().toISOString(), error: msErr(err) };
      app.log.error({ err }, 'не удалось загрузить отгрузки из МойСклад');
    }
    await supplies();
  };
  setTimeout(syncAll, 5_000).unref();
  const t1 = setInterval(syncAll, config.msSyncHours * 3600_000);
  const t2 = config.msStockMinutes > 0 ? setInterval(stock, config.msStockMinutes * 60_000) : undefined;
  t1.unref(); t2?.unref();
  app.addHook('onClose', async () => { clearInterval(t1); if (t2) clearInterval(t2); });
}

// Обратная связь из МойСклад: подписываем его на события по адресу приложения (повторно не дублирует).
if (msEvents && config.appUrl) {
  const url = `${config.appUrl.replace(/\/$/, '')}/ms/webhook/${webhookSecret(config.authPepper)}`;
  new MsReader(new MoySklad(process.env.MS_TOKEN!)).ensureWebhooks(url)
    .then((r) => app.log.info(`вебхуки МойСклад: создано ${r.created}, уже были ${r.existing}`))
    .catch((err) => app.log.error({ err }, 'не удалось подписать МойСклад на события (нужен токен администратора МойСклад)'));
}

// Push-уведомления в браузер: ключи VAPID берутся из базы (создаются при первом запуске).
// Миграции к этому моменту уже применены (в контейнере migrate запускается перед сервером).
try {
  const keys = await vapidKeys(db);
  const stopPush = startPushWorker(db, new WebPushSender(keys, config.appUrl || 'mailto:push@spacekit.local'), { onError: (err) => app.log.error({ err }, 'ошибка отправки push') });
  app.addHook('onClose', async () => stopPush());
} catch (err) {
  app.log.error({ err }, 'push-уведомления не запущены');
}

// Напоминания менеджерам о зависших заявках (раз в 10 минут, днём).
const stuckT = setInterval(() => { notifyStuck(db).catch((err) => app.log.error({ err }, 'напоминания о зависших заявках')); }, 10 * 60_000);
stuckT.unref();
app.addHook('onClose', async () => clearInterval(stuckT));

const boot = await ensureBootstrapAdmin(db);
if (boot !== 'skipped') app.log.info(`первый админ из окружения: ${boot}`);

await app.listen({ port: config.port, host: '0.0.0.0' });
