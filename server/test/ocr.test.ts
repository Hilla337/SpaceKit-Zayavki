import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildApp } from '../src/app.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

let hasTesseract = true;
try { execFileSync('tesseract', ['--version'], { stdio: 'ignore' }); } catch { hasTesseract = false; }

test('фото списка распознаётся в текст (без интернета и платных сервисов)', { skip: !hasTesseract && 'нет tesseract' }, async () => {
  const db = await createTestDb();
  const app = buildApp({ db, pepper: 'test', clock: () => new Date(), trustProxy: 1 });
  try {
    await db.query(`UPDATE users SET phone = '+79990000001' WHERE name = 'Филипп Инилеев'`);
    const token = await loginAs(app, db, '+79990000001');
    const img = readFileSync(new URL('./fixtures/list.jpg', import.meta.url));
    const r = await app.inject({ method: 'POST', url: '/ocr', payload: img, headers: { authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.match(r.json().text, /Гипсокартон влагостойкий/);
    assert.match(r.json().text, /серпянка/);
    assert.equal((await app.inject({ method: 'POST', url: '/ocr', payload: img, headers: { 'content-type': 'image/jpeg' } })).statusCode, 401);
    const bad = await app.inject({ method: 'POST', url: '/ocr', payload: 'x', headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' } });
    assert.ok([400, 415].includes(bad.statusCode));
  } finally { await app.close(); await db.close(); }
});
