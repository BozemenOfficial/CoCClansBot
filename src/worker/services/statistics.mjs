import * as z from "zod";
import { rosterTags } from "./roster.mjs";

const STATISTICS_INTERVAL = 3600;
const snapshotSchema = z.object({
  clanTag: z.string(),
  clanName: z.string(),
  roster: z.array(z.object({ tag: z.string(), name: z.string() })).nullable(),
  clanCheckedAt: z.number().nullable(),
  telegramTotal: z.number().int().nonnegative().nullable(),
  telegramCheckedAt: z.number().nullable(),
  nextAttemptAt: z.number(),
  clanError: z.boolean(),
  telegramError: z.boolean()
});
const key = ((group) => `statistics:${group.chat_id}:${group.clan_tag}`);
async function read(store, group) {
  const cached2 = await store.cached(key(group));
  try {
    const parsed = snapshotSchema.safeParse(cached2 ? JSON.parse(cached2.payload) : null);
    if (parsed.success && parsed.data.clanTag === group.clan_tag) return parsed.data;
  } catch {
    // A failed Telegram count does not block game statistics.
  }
  return { clanTag: group.clan_tag, clanName: group.clan_name, roster: null, clanCheckedAt: null, telegramTotal: null, telegramCheckedAt: null, nextAttemptAt: 0, clanError: false, telegramError: false };
}
async function refreshStatistics(store, group, clash, telegram) {
  let snapshot = await read(store, group);
  if (snapshot.nextAttemptAt > Date.now() / 1e3) return snapshot;
  const owner = crypto.randomUUID(), lease = `statistics:${group.chat_id}`;
  if (!await store.lease(lease, owner)) return snapshot;
  try {
    snapshot = await read(store, group);
    const now = Math.floor(Date.now() / 1e3);
    if (snapshot.nextAttemptAt > now) return snapshot;
    if (snapshot.clanCheckedAt === null || snapshot.clanCheckedAt <= now - STATISTICS_INTERVAL) {
      try {
        const clan = await clash.clan(group.clan_tag, true);
        rosterTags(clan);
        snapshot.roster = clan.memberList.map((p) => ({ tag: p.tag, name: p.name ?? p.tag }));
        snapshot.clanName = clan.name;
        snapshot.clanCheckedAt = Math.floor(Date.now() / 1e3);
        snapshot.clanError = false;
      } catch {
        snapshot.clanError = true;
      }
    }
    if (snapshot.telegramCheckedAt === null || snapshot.telegramCheckedAt <= now - STATISTICS_INTERVAL) {
      try {
        const total = await telegram.getChatMemberCount(group.chat_id);
        if (!Number.isSafeInteger(total) || total < 0) throw new Error("invalid_count");
        snapshot.telegramTotal = total;
        snapshot.telegramCheckedAt = Math.floor(Date.now() / 1e3);
        snapshot.telegramError = false;
      } catch {
        snapshot.telegramError = true;
      }
    }
    snapshot.nextAttemptAt = snapshot.clanError || snapshot.telegramError ? now + 300 : Math.min(snapshot.clanCheckedAt, snapshot.telegramCheckedAt) + STATISTICS_INTERVAL;
    await store.cache(key(group), snapshot);
    return snapshot;
  } finally {
    await store.release(lease, owner);
  }
}
async function refreshNextStatistics(store, clash, telegram) {
  const next = await store.db.prepare(`SELECT c.* FROM clan_configs c LEFT JOIN game_cache s
    ON s.cache_key='statistics:'||c.chat_id||':'||c.clan_tag
    WHERE coalesce(CAST(CASE WHEN json_valid(s.payload) THEN json_extract(s.payload,'$.nextAttemptAt') END AS REAL),0)<=?
    ORDER BY coalesce(CAST(CASE WHEN json_valid(s.payload) THEN json_extract(s.payload,'$.nextAttemptAt') END AS REAL),0),c.chat_id LIMIT 1`).bind(Math.floor(Date.now() / 1e3)).first();
  if (!next) return false;
  await refreshStatistics(store, next, clash, telegram);
  return true;
}

export { STATISTICS_INTERVAL, refreshNextStatistics, refreshStatistics };
