import * as z from "zod";

const encoder = new TextEncoder();
const userSchema = z.object({
  id: z.number().int().positive().safe(),
  first_name: z.string().max(256),
  username: z.string().max(64).optional(),
  is_bot: z.literal(false).optional(),
  last_name: z.string().max(256).optional()
});
async function authenticate(initData, botToken, now = Math.floor(Date.now() / 1e3)) {
  if (!initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const seen = new Set();
  for (const [key3] of params) {
    if (seen.has(key3)) return null;
    seen.add(key3);
  }
  const hash2 = params.get("hash");
  if (!hash2 || !/^[a-f0-9]{64}$/i.test(hash2)) return null;
  const date5 = params.get("auth_date");
  if (!date5 || !/^\d+$/.test(date5)) return null;
  const issued = Number(date5);
  if (!Number.isSafeInteger(issued) || issued > now + 30 || now - issued > 3600) return null;
  params.delete("hash");
  const check3 = [...params].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key3, value]) => `${key3}=${value}`).join("\n");
  const key2 = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", key2, encoder.encode(botToken));
  const verifyKey = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(hash2.match(/.{2}/g), (hex3) => parseInt(hex3, 16));
  if (!await crypto.subtle.verify("HMAC", verifyKey, signature, encoder.encode(check3))) return null;
  try {
    const user = userSchema.safeParse(JSON.parse(params.get("user") ?? "null"));
    return user.success ? user.data : null;
  } catch {
    return null;
  }
}

export { authenticate };
