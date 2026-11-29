-- Reconstructed from the deployed D1 schema.

CREATE TABLE group_panels (
  chat_id INTEGER NOT NULL,
  telegram_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (chat_id,telegram_id)
);
