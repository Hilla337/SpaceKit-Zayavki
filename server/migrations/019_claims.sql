-- Претензии по доставленному товару (просьба хозяина 29.12.2026: «претензии с фото»).
-- Заказчик (или сотрудник за него) сообщает: повреждено, не тот товар, не всё привезли, другое.
-- Фото и видео ложатся в переписку заявки (как подтверждение доставки), претензия ссылается на эти сообщения.
CREATE TABLE claims (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id  bigint NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  created_by  bigint NOT NULL REFERENCES users(id),
  kind        text NOT NULL CHECK (kind IN ('damaged', 'wrong', 'missing', 'other')),
  text        text NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'work', 'resolved', 'rejected')),
  resolution  text,
  resolved_by bigint REFERENCES users(id),
  resolved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX claims_request_idx ON claims (request_id);
CREATE INDEX claims_status_idx ON claims (status, created_at);

-- Каких позиций касается (необязательно) и сколько.
CREATE TABLE claim_items (
  claim_id bigint NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  item_id  bigint NOT NULL REFERENCES request_items(id) ON DELETE CASCADE,
  qty      numeric(12, 3),
  PRIMARY KEY (claim_id, item_id)
);

CREATE TABLE claim_messages (
  claim_id   bigint NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (claim_id, message_id)
);
