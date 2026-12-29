-- Закупки (решение хозяина 29.12.2026): заказы поставщикам и приёмки создаются из заявки сразу в МойСклад.
-- Сами документы у нас не храним: источник правды — МойСклад, поэтому заведённое там руками не задваивается.
-- Здесь только история приёмок: у кого и почём покупали товар (цена с учётом скидки, в рублях).
CREATE TABLE ms_supply_prices (
  supply_id     text NOT NULL,
  product_id    text NOT NULL,
  supplier_id   text NOT NULL,
  supplier_name text NOT NULL,
  price         numeric(14, 4) NOT NULL,
  moment        timestamptz NOT NULL,
  PRIMARY KEY (supply_id, product_id)
);
CREATE INDEX ms_supply_prices_product_idx ON ms_supply_prices (product_id, moment DESC);
