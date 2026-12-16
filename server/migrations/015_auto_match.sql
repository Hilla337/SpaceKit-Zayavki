-- Позиция подобрана программой по названию (не заказчиком и не менеджером): менеджер должен проверить.
ALTER TABLE request_items ADD COLUMN auto_match boolean NOT NULL DEFAULT false;
