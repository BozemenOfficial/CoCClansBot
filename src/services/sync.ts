import type { ClashApi, Player } from '../clients/clash';
import type { RequestBudget } from '../clients/http';
import { Store, type Group, type Link } from '../db/store';
import { ServiceError } from '../errors';
import { memberTag } from '../validation/player';
import { rosterTags } from './roster';

export interface Member {
  status: string;
  is_member?: boolean;
  can_manage_tags?: boolean;
  can_restrict_members?: boolean;
  until_date?: number;
  can_send_messages?: boolean;
  user?: { is_bot?: boolean };
  tag?: string;
}
export interface TelegramApi {
  getChatMember(chat: number, user: number): Promise<Member>;
  setChatMemberTag(chat: number, user: number, tag: string): Promise<unknown>;
}
export interface SyncResult { checked: number; updated: number; skipped: number; failed: number; busy: boolean; partial: boolean; retryAfter?: number }

export class SyncService {
  constructor(
    private readonly store: Store,
    private readonly clash: ClashApi,
    private readonly telegram: TelegramApi,
    private readonly botId: number,
    private readonly budget: RequestBudget,
    private readonly batchSize: number,
  ) {}

  async run(options: { user?: number; chat?: number } = {}): Promise<SyncResult> {
    const result: SyncResult = { checked: 0, updated: 0, skipped: 0, failed: 0, busy: false, partial: false };
    const owner = crypto.randomUUID();
    if (!await this.store.lease('sync', owner)) return { ...result, busy: true };
    try {
      const groups = options.chat === undefined ? await this.store.groups() : [await this.store.group(options.chat)].filter((g): g is Group => g !== null);
      if (!groups.length) return result;
      const links = options.user !== undefined
        ? await this.store.due(this.batchSize + 1, options.user)
        : options.chat !== undefined
        ? await this.store.manualBatch(options.chat, this.batchSize + 1)
        : await this.store.due(this.batchSize + 1, options.user);
      const permissions = new Map<number, Member>();
      const rosters = new Map<string, Set<string>>();
      for (const link of links.slice(0, this.batchSize)) {
        if (this.budget.available < 5) { result.partial = true; break; }
        const complete = await this.syncPlayer(link, groups, permissions, rosters, options, result);
        if (options.chat !== undefined && options.user === undefined && complete) await this.store.manualCursor(options.chat, link.player_tag);
        if (!complete) { result.partial = true; break; }
      }
      if (links.length > this.batchSize) result.partial = true;
      return result;
    } finally {
      await this.store.release('sync', owner);
    }
  }

