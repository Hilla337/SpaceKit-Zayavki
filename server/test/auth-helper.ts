import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { hashPassword } from '../src/auth.js';
import type { Queryable } from '../src/db.js';

export const TEST_PASSWORD = 'секрет-123';
let ip = 0;
/** Каждый запрос — с нового адреса, чтобы тесты не упирались в лимит попыток с одного IP. */
export const nextIp = (): string => `10.${(++ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`;

/** Вход по телефону: если пароля у человека ещё нет, задаёт тестовый. Возвращает токен. */
export async function loginAs(app: FastifyInstance, db: Queryable, phone: string, password = TEST_PASSWORD): Promise<string> {
  await db.query('UPDATE users SET password_hash = $2 WHERE phone = $1 AND password_hash IS NULL', [phone, await hashPassword(password)]);
  const r = await app.inject({ method: 'POST', url: '/auth/login', payload: { phone, password }, headers: { 'x-forwarded-for': nextIp() } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token as string;
}

/**
 * Новый заказчик целиком: логин и пароль, затем заявка на ведение (по умолчанию «не знаю, кто мой менеджер»).
 * Возвращает ответ первого неудачного шага или 201 с токеном и пользователем, у которого уже есть компания.
 */
export async function register(app: FastifyInstance, phone: string, name: string, company: string, password = TEST_PASSWORD, managerId: number | null = null) {
  const login = `u${phone.replace(/\D/g, '')}`;
  const r = await app.inject({ method: 'POST', url: '/auth/register', payload: { login, password }, headers: { 'x-forwarded-for': nextIp() } });
  if (r.statusCode !== 201) return r;
  const authorization = `Bearer ${r.json().token as string}`;
  const a = await app.inject({ method: 'POST', url: '/me/application', payload: { name, company, phone, position: 'company_head', managerId }, headers: { authorization } });
  if (a.statusCode !== 200) return a;
  const me = (await app.inject({ method: 'GET', url: '/me', headers: { authorization } })).json();
  const body = { token: r.json().token as string, user: { id: me.id, name: me.name, role: me.role, status: me.status, companyId: me.companyId } };
  return { statusCode: 201, body: JSON.stringify(body), json: () => body as any };
}
