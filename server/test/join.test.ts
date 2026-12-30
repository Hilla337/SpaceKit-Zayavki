import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { normalizeLogin } from '../src/auth.js';
import { loadHints } from '../src/hints.js';
import { nextIp } from './auth-helper.js';
import { createTestDb } from './db-helper.js';

let db: Awaited<ReturnType<typeof createTestDb>>;
let app: FastifyInstance;
let admin: string, phil: string, tanya: string, cust: string;
let philId: number, tanyaId: number, companyId: number;

const call = (token: string | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, payload, headers: { 'x-forwarded-for': nextIp(), ...(token ? { authorization: `Bearer ${token}` } : {}) } });
const login = async (l: string, password: string) => call(null, 'POST', '/auth/login', { login: l, password });
const form = (managerId: number | null, over: object = {}) => ({ name: 'Анна Петрова', company: 'Ремонт плюс', phone: '8 999 111-00-01', position: 'project_head', managerId, ...over });
const notes = async (t: string) => ((await call(t, 'GET', '/notifications')).json() as { text: string }[]).map((n) => n.text);

before(async () => {
  db = await createTestDb();
  app = buildApp({ db, pepper: 't', trustProxy: 1 });
  await db.query(`INSERT INTO users (login, name, role, status) VALUES ('boss', 'Илья', 'admin', 'approved')`);
  const id = async (n: string) => (await db.query<{ id: number }>('SELECT id FROM users WHERE name = $1', [n])).rows[0]!.id;
  philId = await id('Филипп Инилеев'); tanyaId = await id('Татьяна Чех');
  const { hashPassword } = await import('../src/auth.js');
  await db.query(`UPDATE users SET password_hash = $1 WHERE login = 'boss'`, [await hashPassword('boss-123')]);
  admin = (await login('boss', 'boss-123')).json().token;
  assert.equal((await call(admin, 'PATCH', `/staff/${philId}`, { password: 'phil-123' })).statusCode, 200);
  assert.equal((await call(admin, 'PATCH', `/staff/${tanyaId}`, { login: 'Чех', password: 'tanya-123' })).statusCode, 200);
  phil = (await login('filipp', 'phil-123')).json().token;
  tanya = (await login('чех', 'tanya-123')).json().token;
});
after(async () => { await app.close(); await db.close(); });

test('логин: буквы, цифры, точка, дефис, @; регистр не важен; телефон и пробелы не годятся', () => {
  assert.equal(normalizeLogin(' Anna.P '), 'anna.p');
  assert.equal(normalizeLogin('прораб-1'), 'прораб-1');
  assert.equal(normalizeLogin('anna@mail.ru'), 'anna@mail.ru');
  for (const bad of ['ab', '89991110001', '+79991110001', 'анна петрова', '<b>', '']) assert.equal(normalizeLogin(bad), null, bad);
});

test('регистрация: только логин и пароль; занятый логин в другом регистре не проходит', async () => {
  const r = await call(null, 'POST', '/auth/register', { login: 'Anna', password: 'anna-123' });
  assert.equal(r.statusCode, 201, r.body);
  cust = r.json().token;
  assert.equal((await call(null, 'POST', '/auth/register', { login: 'ANNA', password: 'other-123' })).json().error, 'login_taken');
  assert.equal((await call(null, 'POST', '/auth/register', { login: '89991112233', password: 'other-123' })).json().error, 'bad_login');
  assert.equal((await login('aNNa', 'anna-123')).statusCode, 200);
  const me = (await call(cust, 'GET', '/me')).json();
  assert.deepEqual([me.status, me.companyId, me.login, me.application.state], ['pending', null, 'anna', 'none']);
  // До заявки на ведение ничего не доступно.
  for (const url of ['/requests', '/catalog/pick?q=rot', '/companies']) assert.equal((await call(cust, 'GET', url)).statusCode, 403, url);
  assert.ok((await call(cust, 'POST', '/requests', { items: [{ name: 'x', qty: 1 }] })).statusCode >= 400);
});

test('заявка на ведение: уходит выбранному менеджеру, другой её не видит', async () => {
  const l = (await call(cust, 'GET', '/managers')).json();
  assert.equal(l.length, 4);
  assert.deepEqual(Object.keys(l[0]).sort(), ['id', 'name'], 'без телефонов');
  assert.equal((await call(cust, 'POST', '/me/application', form(999999))).json().error, 'bad_manager');
  const a = await call(cust, 'POST', '/me/application', form(philId));
  assert.equal(a.statusCode, 200, a.body);
  assert.deepEqual([a.json().state, a.json().managerName, a.json().phone], ['sent', 'Филипп Инилеев', '+79991110001']);
  companyId = (await call(cust, 'GET', '/me')).json().companyId;
  assert.ok((await notes(phil)).some((t) => t.startsWith('Заявка на ведение: «Ремонт плюс»')));
  assert.equal((await notes(tanya)).length, 0);
  const seen = (t: string) => call(t, 'GET', '/companies').then((r) => (r.json() as { id: number }[]).some((c) => c.id === companyId));
  assert.deepEqual([await seen(phil), await seen(tanya), await seen(admin)], [true, false, true]);
  assert.equal((await call(tanya, 'POST', `/companies/${companyId}/approve`)).statusCode, 404);
  assert.equal((await call(tanya, 'POST', `/companies/${companyId}/decline`, { reason: 'x' })).statusCode, 404);
  // Повторная отправка той же заявки не создаёт вторую компанию и второе уведомление.
  await call(cust, 'POST', '/me/application', form(philId));
  assert.equal((await db.query(`SELECT 1 FROM companies WHERE name = 'Ремонт плюс'`)).rows.length, 1);
  assert.equal((await notes(phil)).length, 1);
});

