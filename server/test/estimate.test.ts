import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { loginAs } from './auth-helper.js';
import { createTestDb } from './db-helper.js';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

type Sheet = { readDocx(b: Uint8Array): Promise<string[][]>; findColumns(r: unknown[][]): { name: number; qty: number } | null };
const box = vm.createContext({ TextDecoder, DecompressionStream, Response, Uint8Array }) as unknown as { SKSheet: Sheet };
vm.runInContext(readFileSync(new URL('../web/sheet.js', import.meta.url), 'utf8'), box as unknown as vm.Context);
let db: Db;
let app: FastifyInstance;
let cust: string, phil: string, tanya: string;
const object = { street: 'Тверская', house: '1', floor: '2', apt: '3', lift: 'грузовой', resp: 'Сергей', respPhone: '+7 900 000-00-00', parking: 'есть', pass: 'нужен' };
const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${token}` } });

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 'test', trustProxy: 1 });
  await db.query(`UPDATE users SET phone = '+79990000001' WHERE name = 'Филипп Инилеев'`);
  await db.query(`UPDATE users SET phone = '+79990000002' WHERE name = 'Татьяна Чех'`);
  await db.query(`INSERT INTO companies (name, status, manager_id) VALUES ('Ромашка', 'approved', 1)`);
  await db.query(`INSERT INTO users (phone, name, role, status, company_id) SELECT '+79991110001', 'Анна', 'customer', 'approved', id FROM companies WHERE name = 'Ромашка'`);
  await db.query(`INSERT INTO catalog (ms_id, store, name, price) VALUES ('m1', '', 'Штукатурка гипсовая Ротбанд 30 кг', 450), ('m2', '', 'Грунтовка глубокого проникновения 10 л', 700)`);
  cust = await loginAs(app, db, '+79991110001');
  phil = await loginAs(app, db, '+79990000001');
  tanya = await loginAs(app, db, '+79990000002');
});
after(async () => { await app.close(); await db.close(); });

let id: number;
test('расшифровка списка: найденное остаётся в заявке, непонятное и ссылки уходят в переписку, пропуск сохраняется', async () => {
  const names = ['Штукатурка гипсовая Ротбанд 30 кг', 'хреновина синяя'];
  const rec = await call(cust, 'POST', '/catalog/recognize', { items: names.map((name) => ({ name })) });
  assert.deepEqual(rec.json(), { found: [true, false] });
  assert.equal((await call(phil, 'POST', '/catalog/recognize', { items: [] })).statusCode, 403);

  const link = 'https://petrovich.ru/estimate/1/';
  const r = await call(cust, 'POST', '/requests', { object, passName: 'Иванов Пётр', passPlate: 'а123вс 77', comment: link, items: names.map((name) => ({ name, qty: 5, unit: 'меш' })) });
  assert.equal(r.statusCode, 201, r.body);
  id = r.json().id;
  const chat = (await call(phil, 'GET', `/requests/${id}/messages`)).json();
  assert.equal(chat.length, 1);
  assert.match(chat[0].text, /^Нужно уточнить:\n1\. хреновина синяя — 5 меш/);
  assert.ok(chat[0].text.includes(link) && !chat[0].text.includes('Ротбанд'));
  const x = (await call(phil, 'GET', `/requests/${id}`)).json();
  assert.equal(x.object.passName, 'Иванов Пётр');
  assert.equal(x.object.passPlate, 'А123ВС 77');
  assert.deepEqual(x.items.map((i: { matchState: string }) => i.matchState), ['found', 'none']);
});

test('всё расшифровалось — в переписку ничего не пишем', async () => {
  const r = await call(cust, 'POST', '/requests', { object, items: [{ name: 'Штукатурка гипсовая Ротбанд 30 кг', qty: 1 }] });
  assert.equal((await call(phil, 'GET', `/requests/${r.json().id}/messages`)).json().length, 0);
});

test('список только в файле: заявка без позиций принимается, но пустая и без товаров на подтверждение не уходит', async () => {
  assert.equal((await call(cust, 'POST', '/requests', { object, items: [] })).json().error, 'no_items');
  const r = await call(cust, 'POST', '/requests', { object, items: [], hasFiles: true });
  assert.equal(r.statusCode, 201, r.body);
  await call(phil, 'POST', `/requests/${r.json().id}/status`, { to: 'work' });
  assert.equal((await call(phil, 'POST', `/requests/${r.json().id}/status`, { to: 'confirm' })).json().error, 'no_items');
});

test('менеджер добавляет, убирает и меняет количество только в работе и только у своего клиента', async () => {
  const sku = (await db.query<{ id: number }>(`SELECT id FROM catalog WHERE ms_id = 'm2'`)).rows[0]!.id;
  const items = async () => (await call(phil, 'GET', `/requests/${id}`)).json().items as { id: number; name: string; qty: number; price: number }[];
  assert.equal((await call(phil, 'POST', `/requests/${id}/items`, { skuId: sku })).json().error, 'not_in_work');
  await call(phil, 'POST', `/requests/${id}/status`, { to: 'work' });
  assert.equal((await call(tanya, 'POST', `/requests/${id}/items`, { skuId: sku })).statusCode, 404);
  assert.equal((await call(cust, 'POST', `/requests/${id}/items`, { skuId: sku })).statusCode, 403);
  const add = await call(phil, 'POST', `/requests/${id}/items`, { skuId: sku });
  assert.equal(add.statusCode, 201, add.body);
  assert.equal((await call(phil, 'PATCH', `/requests/${id}/items/${add.json().id}`, { qty: 3 })).statusCode, 200);
  const auto = (await items())[0]!;
  await call(phil, 'PATCH', `/requests/${id}/items/${auto.id}`, { qty: 7 });
  assert.equal((await call(phil, 'GET', `/requests/${id}`)).json().items[0].autoMatch, true, 'количество не снимает пометку «проверьте»');
  const odd = (await items()).find((i) => /хреновина/.test(i.name))!;
  assert.equal((await call(cust, 'DELETE', `/requests/${id}/items/${odd.id}`)).statusCode, 403);
  assert.equal((await call(phil, 'DELETE', `/requests/${id}/items/${odd.id}`)).statusCode, 200);
  assert.deepEqual((await items()).map((i) => [i.qty, i.price]), [[7, 450], [3, 700]]);
  assert.equal((await call(phil, 'POST', `/requests/${id}/status`, { to: 'confirm' })).statusCode, 200);
  assert.equal((await call(phil, 'DELETE', `/requests/${id}/items/${auto.id}`)).json().error, 'not_in_work');
});

/** Минимальный docx: zip с одним сжатым word/document.xml. */
function docx(xml: string): Uint8Array {
  const name = Buffer.from('word/document.xml'), raw = Buffer.from(xml), data = deflateRawSync(raw);
  const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(8, 8); loc.writeUInt32LE(data.length, 18); loc.writeUInt32LE(raw.length, 22); loc.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(raw.length, 24); cen.writeUInt16LE(name.length, 28);
  const off = 30 + name.length + data.length, end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([loc, name, data, cen, name, end]));
}
test('Word: абзацы — строками, таблица — по ячейкам', async () => {
  const p = (t: string) => `<w:p><w:pPr/><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const tr = (...c: string[]) => `<w:tr>${c.map((x) => `<w:tc><w:tcPr/>${p(x)}</w:tc>`).join('')}</w:tr>`;
  const rows = await box.SKSheet.readDocx(docx(`<w:document><w:body>${p('Ротбанд 30 кг &amp; Ко — 20 меш')}<w:tbl>${tr('Наименование', 'Кол-во')}${tr('Грунтовка 10 л', '3')}</w:tbl></w:body></w:document>`));
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [['Ротбанд 30 кг & Ко — 20 меш'], ['Наименование', 'Кол-во'], ['Грунтовка 10 л', '3']]);
  assert.equal(box.SKSheet.findColumns(rows)?.qty, 1);
});

test('единицы из файла и из текста: «лист» не превращается в литры', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const fn = (name: string) => src.match(new RegExp(`function ${name}\\(u\\) \\{[\\s\\S]*?\\n\\}`))![0];
  const units = vm.runInNewContext(`${fn('unitFrom')}\n${fn('normUnit')}\n['лист', 'листов', 'л', 'литр', 'рул', 'упак', 'пар', 'кв.м'].map((u) => [unitFrom(u), normUnit(u)].join())`) as string[];
  assert.deepEqual([...units], ['лист,лист', 'лист,лист', 'л,л', 'л,л', 'рул,рул', 'уп,уп', 'пар,пар', 'м²,м²']);
});
