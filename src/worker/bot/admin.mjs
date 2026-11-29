import { playerTagSchema } from "../validation/player.mjs";
import { rosterTags } from "../services/roster.mjs";
import { escapeHtml, formatMoscowTime } from "./format.mjs";
import { ServiceError, userError } from "../errors.mjs";
import { unlinkAccount } from "../services/unlink.mjs";
import { accountStatus } from "./status.mjs";

function adminCommands(bot, store, clash, jobs, panels, ownerId) {
  async function authorize(ctx) {
    if (!ctx.chat || !["group", "supergroup"].includes(ctx.chat.type) || !ctx.from || ctx.from.is_bot || ctx.message?.sender_chat) {
      await panels.reply(ctx, "\u{1F6E1} \u041A\u043E\u043C\u0430\u043D\u0434\u0430 \u0434\u043B\u044F \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430 \u0433\u0440\u0443\u043F\u043F\u044B. \u041E\u0442\u043F\u0440\u0430\u0432\u044C \u043E\u0442 \u0441\u0432\u043E\u0435\u0433\u043E \u0438\u043C\u0435\u043D\u0438.");
      return false;
    }
    const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
    if (member.status !== "administrator" && member.status !== "creator") {
      await panels.reply(ctx, "\u{1F512} \u041A\u043E\u043C\u0430\u043D\u0434\u0430 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430 \u0442\u043E\u043B\u044C\u043A\u043E \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430\u043C \u0433\u0440\u0443\u043F\u043F\u044B.");
      return false;
    }
    return true;
  }
  bot.command("setup", async (ctx) => {
    if (!await authorize(ctx)) return;
    if (ctx.chat.type !== "supergroup") {
      await panels.reply(ctx, "\u26A0\uFE0F \u0414\u043B\u044F \u0442\u0435\u0433\u043E\u0432 \u043D\u0443\u0436\u043D\u0430 \u0441\u0443\u043F\u0435\u0440\u0433\u0440\u0443\u043F\u043F\u0430. \u041F\u0440\u0435\u043E\u0431\u0440\u0430\u0437\u0443\u0439 \u0433\u0440\u0443\u043F\u043F\u0443 \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438 /setup.");
      return;
    }
    if (!await store.group(ctx.chat.id) && ctx.from.id !== ownerId) {
      await panels.reply(ctx, "\u{1F512} \u041D\u043E\u0432\u0443\u044E \u0433\u0440\u0443\u043F\u043F\u0443 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0430\u0435\u0442 \u0432\u043B\u0430\u0434\u0435\u043B\u0435\u0446 \u0431\u043E\u0442\u0430.");
      return;
    }
    const parsed = playerTagSchema.safeParse(ctx.match);
    if (!parsed.success) {
      await panels.reply(ctx, ctx.match.trim() ? "\u274C \u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 \u0442\u0435\u0433 \u043A\u043B\u0430\u043D\u0430.\n\u0421\u043A\u043E\u043F\u0438\u0440\u0443\u0439 \u0435\u0433\u043E \u0438\u0437 \u0438\u0433\u0440\u044B \u2192 /setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410" : "\u{1F3F0} \u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435 \u043A\u043B\u0430\u043D\u0430\n/setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410");
      return;
    }
    const owner = crypto.randomUUID();
    if (!await store.lease("sync", owner)) {
      await panels.reply(ctx, "\u23F3 \u0418\u0434\u0451\u0442 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F. \u041F\u043E\u0432\u0442\u043E\u0440\u0438 \u0447\u0435\u0440\u0435\u0437 \u043C\u0438\u043D\u0443\u0442\u0443.");
      return;
    }
    try {
      const rights = await ctx.api.getChatMember(ctx.chat.id, ctx.me.id);
      if (rights.status !== "administrator" || !rights.can_manage_tags || !rights.can_invite_users || !rights.can_restrict_members) {
        await panels.reply(ctx, "\u{1F6E1} \u0412\u044B\u0434\u0430\u0439 \u0431\u043E\u0442\u0443 \u043F\u0440\u0430\u0432\u0430\n\u2022 \u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u0442\u0435\u0433\u0430\u043C\u0438\n\u2022 \u041F\u0440\u0438\u0433\u043B\u0430\u0448\u0435\u043D\u0438\u0435 \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432\n\u2022 \u041E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D\u0438\u0435 \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432\n\n\u0417\u0430\u0442\u0435\u043C \u043F\u043E\u0432\u0442\u043E\u0440\u0438 /setup.");
        return;
      }
      const clan = await clash.clan(parsed.data);
      rosterTags(clan);
      await store.user(ctx.from.id);
      await store.setup(ctx.chat.id, ("title" in ctx.chat ? ctx.chat.title : "") ?? "", ctx.from.id, clan);
      await store.membership(ctx.chat.id, ctx.from.id, true);
      await panels.reply(ctx, `\u2705 <b>\u041A\u043B\u0430\u043D \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D</b>

\u{1F3F0} ${escapeHtml(clan.name)}
<code>${escapeHtml(clan.tag)}</code>

\u{1F517} \u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u2014 /bot
\u{1F504} \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u043D\u0438\u043A\u0438 \u0441\u0435\u0439\u0447\u0430\u0441 \u2014 /sync`, { parse_mode: "HTML" });
    } catch (error62) {
      await panels.reply(ctx, error62 instanceof ServiceError && error62.code === "not_found" ? "\u274C \u0422\u0430\u043A\u043E\u0439 \u043A\u043B\u0430\u043D \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D.\n\u041F\u0440\u043E\u0432\u0435\u0440\u044C \u0442\u0435\u0433 \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438 /setup." : `\u26A0\uFE0F ${userError(error62)}`);
    } finally {
      await store.release("sync", owner);
    }
  });
  bot.command("resetlink", async (ctx) => {
    if (!await authorize(ctx)) return;
    const parsed = /^(\d+)\s+(.{5,300})$/u.exec(ctx.match);
    if (!parsed || !Number.isSafeInteger(Number(parsed[1]))) {
      await panels.reply(ctx, "\u{1F517} \u0421\u0431\u0440\u043E\u0441 \u043F\u0440\u0438\u0432\u044F\u0437\u043A\u0438\n/resetlink TELEGRAM_ID \u043F\u0440\u0438\u0447\u0438\u043D\u0430\n\u041F\u0440\u0438\u0447\u0438\u043D\u0430 \u2014 \u043E\u0442 5 \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432.");
      return;
    }
    const subject = Number(parsed[1]);
    const owner = crypto.randomUUID();
    if (!await store.lease("sync", owner)) {
      await panels.reply(ctx, "\u23F3 \u0418\u0434\u0451\u0442 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439 \u043F\u043E\u0437\u0436\u0435.");
      return;
    }
    try {
      const rows = (await store.db.prepare("SELECT chat_id FROM group_memberships WHERE telegram_id=? AND present=1").bind(subject).all()).results;
      if (rows.length !== 1 || rows[0]?.chat_id !== ctx.chat.id) {
        await panels.reply(ctx, "\u{1F512} \u041F\u0440\u0438\u0432\u044F\u0437\u043A\u0430 \u0437\u0430\u0442\u0440\u0430\u0433\u0438\u0432\u0430\u0435\u0442 \u0434\u0440\u0443\u0433\u0438\u0435 \u0433\u0440\u0443\u043F\u043F\u044B \u0438\u043B\u0438 \u0447\u043B\u0435\u043D\u0441\u0442\u0432\u043E \u043D\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E. \u041D\u0443\u0436\u043D\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0432\u043B\u0430\u0434\u0435\u043B\u044C\u0446\u0435\u043C \u0431\u043E\u0442\u0430.");
        return;
      }
      const member = await ctx.api.getChatMember(ctx.chat.id, subject);
      if (!["member", "administrator", "creator"].includes(member.status) && !(member.status === "restricted" && member.is_member)) {
        await panels.reply(ctx, "\u{1F6AA} \u0423\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u0430 \u043D\u0435\u0442 \u0432 \u0433\u0440\u0443\u043F\u043F\u0435.");
        return;
      }
      await store.audit(ctx.chat.id, ctx.from.id, subject, parsed[2]);
      const incomplete = await unlinkAccount(store, ctx.api, subject);
      await panels.reply(ctx, "\u2705 \u041F\u0440\u0438\u0432\u044F\u0437\u043A\u0438 \u0441\u0431\u0440\u043E\u0448\u0435\u043D\u044B. \u041F\u0440\u0438\u0447\u0438\u043D\u0430 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0430." + (incomplete ? "\n\u26A0\uFE0F \u0422\u0435\u0433 \u043E\u0447\u0438\u0441\u0442\u0438\u0442\u044C \u043D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C." : ""));
    } finally {
      await store.release("sync", owner);
    }
  });
  const status = (async (ctx) => {
    if (!ctx.chat) return;
    if (ctx.chat.type === "private") {
      await panels.reply(ctx, await accountStatus(store, ctx.from.id), { parse_mode: "HTML" });
      return;
    }
    if (!ctx.from || ctx.from.is_bot || ctx.message?.sender_chat) {
      await authorize(ctx);
      return;
    }
    const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
    const personal = await accountStatus(store, ctx.from.id, ctx.chat.id);
    if (!["creator", "administrator"].includes(member.status)) {
      await panels.reply(ctx, personal + "\n\n\u{1F4AC} \u041B\u0438\u0447\u043D\u044B\u0439 \u0431\u043E\u0442 \u2014 /bot", { parse_mode: "HTML" });
      return;
    }
    const group = await store.group(ctx.chat.id);
    if (!group) {
      await panels.reply(ctx, "\u{1F3F0} \u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438 \u043A\u043B\u0430\u043D\n/setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410");
      return;
    }
    const stats = await store.summary(ctx.chat.id);
    const policy = await store.policy(ctx.chat.id);
    const accounts = await store.groupAccountCounts(ctx.chat.id);
    const botMember = await ctx.api.getChatMember(ctx.chat.id, ctx.me.id);
    const rights = botMember.status === "administrator" && botMember.can_manage_tags;
    const cleanup = botMember.status === "administrator" && botMember.can_delete_messages;
    const checkedAt = stats.checked_at ? formatMoscowTime(stats.checked_at) : "\u0435\u0449\u0451 \u043D\u0435 \u0431\u044B\u043B\u043E";
    await panels.reply(ctx, `\u{1F3F0} <b>\u0421\u0442\u0430\u0442\u0443\u0441 \u0433\u0440\u0443\u043F\u043F\u044B</b>
${escapeHtml(group.clan_name)} \xB7 <code>${escapeHtml(group.clan_tag)}</code>

\u{1F517} \u0421 \u043F\u0440\u0438\u0432\u044F\u0437\u043A\u0430\u043C\u0438 \u2014 ${accounts.linked}
\u2705 \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u044B \u2014 ${accounts.verified}
\u{1F504} \u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \u043D\u0438\u043A\u043E\u0432 \u2014 ${stats.total} \xB7 \u0441\u043E\u0432\u043F\u0430\u0434\u0430\u044E\u0442 \u2014 ${stats.ok}
\u{1F552} \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u2014 ${checkedAt}
${rights ? "\u2705 \u041F\u0440\u0430\u0432\u0430 \u043D\u0430 \u0442\u0435\u0433\u0438 \u0435\u0441\u0442\u044C" : "\u26A0\uFE0F \u0412\u044B\u0434\u0430\u0439 \u0431\u043E\u0442\u0443 \u043F\u0440\u0430\u0432\u0430 \u043D\u0430 \u0442\u0435\u0433\u0438"}
${cleanup ? "\u{1F9F9} \u041A\u043E\u043C\u0430\u043D\u0434\u044B \u0443\u0434\u0430\u043B\u044F\u044E\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438" : "\u{1F9F9} \u0414\u043B\u044F \u043E\u0447\u0438\u0441\u0442\u043A\u0438 \u043A\u043E\u043C\u0430\u043D\u0434 \u0432\u044B\u0434\u0430\u0439 \u0431\u043E\u0442\u0443 \u043F\u0440\u0430\u0432\u043E \xAB\u0423\u0434\u0430\u043B\u044F\u0442\u044C \u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u044F\xBB"}

${policy.blocked ? "\u23F8 \u0418\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043F\u0440\u0438\u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u044B. \u041F\u0440\u043E\u0432\u0435\u0440\u044C \u0441\u043E\u0441\u0442\u0430\u0432 \u043A\u043B\u0430\u043D\u0430 \u2192 /accessresume" : "\u{1F6E1} \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432 \u0432\u043A\u043B\u044E\u0447\u0435\u043D\u044B"}

${personal}

\u{1F6E1} \u0422\u0435\u0433\u0438 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u043E\u0432 \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u044E\u0442\u0441\u044F.
\u{1F504} \u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C \u0441\u0435\u0439\u0447\u0430\u0441 \u2014 /sync`, { parse_mode: "HTML" });
  });
  bot.command("status", status);
  bot.callbackQuery(/^panel:status:\d+$/, status);
  bot.command("accessresume", async (ctx) => {
    if (!await authorize(ctx)) return;
    const group = await store.group(ctx.chat.id);
    if (!group) {
      await panels.reply(ctx, "\u{1F3F0} \u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438 \u043A\u043B\u0430\u043D \u2014 /setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410");
      return;
    }
    const owner = crypto.randomUUID();
    if (!await store.lease("sync", owner)) {
      await panels.reply(ctx, "\u23F3 \u0418\u0434\u0451\u0442 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430. \u041F\u043E\u0432\u0442\u043E\u0440\u0438 \u0447\u0435\u0440\u0435\u0437 \u043C\u0438\u043D\u0443\u0442\u0443.");
      return;
    }
    try {
      const clan = await clash.clan(group.clan_tag, true);
      const roster = rosterTags(clan);
      await store.resumeAccess(ctx.chat.id, ctx.from.id, roster.size);
      await panels.reply(ctx, "\u2705 \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432 \u0432\u043E\u0437\u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u044B\n\u0421\u043E\u0441\u0442\u0430\u0432 \u043F\u043E\u043B\u0443\u0447\u0435\u043D. \u041D\u0430\u0431\u043B\u044E\u0434\u0430\u0435\u043C \u043C\u0438\u043D\u0438\u043C\u0443\u043C 15 \u043C\u0438\u043D\u0443\u0442 \u043F\u0435\u0440\u0435\u0434 \u0438\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435\u043C.");
    } catch (error62) {
      await panels.reply(ctx, `\u26A0\uFE0F ${userError(error62)}`);
    } finally {
      await store.release("sync", owner);
    }
  });
  bot.command("sync", async (ctx) => {
    if (!await authorize(ctx)) return;
    if (!await store.group(ctx.chat.id)) {
      await panels.reply(ctx, "\u{1F3F0} \u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438 \u043A\u043B\u0430\u043D \u2014 /setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410");
      return;
    }
    if (await store.limited(`sync:${ctx.chat.id}`, 1, 60)) {
      await panels.reply(ctx, "\u23F3 \u0417\u0430\u043F\u0443\u0441\u043A\u0430\u0442\u044C \u043C\u043E\u0436\u043D\u043E \u0440\u0430\u0437 \u0432 \u043C\u0438\u043D\u0443\u0442\u0443.");
      return;
    }
    const queued = await jobs.enqueue(ctx.chat.id, ctx.from.id);
    if (queued === "busy") {
      await panels.reply(ctx, "\u23F3 \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0443\u0436\u0435 \u0438\u0434\u0451\u0442. \u0418\u0442\u043E\u0433 \u043F\u043E\u044F\u0432\u0438\u0442\u0441\u044F \u0437\u0434\u0435\u0441\u044C.");
      return;
    }
    await panels.reply(ctx, "\u{1F504} \u041E\u0431\u043D\u043E\u0432\u043B\u044F\u044E \u043D\u0438\u043A\u0438 \u0433\u0440\u0443\u043F\u043F\u044B\n\n\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u044E \u0441\u0435\u0439\u0447\u0430\u0441, \u0431\u0435\u0437 \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u044F \u0447\u0430\u0441\u0430.\n\u{1F6E1} \u0410\u0434\u043C\u0438\u043D\u043E\u0432 \u0438 \u043E\u0442\u043A\u043B\u044E\u0447\u0438\u0432\u0448\u0438\u0445 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044E \u043F\u0440\u043E\u043F\u0443\u0441\u043A\u0430\u044E.");
    await jobs.runNext();
  });
}

export { adminCommands };
