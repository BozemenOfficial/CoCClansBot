import { rosterTags } from "./roster.mjs";
import { ServiceError } from "../errors.mjs";
import { memberTag } from "../validation/player.mjs";

const SyncService = class {
  constructor(store, clash, telegram, botId, budget, batchSize) {
    this.store = store;
    this.clash = clash;
    this.telegram = telegram;
    this.botId = botId;
    this.budget = budget;
    this.batchSize = batchSize;
  }
  store;
  clash;
  telegram;
  botId;
  budget;
  batchSize;
  async run(options = {}) {
    const result = { checked: 0, updated: 0, skipped: 0, failed: 0, busy: false, partial: false };
    const owner = crypto.randomUUID();
    if (!await this.store.lease("sync", owner)) return { ...result, busy: true };
    try {
      const groups = options.chat === void 0 ? await this.store.groups() : [await this.store.group(options.chat)].filter((g) => g !== null);
      if (!groups.length) return result;
      const links = options.user !== void 0 ? await this.store.due(this.batchSize + 1, options.user) : options.chat !== void 0 ? await this.store.manualBatch(options.chat, this.batchSize + 1) : await this.store.due(this.batchSize + 1, options.user);
      const permissions = new Map();
      for (const link of links.slice(0, this.batchSize)) {
        if (this.budget.available < 5) {
          result.partial = true;
          break;
        }
        const complete = await this.syncPlayer(link, groups, permissions, options, result);
        if (options.chat !== void 0 && options.user === void 0 && complete) await this.store.manualCursor(options.chat, link.player_tag);
        if (!complete) {
          result.partial = true;
          break;
        }
      }
      if (links.length > this.batchSize) result.partial = true;
      return result;
    } finally {
      await this.store.release("sync", owner);
    }
  }
  async syncPlayer(link, groups, permissions, options, result) {
    const failedBefore = result.failed;
    try {
      const player = await this.clash.player(link.player_tag, true);
      const accounts = (await this.store.accounts(link.telegram_id)).filter((a) => a.verified_at !== null);
      const players = [];
      for (const account of accounts) {
        const current = account.player_tag === player.tag ? player : await this.clash.player(account.player_tag, true);
        players.push(current);
      }
      await this.store.accountsChecked(players);
      result.checked++;
      const start = options.chat !== void 0 || options.user !== void 0 ? 0 : link.next_group ?? 0;
      for (let i = start; i < groups.length; i++) {
        if (this.budget.available < 4) {
          if (options.chat === void 0) await this.store.groupCursor(player.tag, i);
          return false;
        }
        const group = groups[i];
        try {
          const candidates = players.filter((p) => p.clan?.tag === group.clan_tag);
          const roster = candidates.length ? rosterTags(await this.clash.clan(group.clan_tag)) : null;
          const selected = candidates.find((p) => roster?.has(p.tag));
          if (candidates.length && !selected) throw new ServiceError("invalid_roster");
          if (!selected) {
            await this.store.saveState(group.chat_id, link.telegram_id, null, "not_in_clan");
            result.skipped++;
            continue;
          }
          if (!permissions.has(group.chat_id)) {
            const bot = await this.telegram.getChatMember(group.chat_id, this.botId);
            permissions.set(group.chat_id, bot);
          }
          const rights = permissions.get(group.chat_id);
          if (rights.status !== "administrator") {
            await this.store.saveState(group.chat_id, link.telegram_id, null, "missing_rights");
            result.skipped++;
            continue;
          }
          const member = await this.telegram.getChatMember(group.chat_id, link.telegram_id);
          await this.store.membership(group.chat_id, link.telegram_id, ["member", "administrator", "creator"].includes(member.status) || member.status === "restricted" && !!member.is_member);
          if (member.status === "administrator" || member.status === "creator") {
            await this.store.saveState(group.chat_id, link.telegram_id, null, "administrator");
            result.skipped++;
            continue;
          }
          if (member.status !== "member" && !(member.status === "restricted" && member.is_member)) {
            await this.store.saveState(group.chat_id, link.telegram_id, null, "not_member");
            result.skipped++;
            continue;
          }
          if (!rights.can_manage_tags) {
            await this.store.saveState(group.chat_id, link.telegram_id, null, "missing_rights");
            result.skipped++;
            continue;
          }
          const tag = memberTag(selected.name);
          if (member.tag !== tag) {
            await this.telegram.setChatMemberTag(group.chat_id, link.telegram_id, tag);
            result.updated++;
          }
          await this.store.saveState(group.chat_id, link.telegram_id, tag, "ok");
        } catch (error62) {
          if (error62 instanceof ServiceError && error62.code === "budget_exhausted") {
            if (options.chat === void 0) await this.store.groupCursor(player.tag, i);
            return false;
          }
          const retry = error62 instanceof ServiceError ? error62.retryAfter : telegramRetryAfter(error62);
          await this.store.saveState(group.chat_id, link.telegram_id, null, error62 instanceof ServiceError ? "game_error" : retry ? "rate_limited" : "telegram_error");
          result.failed++;
          if (retry) {
            result.retryAfter = Math.max(result.retryAfter ?? 0, retry);
            if (options.chat === void 0) {
              await this.store.groupCursor(player.tag, i);
              await this.store.postpone(player.tag, retry);
            }
            return false;
          }
        }
      }
      await this.store.recordSync(link.telegram_id);
      if (options.chat === void 0) {
        await this.store.groupCursor(player.tag, 0);
        await this.store.postpone(player.tag, result.failed > failedBefore ? 300 : 86400);
      }
      return true;
    } catch (error62) {
      if (error62 instanceof ServiceError && error62.code === "budget_exhausted") return false;
      result.failed++;
      if (options.chat === void 0) await this.store.postpone(
        link.player_tag,
        error62 instanceof ServiceError && error62.retryAfter ? error62.retryAfter : 1800
      );
      return true;
    }
  }
};
function telegramRetryAfter(error62) {
  if (typeof error62 !== "object" || error62 === null || !("parameters" in error62)) return 0;
  const p = error62.parameters;
  if (typeof p !== "object" || p === null || !("retry_after" in p)) return 0;
  return typeof p.retry_after === "number" ? Math.max(60, Math.min(p.retry_after, 3600)) : 0;
}

export { SyncService };
