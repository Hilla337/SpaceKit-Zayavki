-- Логистика (решение хозяина 16.12.2026: весь отдел логистики работает в этом приложении).
-- Новые роли: водитель и логист (руководитель логистики / диспетчер). Кладовщик — прежняя роль picker.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'driver';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'logist';

-- Машины: свои и наёмные (на постоянной основе). Разовый наёмный перевозчик (как Яндекс Доставка) — прямо в рейсе.
CREATE TABLE vehicles (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plate       text NOT NULL,
  model       text,
  kind        text NOT NULL DEFAULT 'own' CHECK (kind IN ('own', 'hired')),
  capacity_kg integer,
  driver_id   bigint REFERENCES users(id),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Координаты объекта для маршрута (по адресу или вручную логистом).
ALTER TABLE objects ADD COLUMN lat double precision, ADD COLUMN lon double precision, ADD COLUMN geo_source text;

-- Заявке не нужна доставка (самовывоз или старая, отгруженная до логистики).
ALTER TABLE requests ADD COLUMN no_delivery boolean NOT NULL DEFAULT false;
UPDATE requests SET no_delivery = true WHERE status IN ('shipped', 'cancelled');

-- Рейс: одна машина на один день, точки по порядку. Зарплата своего водителя = ставка за рейс + ставка за км × км;
-- ставки копируются в рейс при завершении, чтобы смена ставок не меняла прошлые расчёты. Наёмный — сумма оплаты перевозчику.
CREATE TABLE trips (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day         date NOT NULL,
  vehicle_id  bigint REFERENCES vehicles(id),
  driver_id   bigint REFERENCES users(id),
  ext_driver  text,
  ext_phone   text,
  ext_plate   text,
  status      text NOT NULL DEFAULT 'plan' CHECK (status IN ('plan', 'route', 'done', 'cancelled')),
  km_plan     numeric(8, 1),
  km_fact     numeric(8, 1),
  rate_trip   numeric(10, 2),
  rate_km     numeric(10, 2),
  pay         numeric(12, 2),
  ext_cost    numeric(12, 2),
  note        text,
  loaded_at   timestamptz,
  loaded_by   bigint REFERENCES users(id),
  started_at  timestamptz,
  finished_at timestamptz,
  created_by  bigint REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trips_day_idx ON trips (day);

-- Точка рейса = доставка одной заявки. Подтверждение: итог, причина, кто принял, фото/видео (сообщение в переписке заявки).
CREATE TABLE trip_stops (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_id     bigint NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  request_id  bigint NOT NULL REFERENCES requests(id),
  seq         integer NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'wait' CHECK (status IN ('wait', 'arrived', 'done', 'partial', 'failed')),
  reason      text,
  receiver    text,
  note        text,
  media       integer NOT NULL DEFAULT 0,
  arrived_at  timestamptz,
  done_at     timestamptz,
  lat         double precision,
  lon         double precision,
  UNIQUE (trip_id, request_id)
);
CREATE INDEX trip_stops_request_idx ON trip_stops (request_id);
CREATE TABLE trip_stop_messages (
  stop_id    bigint NOT NULL REFERENCES trip_stops(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES messages(id),
  PRIMARY KEY (stop_id, message_id)
);

-- Отгрузки из МойСклад с суммой и оплатой: архив накладных и долги заказчиков (вместо таблицы «Долги заказчиков»).
CREATE TABLE ms_demands (
  ms_id             text PRIMARY KEY,
  name              text NOT NULL,
  moment            timestamptz NOT NULL,
  counterparty_id   text,
  counterparty_name text,
  sum               numeric(14, 2) NOT NULL DEFAULT 0,
  payed             numeric(14, 2) NOT NULL DEFAULT 0,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ms_demands_cp_idx ON ms_demands (counterparty_id);
