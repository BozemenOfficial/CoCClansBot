import { rosterTags } from "./roster.mjs";
import { ServiceError } from "../errors.mjs";

const LinkingService = class {
  constructor(store, clash, canApply) {
    this.store = store;
    this.clash = clash;
    this.canApply = canApply;
  }
  store;
  clash;
  canApply;
  async registerFromClan(id, tag, token) {
    if (!token || !/^[a-z0-9]{6,128}$/i.test(token)) return { status: "invalid" };
    if (await this.store.limited(`verify:${id}`, 5, 600)) return { status: "limit" };
    const owner = await this.store.accountOwner(tag);
    const legacy = await this.store.tagOwner(tag);
    if (owner && owner.telegram_id !== id && owner.verified_at !== null && owner.retired_at === null || !owner && legacy && legacy.telegram_id !== id) return { status: "taken" };
    const accounts = await this.store.accounts(id);
    if (accounts.length >= 6 && !accounts.some((a) => a.player_tag === tag)) return { status: "limit" };
    const groups = await this.store.groups();
    if (!groups.length) return { status: "not_configured" };
    const player = await this.clash.player(tag, true);
    const matching = groups.filter((g) => g.clan_tag === player.clan?.tag);
    if (!matching.length) return { status: "not_in_clan" };
    let eligible = !this.canApply;
    for (const group of matching) if (await this.canApply?.(group.chat_id, id)) eligible = true;
    if (!eligible) return { status: "not_group_member" };
    if (!rosterTags(await this.clash.clan(player.clan.tag, true)).has(tag)) return { status: "not_in_clan" };
    const receipt = await this.store.db.prepare("SELECT 1 FROM verification_receipts WHERE telegram_id=? AND player_tag=? AND expires_at>unixepoch()").bind(id, tag).first();
    const verified = !!receipt || await this.clash.verify(tag, token);
    if (!verified) return { status: "invalid" };
    await this.store.user(id);
    await this.store.db.prepare(`INSERT INTO verification_receipts VALUES (?,?,unixepoch()+300)
      ON CONFLICT(telegram_id,player_tag) DO UPDATE SET expires_at=excluded.expires_at WHERE expires_at<=unixepoch()`).bind(id, tag).run();
    try {
      await this.store.verifyBind(id, player);
    } catch {
      throw new ServiceError("binding_save_failed");
    }
    await this.store.db.prepare("DELETE FROM verification_receipts WHERE telegram_id=? AND player_tag=?").bind(id, tag).run();
    return { status: "linked", player };
  }
};

export { LinkingService };
