-- Additive migration: keep legacy projection and all existing accounts.
CREATE TABLE owned_accounts (
 player_tag TEXT PRIMARY KEY REFERENCES players(player_tag),
 telegram_id INTEGER NOT NULL REFERENCES telegram_users(telegram_id),
 verified_at INTEGER, preferred INTEGER NOT NULL DEFAULT 0 CHECK(preferred IN (0,1)),
 last_checked_at INTEGER, created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE UNIQUE INDEX one_preferred_account ON owned_accounts(telegram_id) WHERE preferred=1;
CREATE INDEX accounts_by_owner ON owned_accounts(telegram_id);
INSERT INTO owned_accounts(player_tag,telegram_id,verified_at,preferred)
 SELECT player_tag,telegram_id,CASE WHEN registration_kind='token' AND verified_at>0 THEN verified_at ELSE NULL END,1 FROM account_links;
CREATE TRIGGER limit_owned_accounts BEFORE INSERT ON owned_accounts
 WHEN NOT EXISTS(SELECT 1 FROM owned_accounts WHERE player_tag=NEW.player_tag)
 AND (SELECT count(*) FROM owned_accounts WHERE telegram_id=NEW.telegram_id)>=6
 BEGIN SELECT RAISE(ABORT,'account_limit'); END;
CREATE TABLE join_requests (
 chat_id INTEGER NOT NULL REFERENCES telegram_groups(chat_id), telegram_id INTEGER NOT NULL REFERENCES telegram_users(telegram_id),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','cancelled')),
 nonce TEXT NOT NULL UNIQUE, requested_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(chat_id,telegram_id)
);
CREATE TABLE access_policies (
 chat_id INTEGER PRIMARY KEY REFERENCES telegram_groups(chat_id), grace_until INTEGER NOT NULL DEFAULT 0,
 roster_count INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0,
 last_kick_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO access_policies(chat_id,grace_until) SELECT chat_id,unixepoch()+604800 FROM clan_configs;
CREATE TABLE access_checks (
 chat_id INTEGER NOT NULL REFERENCES telegram_groups(chat_id), telegram_id INTEGER NOT NULL REFERENCES telegram_users(telegram_id),
 phase TEXT NOT NULL DEFAULT 'clear' CHECK(phase IN ('clear','observing','banning','unban_pending','removed')),
 first_absent_at INTEGER, next_check_at INTEGER NOT NULL DEFAULT 0, removed_at INTEGER,
 checked_at INTEGER, evidence TEXT, failures INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(chat_id,telegram_id)
);
CREATE INDEX access_due ON access_checks(next_check_at);
CREATE TABLE access_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id INTEGER NOT NULL,telegram_id INTEGER,
 event TEXT NOT NULL,evidence TEXT,created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
-- Monitor legacy members after a seven-day grace, never kick immediately on migration.
INSERT INTO access_checks(chat_id,telegram_id,next_check_at)
 SELECT chat_id,telegram_id,unixepoch()+604800 FROM group_memberships WHERE present=1;
