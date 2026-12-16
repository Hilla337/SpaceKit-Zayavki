import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

/**
 * Текст с фото или из PDF, чтобы разобрать его как список товаров (дальше — тот же разбор, что у вставленного текста).
 * Бесплатно и без интернета: Tesseract (русский + английский) и poppler на нашем сервере.
 * Печатный текст, скриншоты, сметы читаются хорошо; рукописное — плохо, такое лучше отправить менеджеру в переписку.
 */

// Шлюз Яндекса пропускает до 2,5 МБ; фото браузер заранее уменьшает.
export const MAX_OCR = 2_400_000;
const TYPES = /^(image\/(jpeg|png|webp|bmp|tiff)|application\/pdf)$/;

function run(cmd: string, args: string[], input?: Buffer, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { timeout: timeoutMs });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`${cmd}: ${code} ${err.slice(0, 200)}`))));
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

const ocrImage = (img: Buffer) => run('tesseract', ['stdin', 'stdout', '-l', 'rus+eng', '--psm', '4'], img);

async function ocrPdf(pdf: Buffer): Promise<string> {
  const text = await run('pdftotext', ['-layout', '-l', '10', '-', '-'], pdf);
  if ((text.match(/[a-zа-яё]/gi) ?? []).length >= 10) return text;
  // Скан без текстового слоя: первые 3 страницы картинками и распознать.
  const dir = await mkdtemp(join(tmpdir(), 'ocr-'));
  try {
    await writeFile(join(dir, 'in.pdf'), pdf);
    await run('pdftoppm', ['-r', '200', '-gray', '-png', '-f', '1', '-l', '3', join(dir, 'in.pdf'), join(dir, 'p')]);
    const pages = (await readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    let all = '';
    for (const f of pages) all += (await ocrImage(await readFile(join(dir, f)))) + '\n';
    return all;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// На маленькой машине распознаём по одному файлу за раз.
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

export function registerOcrRoutes(app: FastifyInstance): void {
  void app.register(async (sub) => {
    for (const t of ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff', 'application/pdf']) {
      sub.addContentTypeParser(t, { parseAs: 'buffer', bodyLimit: MAX_OCR }, (_req, body, done) => done(null, body));
    }
    sub.post<{ Body: Buffer }>('/ocr', { preHandler: app.authenticate, bodyLimit: MAX_OCR }, async (req, reply) => {
      const u = req.user!;
      if (u.status !== 'approved') return reply.code(403).send({ error: 'forbidden' });
      const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (!TYPES.test(type)) return reply.code(415).send({ error: 'bad_type' });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: 'empty' });
      const body = req.body;
      try {
        const text = await queued(() => (type === 'application/pdf' ? ocrPdf(body) : ocrImage(body)));
        return { text: text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim() };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/ENOENT/.test(msg)) return reply.code(501).send({ error: 'ocr_unavailable' });
        req.log.warn({ err: msg }, 'ocr failed');
        return reply.code(422).send({ error: 'ocr_failed' });
      }
    });
  });
}
