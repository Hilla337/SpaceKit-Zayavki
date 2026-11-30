-- Должность заказчика, выбранная при регистрации: руководитель компании или руководитель проекта.
ALTER TABLE users ADD COLUMN position text CHECK (position IN ('company_head', 'project_head'));
