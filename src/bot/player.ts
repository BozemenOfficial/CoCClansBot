import { InlineKeyboard, type Bot, type Context } from 'grammy/web';
import type { Store } from '../db/store';

export function playerHandlers(bot: Bot, appUrl: string, store: Store): void {
  function screen(tab: string): string {
    const url = new URL(appUrl);
    url.searchParams.set('tab', tab);
    return url.href;
  }
  const open = async (ctx: Context) => {
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('Профиль и привязка аккаунта — в приложении бота.', {
        reply_markup: new InlineKeyboard().url('Открыть бота', `https://t.me/${ctx.me.username}?start=app`),
      });
      return;
    }
    const accounts = ctx.from ? await store.accounts(ctx.from.id) : [];
    const summary = accounts.length
      ? accounts.map(account => `${account.preferred ? '⭐' : '•'} ${account.name.replace(/[\r\n]+/g, ' ')} · ${account.player_tag}\n${account.verified_at ? '✅ Подтверждён' : 'Нужно подтвердить'}`).join('\n\n')
      : 'Подтверди свою деревню в Mini App.';
    await ctx.reply(`👤 Мои аккаунты\n\n${summary}\n\n🔄 Синхронизация ника раз в сутки`, {
      reply_markup: new InlineKeyboard()
        .webApp('👤 Профиль / статус', screen('profile')).row()
        .webApp('⚙️ Настройки', screen('settings'))
        .webApp('🛡 Клан', screen('leader')).row()
        .webApp('🎮 Открыть Mini App', appUrl),
    });
  };
  for (const command of ['start', 'link', 'profile', 'settings', 'cancel']) bot.command(command, open);
  bot.command('help', (ctx) => ctx.reply('Профиль, привязка, синхронизация и настройки — в приложении.\nКоманды администратора в группе: /setup #ТЕГ_КЛАНА, /status, /sync.'));
  bot.callbackQuery(['link','profile','refresh','settings', /^mod:/], async (ctx) => {
    await ctx.answerCallbackQuery();
    await open(ctx);
  });
  bot.on('message:text', async (ctx) => { if (ctx.chat.type === 'private') await open(ctx); });
}
