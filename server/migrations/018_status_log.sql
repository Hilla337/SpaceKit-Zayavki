-- Журнал смены статусов заявки: из него считаются сводка руководителя (скорость ответа, воронка, где застревают)
-- и напоминания о зависших заявках. Пишется триггером, поэтому ловит все пути: интерфейс, отгрузку, вебхуки МойСклад.
CREATE TABLE request_status_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id  bigint NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  from_status request_status,
  to_status   request_status NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX request_status_log_req_idx ON request_status_log (request_id, at);
CREATE INDEX request_status_log_to_idx ON request_status_log (to_status, at);

CREATE FUNCTION log_request_status() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO request_status_log (request_id, from_status, to_status, at) VALUES (NEW.id, NULL, NEW.status, NEW.created_at);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO request_status_log (request_id, from_status, to_status) VALUES (NEW.id, OLD.status, NEW.status);
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER requests_status_log
  AFTER INSERT OR UPDATE OF status ON requests
  FOR EACH ROW EXECUTE FUNCTION log_request_status();

-- Прошлые заявки: создание и текущий статус (точного времени промежуточных шагов нет).
INSERT INTO request_status_log (request_id, from_status, to_status, at)
  SELECT id, NULL, 'new', created_at FROM requests;
INSERT INTO request_status_log (request_id, from_status, to_status, at)
  SELECT id, 'new', status, updated_at FROM requests WHERE status <> 'new';

-- Желаемая дата и время доставки (заказчик указывает в заявке, логист видит при планировании).
ALTER TABLE requests ADD COLUMN want_date date, ADD COLUMN want_window text;

-- Напоминание менеджеру о зависшей заявке отправляется один раз на каждый статус.
ALTER TABLE requests ADD COLUMN stuck_notified text;
