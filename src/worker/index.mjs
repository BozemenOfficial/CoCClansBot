import { appApi } from "./miniapp/api.mjs";
import { actor, readUpdate, validSecret } from "./webhook.mjs";
import { Store } from "./db/store.mjs";
import { readConfig } from "./config.mjs";
import { createBot } from "./bot/create.mjs";
import { RequestBudget } from "./clients/http.mjs";
import { refreshNextStatistics } from "./services/statistics.mjs";

export default {
  async fetch(request, env) {
    const url2 = new URL(request.url);
    if (request.method === "GET" && url2.pathname === "/health") return Response.json({ ok: true });
    if (url2.pathname.startsWith("/api/")) return appApi(request, env);
    if ((url2.pathname === "/" || url2.pathname === "/app") && request.method === "GET") return Response.redirect(`${url2.origin}/app/`, 302);
    if (url2.pathname.startsWith("/app/") && (request.method === "GET" || request.method === "HEAD") && env.ASSETS) {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org https://*.telegram.me https://t.me");
      headers.set("Cache-Control", "no-cache");
      return new Response(asset.body, { status: asset.status, headers });
    }
    if (url2.pathname !== "/webhook") return new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!await validSecret(request.headers.get("X-Telegram-Bot-Api-Secret-Token"), env.WEBHOOK_SECRET ?? "")) return new Response("Forbidden", { status: 403 });
    const update = await readUpdate(request);
    if (!update) return new Response("Invalid update", { status: 400 });
    const store = new Store(env.DB);
    const owner = crypto.randomUUID();
    let stage = "configuration";
    let claimed = false;
    let userLease = null;
    try {
      const config3 = readConfig(env);
      stage = "claim_update";
      const claim2 = await store.claim(update.update_id, owner);
      if (claim2 === "done") return new Response("OK");
      if (claim2 === "busy") return new Response("Retry later", { status: 503 });
      claimed = true;
      stage = "user_lock";
      const id = actor(update);
      if (id !== null) {
        const name = `user:${id}`;
        if (!await store.lease(name, owner)) {
          await store.abandon(update.update_id, owner);
          claimed = false;
          return new Response("Retry later", { status: 503 });
        }
        userLease = name;
      }
      stage = "create_bot";
      const { bot } = createBot(config3, store, new RequestBudget());
      stage = "telegram_get_me";
      bot.botInfo = await bot.api.getMe();
      stage = "handle_update";
      await bot.handleUpdate(update);
      stage = "finish_update";
      await store.finish(update.update_id, owner);
      return new Response("OK");
    } catch {
      console.error("webhook_failed", stage);
      if (claimed) await store.abandon(update.update_id, owner);
      return new Response("Retry later", { status: 503, headers: { "X-Bot-Error-Stage": stage } });
    } finally {
      if (userLease) await store.release(userLease, owner);
    }
  },
  async scheduled(_event, env) {
    const config3 = readConfig(env);
    const store = new Store(env.DB);
    if (config3.COC_TRANSPORT === "disabled") {
      await store.cleanup();
      console.info("scheduled_sync_skipped: clash_api_not_configured");
      return;
    }
    const { sync, jobs, access, clash, bot } = createBot(config3, store, new RequestBudget());
    try {
      if (Math.floor(Date.now() / 6e4) % 6 === 0) {
        await access.retryJoin();
        await store.cleanup();
        return;
      }
      if (Math.floor(Date.now() / 6e4) % 6 === 3) {
        await access.run();
        await store.cleanup();
        return;
      }
      try {
        if (Math.floor(Date.now() / 6e4) % 3 === 1 && await refreshNextStatistics(store, clash, bot.api)) {
          await store.cleanup();
          return;
        }
      } catch {
        console.error("statistics_refresh_failed");
      }
      if (Math.floor(Date.now() / 6e4) % 2 === 0 && await jobs.runNext()) return;
      const result = await sync.run();
      console.info("scheduled_sync", JSON.stringify(result));
      await store.cleanup();
    } catch {
      console.error("scheduled_sync_failed");
      throw new Error("scheduled_sync_failed");
    }
  }
};
