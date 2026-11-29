export async function rosterWithLinks(roster, chat, store) {
  const { results } = await store.db.prepare(`
    SELECT a.player_tag, a.preferred, m.present
    FROM owned_accounts a
    LEFT JOIN group_memberships m ON m.chat_id=? AND m.telegram_id=a.telegram_id
      AND m.checked_at>=unixepoch()-86400
    WHERE a.retired_at IS NULL AND a.verified_at IS NOT NULL
      AND a.player_tag IN (SELECT value FROM json_each(?))`
  ).bind(chat, JSON.stringify(roster.map(player => player.tag))).all();
  const accounts = new Map(results.map(account => [account.player_tag, account]));
  return roster.map(player => {
    const account = accounts.get(player.tag);
    return { tag: player.tag, name: player.name, verified: !!account,
      account: account ? (account.preferred === 1 ? 'main' : 'alt') : 'unverified',
      presence: account?.present == null ? 'unknown' : account.present === 1 ? 'present' : 'absent' };
  });
}
