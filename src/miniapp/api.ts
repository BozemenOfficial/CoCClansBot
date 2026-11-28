import { z } from 'zod';
import { readConfig, type Env } from '../config';
import { Store } from '../db/store';
import { ClashClient } from '../clients/clash';
import { boundedFetch, RequestBudget } from '../clients/http';
import { createBot } from '../bot/create';
import { LinkingService } from '../services/linking';
import { memberTag, playerTagSchema } from '../validation/player';
import { userError } from '../errors';
import { unlinkAccount } from '../services/unlink';
import { authenticate } from './auth';
import { rosterTags } from '../services/roster';

const accountProof = z.object({ tag: playerTagSchema, token: z.string().trim().regex(/^[a-z0-9]{6,128}$/i) }).strict();

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const fail = (message: string, status: number) => json({ error: message }, status);
async function body(request: Request): Promise<unknown> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json') || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > 2048) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

export async function appApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) return fail('Недопустимый источник запроса.', 403);
  const user = await authenticate(request.headers.get('X-Telegram-Init-Data') ?? '', env.BOT_TOKEN);
  if (!user) return fail('Открой приложение заново через Telegram.', 401);
  const store = new Store(env.DB);
  if (await store.limited(`app:${user.id}`, 40, 60)) return fail('Слишком много запросов. Подожди минуту.', 429);
  const path = url.pathname;
  if (!['/api/me', '/api/link', '/api/prefer', '/api/unlink', '/api/leader'].includes(path)) return fail('Не найдено.', 404);
  if (request.method !== (path === '/api/me' ? 'GET' : 'POST')) return fail('Метод не поддерживается.', 405);
  const owner = crypto.randomUUID();
  let userLock = false;
  let syncLock = false;
  let cleanupIncomplete = false;
  try {
    const config = readConfig(env);
    const budget = new RequestBudget();
    const clash = new ClashClient(config, boundedFetch(budget),store,60);
    const { bot, sync } = createBot(config, store, budget);
    const state = async () => {
      const link = await store.link(user.id);
      const cached = link ? await store.cachedPlayer(user.id) : null;
      let player: unknown = cached ? { tag: cached.tag, name: cached.name, ...(cached.clan_tag ? { clan: { tag: cached.clan_tag, name: cached.clan_name } } : {}) } : null;
      let notice: string | null = null;
      let stale = false;
      let updatedAt = cached?.updated_at ?? null;
      if (link) {
        try { player = await clash.player(link.player_tag); await store.refreshed(player as Awaited<ReturnType<typeof clash.player>>); updatedAt = (await store.cached(`/players/${encodeURIComponent(link.player_tag)}`))?.updated_at ?? Math.floor(Date.now()/1000); }
        catch { stale = true; notice = 'Игра сейчас недоступна. Показан последний сохранённый профиль.'; }
      }
      const accounts = (await store.accounts(user.id)).map(({ player_tag, name, verified_at, preferred }) =>
        ({ tag: player_tag, name, verified: verified_at !== null, preferred: preferred === 1 }));
      return { user: { firstName: user.first_name }, linked: !!link, accounts, syncOutcome: cached?.sync_outcome ?? null,
        updatedAt, stale, player, tagPreview: player && typeof player === 'object' && 'name' in player ? memberTag(String(player.name)) : null, groups: await store.syncStates(user.id), notice };
    };
    if (path === '/api/me') return json(await state());
    const data = await body(request);
    if (data === null) return fail('Некорректный запрос.', 400);
    if (path === '/api/leader') {
      const parsed = z.object({ clan: playerTagSchema, tag: playerTagSchema }).strict().safeParse(data);
      if (!parsed.success) return fail('Укажи тег клана и своей деревни.', 400);
      const { clan, tag } = parsed.data;
      const forbidden = () => fail('Нужны подтверждённая деревня, роль главы клана и права администратора группы.', 403);
      if (!(await store.accounts(user.id)).some(a => a.player_tag === tag && a.verified_at !== null)) return forbidden();
      const candidates = (await store.groups()).filter(group => group.clan_tag === clan);
      if (!candidates.length) return forbidden();
      const player = await clash.player(tag, true);
      if (player.clan?.tag !== clan || player.role !== 'leader') return forbidden();
      let group;
      for (const candidate of candidates) {
        const member = await bot.api.getChatMember(candidate.chat_id, user.id);
        if (member.status === 'administrator' || member.status === 'creator') { group = candidate; break; }
      }
      if (!group) return forbidden();
      const roster = await clash.clan(clan, true);
      const tags = rosterTags(roster);
      if (!tags.has(tag)) return forbidden();
      const owners = new Map((await store.rosterAccounts([...tags])).map(a => [a.player_tag, a]));
      const presence = await store.knownMembers(group.chat_id);
      presence.set(user.id, true);
      return json({ clan: roster.name, checkedAt: Math.floor(Date.now() / 1000), members: roster.memberList!.map(member => {
        const account = owners.get(member.tag);
        const verified = account?.verified_at != null;
        const present = verified ? presence.get(account.telegram_id) : undefined;
        return { tag: member.tag, name: member.name ?? member.tag,
          account: verified ? (account.preferred ? 'main' : 'alt') : 'unverified',
          presence: present === undefined ? 'unknown' : present ? 'present' : 'absent' };
      }) });
    }
    userLock = await store.lease(`user:${user.id}`, owner);
    if (!userLock) return fail('Предыдущее действие ещё выполняется. Попробуй чуть позже.', 409);
    syncLock = await store.lease('sync', owner);
    if (!syncLock) return fail('Идёт синхронизация. Повтори действие через минуту.', 409);
    let initialTag: string | undefined;
    if (path === '/api/link') {
      const parsed = accountProof.safeParse(data);
      if (!parsed.success) return fail('Укажи тег игрока и игровой API Token.', 400);
      const previous = await store.link(user.id);
      if (await store.limited(`app-link:${user.id}`, 10, 3600)) return fail('Слишком много попыток привязки. Попробуй позже.', 429);
      const linking = new LinkingService(store, clash);
      const result = await linking.registerFromClan(user.id, parsed.data.tag, parsed.data.token);
      const messages = {
        invalid: 'Игровой API Token не подошёл. Проверь токен в настройках игры.',
        limit: 'Достигнут лимит аккаунтов или попыток проверки.',
        taken: 'Этот игровой аккаунт уже привязан. Обратись к администратору.',
        not_in_clan: 'Игрока нет в составе подключённого клана. Проверь тег.',
        not_configured: 'Администратору нужно подключить клан в группе командой /setup #ТЕГ_КЛАНА.',
      };
      if (result.status !== 'linked') return fail(messages[result.status], 409);
      if (!previous || (previous.player_tag === parsed.data.tag && previous.registration_kind !== 'token')) initialTag = parsed.data.tag;
    } else if (path === '/api/prefer') {
      const parsed = z.object({ tag: playerTagSchema }).strict().safeParse(data);
      if (!parsed.success) return fail('Укажи тег игрока.', 400);
      if (!await store.prefer(user.id, parsed.data.tag)) return fail('Подтверждённый аккаунт не найден.', 404);
      await store.postpone(parsed.data.tag, 0);
    } else {
      const parsed = z.object({ confirm: z.literal(true), tag: playerTagSchema.optional() }).strict().safeParse(data);
      if (!parsed.success) return fail('Подтверди отвязку аккаунта.', 400);
      if (parsed.data.tag) {
        const accounts = await store.accounts(user.id);
        if (!accounts.some(a => a.player_tag === parsed.data.tag)) return fail('Аккаунт не найден.', 404);
        if (accounts.length === 1) cleanupIncomplete = await unlinkAccount(store, bot.api, user.id);
        else {
          await store.removeAccount(user.id, parsed.data.tag);
          const next = await store.link(user.id);
          if (next) await store.postpone(next.player_tag, 0);
        }
      } else cleanupIncomplete = await unlinkAccount(store, bot.api, user.id);
    }
    const immediate = initialTag !== undefined && await store.reserveInitial(user.id, initialTag);
    await store.release('sync', owner);
    syncLock = false;
    let result;
    if (immediate) {
      try { result = await sync.run({ user: user.id }); }
      catch { result = { busy: false, failed: 1, partial: true, updated: 0 }; }
      if (result.busy || result.failed || result.partial) await store.postpone(initialTag!, 300);
    }
    return json({ ...await state(), cleanupIncomplete, ...(result ? { result } : {}) });
  } catch (error) {
    return fail(userError(error), 503);
  } finally {
    if (syncLock) await store.release('sync', owner);
    if (userLock) await store.release(`user:${user.id}`, owner);
  }
}
