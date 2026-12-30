-- Поиск по коду и артикулу МойСклад (как в самом МойСклад).
ALTER TABLE catalog ADD COLUMN code text, ADD COLUMN article text;

-- Вход по логину и паролю. Телефон остаётся контактом; у кого он есть, тот может войти и по телефону.
-- Логин хранится строчными буквами и всегда содержит букву, поэтому с телефоном не путается.
ALTER TABLE users ADD COLUMN login text UNIQUE;
-- Готовые логины четырём менеджерам из начальных данных: админу остаётся задать пароль.
UPDATE users SET login = v.login FROM (VALUES
  ('Филипп Инилеев', 'filipp'), ('Татьяна Чех', 'tatyana'), ('Максим Стребков', 'maxim'), ('Дмитрий Барбарасов', 'dmitry')) AS v(name, login)
WHERE users.name = v.name AND users.role = 'manager';

-- Заказчик сначала заводит логин и пароль, а компанию указывает в заявке на ведение: до неё компании нет.
ALTER TABLE users DROP CONSTRAINT customer_has_phone_and_company;
ALTER TABLE users ADD CONSTRAINT customer_has_company CHECK (role <> 'customer' OR company_id IS NOT NULL OR status <> 'approved');

-- Код сброса пароля привязан к человеку, а не к телефону: телефона может не быть.
ALTER TABLE login_codes ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE login_codes ADD COLUMN user_id bigint REFERENCES users(id);

-- Заявка на ведение: выбранный менеджер сразу становится менеджером компании (companies.manager_id), компания ждёт его решения.
-- Отказал — manager_id снова пуст, причина видна заказчику, он выбирает другого.
ALTER TABLE companies
  ADD COLUMN requested_at   timestamptz,
  ADD COLUMN declined_by    bigint REFERENCES users(id),
  ADD COLUMN decline_reason text;
