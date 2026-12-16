-- Память подбора: как менеджер сопоставил строку заказчика с товаром. Ключ — слова строки без порядка и единиц (matcher.memoKey).
CREATE TABLE match_memory (
  key        text PRIMARY KEY,
  sku_id     bigint NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  hits       integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
