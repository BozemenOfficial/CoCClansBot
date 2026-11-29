import * as z from "zod";
import { ServiceError } from "../errors.mjs";

const clanSchema = z.object({
  tag: z.string(),
  name: z.string().max(100),
  members: z.number().int().min(0).max(50).optional(),
  memberList: z.array(z.object({ tag: z.string(), name: z.string().max(100).optional() })).max(50).optional()
});
const playerSchema = z.object({
  tag: z.string(),
  name: z.string().max(100),
  townHallLevel: z.number().int(),
  expLevel: z.number().int(),
  trophies: z.number().int(),
  donations: z.number().int().default(0),
  donationsReceived: z.number().int().default(0),
  role: z.string().optional(),
  clan: clanSchema.optional()
});
const ClashClient = class {
  constructor(config3, request = fetch, store, ttl = 0) {
    this.config = config3;
    this.request = request;
    this.store = store;
    this.ttl = ttl;
  }
  config;
  request;
  store;
  ttl;
  players = new Map();
  clans = new Map();
  get available() {
    return this.config.COC_TRANSPORT !== "disabled";
  }
  async call(path, body2, fresh = false) {
    if (!this.available) throw new ServiceError("integration_not_configured");
    if (!body2 && !fresh && this.store) {
      const cached2 = await this.store.cached(path);
      if (!fresh && this.ttl && cached2 && cached2.updated_at > Math.floor(Date.now() / 1e3) - this.ttl) return JSON.parse(cached2.payload);
      if (await this.store.limited(`game:${path}`, 20, 60)) throw new ServiceError("rate_limited", 60);
    }
    const token = this.config.COC_TRANSPORT === "gateway" ? this.config.COC_GATEWAY_TOKEN : this.config.COC_API_TOKEN;
    let response;
    try {
      response = await this.request(`${this.config.COC_API_BASE_URL.replace(/\/$/, "")}${path}`, {
        method: body2 ? "POST" : "GET",
        redirect: "manual",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...body2 ? { body: JSON.stringify(body2) } : {}
      });
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new ServiceError("upstream_unavailable");
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) throw new ServiceError("not_found");
      if (response.status === 401 || response.status === 403) throw new ServiceError("access_denied");
      if (response.status === 429) {
        const delay = Number(response.headers.get("Retry-After"));
        throw new ServiceError("rate_limited", Number.isFinite(delay) ? Math.min(3600, Math.max(60, delay)) : 60);
      }
      throw new ServiceError("upstream_unavailable");
    }
    try {
      const value = await response.json();
      if (!body2 && !fresh && this.store) await this.store.cache(path, value);
      return value;
    } catch {
      throw new ServiceError("invalid_response");
    }
  }
  async player(tag, fresh = false) {
    const cached2 = this.players.get(tag);
    if (cached2 && !fresh) return cached2;
    const result = playerSchema.safeParse(await this.call(`/players/${encodeURIComponent(tag)}`, void 0, fresh));
    if (!result.success || result.data.tag !== tag) throw new ServiceError("invalid_response");
    this.players.set(tag, result.data);
    return result.data;
  }
  async clan(tag, fresh = false) {
    const cached2 = this.clans.get(tag);
    if (cached2 && !fresh) return cached2;
    const result = clanSchema.safeParse(await this.call(`/clans/${encodeURIComponent(tag)}`, void 0, fresh));
    if (!result.success || result.data.tag !== tag) throw new ServiceError("invalid_response");
    this.clans.set(tag, result.data);
    return result.data;
  }
  async verify(tag, token) {
    const result = z.object({ status: z.enum(["ok", "invalid"]) }).safeParse(await this.call(`/players/${encodeURIComponent(tag)}/verifytoken`, { token }));
    if (!result.success) throw new ServiceError("invalid_response");
    return result.data.status === "ok";
  }
};

export { ClashClient };
