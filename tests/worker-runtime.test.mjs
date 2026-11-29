import assert from 'node:assert/strict';
import { test } from 'vitest';
import { rosterWithLinks } from '../src/worker/miniapp/clan-leader.mjs';
import worker from '../src/worker/index.mjs';

import { SyncService } from '../src/worker/services/sync.mjs';
import { adminApi } from '../src/worker/miniapp/admin.mjs';

const setup = () => {
  const tag = '#P0Y';
  const clan = '#Q0Y';
  const group = { chat_id: -100, clan_tag: clan };
  const player = { tag, name: 'Leader', clan: { tag: clan }, role: 'leader' };
  const alt = { ...player, tag: '#Q2Y', name: 'Alt' };
  const members = [{ tag, name: player.name }, { tag: alt.tag, name: alt.name }, { tag: '#P2Y', name: 'Unlinked' }];
  const accounts = [{ player_tag: tag, verified_at: 1 }, { player_tag: alt.tag, verified_at: 1 }];
  return { tag, clan, group, player, alt, members, accounts };
};

test('roster lists the requested clan with distinct membership statuses', async () => {
  const { tag, group, alt, members } = setup();
  const store = {
    db: { prepare: () => ({ bind: (chat, tags) => {
      assert.equal(chat, group.chat_id);
      assert.deepEqual(JSON.parse(tags), members.map(member => member.tag));
      return { all: async () => ({ results: [
        { player_tag: tag, telegram_id: 10, preferred: 1, present: null },
        { player_tag: alt.tag, telegram_id: 11, preferred: 0, present: 0 },
      ] }) };
    } }) },
  };
  assert.deepEqual((await rosterWithLinks(members, group.chat_id, store)).map(({ account, presence }) => [account, presence]),
    [['main', 'unknown'], ['alt', 'absent'], ['unverified', 'unknown']]);
});

test('Worker answers its health route', async () => {
  assert.deepEqual(await (await worker.fetch(new Request('https://example.test/health'), {})).json(), { ok: true });
});

test('the real Worker sync implementation chooses a verified alternate and reschedules daily', async () => {
  const { tag, clan, group, player, alt, accounts } = setup();
  const url = new URL('https://example.test/api/admin/groups');
  const managementStore = {
    groups: async () => [group],
    db: { prepare: () => ({ bind: () => ({ first: async () => 'Group' }) }) },
  };
  const admin = { getChatMember: async () => ({ status: 'administrator' }) };
  const response = await adminApi(url, 10, managementStore, admin, {}, { available: 40 });
  assert.equal((await response.json()).groups[0].chatId, group.chat_id);
  admin.getChatMember = async () => ({ status: 'member' });
  assert.deepEqual((await (await adminApi(url, 10, managementStore, admin, {}, { available: 40 })).json()).groups, []);
  const queue = [];
  const writes = [];
  const states = [];
  const store = {
    accounts: async () => accounts,
    accountsChecked: async () => {},
    saveState: async (...args) => states.push(args),
    recordSync: async () => {},
    postpone: async (...args) => queue.push(args),
    groupCursor: async () => {},
    membership: async () => {},
  };
  const clash = {
    player: async key => key === tag ? { ...player, clan: null } : alt,
    clan: async () => ({ tag: clan, members: 1, memberList: [{ tag: alt.tag }] }),
  };
  const telegram = {
    getChatMember: async (_chat, user) => user === 999
      ? { status: 'administrator', can_manage_tags: true } : { status: 'member' },
    setChatMemberTag: async (...args) => writes.push(args),
  };
  const sync = new SyncService(store, clash, telegram, 999, { available: 40 }, 1);
  const link = { player_tag: tag, telegram_id: 10 };
  const result = { checked: 0, updated: 0, failed: 0, skipped: 0 };
  assert.equal(await sync.syncPlayer(link, [group], new Map(), {}, result), true);
  assert.deepEqual(writes, [[group.chat_id, 10, alt.name]]);
  assert.deepEqual(queue, [[tag, 86400]]);
  assert.equal(states.at(-1)[3], 'ok');
  telegram.setChatMemberTag = async () => { throw new Error('temporary outage'); };
  assert.equal(await sync.syncPlayer(link, [group], new Map(), {}, result), true);
  assert.deepEqual(queue.at(-1), [tag, 300]);
  assert.equal(states.at(-1)[3], 'telegram_error');
});
