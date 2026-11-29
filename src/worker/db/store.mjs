const Store = class {
  constructor(db) {
    this.db = db;
  }
  db;
  query(sql, ...values) {
    return this.db.prepare(sql).bind(...values);
  }
  async user(id) {
    await this.query("INSERT OR IGNORE INTO telegram_users(telegram_id) VALUES (?)", id).run();
  }
  async rememberUser(user) {
    await this.query(
      `INSERT INTO telegram_users(telegram_id,display_name,username) VALUES (?,?,?)
      ON CONFLICT(telegram_id) DO UPDATE SET display_name=excluded.display_name,username=excluded.username`,
      user.id,
      [user.first_name, user.last_name].filter(Boolean).join(" ").slice(0, 512),
      user.username ?? null
    ).run();
  }
  async privateStarted(id) {
    await this.user(id);
    await this.query("UPDATE telegram_users SET private_started_at=coalesce(private_started_at,unixepoch()) WHERE telegram_id=?", id).run();
  }
  // Курсор обновляется даже при ошибке проверки: одна группа не занимает все такты.
  async accessGroups() {
    const last = await this.query("SELECT last_chat FROM scheduler_state WHERE name='access'").first("last_chat");
    return (await this.query("SELECT * FROM clan_configs ORDER BY (chat_id>?) DESC,chat_id", last ?? 0).all()).results;
  }
  async accessVisited(chat) {
    await this.query("INSERT INTO scheduler_state VALUES ('access',?) ON CONFLICT(name) DO UPDATE SET last_chat=excluded.last_chat", chat).run();
  }
  async adminSummary(chat) {
    return await this.query(`SELECT count(*) AS known,
      coalesce(sum(coalesce(a.verified,0)>0),0) AS verified,
      coalesce(sum(a.accounts>0 AND a.verified=0),0) AS unverified,
      coalesce(sum(coalesce(a.accounts,0)=0),0) AS unlinked,
      coalesce(sum(l.sync_enabled=0),0) AS sync_disabled
      FROM group_memberships m LEFT JOIN account_links l USING(telegram_id)
      LEFT JOIN (SELECT telegram_id,count(*) AS accounts,sum(verified_at IS NOT NULL) AS verified
        FROM owned_accounts WHERE retired_at IS NULL GROUP BY telegram_id) a USING(telegram_id)
      WHERE m.chat_id=? AND m.present=1`, chat).first();
  }
  async adminMembers(chat, filter, search, cursor) {
    const pattern = `%${search.replace(/[!%_]/g, "!$&")}%`;
    return (await this.query(`SELECT u.telegram_id,u.display_name,u.username,
      coalesce(a.accounts,0) AS accounts,coalesce(a.verified,0) AS verified,l.sync_enabled,s.outcome,s.checked_at,x.phase
      FROM group_memberships m JOIN telegram_users u USING(telegram_id)
      LEFT JOIN account_links l USING(telegram_id)
      LEFT JOIN (SELECT telegram_id,count(*) AS accounts,sum(verified_at IS NOT NULL) AS verified
        FROM owned_accounts WHERE retired_at IS NULL GROUP BY telegram_id) a USING(telegram_id)
      LEFT JOIN sync_state s ON s.chat_id=m.chat_id AND s.telegram_id=m.telegram_id
      LEFT JOIN access_checks x ON x.chat_id=m.chat_id AND x.telegram_id=m.telegram_id
      WHERE m.chat_id=? AND m.present=1 AND u.telegram_id>?
      AND (?='all' OR (?='verified' AND a.verified>0) OR (?='unverified' AND a.accounts>0 AND a.verified=0)
        OR (?='unlinked' AND coalesce(a.accounts,0)=0))
      AND (?='' OR u.display_name LIKE ? ESCAPE '!' OR u.username LIKE ? ESCAPE '!'
        OR CAST(u.telegram_id AS TEXT) LIKE ? ESCAPE '!'
        OR EXISTS(SELECT 1 FROM owned_accounts oa JOIN players p USING(player_tag)
          WHERE oa.telegram_id=u.telegram_id AND oa.retired_at IS NULL AND (p.name LIKE ? ESCAPE '!' OR p.player_tag LIKE ? ESCAPE '!')))
      ORDER BY u.telegram_id LIMIT 51`, chat, cursor, filter, filter, filter, filter, search, pattern, pattern, pattern, pattern, pattern).all()).results;
  }
  async groupAccounts(chat) {
    return (await this.query(`SELECT a.*,p.name,p.clan_tag,p.clan_name FROM owned_accounts a
      JOIN players p USING(player_tag) JOIN group_memberships m USING(telegram_id)
      WHERE m.chat_id=? AND m.present=1 AND a.retired_at IS NULL ORDER BY a.preferred DESC,a.player_tag`, chat).all()).results;
  }
  async adminRequests(chat) {
    return (await this.query(`SELECT r.telegram_id,u.display_name,u.username,r.requested_at FROM join_requests r
      JOIN telegram_users u USING(telegram_id) WHERE r.chat_id=? AND r.state='pending' ORDER BY r.requested_at LIMIT 50`, chat).all()).results;
  }
  async panel(chat, user) {
    return this.query("SELECT message_id FROM group_panels WHERE chat_id=? AND telegram_id=?", chat, user).first();
  }
  async savePanel(chat, user, message) {
    await this.query(`INSERT INTO group_panels(chat_id,telegram_id,message_id) VALUES (?,?,?)
      ON CONFLICT(chat_id,telegram_id) DO UPDATE SET message_id=excluded.message_id,updated_at=unixepoch()`, chat, user, message).run();
  }
  async link(id) {
    return this.query("SELECT * FROM account_links WHERE telegram_id = ?", id).first();
  }
  async tagOwner(tag) {
    return this.query("SELECT * FROM account_links WHERE player_tag = ?", tag).first();
  }
  async bind(id, p, kind = "token") {
    if (kind === "token") {
      await this.verifyBind(id, p);
      await this.query("DELETE FROM conversations WHERE telegram_id=?", id).run();
      return;
    }
    await this.db.batch([
      this.query(`INSERT INTO players(player_tag,name,clan_tag,clan_name,updated_at) VALUES (?,?,?,?,unixepoch())
        ON CONFLICT(player_tag) DO UPDATE SET name=excluded.name,clan_tag=excluded.clan_tag,
        clan_name=excluded.clan_name,updated_at=excluded.updated_at`, p.tag, p.name, p.clan?.tag ?? null, p.clan?.name ?? null),
      this.query("INSERT INTO account_links(telegram_id,player_tag,verified_at,registration_kind) VALUES (?,?,CASE WHEN ?='token' THEN unixepoch() ELSE 0 END,?)", id, p.tag, kind, kind),
      this.query("INSERT INTO owned_accounts(player_tag,telegram_id,preferred) VALUES (?,?,1)", p.tag, id),
      this.query("DELETE FROM conversations WHERE telegram_id = ?", id)
    ]);
  }
  async accounts(id, includeRetired = false) {
    return (await this.query(`SELECT a.*,p.name,p.clan_tag,p.clan_name FROM owned_accounts a JOIN players p USING(player_tag)
      WHERE a.telegram_id=? AND (?=1 OR a.retired_at IS NULL) ORDER BY a.preferred DESC,a.player_tag`, id, includeRetired ? 1 : 0).all()).results;
  }
  async accountOwner(tag) {
    return this.query("SELECT telegram_id,verified_at,retired_at FROM owned_accounts WHERE player_tag=?", tag).first();
  }
  // D1 batch атомарно сохраняет владение и совместимую запись для существующей синхронизации.
  async verifyBind(id, p) {
    const previous = await this.accountOwner(p.tag);
    await this.db.batch([
      // Успешная проверка владения позволяет восстановить неподтверждённую или явно отвязанную привязку.
      // Условия SQL защищают совместимую запись основного аккаунта при конкурентной привязке.
      this.query(`DELETE FROM sync_state WHERE telegram_id IN (SELECT telegram_id FROM owned_accounts
        WHERE player_tag=? AND telegram_id!=? AND (verified_at IS NULL OR retired_at IS NOT NULL))`, p.tag, id),
      this.query(`UPDATE account_links SET player_tag=(SELECT a.player_tag FROM owned_accounts a
        WHERE a.telegram_id=account_links.telegram_id AND a.player_tag!=? AND a.retired_at IS NULL ORDER BY a.preferred DESC,a.player_tag LIMIT 1)
        WHERE player_tag=? AND telegram_id!=? AND EXISTS(SELECT 1 FROM owned_accounts WHERE player_tag=? AND (verified_at IS NULL OR retired_at IS NOT NULL))
        AND EXISTS(SELECT 1 FROM owned_accounts a WHERE a.telegram_id=account_links.telegram_id AND a.player_tag!=? AND a.retired_at IS NULL)`, p.tag, p.tag, id, p.tag, p.tag),
      this.query(`DELETE FROM account_links WHERE player_tag=? AND telegram_id!=?
        AND EXISTS(SELECT 1 FROM owned_accounts WHERE player_tag=? AND (verified_at IS NULL OR retired_at IS NOT NULL))`, p.tag, id, p.tag),
      this.query("DELETE FROM owned_accounts WHERE player_tag=? AND telegram_id!=? AND (verified_at IS NULL OR retired_at IS NOT NULL)", p.tag, id),
      this.query(`INSERT INTO players(player_tag,name,clan_tag,clan_name,updated_at) VALUES (?,?,?,?,unixepoch())
        ON CONFLICT(player_tag) DO UPDATE SET name=excluded.name,clan_tag=excluded.clan_tag,clan_name=excluded.clan_name,updated_at=excluded.updated_at`, p.tag, p.name, p.clan?.tag ?? null, p.clan?.name ?? null),
      this.query(`INSERT INTO owned_accounts(player_tag,telegram_id,verified_at,preferred,last_checked_at)
        VALUES (?,?,unixepoch(),CASE WHEN EXISTS(SELECT 1 FROM owned_accounts WHERE telegram_id=? AND preferred=1) THEN 0 ELSE 1 END,unixepoch())
        ON CONFLICT(player_tag) DO UPDATE SET telegram_id=excluded.telegram_id,verified_at=unixepoch(),last_checked_at=unixepoch(),retired_at=NULL,
        preferred=CASE WHEN EXISTS(SELECT 1 FROM owned_accounts a WHERE a.telegram_id=excluded.telegram_id AND a.preferred=1 AND a.player_tag!=excluded.player_tag) THEN owned_accounts.preferred ELSE 1 END`, p.tag, id, id),
      this.query(`INSERT INTO account_links(telegram_id,player_tag,verified_at,registration_kind)
        VALUES (?,?,unixepoch(),'token') ON CONFLICT(telegram_id) DO NOTHING`, id, p.tag),
      this.query(`UPDATE account_links SET verified_at=unixepoch(),registration_kind='token' WHERE telegram_id=? AND player_tag=?`, id, p.tag),
      this.query(`UPDATE owned_accounts SET preferred=1 WHERE telegram_id=? AND preferred=0 AND retired_at IS NULL
        AND player_tag=(SELECT b.player_tag FROM owned_accounts b WHERE b.telegram_id=owned_accounts.telegram_id AND b.retired_at IS NULL ORDER BY b.player_tag LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM owned_accounts c WHERE c.telegram_id=owned_accounts.telegram_id AND c.preferred=1)`, previous?.telegram_id ?? id)
    ]);
  }
  async prefer(id, tag) {
    const account = (await this.accounts(id)).find((a) => a.player_tag === tag && a.verified_at !== null);
    if (!account) return false;
    await this.db.batch([
      this.query("UPDATE owned_accounts SET preferred=0 WHERE telegram_id=?", id),
      this.query("UPDATE owned_accounts SET preferred=1 WHERE telegram_id=? AND player_tag=?", id, tag),
      this.query(`UPDATE account_links SET player_tag=?,verified_at=?,registration_kind='token' WHERE telegram_id=?`, tag, account.verified_at, id)
    ]);
    return true;
  }
  // Отключает аккаунт от доступа, сохраняет данные проверки и выбирает следующий основной.
  async removeAccount(id, tag) {
    const remaining = (await this.accounts(id)).filter((a) => a.player_tag !== tag);
    const next = remaining.find((a) => a.verified_at !== null) ?? remaining[0];
    await this.db.batch([
      this.query("DELETE FROM verification_receipts WHERE telegram_id=? AND player_tag=?", id, tag),
      this.query("UPDATE owned_accounts SET retired_at=unixepoch(),preferred=0 WHERE telegram_id=? AND player_tag=?", id, tag),
      ...next ? [
        this.query("UPDATE owned_accounts SET preferred=0 WHERE telegram_id=?", id),
        this.query("UPDATE owned_accounts SET preferred=1 WHERE telegram_id=? AND player_tag=?", id, next.player_tag),
        this.query("UPDATE account_links SET player_tag=?,verified_at=?,registration_kind=? WHERE telegram_id=?", next.player_tag, next.verified_at ?? 0, next.verified_at === null ? "clan_roster" : "token", id)
      ] : [this.query("DELETE FROM sync_state WHERE telegram_id=?", id), this.query("DELETE FROM account_links WHERE telegram_id=?", id)],
      this.query("UPDATE access_checks SET next_check_at=0 WHERE telegram_id=?", id)
    ]);
  }
  async accountChecked(tag, p) {
    await this.refreshed(p);
    await this.query("UPDATE owned_accounts SET last_checked_at=unixepoch() WHERE player_tag=?", tag).run();
  }
  // Одной транзакцией обновляет профили и время последней успешной проверки.
  async accountsChecked(players) {
    if (!players.length) return;
    await this.db.batch(players.flatMap((p) => [
      this.query("UPDATE players SET name=?,clan_tag=?,clan_name=?,updated_at=unixepoch() WHERE player_tag=?", p.name, p.clan?.tag ?? null, p.clan?.name ?? null, p.tag),
      this.query("UPDATE owned_accounts SET last_checked_at=unixepoch() WHERE player_tag=?", p.tag)
    ]));
  }
  async conversation(id) {
    return this.query("SELECT * FROM conversations WHERE telegram_id=? AND expires_at > unixepoch()", id).first();
  }
  async limited(bucket, max, seconds) {
    const row = await this.query(`INSERT INTO rate_limits(bucket,window_start,count) VALUES (?,unixepoch(),1)
      ON CONFLICT(bucket) DO UPDATE SET
      count=CASE WHEN window_start <= unixepoch()-? THEN 1 ELSE count+1 END,
      window_start=CASE WHEN window_start <= unixepoch()-? THEN unixepoch() ELSE window_start END
      RETURNING count`, bucket, seconds, seconds).first();
    return !row || row.count > max;
  }
  async setup(chatId, title2, by, clan) {
    const old = await this.group(chatId);
    if (old?.clan_tag === clan.tag) return;
    await this.db.batch([
      this.query(`INSERT INTO telegram_groups(chat_id,title,configured_by,updated_at) VALUES (?,?,?,unixepoch())
        ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title,configured_by=excluded.configured_by,updated_at=excluded.updated_at`, chatId, title2, by),
      this.query(`INSERT INTO clan_configs(chat_id,clan_tag,clan_name,moderation_enabled,roster_count) VALUES (?,?,?,?,?)
        ON CONFLICT(chat_id) DO UPDATE SET clan_tag=excluded.clan_tag,clan_name=excluded.clan_name,
        moderation_enabled=excluded.moderation_enabled,roster_count=excluded.roster_count`, chatId, clan.tag, clan.name, 0, clan.members ?? 0),
      this.query("DELETE FROM sync_state WHERE chat_id=?", chatId),
      this.query("DELETE FROM sync_jobs WHERE chat_id=?", chatId),
      this.query("DELETE FROM access_checks WHERE chat_id=?", chatId),
      this.query("DELETE FROM join_requests WHERE chat_id=?", chatId),
      this.query("INSERT INTO access_policies(chat_id) VALUES (?) ON CONFLICT(chat_id) DO UPDATE SET roster_count=0,blocked=0", chatId),
      this.query("DELETE FROM group_memberships WHERE chat_id=?", chatId),
      this.query(`INSERT INTO group_memberships(chat_id,telegram_id) SELECT ?,l.telegram_id FROM account_links l JOIN players p USING(player_tag) WHERE p.clan_tag=?`, chatId, clan.tag),
      this.query("DELETE FROM manual_sync_cursors WHERE chat_id=?", chatId)
    ]);
  }
  async groups() {
    return (await this.query("SELECT chat_id,clan_tag,clan_name,moderation_enabled,roster_count FROM clan_configs ORDER BY chat_id").all()).results;
  }
  async group(chatId) {
    return this.query("SELECT chat_id,clan_tag,clan_name,moderation_enabled,roster_count FROM clan_configs WHERE chat_id=?", chatId).first();
  }
  async state(chat, user) {
    return this.query("SELECT applied_tag,outcome FROM sync_state WHERE chat_id=? AND telegram_id=?", chat, user).first();
  }
  async saveState(chat, user, tag, outcome) {
    await this.query(`INSERT INTO sync_state(chat_id,telegram_id,applied_tag,outcome,checked_at) VALUES (?,?,?,?,unixepoch())
      ON CONFLICT(chat_id,telegram_id) DO UPDATE SET applied_tag=CASE WHEN excluded.outcome='ok' THEN excluded.applied_tag ELSE sync_state.applied_tag END,
      outcome=excluded.outcome,checked_at=excluded.checked_at`, chat, user, tag, outcome).run();
  }
  async due(limit, user) {
    return (await (user === void 0 ? this.query(`SELECT l.telegram_id,l.player_tag,p.next_group FROM account_links l JOIN players p USING(player_tag)
        WHERE p.next_sync_at <= unixepoch() ORDER BY p.next_sync_at,p.player_tag LIMIT ?`, limit) : this.query("SELECT telegram_id,player_tag FROM account_links WHERE telegram_id=?", user)).all()).results;
  }
  async manualBatch(chat, limit) {
    return (await this.query(`SELECT l.telegram_id,l.player_tag FROM account_links l JOIN group_memberships m USING(telegram_id)
      WHERE m.chat_id=? AND m.present=1
      AND l.player_tag > coalesce((SELECT player_tag FROM manual_sync_cursors WHERE chat_id=?),'')
      ORDER BY l.player_tag LIMIT ?`, chat, chat, limit).all()).results;
  }
  async manualCursor(chat, tag) {
    await this.query(`INSERT INTO manual_sync_cursors(chat_id,player_tag) VALUES (?,?)
      ON CONFLICT(chat_id) DO UPDATE SET player_tag=excluded.player_tag`, chat, tag).run();
  }
  async groupCursor(tag, index) {
    await this.query("UPDATE players SET next_group=? WHERE player_tag=?", index, tag).run();
  }
  async refreshed(p) {
    await this.query(
      `UPDATE players SET name=?,clan_tag=?,clan_name=?,updated_at=unixepoch() WHERE player_tag=?`,
      p.name,
      p.clan?.tag ?? null,
      p.clan?.name ?? null,
      p.tag
    ).run();
  }
  async postpone(tag, seconds) {
    await this.query("UPDATE players SET next_sync_at=unixepoch()+? WHERE player_tag=?", seconds, tag).run();
  }
  async lease(name, owner, seconds = 120) {
    const result = await this.query(`INSERT INTO leases(name,owner,expires_at) VALUES (?,?,unixepoch()+?)
      ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at
      WHERE leases.expires_at <= unixepoch() RETURNING owner`, name, owner, seconds).first();
    return result?.owner === owner;
  }
  async release(name, owner) {
    await this.query("DELETE FROM leases WHERE name=? AND owner=?", name, owner).run();
  }
  async claim(update, owner) {
    const result = await this.query(`INSERT INTO webhook_updates(update_id,owner,done,expires_at)
      VALUES (?,?,0,unixepoch()+120) ON CONFLICT(update_id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at
      WHERE webhook_updates.done=0 AND webhook_updates.expires_at <= unixepoch() RETURNING owner`, update, owner).first();
    if (result?.owner === owner) return "claimed";
    const row = await this.query("SELECT done FROM webhook_updates WHERE update_id=?", update).first();
    return row?.done ? "done" : "busy";
  }
  async finish(update, owner) {
    await this.query("UPDATE webhook_updates SET done=1,expires_at=unixepoch()+604800 WHERE update_id=? AND owner=?", update, owner).run();
  }
  async abandon(update, owner) {
    await this.query("DELETE FROM webhook_updates WHERE update_id=? AND owner=? AND done=0", update, owner).run();
  }
  async summary(chat) {
    return await this.query(`SELECT count(*) AS total,coalesce(sum(outcome='ok'),0) AS ok,max(checked_at) AS checked_at
      FROM sync_state WHERE chat_id=?`, chat).first();
  }
  // Считаем привязки независимо от наличия прошлых результатов синхронизации.
  async groupAccountCounts(chat) {
    return await this.query(`SELECT count(DISTINCT a.telegram_id) AS linked,
      count(DISTINCT CASE WHEN a.verified_at IS NOT NULL THEN a.telegram_id END) AS verified
      FROM owned_accounts a JOIN group_memberships m USING(telegram_id)
      WHERE m.chat_id=? AND m.present=1 AND a.retired_at IS NULL`, chat).first();
  }
  async queueSync(chat, by) {
    await this.db.batch([
      this.query(`INSERT INTO sync_jobs(chat_id,requested_by) VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET
        requested_by=excluded.requested_by,state='pending',checked=0,updated=0,skipped=0,failed=0,notified=0,available_at=0,attempts=0,last_run=0,created_at=unixepoch()`, chat, by),
      this.query("DELETE FROM manual_sync_cursors WHERE chat_id=?", chat)
    ]);
  }
  async syncJob(chat) {
    return this.query("SELECT * FROM sync_jobs WHERE chat_id=?", chat).first();
  }
  async nextSyncJob() {
    return this.query("SELECT * FROM sync_jobs WHERE (state='pending' OR notified=0) AND available_at <= unixepoch() ORDER BY last_run,created_at,chat_id LIMIT 1").first();
  }
  async progressSyncJob(chat, result) {
    await this.query(
      `UPDATE sync_jobs SET checked=checked+?,updated=updated+?,skipped=skipped+?,failed=failed+?,state=?,last_run=unixepoch() WHERE chat_id=?`,
      result.checked,
      result.updated,
      result.skipped,
      result.failed,
      result.partial ? "pending" : "done",
      chat
    ).run();
  }
  async notifiedSyncJob(chat) {
    await this.query("UPDATE sync_jobs SET notified=1 WHERE chat_id=?", chat).run();
  }
  async cachedPlayer(id) {
    return this.query(`SELECT p.player_tag AS tag,p.name,p.clan_tag,p.clan_name,p.updated_at
      FROM players p JOIN account_links l USING(player_tag) WHERE l.telegram_id=?`, id).first();
  }
  async syncStates(id) {
    return (await this.query(`SELECT c.clan_name,s.applied_tag,s.outcome,s.checked_at FROM sync_state s
      JOIN clan_configs c USING(chat_id) WHERE s.telegram_id=? AND s.outcome NOT IN ('not_member','not_in_clan')
      ORDER BY s.checked_at DESC`, id).all()).results;
  }
  // Список групп строится по членству и собственным заявкам, включая группы без первой синхронизации.
  async appGroups(id) {
    return (await this.query(`SELECT c.chat_id,g.title,c.clan_name,s.applied_tag,
      CASE WHEN r.state='pending' AND coalesce(m.present,0)=0 THEN 'join_pending'
        ELSE coalesce(s.outcome,'pending') END AS outcome,s.checked_at
      FROM clan_configs c JOIN telegram_groups g USING(chat_id)
      LEFT JOIN group_memberships m ON m.chat_id=c.chat_id AND m.telegram_id=?
      LEFT JOIN join_requests r ON r.chat_id=c.chat_id AND r.telegram_id=?
      LEFT JOIN sync_state s ON s.chat_id=c.chat_id AND s.telegram_id=?
      WHERE m.present=1 OR r.state='pending'
      ORDER BY coalesce(s.checked_at,0) DESC,c.chat_id`, id, id, id).all()).results;
  }
  async syncEnabled(id, enabled) {
    await this.query("UPDATE account_links SET sync_enabled=? WHERE telegram_id=?", enabled ? 1 : 0, id).run();
  }
  async unlink(id) {
    await this.db.batch([
      this.query("DELETE FROM verification_receipts WHERE telegram_id=?", id),
      this.query("DELETE FROM sync_state WHERE telegram_id=?", id),
      this.query("DELETE FROM moderation_cases WHERE telegram_id=?", id),
      this.query("DELETE FROM conversations WHERE telegram_id=?", id),
      this.query("UPDATE owned_accounts SET retired_at=unixepoch(),preferred=0 WHERE telegram_id=?", id),
      this.query("DELETE FROM account_links WHERE telegram_id=?", id),
      this.query("UPDATE access_checks SET next_check_at=0 WHERE telegram_id=?", id)
    ]);
  }
  async membership(chat, user, present2) {
    await this.user(user);
    await this.query(`INSERT INTO group_memberships(chat_id,telegram_id,present,checked_at) VALUES (?,?,?,unixepoch())
      ON CONFLICT(chat_id,telegram_id) DO UPDATE SET present=excluded.present,checked_at=excluded.checked_at`, chat, user, present2 ? 1 : 0).run();
  }
  async discover(chat, clan) {
    await this.query(`INSERT OR IGNORE INTO group_memberships(chat_id,telegram_id)
      SELECT ?,l.telegram_id FROM account_links l JOIN players p USING(player_tag) WHERE p.clan_tag=?`, chat, clan).run();
  }
  async admitted(user) {
    return !!await this.query("SELECT 1 FROM group_memberships WHERE telegram_id=? AND present=1 LIMIT 1", user).first();
  }
  async reserveInitial(user, tag) {
    const row = await this.query(`INSERT INTO sync_history(telegram_id,next_allowed_at) VALUES (?,unixepoch()+3600)
      ON CONFLICT(telegram_id) DO UPDATE SET next_allowed_at=excluded.next_allowed_at WHERE sync_history.next_allowed_at<=unixepoch()
      RETURNING telegram_id`, user).first();
    await this.query(`UPDATE players SET next_sync_at=max(next_sync_at,coalesce((SELECT next_allowed_at FROM sync_history WHERE telegram_id=?),0)) WHERE player_tag=?`, user, tag).run();
    return !!row;
  }
  async recordSync(user) {
    await this.query(`INSERT INTO sync_history VALUES (?,unixepoch()+3600) ON CONFLICT(telegram_id)
      DO UPDATE SET next_allowed_at=max(next_allowed_at,excluded.next_allowed_at)`, user).run();
  }
  async deferJob(chat, delay) {
    await this.query(`UPDATE sync_jobs SET attempts=attempts+1,available_at=unixepoch()+?,last_run=unixepoch(),
      state=CASE WHEN attempts>=4 THEN 'done' ELSE state END,notified=CASE WHEN attempts>=4 AND state='done' THEN 1 ELSE notified END WHERE chat_id=?`, delay, chat).run();
  }
  async audit(chat, actor2, subject, reason) {
    await this.query("INSERT INTO admin_audit(chat_id,actor,subject,action,reason) VALUES (?,?,?,'reset_link',?)", chat, actor2, subject, reason).run();
  }
  async cached(key2) {
    return this.query("SELECT payload,updated_at FROM game_cache WHERE cache_key=?", key2).first();
  }
  async cache(key2, value) {
    await this.query(`INSERT INTO game_cache(cache_key,payload) VALUES (?,?) ON CONFLICT(cache_key)
      DO UPDATE SET payload=excluded.payload,updated_at=unixepoch()`, key2, JSON.stringify(value)).run();
    await this.query("DELETE FROM game_cache WHERE cache_key IN (SELECT cache_key FROM game_cache ORDER BY updated_at DESC LIMIT -1 OFFSET 500)").run();
  }
  async cleanup() {
    await this.db.batch([
      this.query("DELETE FROM webhook_updates WHERE expires_at < unixepoch()"),
      this.query("DELETE FROM conversations WHERE expires_at < unixepoch()"),
      this.query("DELETE FROM leases WHERE expires_at < unixepoch()"),
      this.query("DELETE FROM rate_limits WHERE window_start < unixepoch()-86400"),
      this.query("DELETE FROM browser_logins WHERE expires_at<unixepoch() AND coalesce(session_expires_at,0)<unixepoch()"),
      this.query("DELETE FROM verification_receipts WHERE expires_at<unixepoch()"),
      this.query("DELETE FROM access_audit WHERE created_at < unixepoch()-2592000"),
      this.query("DELETE FROM join_requests WHERE state!='pending' AND requested_at < unixepoch()-604800")
    ]);
  }
  async pending(id) {
    return (await this.query("SELECT * FROM join_requests WHERE telegram_id=? AND state='pending' ORDER BY requested_at", id).all()).results;
  }
  async nextJoin() {
    return this.query("SELECT * FROM join_requests WHERE state='pending' AND next_attempt_at<=unixepoch() AND requested_at>unixepoch()-604800 ORDER BY next_attempt_at,requested_at LIMIT 1").first();
  }
  async deferJoin(chat, id) {
    await this.query("UPDATE join_requests SET next_attempt_at=unixepoch()+900 WHERE chat_id=? AND telegram_id=?", chat, id).run();
  }
  // Сохраняет заявку и случайный идентификатор ссылки, учитывая повторные события Telegram.
  async requestJoin(chat, id, date5) {
    await this.user(id);
    await this.query(`INSERT INTO join_requests(chat_id,telegram_id,nonce,requested_at) VALUES (?,?,?,?)
      ON CONFLICT(chat_id,telegram_id) DO UPDATE SET state='pending',nonce=excluded.nonce,requested_at=excluded.requested_at
      WHERE excluded.requested_at>join_requests.requested_at OR (excluded.requested_at=join_requests.requested_at AND join_requests.state!='pending')`, chat, id, crypto.randomUUID().replaceAll("-", ""), date5).run();
    return await this.query("SELECT * FROM join_requests WHERE chat_id=? AND telegram_id=?", chat, id).first();
  }
  async joinNonce(id, nonce) {
    return !!await this.query("SELECT 1 FROM join_requests WHERE telegram_id=? AND nonce=? AND state='pending' AND requested_at>unixepoch()-604800", id, nonce).first();
  }
  async joined(chat, id, nonce) {
    await this.query("UPDATE join_requests SET state='approved' WHERE chat_id=? AND telegram_id=? AND (? IS NULL OR nonce=?)", chat, id, nonce ?? null, nonce ?? null).run();
  }
  async policy(chat) {
    return await this.query("SELECT * FROM access_policies WHERE chat_id=?", chat).first();
  }
  async accessState(chat, id) {
    return this.query("SELECT * FROM access_checks WHERE chat_id=? AND telegram_id=?", chat, id).first();
  }
  // Восстановление ban/unban и повторное наблюдение получают приоритет в очереди.
  async accessDue(chat) {
    await this.query(`INSERT OR IGNORE INTO access_checks(chat_id,telegram_id)
      SELECT chat_id,telegram_id FROM group_memberships WHERE chat_id=? AND present=1`, chat).run();
    return this.query(`SELECT * FROM access_checks WHERE chat_id=? AND next_check_at<=unixepoch()
      ORDER BY CASE WHEN phase IN ('banning','unban_pending') THEN 0 WHEN phase='observing' THEN 1 ELSE 2 END,next_check_at,telegram_id LIMIT 1`, chat).first();
  }
  // Переход фазы сохраняет начало наблюдения и дату удаления по правилам соответствующего состояния.
  async accessTransition(chat, id, phase, delay, revision = null) {
    await this.query(`INSERT INTO access_checks(chat_id,telegram_id,phase,first_absent_at,removed_at,next_check_at,checked_at,account_revision)
      VALUES (?,?,?,CASE WHEN ?='observing' THEN unixepoch() END,CASE WHEN ?='removed' THEN unixepoch() END,unixepoch()+?,unixepoch(),?)
      ON CONFLICT(chat_id,telegram_id) DO UPDATE SET phase=excluded.phase,
      first_absent_at=CASE WHEN excluded.phase='observing' AND access_checks.phase='observing' THEN access_checks.first_absent_at ELSE excluded.first_absent_at END,
      removed_at=CASE WHEN excluded.phase='removed' THEN coalesce(access_checks.removed_at,excluded.removed_at) ELSE NULL END,
      next_check_at=excluded.next_check_at,checked_at=unixepoch(),account_revision=excluded.account_revision`, chat, id, phase, phase, phase, delay, revision).run();
  }
  async accessDefer(chat, id) {
    await this.query("UPDATE access_checks SET next_check_at=unixepoch()+900,failures=failures+1 WHERE chat_id=? AND telegram_id=?", chat, id).run();
  }
  async accessAudit(chat, id, event) {
    await this.query("INSERT INTO access_audit(chat_id,telegram_id,event) VALUES (?,?,?)", chat, id, event).run();
  }
  // Резкое падение численности клана останавливает автоматические исключения до проверки администратором.
  async rosterPolicy(chat, count) {
    const policy = await this.policy(chat);
    if (policy.roster_count >= 5 && count < policy.roster_count * 0.7) {
      await this.query("UPDATE access_policies SET blocked=1 WHERE chat_id=?", chat).run();
      await this.accessAudit(chat, null, "roster_drop");
      return false;
    }
    await this.query("UPDATE access_policies SET roster_count=max(roster_count,?) WHERE chat_id=?", count, chat).run();
    return !policy.blocked;
  }
  // Проверяет переходный период, массовое отсутствие и часовой предел исключений.
  async kickAllowed(chat) {
    const policy = await this.policy(chat);
    const counts = await this.query(`SELECT count(*) AS total,sum(phase='observing' OR phase='removed') AS absent
      FROM access_checks WHERE chat_id=? AND (phase!='removed' OR removed_at>unixepoch()-3600)`, chat).first();
    if (counts && counts.absent >= Math.max(3, Math.ceil(counts.total * 0.3))) {
      await this.query("UPDATE access_policies SET blocked=1 WHERE chat_id=?", chat).run();
      await this.accessAudit(chat, null, "mass_absence");
      return false;
    }
    return !policy.blocked && policy.grace_until <= Date.now() / 1e3 && policy.last_kick_at <= Date.now() / 1e3 - 3600;
  }
  async kickStarted(chat) {
    await this.query("UPDATE access_policies SET last_kick_at=unixepoch() WHERE chat_id=?", chat).run();
  }
  // Возобновление после проверки администратором сбрасывает наблюдение и оставляет защитную паузу.
  async resumeAccess(chat, actor2, count) {
    await this.db.batch([
      this.query("UPDATE access_policies SET blocked=0,roster_count=?,grace_until=max(grace_until,unixepoch()+900) WHERE chat_id=?", count, chat),
      this.query("UPDATE access_checks SET phase='clear',first_absent_at=NULL,next_check_at=unixepoch()+900 WHERE chat_id=? AND phase IN ('clear','observing')", chat),
      this.query("INSERT INTO access_audit(chat_id,telegram_id,event) VALUES (?,?,'admin_resumed')", chat, actor2)
    ]);
  }
  // Завершает очистку связанных данных после проверки условий хранения сервисом доступа.
  async purgeAccounts(id) {
    await this.db.batch([
      this.query("DELETE FROM sync_state WHERE telegram_id=?", id),
      this.query("DELETE FROM account_links WHERE telegram_id=?", id),
      this.query("DELETE FROM owned_accounts WHERE telegram_id=?", id),
      this.query("DELETE FROM conversations WHERE telegram_id=?", id),
      this.query("DELETE FROM moderation_cases WHERE telegram_id=?", id),
      this.query("DELETE FROM join_requests WHERE telegram_id=?", id),
      this.query("DELETE FROM access_checks WHERE telegram_id=?", id),
      this.query("DELETE FROM sync_history WHERE telegram_id=?", id)
    ]);
  }
  async purgeAccount(id, tag) {
    await this.db.batch([
      this.query("DELETE FROM sync_state WHERE telegram_id=? AND EXISTS(SELECT 1 FROM account_links WHERE telegram_id=? AND player_tag=?)", id, id, tag),
      this.query(`UPDATE account_links SET player_tag=(SELECT player_tag FROM owned_accounts WHERE telegram_id=? AND player_tag!=? ORDER BY preferred DESC,player_tag LIMIT 1)
        WHERE telegram_id=? AND player_tag=? AND EXISTS(SELECT 1 FROM owned_accounts WHERE telegram_id=? AND player_tag!=?)`, id, tag, id, tag, id, tag),
      this.query("DELETE FROM account_links WHERE telegram_id=? AND player_tag=?", id, tag),
      this.query("DELETE FROM owned_accounts WHERE telegram_id=? AND player_tag=?", id, tag),
      this.query("UPDATE owned_accounts SET preferred=1 WHERE telegram_id=? AND player_tag=(SELECT player_tag FROM account_links WHERE telegram_id=?)", id, id),
      this.query("DELETE FROM players WHERE player_tag=? AND NOT EXISTS(SELECT 1 FROM owned_accounts WHERE player_tag=?) AND NOT EXISTS(SELECT 1 FROM account_links WHERE player_tag=?)", tag, tag, tag),
      this.query("DELETE FROM game_cache WHERE cache_key=?", `/players/${encodeURIComponent(tag)}`)
    ]);
  }
};

export { Store };
