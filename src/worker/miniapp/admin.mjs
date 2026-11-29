import * as z from "zod";
import { STATISTICS_INTERVAL, refreshStatistics } from "../services/statistics.mjs";
import { rosterWithLinks } from "./clan-leader.mjs";

const querySchema = z.object({
  chatId: z.coerce.number().int().negative().safe(),
  filter: z.enum(["all", "in_clan", "outside", "unverified", "unlinked", "disabled"]).default("all"),
  search: z.string().trim().max(64).default(""),
  cursor: z.coerce.number().int().nonnegative().safe().default(0)
}).strict();
const membersSql = `WITH members AS (SELECT u.telegram_id,u.display_name,u.username,u.private_started_at,
  coalesce(a.accounts,0) AS accounts,coalesce(a.verified,0) AS verified,coalesce(a.in_clan,0) AS in_clan,
  l.sync_enabled,s.outcome,s.checked_at,x.phase,x.next_check_at
  FROM group_memberships m JOIN telegram_users u USING(telegram_id)
  JOIN clan_configs c ON c.chat_id=m.chat_id
  LEFT JOIN account_links l USING(telegram_id)
  LEFT JOIN (SELECT a.telegram_id,count(*) accounts,sum(a.verified_at IS NOT NULL) verified,
    sum(a.verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(?) roster WHERE json_extract(roster.value,'$.tag')=a.player_tag)) in_clan
    FROM owned_accounts a JOIN players p USING(player_tag) WHERE a.retired_at IS NULL GROUP BY a.telegram_id) a USING(telegram_id)
  LEFT JOIN sync_state s ON s.chat_id=m.chat_id AND s.telegram_id=m.telegram_id
  LEFT JOIN access_checks x ON x.chat_id=m.chat_id AND x.telegram_id=m.telegram_id
  WHERE m.chat_id=? AND m.present=1)
`;
async function adminApi(url2, id, store, telegram, clash, budget, jobs, method = "GET") {
  const json3 = ((data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }));
  if (url2.pathname === "/api/admin/groups") {
    const groups = [];
    let incomplete = false;
    for (const group2 of await store.groups()) {
      if (budget.available < 3) {
        incomplete = true;
        break;
      }
      try {
        const member2 = await telegram.getChatMember(group2.chat_id, id);
        if (member2.status === "creator" || member2.status === "administrator") {
          const title3 = await store.db.prepare("SELECT title FROM telegram_groups WHERE chat_id=?").bind(group2.chat_id).first("title");
          groups.push({ chatId: group2.chat_id, title: title3 ?? group2.clan_name, clanName: group2.clan_name });
        }
      } catch {
        incomplete = true;
      }
    }
    return json3({ groups, incomplete });
  }
  if ([...url2.searchParams.keys()].some((key2) => url2.searchParams.getAll(key2).length !== 1)) return json3({ error: "\u041F\u043E\u0432\u0442\u043E\u0440 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u043E\u0432." }, 400);
  const parsed = querySchema.safeParse(Object.fromEntries(url2.searchParams));
  if (!parsed.success) return json3({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0433\u0440\u0443\u043F\u043F\u044B." }, 400);
  const { chatId, filter, search, cursor } = parsed.data;
  let member;
  try {
    member = await telegram.getChatMember(chatId, id);
  } catch {
    return json3({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C \u043F\u0440\u0430\u0432\u0430 Telegram. \u0414\u0430\u043D\u043D\u044B\u0435 \u0437\u0430\u043A\u0440\u044B\u0442\u044B." }, 503);
  }
  if (member.status !== "creator" && member.status !== "administrator") return json3({ error: "\u0414\u043E\u0441\u0442\u0443\u043F \u0442\u043E\u043B\u044C\u043A\u043E \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044E\u0449\u0438\u043C \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430\u043C \u044D\u0442\u043E\u0439 \u0433\u0440\u0443\u043F\u043F\u044B." }, 403);
  const group = await store.group(chatId);
  if (!group) return json3({ error: "\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u0430\u044F \u0433\u0440\u0443\u043F\u043F\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430." }, 404);
  if (url2.pathname === "/api/admin/sync" && method === "POST" && jobs) {
    if (await store.limited(`sync:${chatId}`, 1, 60)) return json3({ error: "\u0417\u0430\u043F\u0443\u0441\u043A\u0430\u0442\u044C \u043C\u043E\u0436\u043D\u043E \u0440\u0430\u0437 \u0432 \u043C\u0438\u043D\u0443\u0442\u0443." }, 429);
    return json3({ state: await jobs.enqueue(chatId, id) });
  }
  const snapshot = await refreshStatistics(store, group, clash, telegram);
  const now = Math.floor(Date.now() / 1e3);
  const clanStale = snapshot.clanCheckedAt === null || snapshot.clanCheckedAt <= now - STATISTICS_INTERVAL;
  const currentRoster = clanStale ? [] : snapshot.roster ?? [];
  const rosterJson = JSON.stringify(currentRoster);
  const tags = new Set(currentRoster.map((p) => p.tag));
  const freshness = {
    clanCheckedAt: snapshot.clanCheckedAt,
    telegramCheckedAt: snapshot.telegramCheckedAt,
    clanStale,
    telegramStale: snapshot.telegramCheckedAt === null || snapshot.telegramCheckedAt <= now - STATISTICS_INTERVAL,
    refreshInterval: STATISTICS_INTERVAL,
    nextRefreshAt: snapshot.nextAttemptAt
  };
  if (url2.pathname === "/api/admin/members") {
    const pattern = `%${search.replace(/[!%_]/g, "!$&")}%`;
    const where = ` WHERE (?='all' OR (?='in_clan' AND in_clan>0) OR (?='outside' AND verified>0 AND in_clan=0)
      OR (?='unverified' AND accounts>0 AND verified=0) OR (?='unlinked' AND accounts=0) OR (?='disabled' AND sync_enabled=0))
      AND (?='' OR display_name LIKE ? ESCAPE '!' OR username LIKE ? ESCAPE '!' OR CAST(telegram_id AS TEXT) LIKE ? ESCAPE '!'
      OR EXISTS(SELECT 1 FROM owned_accounts oa JOIN players p USING(player_tag) WHERE oa.telegram_id=members.telegram_id
        AND oa.retired_at IS NULL AND (p.name LIKE ? ESCAPE '!' OR p.player_tag LIKE ? ESCAPE '!')))`;
    const args = [rosterJson, chatId, filter, filter, filter, filter, filter, filter, search, pattern, pattern, pattern, pattern, pattern];
    const total = await store.db.prepare(membersSql + "SELECT count(*) total FROM members" + where).bind(...args).first("total");
    const rows = (await store.db.prepare(membersSql + "SELECT * FROM members" + where + " AND telegram_id>? ORDER BY telegram_id LIMIT 51").bind(...args, cursor).all()).results;
    const page = rows.slice(0, 50);
    const accounts2 = page.length ? await store.groupAccounts(chatId) : [];
    return json3({
      ...freshness,
      total,
      members: page.map((row) => ({ ...row, accountsList: accounts2.filter((a) => a.telegram_id === row.telegram_id).map((a) => ({
        tag: a.player_tag,
        name: snapshot.roster?.find((p) => p.tag === a.player_tag)?.name ?? a.name,
        verified: a.verified_at !== null,
        preferred: a.preferred === 1,
        clan: tags.has(a.player_tag) ? snapshot.clanName : a.clan_name,
        inClan: a.verified_at !== null && tags.has(a.player_tag),
        checkedAt: tags.has(a.player_tag) ? snapshot.clanCheckedAt : a.last_checked_at
      })) })),
      nextCursor: rows.length > 50 ? page.at(-1).telegram_id : null
    });
  }
  if (url2.pathname === "/api/admin/requests") {
    const total = await store.db.prepare("SELECT count(*) total FROM join_requests WHERE chat_id=? AND state='pending'").bind(chatId).first("total");
    const rows = (await store.db.prepare(`SELECT r.telegram_id,u.display_name,u.username,r.requested_at,
      (SELECT count(*) FROM owned_accounts a WHERE a.telegram_id=r.telegram_id AND a.retired_at IS NULL AND a.verified_at IS NOT NULL) verified
      FROM join_requests r JOIN telegram_users u USING(telegram_id) WHERE r.chat_id=? AND r.state='pending' AND r.telegram_id>?
      ORDER BY r.telegram_id LIMIT 51`).bind(chatId, cursor).all()).results;
    return json3({ ...freshness, total, requests: rows.slice(0, 50).map((row) => ({ ...row, reason: row.verified ? "\u041E\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044F \u0443\u0441\u043F\u0435\u0448\u043D\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043A\u043B\u0430\u043D\u0430 \u0438 \u0437\u0430\u044F\u0432\u043A\u0438" : "\u041D\u0443\u0436\u043D\u043E \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0432\u043B\u0430\u0434\u0435\u043D\u0438\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u043E\u043C" })), nextCursor: rows.length > 50 ? rows[49].telegram_id : null });
  }
  if (url2.pathname !== "/api/admin/group") return json3({ error: "\u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E." }, 404);
  const summary = await store.db.prepare(membersSql + `SELECT count(*) known,coalesce(sum(private_started_at IS NOT NULL),0) started,
    coalesce(sum(private_started_at IS NULL),0) start_unknown,coalesce(sum(accounts>0),0) linked,
    coalesce(sum(verified>0),0) verified,coalesce(sum(in_clan>0),0) in_clan,
    coalesce(sum(accounts>0 AND verified=0),0) unverified,coalesce(sum(accounts=0),0) unlinked,
    coalesce(sum(sync_enabled=0),0) sync_disabled FROM members`).bind(rosterJson, chatId).first();
  const pending = await store.db.prepare("SELECT count(*) total FROM join_requests WHERE chat_id=? AND state='pending'").bind(chatId).first("total");
  const telegramTotal = snapshot.telegramTotal;
  const clan = snapshot.roster ? { name: snapshot.clanName, players: await rosterWithLinks(snapshot.roster, chatId, store) } : null;
  const queue2 = await store.db.prepare(`SELECT count(*) total,min(checked_at) oldest,max(checked_at) latest,
    sum(next_check_at<=unixepoch()) due FROM access_checks WHERE chat_id=?`).bind(chatId).first();
  const event = await store.db.prepare("SELECT event,created_at FROM access_audit WHERE chat_id=? AND event IN ('roster_drop','mass_absence','admin_resumed') ORDER BY created_at DESC,rowid DESC LIMIT 1").bind(chatId).first();
  const title2 = await store.db.prepare("SELECT title FROM telegram_groups WHERE chat_id=?").bind(chatId).first("title");
  return json3({
    group: { chatId, title: title2, clanName: snapshot.clanName, clanTag: group.clan_tag },
    summary,
    pending,
    telegramTotal,
    clan,
    policy: await store.policy(chatId),
    sync: await store.syncJob(chatId),
    queue: queue2,
    event,
    updatedAt: Math.floor(Date.now() / 1e3),
    ...freshness,
    estimatedSlotMinutes: 6 * (await store.groups()).length
  });
}

export { adminApi };
