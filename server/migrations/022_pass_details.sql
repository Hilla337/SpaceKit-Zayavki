-- На кого и на какую машину нужен пропуск: заполняет заказчик, когда выбирает «Пропуск: нужен».
ALTER TABLE requests ADD COLUMN IF NOT EXISTS pass_name text;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS pass_plate text;
