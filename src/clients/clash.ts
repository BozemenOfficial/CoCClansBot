import { z } from 'zod';
import type { Store } from '../db/store';
import type { Config } from '../config';
import { ServiceError } from '../errors';
import type { Fetcher } from './http';

const clanSchema = z.object({ tag: z.string(), name: z.string().max(100),
  members: z.number().int().min(0).max(50).optional(),
  memberList: z.array(z.object({ tag: z.string(), name: z.string().max(100).optional() })).max(50).optional(),
});
const playerSchema = z.object({
  tag: z.string(), name: z.string().max(100),
  townHallLevel: z.number().int(), expLevel: z.number().int(), trophies: z.number().int(),
  donations: z.number().int().default(0), donationsReceived: z.number().int().default(0),
  role: z.string().optional(), clan: clanSchema.optional(),
});
export type Player = z.infer<typeof playerSchema>;
export type Clan = z.infer<typeof clanSchema>;
export interface ClashApi {
  readonly available?: boolean;
  player(tag: string, fresh?: boolean): Promise<Player>;
  clan(tag: string, fresh?: boolean): Promise<Clan>;
  verify(tag: string, token: string): Promise<boolean>;
}

export class ClashClient implements ClashApi {
  private readonly players = new Map<string, Player>();
  private readonly clans = new Map<string, Clan>();
  get available(): boolean { return this.config.COC_TRANSPORT !== 'disabled'; }
  constructor(private readonly config: Config, private readonly request: Fetcher = fetch, private readonly store?: Store, private readonly ttl = 0) {}

  private async call(path: string, body?: object, fresh=false): Promise<unknown> {
    if (!this.available) throw new ServiceError('integration_not_configured');
    if (!body && this.store) {
      const cached = await this.store.cached(path);
      if (!fresh && this.ttl && cached && cached.updated_at > Math.floor(Date.now()/1000)-this.ttl) return JSON.parse(cached.payload);
      if (await this.store.limited(`game:${path}`,20,60)) throw new ServiceError('rate_limited',60);
    }
    const token = this.config.COC_TRANSPORT === 'gateway'
      ? this.config.COC_GATEWAY_TOKEN : this.config.COC_API_TOKEN;
    let response: Response;
    try {
      response = await this.request(`${this.config.COC_API_BASE_URL.replace(/\/$/, '')}${path}`, {
        method: body ? 'POST' : 'GET', redirect: 'manual',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new ServiceError('upstream_unavailable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) throw new ServiceError('not_found');
      if (response.status === 401 || response.status === 403) throw new ServiceError('access_denied');
      if (response.status === 429) {
        const delay = Number(response.headers.get('Retry-After'));
        throw new ServiceError('rate_limited', Number.isFinite(delay) ? Math.min(3600, Math.max(60, delay)) : 60);
      }
      throw new ServiceError('upstream_unavailable');
    }
    try { const value: unknown = await response.json(); if (!body && this.store) await this.store.cache(path,value); return value; } catch { throw new ServiceError('invalid_response'); }
  }
  async player(tag: string, fresh=false): Promise<Player> {
    const cached = this.players.get(tag);
    if (cached && !fresh) return cached;
    const result = playerSchema.safeParse(await this.call(`/players/${encodeURIComponent(tag)}`,undefined,fresh));
    if (!result.success || result.data.tag !== tag) throw new ServiceError('invalid_response');
    this.players.set(tag, result.data);
    return result.data;
  }
  async clan(tag: string, fresh=false): Promise<Clan> {
    const cached = this.clans.get(tag);
    if (cached && !fresh) return cached;
    const result = clanSchema.safeParse(await this.call(`/clans/${encodeURIComponent(tag)}`,undefined,fresh));
    if (!result.success || result.data.tag !== tag) throw new ServiceError('invalid_response');
    this.clans.set(tag, result.data);
    return result.data;
  }
  async verify(tag: string, token: string): Promise<boolean> {
    const result = z.object({ status: z.enum(['ok', 'invalid']) })
      .safeParse(await this.call(`/players/${encodeURIComponent(tag)}/verifytoken`, { token }));
    if (!result.success) throw new ServiceError('invalid_response');
    return result.data.status === 'ok';
  }
}