  private async syncPlayer(link: Link, groups: Group[], permissions: Map<number, Member>, rosters: Map<string, Set<string>>,
    options: { user?: number; chat?: number }, result: SyncResult): Promise<boolean> {
    const outcomesBefore = result.failed;
    try {
      const owned = await this.store.accounts(link.telegram_id);
      const tags = owned.filter(a => a.verified_at !== null).map(a => a.player_tag);
      if (!owned.length && link.registration_kind === 'token') tags.push(link.player_tag);
      const players: Player[] = [];
      for (const tag of tags) {
        const player = await this.clash.player(tag, true);
        players.push(player);
        if (owned.length) await this.store.accountChecked(tag, player);
        else await this.store.refreshed(player);
      }
      result.checked++;
      const start = options.chat !== undefined || options.user !== undefined ? 0 : link.next_group ?? 0;
      for (let i = start; i < groups.length; i++) {
        if (this.budget.available < 4) {
          if (options.chat === undefined) await this.store.groupCursor(link.player_tag, i);
          return false;
        }
        const group = groups[i]!;
        try {
          const candidates = players.filter(player => player.clan?.tag === group.clan_tag);
          let roster = rosters.get(group.clan_tag);
          if (owned.length && candidates.length && !roster) {
            roster = rosterTags(await this.clash.clan(group.clan_tag, true));
            rosters.set(group.clan_tag, roster);
          }
          const player = candidates.find(candidate => !roster || roster.has(candidate.tag));
          if (!player) {
            if (candidates.length) throw new ServiceError('invalid_roster');
            await this.store.saveState(group.chat_id, link.telegram_id, null, 'not_in_clan');
            result.skipped++;
            continue;
          }
          if (!permissions.has(group.chat_id)) {
            const bot = await this.telegram.getChatMember(group.chat_id, this.botId);
            permissions.set(group.chat_id, bot);
          }
          const rights = permissions.get(group.chat_id)!;
          if (rights.status !== 'administrator') {
            await this.store.saveState(group.chat_id, link.telegram_id, null, 'missing_rights');
            result.skipped++;
            continue;
          }
          const member = await this.telegram.getChatMember(group.chat_id, link.telegram_id);
          await this.store.membership(group.chat_id,link.telegram_id, ['member','administrator','creator'].includes(member.status) || (member.status === 'restricted' && !!member.is_member));
          if (member.status === 'administrator' || member.status === 'creator') {
            await this.store.saveState(group.chat_id, link.telegram_id, null, 'administrator');
            result.skipped++;
            continue;
          }
          if (member.status !== 'member' && !(member.status === 'restricted' && member.is_member)) {
            await this.store.saveState(group.chat_id, link.telegram_id, null, 'not_member');
            result.skipped++;
            continue;
          }
          if (!rights.can_manage_tags) {
            await this.store.saveState(group.chat_id, link.telegram_id, null, 'missing_rights');
            result.skipped++;
            continue;
          }
          const tag = memberTag(player.name);
          // The live tag lets us repair manual edits and re-joins as well as nickname changes.
          if (member.tag !== tag) {
            await this.telegram.setChatMemberTag(group.chat_id, link.telegram_id, tag);
            result.updated++;
          }
          await this.store.saveState(group.chat_id, link.telegram_id, tag, 'ok');
        } catch (error) {
          if (error instanceof ServiceError && error.code === 'budget_exhausted') {
            if (options.chat === undefined) await this.store.groupCursor(link.player_tag, i);
            return false;
          }
          const retry = telegramRetryAfter(error);
          const gameError = error instanceof ServiceError;
          await this.store.saveState(group.chat_id, link.telegram_id, null, gameError ? 'game_error' : retry ? 'rate_limited' : 'telegram_error');
          result.failed++;
          if (retry) {
            result.retryAfter = Math.max(result.retryAfter ?? 0,retry);
            await this.store.syncOutcome(link.player_tag, 'retrying');
            if (options.chat === undefined) {
              await this.store.groupCursor(link.player_tag, i);
              await this.store.postpone(link.player_tag, retry);
            }
            return false;
          }
        }
      }
      await this.store.recordSync(link.telegram_id);
      await this.store.syncOutcome(link.player_tag, result.failed > outcomesBefore ? 'retrying' : 'ok');
      if (options.chat === undefined) {
        await this.store.groupCursor(link.player_tag, 0);
        await this.store.postpone(link.player_tag, result.failed > outcomesBefore ? 300 : 86400);
      }
      return true;
    } catch (error) {
      if (error instanceof ServiceError && error.code === 'budget_exhausted') return false;
      await this.store.syncOutcome(link.player_tag, 'game_error');
      result.failed++;
      if (options.chat === undefined) await this.store.postpone(link.player_tag,
        error instanceof ServiceError && error.retryAfter ? error.retryAfter : 1800);
      return true;
    }
  }
}

function telegramRetryAfter(error: unknown): number {
  if (typeof error !== 'object' || error === null || !('parameters' in error)) return 0;
  const p = error.parameters;
  if (typeof p !== 'object' || p === null || !('retry_after' in p)) return 0;
  return typeof p.retry_after === 'number' ? Math.max(60, Math.min(p.retry_after, 3600)) : 0;
}
