import { rosterTags } from "./roster.mjs";
import { ServiceError } from "../errors.mjs";

const admin = ((m2) => m2.status === "creator" || m2.status === "administrator");
const present = ((m2) => ["creator", "administrator", "member"].includes(m2.status) || m2.status === "restricted" && m2.is_member === true);
async function accountEvidence(store, clash, id, group) {
  const accounts = await store.accounts(id);
  const clan = await clash.clan(group.clan_tag, true);
  const roster = rosterTags(clan);
  const active = [];
  const players = [];
  for (const account of accounts) {
    const player = await clash.player(account.player_tag, true);
    const inClan = player.clan?.tag === group.clan_tag;
    if (inClan !== roster.has(account.player_tag)) throw new ServiceError("invalid_roster");
    players.push(player);
    if (inClan && account.verified_at !== null && account.retired_at === null) active.push(player);
  }
  await store.accountsChecked(players);
  return {
    active,
    rosterCount: roster.size,
    revision: JSON.stringify(accounts.map((a) => [a.player_tag, a.verified_at, a.retired_at]).sort())
  };
}
const AccessService = class {
  constructor(store, clash, telegram, botId, budget) {
    this.store = store;
    this.clash = clash;
    this.telegram = telegram;
    this.botId = botId;
    this.budget = budget;
  }
  store;
  clash;
  telegram;
  botId;
  budget;
  // Одобряет собственные заявки пользователя по подтверждённому аккаунту или живому статусу администратора.
  async approvePending(id) {
    for (const request of await this.store.pending(id)) {
      if (this.budget.available < 10) return;
      const group = await this.store.group(request.chat_id);
      if (!group) continue;
      await this.store.deferJoin(group.chat_id, id);
      try {
        const member = await this.telegram.getChatMember(group.chat_id, id);
        if (!admin(member) && !(await accountEvidence(this.store, this.clash, id, group)).active.length) continue;
        const rights = await this.telegram.getChatMember(group.chat_id, this.botId);
        if (rights.status !== "administrator" || !rights.can_invite_users) continue;
        if (!present(member)) await this.telegram.approveChatJoinRequest(group.chat_id, id);
        await this.store.joined(group.chat_id, id, request.nonce);
        await this.store.accessTransition(group.chat_id, id, "clear", 3600);
        await this.store.accessAudit(group.chat_id, id, "join_approved");
      } catch {
        // The scheduler retries deferred join requests.
      }
    }
  }
  // Планировщик повторяет заявку под общей блокировкой и отдельной блокировкой пользователя.
  async retryJoin() {
    const request = await this.store.nextJoin();
    if (!request) return;
    const owner = crypto.randomUUID();
    if (!await this.store.lease("sync", owner)) return;
    const name = `user:${request.telegram_id}`;
    let locked = false;
    try {
      locked = await this.store.lease(name, owner);
      if (locked) await this.approvePending(request.telegram_id);
    } finally {
      if (locked) await this.store.release(name, owner);
      await this.store.release("sync", owner);
    }
  }
  async run() {
    const owner = crypto.randomUUID();
    if (!await this.store.lease("sync", owner)) return;
    let userLock = null;
    try {
      for (const group of await this.store.accessGroups()) {
        const check3 = await this.store.accessDue(group.chat_id);
        if (!check3) continue;
        await this.store.accessVisited(group.chat_id);
        userLock = `user:${check3.telegram_id}`;
        if (!await this.store.lease(userLock, owner)) {
          userLock = null;
          continue;
        }
        try {
          await this.check(group, check3);
        } catch {
          await this.store.accessDefer(group.chat_id, check3.telegram_id);
        }
        return;
      }
    } finally {
      if (userLock) await this.store.release(userLock, owner);
      await this.store.release("sync", owner);
    }
  }
  // Выполняет следующий шаг проверки, опираясь на сохранённую фазу и свежие ответы API.
  async check(group, check3) {
    const id = check3.telegram_id;
    const chat = group.chat_id;
    const member = await this.telegram.getChatMember(chat, id);
    if (admin(member)) {
      await this.store.accessTransition(chat, id, "clear", 900);
      return;
    }
    if (!["member", "restricted", "left", "kicked"].includes(member.status)) throw new ServiceError("invalid_response");
    if (check3.phase === "banning" || check3.phase === "unban_pending") {
      await this.recover(group, check3, member);
      return;
    }
    const evidence = await accountEvidence(this.store, this.clash, id, group);
    if (evidence.active.length) {
      await this.store.accessTransition(chat, id, "clear", 3600);
      return;
    }
    if (check3.phase === "removed") {
      if (check3.removed_at !== null && check3.removed_at <= Date.now() / 1e3 - 604800) await this.purge(id);
      else await this.store.accessDefer(chat, id);
      return;
    }
    if (!present(member)) {
      await this.store.membership(chat, id, false);
      await this.store.accessTransition(chat, id, "clear", 86400);
      return;
    }
    const policy = await this.store.policy(chat);
    if (policy.grace_until > Date.now() / 1e3) {
      await this.store.accessTransition(chat, id, "clear", 3600);
      return;
    }
    if (!await this.store.rosterPolicy(chat, evidence.rosterCount)) return this.store.accessDefer(chat, id);
    if (check3.phase !== "observing" || check3.account_revision !== evidence.revision) {
      await this.store.accessTransition(chat, id, "observing", 900, evidence.revision);
      await this.store.accessAudit(chat, id, "absence_observed");
      return;
    }
    if (check3.first_absent_at === null || check3.first_absent_at > Date.now() / 1e3 - 900) return this.store.accessDefer(chat, id);
    if (!await this.store.kickAllowed(chat)) return this.store.accessDefer(chat, id);
    const final = await accountEvidence(this.store, this.clash, id, group);
    const baseline = Math.max(policy.roster_count, evidence.rosterCount);
    if (baseline >= 5 && final.rosterCount < baseline * 0.7) {
      await this.store.rosterPolicy(chat, final.rosterCount);
      return this.store.accessDefer(chat, id);
    }
    if (final.active.length || final.revision !== evidence.revision) {
      await this.store.accessTransition(chat, id, "clear", 900);
      return;
    }
    const rights = await this.telegram.getChatMember(chat, this.botId);
    const latest = await this.telegram.getChatMember(chat, id);
    if (admin(latest) || !present(latest)) {
      await this.store.accessTransition(chat, id, "clear", 900);
      return;
    }
    if (rights.status !== "administrator" || !rights.can_restrict_members || this.budget.available < 4) return this.store.accessDefer(chat, id);
    await this.store.kickStarted(chat);
    await this.store.accessTransition(chat, id, "banning", 900, evidence.revision);
    await this.store.accessAudit(chat, id, "ban_started");
    try {
      await this.telegram.banChatMember(chat, id);
    } catch {
      await this.store.accessAudit(chat, id, "ban_ambiguous");
      return;
    }
    await this.store.accessTransition(chat, id, "unban_pending", 0, evidence.revision);
    await this.recover(group, { ...check3, phase: "unban_pending" }, await this.telegram.getChatMember(chat, id));
  }
  // Восстанавливает незавершённые ban/unban и фиксирует удаление после подтверждения Telegram.
  async recover(group, check3, member) {
    const chat = group.chat_id;
    const id = check3.telegram_id;
    if (member.status === "kicked") {
      const rights = await this.telegram.getChatMember(chat, this.botId);
      if (rights.status !== "administrator" || !rights.can_restrict_members) return this.store.accessDefer(chat, id);
      await this.store.accessTransition(chat, id, "unban_pending", 900);
      await this.telegram.unbanChatMember(chat, id, { only_if_banned: true });
      member = await this.telegram.getChatMember(chat, id);
    }
    if (member.status === "left") {
      await this.store.membership(chat, id, false);
      await this.store.accessTransition(chat, id, "removed", 604800);
      await this.store.accessAudit(chat, id, "removal_confirmed");
    } else if (present(member)) {
      await this.store.accessTransition(chat, id, "clear", 900);
      await this.store.accessAudit(chat, id, "ban_not_confirmed");
    } else await this.store.accessDefer(chat, id);
  }
  async purge(id) {
    const accounts = await this.store.accounts(id, true);
    const candidate = accounts[0];
    if (!candidate) {
      await this.store.purgeAccounts(id);
      return;
    }
    const player = await this.clash.player(candidate.player_tag, true);
    for (const group of await this.store.groups()) {
      const member = await this.telegram.getChatMember(group.chat_id, id);
      if (admin(member) || present(member) || !["left", "kicked"].includes(member.status)) return;
      const roster = rosterTags(await this.clash.clan(group.clan_tag, true));
      const inClan = player.clan?.tag === group.clan_tag;
      if (inClan !== roster.has(candidate.player_tag)) throw new ServiceError("invalid_roster");
      if (inClan) {
        await this.store.accessTransition(group.chat_id, id, "clear", 3600);
        return;
      }
      const state = await this.store.accessState(group.chat_id, id);
      if (state?.phase === "removed" && (state.removed_at === null || state.removed_at > Date.now() / 1e3 - 604800)) return;
    }
    if ((await this.store.pending(id)).length) return;
    await this.store.purgeAccount(id, candidate.player_tag);
    if (accounts.length === 1) await this.store.purgeAccounts(id);
  }
};

export { AccessService };
