import { ServiceError } from "../errors.mjs";
import { GrammyError, InlineKeyboard } from "grammy/web";

const GroupPanels = class {
  constructor(store, telegram) {
    this.store = store;
    this.telegram = telegram;
  }
  store;
  telegram;
  async reply(ctx, text, options) {
    if (!ctx.chat || !ctx.from || ctx.message?.sender_chat || !["group", "supergroup"].includes(ctx.chat.type)) return ctx.reply(text, options);
    return this.show(ctx.chat.id, ctx.from.id, text, options, ctx.me.username, !!ctx.message);
  }
  async show(chat, user, text, options = {}, username = "CoCClansBot", renew = false) {
    const owner = crypto.randomUUID();
    const lease = `panel:${chat}:${user}`;
    if (!await this.store.lease(lease, owner)) throw new ServiceError("panel_busy");
    try {
      const keyboard = new InlineKeyboard().text("\u{1F464} \u0421\u0442\u0430\u0442\u0443\u0441", `panel:status:${user}`).text("\u{1F4D6} \u041A\u043E\u043C\u0430\u043D\u0434\u044B", `panel:help:${user}`);
      if (options.reply_markup && "inline_keyboard" in options.reply_markup) keyboard.row().add(...options.reply_markup.inline_keyboard.flat());
      else keyboard.row().url("\u{1F4AC} \u041B\u0438\u0447\u043D\u044B\u0439 \u0431\u043E\u0442", `https://t.me/${username}?start=app`);
      const current = await this.store.panel(chat, user);
      if (current && !renew) {
        try {
          await this.telegram.editMessageText(chat, current.message_id, text, { ...options.parse_mode ? { parse_mode: options.parse_mode } : {}, reply_markup: keyboard });
          return;
        } catch (error62) {
          if (error62 instanceof GrammyError && error62.description.includes("message is not modified")) return;
          if (!(error62 instanceof GrammyError && error62.description.includes("message to edit not found"))) throw error62;
        }
      }
      const sent = await this.telegram.sendMessage(chat, text, { ...options, reply_markup: keyboard });
      try {
        await this.store.savePanel(chat, user, sent.message_id);
      } catch (error62) {
        try {
          await this.telegram.deleteMessage(chat, sent.message_id);
        } catch {
          // Preserve the error from saving the panel.
        }
        throw error62;
      }
      if (current) {
        try {
          await this.telegram.deleteMessage(chat, current.message_id);
        } catch {
          // The previous panel may already be gone.
        }
      }
    } finally {
      await this.store.release(lease, owner);
    }
  }
};

export { GroupPanels };
