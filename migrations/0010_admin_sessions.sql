-- Reconstructed from the deployed D1 schema.

CREATE TABLE browser_logins (
  digest TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL REFERENCES telegram_users(telegram_id),
  expires_at INTEGER NOT NULL,
  session_digest TEXT UNIQUE,
  session_expires_at INTEGER
);
