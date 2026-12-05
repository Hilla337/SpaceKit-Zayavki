-- Товар есть в МойСклад (не в архиве и не удалён). Ушедшие из МойСклад товары не показываем в поиске и не подбираем.
ALTER TABLE catalog ADD COLUMN active boolean NOT NULL DEFAULT true;
