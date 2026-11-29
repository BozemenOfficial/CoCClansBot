import { InlineKeyboard } from "grammy/web";
import { browserLink } from "../miniapp/browser-login.mjs";
import { accountStatus } from "./status.mjs";
import { escapeHtml } from "./format.mjs";
import { unlinkAccount } from "../services/unlink.mjs";

function playerHandlers(bot, appUrl, store, access, panels) {
  const menu = (() => new InlineKeyboard().text("\u{1F464} \u041F\u0440\u043E\u0444\u0438\u043B\u044C", "personal:status").row().text("\u{1F465} \u0410\u043A\u043A\u0430\u0443\u043D\u0442\u044B", "personal:accounts").text("\u2699\uFE0F \u0421\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F", "personal:settings").row().add({ text: "\u{1F511} \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0432 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435", callback_data: "personal:browser", style: "success" }).row().add({ text: "\u{1F3AE} \u041E\u0442\u043A\u0440\u044B\u0442\u044C Mini App", web_app: { url: appUrl }, style: "primary" }));
  const personal = (async (ctx, section) => {
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const id = ctx.from.id;
    let text;
    let keyboard = menu();
    if (section === "browser") {
      if (await store.limited(`browser-link:${id}`, 5, 300)) {
        await ctx.reply("\u23F3 \u041D\u043E\u0432\u0443\u044E \u0441\u0441\u044B\u043B\u043A\u0443 \u043C\u043E\u0436\u043D\u043E \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u0447\u0443\u0442\u044C \u043F\u043E\u0437\u0436\u0435.");
        return;
      }
      const link = await browserLink(store, id, appUrl);
      await ctx.reply("\u{1F511} \u0412\u0445\u043E\u0434 \u043D\u0430 5 \u043C\u0438\u043D\u0443\u0442. \u0421\u0441\u044B\u043B\u043A\u0430 \u043E\u0434\u043D\u043E\u0440\u0430\u0437\u043E\u0432\u0430\u044F \u2014 \u043D\u0435 \u043F\u0435\u0440\u0435\u0441\u044B\u043B\u0430\u0439 \u0435\u0451.", { reply_markup: new InlineKeyboard().add({ text: "\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0444\u043E\u0440\u043C\u0443", url: link, style: "success" }) });
      return;
    }
    if (section === "accounts") {
      const accounts = await store.accounts(id);
      text = await accountStatus(store, id);
      keyboard = new InlineKeyboard();
      for (const a of accounts) {
        if (!a.preferred && a.verified_at !== null) keyboard.text("\u2B50 \u041E\u0441\u043D\u043E\u0432\u043D\u043E\u0439 " + a.player_tag, "personal:prefer:" + a.player_tag).row();
        keyboard.text("\u041E\u0442\u0432\u044F\u0437\u0430\u0442\u044C " + a.player_tag, "personal:ask:" + a.player_tag).row();
      }
      keyboard.text("\u2B05\uFE0F \u041C\u0435\u043D\u044E", "personal:status");
    } else if (section.startsWith("ask:")) {
      const tag = section.slice(4);
      if (!(await store.accounts(id)).some((a) => a.player_tag === tag)) return;
      text = "\u041E\u0442\u0432\u044F\u0437\u0430\u0442\u044C " + escapeHtml(tag) + "? \u0414\u043E\u0441\u0442\u0443\u043F \u043A \u0433\u0440\u0443\u043F\u043F\u0435 \u0431\u0443\u0434\u0435\u0442 \u043F\u0435\u0440\u0435\u0441\u043C\u043E\u0442\u0440\u0435\u043D \u043F\u043E\u0441\u043B\u0435 \u043F\u0440\u043E\u0432\u0435\u0440\u043E\u043A.";
      keyboard = new InlineKeyboard().add({ text: "\u0414\u0430, \u043E\u0442\u0432\u044F\u0437\u0430\u0442\u044C", callback_data: "personal:remove:" + tag, style: "danger" }).text("\u041E\u0442\u043C\u0435\u043D\u0430", "personal:accounts");
    } else if (section === "settings") {
      const settingsUrl = new URL(appUrl);
      settingsUrl.searchParams.set("tab", "settings");
      text = "⚙️ Настройки · синхронизация раз в сутки";
      keyboard = new InlineKeyboard().webApp("Аккаунты и настройки", settingsUrl.href).row().text("⬅️ Меню", "personal:status");
    } else if (section === "requests") {
      const rows = await store.pending(id);
      text = "\u{1F6AA} \u0417\u0430\u044F\u0432\u043A\u0438\n\n" + (rows.length ? rows.map((r) => "\u0413\u0440\u0443\u043F\u043F\u0430 " + r.chat_id + " \u2014 \u043E\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435 \u043A\u043B\u0430\u043D\u0430 \u0438 \u043E\u0434\u043E\u0431\u0440\u0435\u043D\u0438\u0435").join("\n") : "\u041E\u0436\u0438\u0434\u0430\u044E\u0449\u0438\u0445 \u0437\u0430\u044F\u0432\u043E\u043A \u043D\u0435\u0442.");
    } else text = await accountStatus(store, id);
    if (ctx.callbackQuery?.message) await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: keyboard });
    else await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
  });
  bot.callbackQuery(/^personal:/, async (ctx) => {
    if (ctx.chat?.type !== "private") {
      await ctx.answerCallbackQuery();
      return;
    }
    await ctx.answerCallbackQuery();
    const section = ctx.callbackQuery.data.slice(9);
    if (section.startsWith("toggle:")) {
      await personal(ctx, "settings");
      return;
    }
    if (/^(prefer|remove):/.test(section)) {
      const owner = crypto.randomUUID();
      if (!await store.lease("sync", owner)) {
        await ctx.reply("\u23F3 \u0418\u0434\u0451\u0442 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430. \u041F\u043E\u0432\u0442\u043E\u0440\u0438 \u0447\u0435\u0440\u0435\u0437 \u043C\u0438\u043D\u0443\u0442\u0443.");
        return;
      }
      try {
        const [action, value] = section.split(":");
        if (action === "prefer") await store.prefer(ctx.from.id, value);
        if (action === "remove") {
          const accounts = await store.accounts(ctx.from.id);
          if (accounts.some((a) => a.player_tag === value)) {
            if (accounts.length === 1) await unlinkAccount(store, ctx.api, ctx.from.id);
            else await store.removeAccount(ctx.from.id, value);
          }
        }
      } finally {
        await store.release("sync", owner);
      }
      await personal(ctx, section.startsWith("toggle") ? "settings" : "accounts");
    } else await personal(ctx, section);
  });
  const open2 = (async (ctx) => {
    if (ctx.chat?.type !== "private") {
      await panels.reply(ctx, "\u{1F4AC} \u041E\u0442\u043A\u0440\u043E\u0439 \u043B\u0438\u0447\u043D\u043E\u0433\u043E \u0431\u043E\u0442\u0430 \u0434\u043B\u044F \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u044F \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430\u043C\u0438.", {
        reply_markup: new InlineKeyboard().url("\u{1F4AC} \u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0431\u043E\u0442\u0430", `https://t.me/${ctx.me.username}?start=app`)
      });
      return;
    }
    if (ctx.from) {
      const start = ctx.message?.text?.match(/^\/start(?:@\w+)? join_([a-f0-9]{32})$/);
      if (start && !await store.joinNonce(ctx.from.id, start[1])) {
        await panels.reply(ctx, "\u231B \u0421\u0441\u044B\u043B\u043A\u0430 \u0443\u0441\u0442\u0430\u0440\u0435\u043B\u0430 \u0438\u043B\u0438 \u043F\u0440\u0438\u043D\u0430\u0434\u043B\u0435\u0436\u0438\u0442 \u0434\u0440\u0443\u0433\u043E\u043C\u0443 \u0438\u0433\u0440\u043E\u043A\u0443. \u041F\u043E\u0434\u0430\u0439 \u043D\u043E\u0432\u0443\u044E \u0437\u0430\u044F\u0432\u043A\u0443.");
        return;
      }
      await access.approvePending(ctx.from.id);
    }
    await panels.reply(ctx, "\u{1F3AE} <b>CoCClansBot</b>\n\n\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438 \u0434\u0435\u0440\u0435\u0432\u043D\u044E \u0438 \u0443\u043F\u0440\u0430\u0432\u043B\u044F\u0439 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430\u043C\u0438.\n\u{1F504} \u0418\u0433\u0440\u043E\u0432\u043E\u0439 \u043D\u0438\u043A \u043E\u0431\u043D\u043E\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438.\n\n\u{1F464} \u041C\u043E\u0439 \u0441\u0442\u0430\u0442\u0443\u0441 \u2014 /status\n\u2753 \u041A\u043E\u043C\u0430\u043D\u0434\u044B \u2014 /help", {
      parse_mode: "HTML",
      reply_markup: menu()
    });
  });
  for (const command of ["start", "bot", "menu", "link", "profile", "settings", "cancel"]) bot.command(command, open2);
  const help = ((ctx) => panels.reply(ctx, "\u{1F4D6} <b>\u041A\u043E\u043C\u0430\u043D\u0434\u044B</b>\n\n<b>\u0418\u0433\u0440\u043E\u043A\u0443</b>\n\u{1F4AC} /bot \u2014 \u043B\u0438\u0447\u043D\u044B\u0439 \u043A\u0430\u0431\u0438\u043D\u0435\u0442\n\u{1F464} /status \u2014 \u043C\u043E\u0438 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u044B\n\u{1F3AE} /profile \u2014 \u043F\u0440\u043E\u0444\u0438\u043B\u044C\n\u{1F517} /link \u2014 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442\n\u2699\uFE0F /settings \u2014 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438\n\n<b>\u0410\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0443 \u0433\u0440\u0443\u043F\u043F\u044B</b>\n\u{1F3F0} /setup #\u0422\u0415\u0413 \u2014 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043A\u043B\u0430\u043D\n\u{1F504} /sync \u2014 \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u043D\u0438\u043A\u0438 \u0441\u0435\u0439\u0447\u0430\u0441\n\u{1F517} /resetlink ID \u043F\u0440\u0438\u0447\u0438\u043D\u0430 \u2014 \u0441\u0431\u0440\u043E\u0441\u0438\u0442\u044C \u043F\u0440\u0438\u0432\u044F\u0437\u043A\u0438\n\u25B6\uFE0F /accessresume \u2014 \u0432\u043E\u0437\u043E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0443 \u0443\u0447\u0430\u0441\u0442\u043D\u0438\u043A\u043E\u0432\n\n\u23F8 \u0415\u0441\u043B\u0438 \u0438\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u044B, \u043F\u0440\u043E\u0432\u0435\u0440\u044C \u0441\u043E\u0441\u0442\u0430\u0432 \u043A\u043B\u0430\u043D\u0430 \u043F\u0435\u0440\u0435\u0434 \u0432\u043E\u0437\u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435\u043C.", {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard().url("\u{1F4AC} \u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0431\u043E\u0442\u0430", `https://t.me/${ctx.me.username}?start=app`)
  }));
  bot.command("help", help);
  bot.callbackQuery(/^panel:help:\d+$/, help);
  bot.callbackQuery(["link", "profile", "refresh", "settings", /^mod:/], async (ctx) => {
    await ctx.answerCallbackQuery();
    await open2(ctx);
  });
  bot.on("message:text", async (ctx) => {
    const mentioned = ctx.message.entities?.some((entity) => entity.type === "mention" && ctx.message.text.slice(entity.offset, entity.offset + entity.length).toLowerCase() === "@" + ctx.me.username.toLowerCase() || entity.type === "text_mention" && entity.user.id === ctx.me.id);
    if (ctx.chat.type === "private" || mentioned && !ctx.message.sender_chat) await open2(ctx);
  });
}

export { playerHandlers };
