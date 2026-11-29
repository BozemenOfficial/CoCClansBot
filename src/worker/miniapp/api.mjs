import { Store } from "../db/store.mjs";
import { browserUser, exchangeBrowserLogin } from "./browser-login.mjs";
import { authenticate } from "./auth.mjs";
import { readConfig } from "../config.mjs";
import { RequestBudget, boundedFetch } from "../clients/http.mjs";
import { ClashClient } from "../clients/clash.mjs";
import { createBot } from "../bot/create.mjs";
import { adminApi } from "./admin.mjs";
import { memberTag, playerTagSchema } from "../validation/player.mjs";
import { rosterTags } from "../services/roster.mjs";
import * as z from "zod";
import { LinkingService } from "../services/linking.mjs";
import { unlinkAccount } from "../services/unlink.mjs";
import { userError } from "../errors.mjs";

const json2 = ((body2, status = 200) => Response.json(body2, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }));
const fail = ((message, status) => json2({ error: message }, status));
async function body(request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json") || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > 2048) {
      await reader.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  } finally {
    bytes.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
}
async function appApi(request, env) {
  const url2 = new URL(request.url);
  if (url2.pathname === "/api/link" && url2.protocol !== "https:") return fail("\u0414\u043B\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430 \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F HTTPS.", 400);
  if (request.headers.has("Origin") && request.headers.get("Origin") !== url2.origin) return fail("\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u0437\u0430\u043F\u0440\u043E\u0441\u0430.", 403);
  const store = new Store(env.DB);
  if (url2.pathname === "/api/browser-login") return exchangeBrowserLogin(request, store);
  const telegramUser = await authenticate(request.headers.get("X-Telegram-Init-Data") ?? "", env.BOT_TOKEN);
  const user = telegramUser ?? await browserUser(request, store);
  if (!user) return fail("\u041E\u0442\u043A\u0440\u043E\u0439 \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \u0437\u0430\u043D\u043E\u0432\u043E \u0447\u0435\u0440\u0435\u0437 Telegram.", 401);
  if (await store.limited(`app:${user.id}`, 40, 60)) return fail("\u0421\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432. \u041F\u043E\u0434\u043E\u0436\u0434\u0438 \u043C\u0438\u043D\u0443\u0442\u0443.", 429);
  if (telegramUser) await store.rememberUser(telegramUser);
  const path = url2.pathname;
  const adminRoute = ["/api/admin/groups", "/api/admin/group", "/api/admin/members", "/api/admin/requests", "/api/admin/sync"].includes(path);
  if (!adminRoute && !["/api/me", "/api/players", "/api/link", "/api/unlink", "/api/prefer", "/api/remove"].includes(path)) return fail("\u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E.", 404);
  if (request.method !== (adminRoute && path !== "/api/admin/sync" || ["/api/me", "/api/players"].includes(path) ? "GET" : "POST")) return fail("\u041C\u0435\u0442\u043E\u0434 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F.", 405);
  const owner = crypto.randomUUID();
  let userLock = false;
  let syncLock = false;
  let cleanupIncomplete = false;
  try {
    const config3 = readConfig(env);
    const budget = new RequestBudget();
    const clash = new ClashClient(config3, boundedFetch(budget), store, 60);
    const { bot, sync, access, jobs } = createBot(config3, store, budget);
    if (adminRoute) return await adminApi(url2, user.id, store, bot.api, clash, budget, jobs, request.method);
    const state = (async () => {
      let link = await store.link(user.id);
      if (!link) {
        await store.db.prepare(`INSERT INTO account_links(telegram_id,player_tag,verified_at,registration_kind,sync_enabled)
          SELECT a.telegram_id,a.player_tag,a.verified_at,'token',1 FROM owned_accounts a
          WHERE a.telegram_id=? AND a.preferred=1 AND a.verified_at>0 AND a.retired_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM account_links l WHERE l.telegram_id=a.telegram_id OR l.player_tag=a.player_tag)
        `).bind(user.id).run();
        link = await store.link(user.id);
      }
      const cached2 = link ? await store.cachedPlayer(user.id) : null;
      let player = cached2 ? { tag: cached2.tag, name: cached2.name, ...cached2.clan_tag ? { clan: { tag: cached2.clan_tag, name: cached2.clan_name } } : {} } : null;
      let notice = null;
      let stale = false;
      let updatedAt = cached2?.updated_at ?? null;
      if (link) {
        try {
          player = await clash.player(link.player_tag);
          await store.refreshed(player);
          updatedAt = (await store.cached(`/players/${encodeURIComponent(link.player_tag)}`))?.updated_at ?? Math.floor(Date.now() / 1e3);
        } catch {
          stale = true;
          notice = "\u0418\u0433\u0440\u0430 \u0441\u0435\u0439\u0447\u0430\u0441 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430. \u041F\u043E\u043A\u0430\u0437\u0430\u043D \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u044B\u0439 \u043F\u0440\u043E\u0444\u0438\u043B\u044C.";
        }
      }
      return {
        user: { firstName: user.first_name },
        linked: !!link,
        syncEnabled: !!link,
        accounts: await store.accounts(user.id),
        requests: (await store.pending(user.id)).map((r) => ({ chatId: r.chat_id, state: r.state })),
        updatedAt,
        stale,
        player,
        tagPreview: player && typeof player === "object" && "name" in player ? memberTag(String(player.name)) : null,
        groups: await store.appGroups(user.id),
        notice
      };
    });
    if (path === "/api/me") return json2(await state());
    if (path === "/api/players") {
      const pending = await store.pending(user.id);
      const players = new Map();
      for (const group of await store.groups()) {
        if (budget.available < 5) break;
        if (!pending.some((r) => r.chat_id === group.chat_id && r.requested_at > Date.now() / 1e3 - 604800)) {
          const member = await bot.api.getChatMember(group.chat_id, user.id);
          if (!["member", "administrator", "creator"].includes(member.status) && !(member.status === "restricted" && member.is_member)) continue;
        }
        const clan = await clash.clan(group.clan_tag);
        rosterTags(clan);
        for (const player of clan.memberList) players.set(player.tag, { tag: player.tag, name: player.name ?? player.tag, clan: clan.name });
      }
      return json2({ players: [...players.values()], ...(user.browserExpiresAt ? { remainingMs: Math.max(0, user.browserExpiresAt * 1000 - Date.now()) } : {}) });
    }
    const data = await body(request);
    if (data === null) return fail("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0437\u0430\u043F\u0440\u043E\u0441.", 400);
    userLock = await store.lease(`user:${user.id}`, owner);
    if (!userLock) return fail("\u041F\u0440\u0435\u0434\u044B\u0434\u0443\u0449\u0435\u0435 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435 \u0435\u0449\u0451 \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439 \u0447\u0443\u0442\u044C \u043F\u043E\u0437\u0436\u0435.", 409);
    syncLock = await store.lease("sync", owner);
    if (!syncLock) return fail("\u0418\u0434\u0451\u0442 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F. \u041F\u043E\u0432\u0442\u043E\u0440\u0438 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435 \u0447\u0435\u0440\u0435\u0437 \u043C\u0438\u043D\u0443\u0442\u0443.", 409);
    if (path === "/api/link") {
      const parsed = z.object({ tag: playerTagSchema, token: z.string().regex(/^[a-z0-9]{6,128}$/i) }).strict().safeParse(data);
      if (typeof data === "object" && data !== null && "token" in data) data.token = "";
      if (!parsed.success) return fail("\u0412\u044B\u0431\u0435\u0440\u0438 \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u0438 \u0432\u0441\u0442\u0430\u0432\u044C \u0438\u0433\u0440\u043E\u0432\u043E\u0439 API Token.", 400);
      if (await store.limited(`app-link:${user.id}`, 10, 3600)) return fail("\u0421\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u043F\u043E\u043F\u044B\u0442\u043E\u043A \u043F\u0440\u0438\u0432\u044F\u0437\u043A\u0438. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439 \u043F\u043E\u0437\u0436\u0435.", 429);
      const linking = new LinkingService(store, clash, async () => {
        return true;
      });
      let result2;
      try {
        const registration = linking.registerFromClan(user.id, parsed.data.tag, parsed.data.token);
        parsed.data.token = "";
        result2 = await registration;
      } finally {
        parsed.data.token = "";
      }
      const messages = {
        invalid: "\u0418\u0433\u0440\u043E\u0432\u043E\u0439 API Token \u043D\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u043B \u0432\u043B\u0430\u0434\u0435\u043D\u0438\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u043E\u043C. \u041F\u0440\u043E\u0432\u0435\u0440\u044C \u0442\u043E\u043A\u0435\u043D \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u0438\u0433\u0440\u044B.",
        limit: "\u0414\u043E\u0441\u0442\u0438\u0433\u043D\u0443\u0442 \u043B\u0438\u043C\u0438\u0442 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u043E\u0432 \u0438\u043B\u0438 \u043F\u043E\u043F\u044B\u0442\u043E\u043A \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438.",
        taken: "\u042D\u0442\u043E\u0442 \u0438\u0433\u0440\u043E\u0432\u043E\u0439 \u0430\u043A\u043A\u0430\u0443\u043D\u0442 \u0443\u0436\u0435 \u043F\u0440\u0438\u0432\u044F\u0437\u0430\u043D. \u041E\u0431\u0440\u0430\u0442\u0438\u0441\u044C \u043A \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0443.",
        not_in_clan: "\u0418\u0433\u0440\u043E\u043A\u0430 \u043D\u0435\u0442 \u0432 \u0441\u043E\u0441\u0442\u0430\u0432\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u043E\u0433\u043E \u043A\u043B\u0430\u043D\u0430. \u041F\u0440\u043E\u0432\u0435\u0440\u044C \u0442\u0435\u0433.",
        not_configured: "\u0410\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0443 \u043D\u0443\u0436\u043D\u043E \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043A\u043B\u0430\u043D \u0432 \u0433\u0440\u0443\u043F\u043F\u0435 \u043A\u043E\u043C\u0430\u043D\u0434\u043E\u0439 /setup #\u0422\u0415\u0413_\u041A\u041B\u0410\u041D\u0410.",
        not_group_member: "\u041F\u043E\u0434\u0430\u0439 \u0437\u0430\u044F\u0432\u043A\u0443 \u043D\u0430 \u0432\u0441\u0442\u0443\u043F\u043B\u0435\u043D\u0438\u0435 \u0432 \u0433\u0440\u0443\u043F\u043F\u0443 \u0441\u0432\u043E\u0435\u0433\u043E \u043A\u043B\u0430\u043D\u0430 \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435."
      };
      if (result2.status !== "linked") return fail(messages[result2.status], 409);
      await access.approvePending(user.id);
    } else if (path === "/api/prefer" || path === "/api/remove") {
      const parsed = z.object({ tag: playerTagSchema }).strict().safeParse(data);
      if (!parsed.success) return fail("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0442\u0435\u0433.", 400);
      if (path === "/api/prefer") {
        if (!await store.prefer(user.id, parsed.data.tag)) return fail("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438 \u044D\u0442\u043E\u0442 \u0430\u043A\u043A\u0430\u0443\u043D\u0442.", 409);
      } else {
        if (!(await store.accounts(user.id)).some((a) => a.player_tag === parsed.data.tag)) return fail("\u0410\u043A\u043A\u0430\u0443\u043D\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D.", 404);
        if ((await store.accounts(user.id)).length === 1) cleanupIncomplete = await unlinkAccount(store, bot.api, user.id);
        else await store.removeAccount(user.id, parsed.data.tag);
      }
    } else {
      const parsed = z.object({ confirm: z.literal(true) }).strict().safeParse(data);
      if (!parsed.success) return fail("\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438 \u043E\u0442\u0432\u044F\u0437\u043A\u0443 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430.", 400);
      cleanupIncomplete = await unlinkAccount(store, bot.api, user.id);
    }
    const immediate = path === "/api/link" && await store.reserveInitial(user.id, (await store.link(user.id)).player_tag);
    await store.release("sync", owner);
    syncLock = false;
    let result;
    if (immediate) {
      try {
        result = await sync.run({ user: user.id });
      } catch {
        result = { busy: false, failed: 1, partial: true, updated: 0 };
      }
    }
    return json2({ ...await state(), cleanupIncomplete, ...result ? { result } : {} });
  } catch (error62) {
    return fail(userError(error62), 503);
  } finally {
    if (syncLock) await store.release("sync", owner);
    if (userLock) await store.release(`user:${user.id}`, owner);
  }
}

export { appApi };
