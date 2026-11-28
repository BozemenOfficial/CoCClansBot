import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { testStore } from './database';
import { player } from './fixtures';

it('makes disabled accounts due without treating inferred group membership as confirmed', async () => {
  const { store, sqlite } = testStore('0006');
  try {
    await store.user(10);
    await store.verifyBind(10, player);
    await store.setup(-100, 'Group', 10, player.clan!);
    await store.syncEnabled(10, false);
    await store.postpone(player.tag, 3600);
    sqlite.exec(readFileSync('migrations/0011_daily_sync.sql', 'utf8'));
    expect((await store.link(10))?.sync_enabled).toBe(1);
    expect(await store.due(3)).toHaveLength(1);
    expect(await store.accounts(10)).toMatchObject([{ player_tag: player.tag, verified_at: expect.any(Number) }]);
    expect(await store.knownMembers(-100)).toEqual(new Map());
    await store.membership(-100, 10, true);
    expect(await store.knownMembers(-100)).toEqual(new Map([[10, true]]));
  } finally {
    sqlite.close();
  }
});

it('keeps legacy tags and distinguishes verified accounts during an upgrade from 0005', async () => {
  const { store, sqlite } = testStore('0005');
  try {
    await store.user(10);
    await store.user(11);
    await store.bind(10, player);
    await store.bind(11, { ...player, tag: '#Q2Y' }, 'clan_roster');
    for (const file of ['0006_verified_accounts_access.sql', '0011_daily_sync.sql']) {
      sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
    }
    expect(await store.accounts(10)).toMatchObject([{ player_tag: player.tag, verified_at: expect.any(Number) }]);
    expect(await store.accounts(11)).toMatchObject([{ player_tag: '#Q2Y', verified_at: null }]);
  } finally {
    sqlite.close();
  }
});