test('отказ: заказчик видит причину и выбирает другого; после «Принять» можно заказывать', async () => {
  assert.equal((await call(phil, 'POST', `/companies/${companyId}/decline`, { reason: '  ' })).statusCode, 422);
  assert.equal((await call(phil, 'POST', `/companies/${companyId}/decline`, { reason: 'Вас ведёт Татьяна' })).statusCode, 200);
  const a = (await call(cust, 'GET', '/me')).json().application;
  assert.deepEqual([a.state, a.declinedBy, a.reason, a.company], ['declined', 'Филипп Инилеев', 'Вас ведёт Татьяна', 'Ремонт плюс']);
  assert.ok((await notes(cust))[0]!.includes('Вас ведёт Татьяна'));

  assert.equal((await call(cust, 'POST', '/me/application', form(tanyaId))).json().state, 'sent');
  assert.equal((await call(tanya, 'POST', `/companies/${companyId}/approve`)).statusCode, 200);
  const me = (await call(cust, 'GET', '/me')).json();
  assert.deepEqual([me.status, me.companyId, me.application], ['approved', companyId, undefined]);
  assert.equal((await call(cust, 'GET', '/requests')).statusCode, 200);
  assert.equal((await call(cust, 'POST', '/me/application', form(philId))).json().error, 'already_approved', 'сам менеджера уже не меняет');
  assert.equal((await call(tanya, 'POST', `/companies/${companyId}/decline`, { reason: 'x' })).statusCode, 409);
});

test('«не знаю, кто мой менеджер»: клиент из списка уходит своему, остальных видят все; выбор «чужого» замечает админ', async () => {
  await db.tx((q) => loadHints(q, [['Татьяна Чех', 'Профит Рум']]));
  const join = async (l: string, phone: string, company: string, managerId: number | null) => {
    const t = (await call(null, 'POST', '/auth/register', { login: l, password: 'pass-123' })).json().token as string;
    return (await call(t, 'POST', '/me/application', form(managerId, { phone, company }))).json();
  };
  assert.equal((await join('petr', '+79992220001', 'ООО «Профит Рум»', null)).managerName, 'Татьяна Чех');
  assert.equal((await join('oleg', '+79992220002', 'Неизвестные', null)).managerName, null);
  assert.ok((await notes(phil))[0]!.includes('Неизвестные'));
  assert.equal((await join('ivan', '+79992220003', 'Профит рум', philId)).managerName, 'Филипп Инилеев');
  assert.ok((await notes(admin))[0]!.includes('клиента ведёт Татьяна Чех'));
  const c = ((await call(phil, 'GET', '/companies')).json() as { name: string; listManager: string | null }[]).find((x) => x.name === 'Профит рум')!;
  assert.equal(c.listManager, 'Татьяна Чех');
});

test('сотрудник: админ задаёт логин и пароль, новый пароль закрывает старые входы; свой логин можно сменить', async () => {
  const s = await call(admin, 'POST', '/staff', { role: 'picker', name: 'Кладовщик Иван', login: 'Sklad', password: 'sklad-123' });
  assert.equal(s.statusCode, 201, s.body);
  const t = (await login('sklad', 'sklad-123')).json().token as string;
  assert.equal((await call(admin, 'POST', '/staff', { role: 'picker', name: 'Без логина' })).json().error, 'no_login');
  assert.equal((await call(phil, 'PATCH', `/staff/${s.json().id}`, { password: 'hack-123' })).statusCode, 403);
  assert.equal((await call(admin, 'PATCH', `/staff/${s.json().id}`, { login: 'filipp', password: 'new-1234' })).json().error, 'login_taken');
  assert.equal((await login('sklad', 'sklad-123')).statusCode, 200, 'при ошибке с логином пароль не поменялся');
  assert.equal((await call(admin, 'PATCH', `/staff/${s.json().id}`, { password: 'new-1234' })).statusCode, 200);
  assert.equal((await call(t, 'GET', '/me')).statusCode, 401);
  const t2 = (await login('sklad', 'new-1234')).json().token as string;
  assert.equal((await call(t2, 'POST', '/me/login', { login: 'filipp' })).json().error, 'login_taken');
  assert.equal((await call(t2, 'POST', '/me/login', { login: 'Ivan.S' })).json().login, 'ivan.s');
  assert.equal((await login('ivan.s', 'new-1234')).statusCode, 200);
});

test('код сброса работает и без телефона', async () => {
  const id = (await db.query<{ id: number }>(`SELECT id FROM users WHERE login = 'ivan.s'`)).rows[0]!.id;
  const x = (await call(admin, 'POST', `/users/${id}/reset-code`)).json();
  assert.equal(x.login, 'ivan.s');
  assert.equal((await call(null, 'POST', '/auth/reset', { login: 'IVAN.S', code: x.code, password: 'reset-123' })).statusCode, 200);
  assert.equal((await login('ivan.s', 'reset-123')).statusCode, 200);
});

test('удачные входы не расходуют лимит попыток с одного адреса', async () => {
  const from = (password: string) => app.inject({ method: 'POST', url: '/auth/login', payload: { login: 'filipp', password }, headers: { 'x-forwarded-for': '198.51.100.9' } });
  for (let i = 0; i < 35; i++) assert.equal((await from('phil-123')).statusCode, 200);
});
