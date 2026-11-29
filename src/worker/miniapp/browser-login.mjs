async function digest(value) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((v) => v.toString(16).padStart(2, "0")).join("");
}
async function browserLink(store, id, appUrl) {
  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  await store.user(id);
  await store.db.prepare("INSERT INTO browser_logins(digest,telegram_id,expires_at) VALUES (?,?,unixepoch()+300)").bind(await digest(token), id).run();
  return new URL("/app/fallback.html", appUrl).href + "#" + token;
}
async function exchangeBrowserLogin(request, store) {
  const url2 = new URL(request.url);
  const deny = (() => Response.json({ error: "\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0435\u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0442\u0435\u043B\u044C\u043D\u0430 \u0438\u043B\u0438 \u0443\u0441\u0442\u0430\u0440\u0435\u043B\u0430. \u041F\u043E\u043B\u0443\u0447\u0438 \u043D\u043E\u0432\u0443\u044E \u0432 \u0431\u043E\u0442\u0435." }, { status: 401 }));
  if (url2.protocol !== "https:" || request.method !== "POST" || request.headers.get("Origin") !== url2.origin || request.headers.get("Content-Type") !== "application/json") return deny();
  if (!request.body) return deny();
  const reader = request.body.getReader();
  let text = "";
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    text += new TextDecoder().decode(part.value);
    if (text.length > 128) {
      await reader.cancel();
      return deny();
    }
  }
  if (text.length > 128 || !/^"[a-f0-9]{64}"$/.test(text)) return deny();
  const session = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  const row = await store.db.prepare(`UPDATE browser_logins SET session_digest=?,session_expires_at=unixepoch()+300
    WHERE digest=? AND expires_at>unixepoch() AND session_digest IS NULL RETURNING telegram_id`).bind(await digest(session), await digest(JSON.parse(text))).first();
  if (!row) return deny();
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", "Set-Cookie": `__Host-coc=${session}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=300` } });
}
async function browserUser(request, store) {
  const url2 = new URL(request.url);
  if (url2.protocol !== "https:" || request.headers.get("X-Browser-Request") !== "1") return null;
  if (request.method !== "GET" && request.headers.get("Origin") !== url2.origin) return null;
  const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-coc=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!cookie) return null;
  const row = await store.db.prepare("SELECT telegram_id, deadline FROM (           SELECT telegram_id, CASE WHEN session_expires_at > expires_at + 300             THEN session_expires_at - 600 ELSE session_expires_at END AS deadline           FROM browser_logins WHERE session_digest=?         ) WHERE deadline > unixepoch()").bind(await digest(cookie)).first();
  return row ? { id: row.telegram_id, browserExpiresAt: row.deadline, first_name: "\u0418\u0433\u0440\u043E\u043A" } : null;
}

export { browserLink, browserUser, exchangeBrowserLogin };
