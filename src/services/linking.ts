import type { ClashApi, Player } from '../clients/clash';
import type { Store } from '../db/store';
import { rosterTags } from './roster';

export class LinkingService {
  constructor(private readonly store: Store, private readonly clash: ClashApi) {}

  async registerFromClan(id: number,tag: string,token?: string): Promise<{status:'linked'|'taken'|'invalid'|'limit'|'not_configured'|'not_in_clan'; player?:Player}> {
    if (!token || !/^[a-z0-9]{6,128}$/i.test(token)) return {status:'invalid'};
    if (await this.store.limited(`verify:${id}`,5,600)) return {status:'limit'};
    const owner=await this.store.accountOwner(tag);
    const legacy=await this.store.tagOwner(tag);
    if ((owner && owner.telegram_id!==id) || (legacy && legacy.telegram_id!==id)) return {status:'taken'};
    const accounts=await this.store.accounts(id);
    if (accounts.length>=6 && !accounts.some(a=>a.player_tag===tag)) return {status:'limit'};
    const groups=await this.store.groups();
    if (!groups.length) return {status:'not_configured'};
    // Only explicit status=ok from the pinned API confirms ownership. Never persist token.
    if (!await this.clash.verify(tag,token)) return {status:'invalid'};
    const player=await this.clash.player(tag,true);
    if (!groups.some(group => group.clan_tag === player.clan?.tag)) return {status:'not_in_clan'};
    if (!rosterTags(await this.clash.clan(player.clan!.tag,true)).has(tag)) return {status:'not_in_clan'};
    await this.store.user(id);
    await this.store.verifyBind(id,player);
    return {status:'linked',player};
  }
}
