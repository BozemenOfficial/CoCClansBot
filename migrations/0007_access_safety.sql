-- Reconstructed from the deployed D1 schema.

ALTER TABLE access_checks ADD COLUMN account_revision TEXT;

ALTER TABLE join_requests ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;

ALTER TABLE owned_accounts ADD COLUMN retired_at INTEGER;

DROP TRIGGER limit_owned_accounts;

CREATE TRIGGER limit_owned_accounts BEFORE INSERT ON owned_accounts
 WHEN NEW.retired_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM owned_accounts WHERE player_tag=NEW.player_tag AND retired_at IS NULL)
 AND (SELECT count(*) FROM owned_accounts WHERE telegram_id=NEW.telegram_id AND retired_at IS NULL)>=6
 BEGIN SELECT RAISE(ABORT,'account_limit'); END;

CREATE TRIGGER immutable_account_owner BEFORE UPDATE OF telegram_id ON owned_accounts
 WHEN NEW.telegram_id != OLD.telegram_id
 BEGIN SELECT RAISE(ABORT,'account_owner_immutable'); END;

CREATE TRIGGER limit_reactivated_accounts BEFORE UPDATE OF retired_at ON owned_accounts
 WHEN NEW.retired_at IS NULL AND OLD.retired_at IS NOT NULL
 AND (SELECT count(*) FROM owned_accounts WHERE telegram_id=NEW.telegram_id AND retired_at IS NULL)>=6
 BEGIN SELECT RAISE(ABORT,'account_limit'); END;

CREATE TABLE scheduler_state (name TEXT PRIMARY KEY, last_chat INTEGER NOT NULL);

CREATE TABLE verification_receipts (
  telegram_id INTEGER NOT NULL REFERENCES telegram_users(telegram_id),
  player_tag TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(telegram_id,player_tag)
);

CREATE INDEX memberships_present ON group_memberships(chat_id,present,telegram_id);
