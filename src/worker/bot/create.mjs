import { boundedFetch } from "../clients/http.mjs";
import { Bot, InlineKeyboard } from "grammy/web";
import { ClashClient } from "../clients/clash.mjs";
import { SyncService } from "../services/sync.mjs";
import { AccessService } from "../services/access.mjs";
import { GroupPanels } from "./panels.mjs";
import { groupCommands, privateCommands } from "./commands.mjs";
import { SyncJobs } from "../services/sync-jobs.mjs";
import { adminCommands } from "./admin.mjs";
import { playerHandlers } from "./player.mjs";

function createBot(config3, store, budget) {
  const request = boundedFetch(budget);
  const bot = new Bot(config3.BOT_TOKEN, { client: { fetch: request, timeoutSeconds: 6 } });
  const clash = new ClashClient(config3, request, store);
  const botId = Number(config3.BOT_TOKEN.split(":")[0]);
  const sync = new SyncService(store, clash, bot.api, botId, budget, Math.min(config3.SYNC_BATCH_SIZE, 2));
  const access = new AccessService(store, clash, bot.api, botId, budget);
  const panels = new GroupPanels(store, bot.api);
  bot.use(async (ctx, next) => {
    if (ctx.from && await store.limited(`messages:${ctx.from.id}`, 30, 60)) return;
    if (ctx.from && !ctx.from.is_bot) await store.rememberUser(ctx.from);
    if (ctx.from && ctx.chat?.type === "private" && ctx.hasCommand("start")) await store.privateStarted(ctx.from.id);
    if (ctx.message && ctx.from && !ctx.from.is_bot && !ctx.message.sender_chat && (ctx.chat?.type === "group" || ctx.chat?.type === "supergroup") && await store.group(ctx.chat.id)) {
      await store.membership(ctx.chat.id, ctx.from.id, true);
    }
    if (ctx.callbackQuery?.data?.startsWith("panel:")) {
      const match2 = /^panel:(status|help):(\d+)$/.exec(ctx.callbackQuery.data);
      const saved = ctx.chat && ctx.from ? await store.panel(ctx.chat.id, ctx.from.id) : null;
      if (!match2 || Number(match2[2]) !== ctx.from?.id || saved?.message_id !== ctx.callbackQuery.message?.message_id) {
        await ctx.answerCallbackQuery({ text: "\u041E\u0442\u043A\u0440\u043E\u0439 \u0441\u0432\u043E\u044E \u043F\u0430\u043D\u0435\u043B\u044C \u043A\u043E\u043C\u0430\u043D\u0434\u043E\u0439 /bot.", show_alert: true });
        return;
      }
      await ctx.answerCallbackQuery();
    }
    const commands = [...groupCommands, ...privateCommands].map((command) => command.command).concat("menu", "cancel");
    if ((ctx.chat?.type === "group" || ctx.chat?.type === "supergroup") && !ctx.message?.sender_chat && ctx.hasCommand(commands)) {
      try {
        await ctx.deleteMessage();
      } catch {
        // Removing the original group message is best effort.
      }
    }
    await next();
  });
  const jobs = new SyncJobs(store, sync, bot.api, panels);
  adminCommands(bot, store, clash, jobs, panels, config3.BOT_OWNER_ID);
  playerHandlers(bot, config3.MINI_APP_URL, store, access, panels);
  bot.on("chat_join_request", async (ctx) => {
    const request2 = ctx.chatJoinRequest;
    if (request2.from.is_bot || !await store.group(request2.chat.id)) return;
    const saved = await store.requestJoin(request2.chat.id, request2.from.id, request2.date);
    if (Date.now() / 1e3 < request2.date + 290) {
      try {
        await ctx.api.sendMessage(request2.user_chat_id, "\u{1F3F0} \u0417\u0430\u044F\u0432\u043A\u0430 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0430\n\n\u{1F511} \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438 \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u0438\u0437 \u043A\u043B\u0430\u043D\u0430, \u0447\u0442\u043E\u0431\u044B \u0432\u0441\u0442\u0443\u043F\u0438\u0442\u044C.", {
          reply_markup: new InlineKeyboard().url("\u{1F511} \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442", `https://t.me/${ctx.me.username}?start=join_${saved.nonce}`)
        });
      } catch {
        // A Telegram user may block private messages.
      }
    }
    await access.approvePending(request2.from.id);
  });
  bot.on("chat_member", async (ctx) => {
    const member = ctx.chatMember.new_chat_member;
    if (!member.user.is_bot && await store.group(ctx.chat.id)) {
      await store.rememberUser(member.user);
      const present2 = ["creator", "administrator", "member"].includes(member.status) || member.status === "restricted" && member.is_member;
      await store.membership(ctx.chat.id, member.user.id, present2);
      if (present2) {
        await store.joined(ctx.chat.id, member.user.id);
        const check3 = await store.accessState(ctx.chat.id, member.user.id);
        if (check3?.phase !== "banning" && check3?.phase !== "unban_pending") await store.accessTransition(ctx.chat.id, member.user.id, "clear", 900);
        await store.accessAudit(ctx.chat.id, member.user.id, "member_seen");
      }
    }
  });
  return { bot, sync, jobs, access, clash };
}

export { createBot };
