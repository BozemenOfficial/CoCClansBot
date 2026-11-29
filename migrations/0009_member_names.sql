-- Reconstructed from the deployed D1 schema.

ALTER TABLE telegram_users ADD COLUMN display_name TEXT;

ALTER TABLE telegram_users ADD COLUMN username TEXT;

ALTER TABLE telegram_users ADD COLUMN private_started_at INTEGER;
