UPDATE players SET next_sync_at=0,next_group=0
WHERE player_tag IN (SELECT player_tag FROM account_links WHERE sync_enabled=0);
UPDATE account_links SET sync_enabled=1 WHERE sync_enabled=0;

ALTER TABLE group_memberships ADD COLUMN checked_at INTEGER;
ALTER TABLE players ADD COLUMN sync_outcome TEXT;
