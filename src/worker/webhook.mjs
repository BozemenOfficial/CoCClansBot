import * as z from "zod";

import { timingSafeEqual } from "node:crypto";
const updateSchema = z.object({ update_id: z.number().int().nonnegative().safe() }).passthrough();
async function validSecret(actual, expected) {
  if (!actual || expected.length < 32) return false;
  const encode3 = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", encode3.encode(actual)), crypto.subtle.digest("SHA-256", encode3.encode(expected))]);
  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
}
async function readUpdate(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  const max = 128 * 1024;
  if (Number(request.headers.get("content-length")) > max || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const result = updateSchema.safeParse(JSON.parse(new TextDecoder().decode(data)));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
function actor(update) {
  for (const key2 of ["message", "callback_query", "my_chat_member", "chat_member", "chat_join_request"]) {
    const item = update[key2];
    if (typeof item !== "object" || item === null || !("from" in item)) continue;
    const from = key2 === "chat_member" && "new_chat_member" in item && typeof item.new_chat_member === "object" && item.new_chat_member !== null && "user" in item.new_chat_member ? item.new_chat_member.user : item.from;
    if (typeof from === "object" && from !== null && "id" in from && typeof from.id === "number" && Number.isSafeInteger(from.id)) return from.id;
  }
  return null;
}

export { actor, readUpdate, validSecret };
