/* Telegram launch data stays in memory and is sent only to the same-origin API. */
const tg = window.Telegram?.WebApp;
const launchData = tg?.initData || '';
const $ = (id) => document.getElementById(id);
const { tr, locale, readLanguage, setLanguage } = window.cocLanguage;
const number = value => value == null ? '—' : new Intl.NumberFormat(locale()).format(value);
let state = null;
const requestedTab = new window.URL(window.location.href).searchParams.get('tab');
let currentTab = ['settings', 'leader'].includes(requestedTab) ? requestedTab : 'profile';
let busy = false;
let noticeTimer;
let unlinkTag;
let leaderRoster;
function text(id, value) { $(id).textContent = value; }
function notice(message, error = false) {
  clearTimeout(noticeTimer);
  text('notice', tr(message));
  $('notice').classList.toggle('error', error);
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, error ? 10000 : 6500);
}
function navigate(tab) {
  currentTab = tab;
  if (!state?.linked && tab === 'profile') {
    $('onboarding-form').append($('link-form'));
    $('link-form').hidden = false;
  }
  $('onboarding').hidden = state?.linked || tab !== 'profile';
  for (const name of ['profile', 'sync', 'settings', 'leader']) $('view-' + name).hidden = name !== tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  tg?.HapticFeedback?.selectionChanged();
}
function groups() {
  const container = $('groups');
  container.replaceChildren();
  const outcomes = {
    ok: 'Тег соответствует игровому нику', administrator: 'Администратор: Telegram не меняет тег через бота',
    missing_rights: 'Боту нужно право управлять тегами', telegram_error: 'Не удалось обновить тег. Администратор может запустить /sync',
    rate_limited: 'Telegram попросил подождать. Проверим позже',
    game_error: 'Не удалось проверить игровые данные. Бот повторит проверку.',
  };
  if (!state.groups?.length) {
    const empty = document.createElement('p');
    empty.className = 'card empty-groups';
    empty.textContent = tr('Пока нет проверенных групп.');
    container.append(empty);
    return;
  }
  for (const group of state.groups) {
    const row = document.createElement('article');
    row.className = 'card group-row';
    const content = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = group.clan_name;
    const description = document.createElement('p');
    description.textContent = tr(outcomes[group.outcome] || (group.outcome === 'not_member' ? 'Вне Telegram-группы' : 'Проверка сохранена'));
    const time = document.createElement('p');
    time.textContent = new Date(group.checked_at * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    content.append(title, description, time);
    row.append(content);
    container.append(row);
  }
}
function accountButton(label, onClick) {
  const button = document.createElement('button');
  button.className = 'button secondary';
  button.textContent = tr(label);
  button.addEventListener('click', onClick);
  return button;
}
function renderAccounts() {
  const list = $('account-list');
  const leader = $('leader-account');
  const selected = leader.value;
  list.replaceChildren();
  leader.replaceChildren(new window.Option(tr('Выбери деревню'), ''));
  for (const account of state.accounts || []) {
    const row = document.createElement('div');
    row.className = 'account-row';
    const title = document.createElement('strong');
    title.textContent = account.name + ' · ' + account.tag;
    const status = document.createElement('p');
    status.textContent = tr(!account.verified ? 'Нужно подтвердить' : account.preferred ? 'Основной аккаунт' : 'Твинк');
    row.append(title, status);
    if (account.verified) leader.add(new window.Option(account.name + ' · ' + account.tag, account.tag));
    if (account.verified && !account.preferred) row.append(accountButton('Сделать основным', () => {
      void action(async () => render(await api('prefer', { tag: account.tag })));
    }));
    if (!account.verified) row.append(accountButton('Подтвердить', () => openAccountForm(account.tag)));
    row.append(accountButton('Отвязать', () => { unlinkTag = account.tag; $('unlink-dialog').showModal(); }));
    list.append(row);
  }
  if ([...leader.options].some(option => option.value === selected)) leader.value = selected;
}
function openAccountForm(tag = '') {
  const form = $('link-form');
  $('settings-form').append(form);
  form.hidden = false;
  $('player-tag').value = tag;
  $('player-tag').focus();
}
function renderLeader() {
  const list = $('leader-roster');
  list.replaceChildren();
  if (!leaderRoster) return;
  const heading = document.createElement('h2');
  heading.textContent = leaderRoster.clan;
  const updated = document.createElement('p');
  updated.textContent = tr('Состав проверен') + ' · ' + new Date(leaderRoster.checkedAt * 1000).toLocaleString(locale());
  list.append(heading, updated);
  for (const member of leaderRoster.members) {
    const row = document.createElement('article');
    row.className = 'card group-row';
    const content = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = member.name === member.tag ? member.tag : member.name + ' · ' + member.tag;
    const status = document.createElement('p');
    status.textContent = tr({ main: 'Основной аккаунт', alt: 'Твинк', unverified: 'Без подтверждённой привязки' }[member.account])
      + ' · ' + tr({ present: 'В группе', absent: 'Вне группы', unknown: 'Неизвестно' }[member.presence]);
    content.append(name, status);
    row.append(content);
    list.append(row);
  }
}
function render(data) {
  state = data;
  $('loading').hidden = true;
  $('gate').hidden = true;
  $('content').hidden = false;
  $('onboarding').hidden = data.linked;
  $('linked-content').hidden = !data.linked;
  $('navigation').hidden = false;
  document.querySelector('[data-tab="sync"]').hidden = !data.linked;
  if (!data.linked && currentTab === 'sync') currentTab = 'profile';
  renderAccounts();
  if (!data.linked) {
    navigate(currentTab);
    return;
  }
  $('settings-form').append($('link-form'));
  $('link-form').hidden = true;
  const player = data.player;
  text('profile-updated', tr(data.stale ? 'Сохранённые данные' : 'Данные игры') + ' · ' + (data.updatedAt ? new Date(data.updatedAt*1000).toLocaleString(locale()) : tr('время неизвестно')));
  text('player-name', player?.name || tr('Игровой аккаунт'));
  text('player-id', player?.tag || '—');
  text('clan-name', player?.clan?.name || tr('Без клана'));
  text('townhall', number(player?.townHallLevel));
  text('trophies', number(player?.trophies));
  text('level', number(player?.expLevel));
  const initials = Array.from(player?.name || 'C').slice(0, 1).join('').toUpperCase();
  text('avatar', initials); text('mini-avatar', initials);
  text('telegram-name', data.user.firstName);
  text('group-tag', data.tagPreview || player?.name || '—');
  text('summary-detail', tr(data.syncOutcome === 'game_error' ? 'Не удалось проверить игровые данные. Бот повторит проверку.'
    : data.syncOutcome === 'retrying' ? 'Не все теги обновлены. Бот повторит проверку.' : 'Обновляем ник раз в сутки'));
  groups(); navigate(currentTab);
  if (data.notice) notice(tr(data.notice) + (data.updatedAt ? ' ' + tr('Обновлено') + ' · ' + new Date(data.updatedAt*1000).toLocaleString(locale()) : ''));
}
async function api(path, data) {
  const response = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'X-Telegram-Init-Data': launchData, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    signal: AbortSignal.timeout(55000),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { showGate(result.error, false); }
    throw new Error(result.error || 'Не получилось выполнить действие. Попробуй ещё раз.');
  }
  return result;
}
function showGate(message, retry = false) {
  $('loading').hidden = true; $('content').hidden = true; $('navigation').hidden = true;
  $('gate').hidden = false; text('gate-message', tr(message)); $('retry').hidden = !retry;
}
async function action(fn) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button,input,select')];
  controls.forEach((control) => { control.disabled = true; });
  try { await fn(); }
  catch (error) { notice(error instanceof Error ? error.message : 'Сеть недоступна. Попробуй ещё раз.', true); }
  finally { busy = false; controls.forEach((control) => { control.disabled = false; }); }
}
function syncFeedback(result) {
  if (!result) return;
  if (result.busy || result.partial || result.failed) notice('Аккаунт привязан. Обновление тегов продолжится автоматически. Подробности — в разделе синхронизации.');
  else if (result.updated) notice('Аккаунт привязан, ник в группе обновлён.');
  else notice('Аккаунт привязан. Статус тега — в разделе синхронизации.');
}
$('link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void action(async () => {
    const tokenInput = $('player-token');
    const payload = { tag: $('player-tag').value.trim(), token: tokenInput.value.trim() };
    tokenInput.value = '';
    const data = await api('link', payload);
    if (!state?.linked && currentTab !== 'settings') currentTab = 'profile';
    render(data);
    syncFeedback(data.result);
    tg?.HapticFeedback?.notificationOccurred('success');
  });
});
$('refresh-profile').addEventListener('click', () => { void action(async () => { const data = await api('me'); render(data); if (!data.stale) notice('Данные профиля обновлены.'); }); });
$('add-account').addEventListener('click', () => openAccountForm());
$('leader-add-account').addEventListener('click', () => { navigate('settings'); openAccountForm(); });
$('leader-form').addEventListener('submit', (event) => {
  event.preventDefault();
  leaderRoster = null;
  renderLeader();
  void action(async () => {
    leaderRoster = await api('leader', { clan: $('leader-clan').value, tag: $('leader-account').value });
    renderLeader();
  });
});
$('language').addEventListener('change', () => {
  setLanguage($('language').value);
  if (state) render(state);
  renderLeader();
});
$('cancel-unlink').addEventListener('click', () => $('unlink-dialog').close());
$('confirm-unlink').addEventListener('click', () => {
  void action(async () => {
    const data = await api('unlink', { confirm: true, tag: unlinkTag });
    $('unlink-dialog').close();
    leaderRoster = null;
    renderLeader();
    if (!data.linked) currentTab = 'profile';
    render(data);
    notice(data.cleanupIncomplete ? 'Очистка тега не завершена.' : 'Аккаунт отвязан.');
  });
});
for (const button of document.querySelectorAll('[data-tab],[data-navigate]')) button.addEventListener('click', () => navigate(button.dataset.tab || button.dataset.navigate));
async function load() {
  if (!launchData) { showGate('Открой приложение через бота, чтобы войти в свой аккаунт Telegram.'); return; }
  try { render(await api('me')); }
  catch (error) { showGate(error instanceof Error ? error.message : 'Не удалось подключиться. Проверь сеть.', true); }
}
$('retry').addEventListener('click', () => { void action(load); });
tg?.ready(); tg?.expand(); tg?.setHeaderColor?.('#10141b'); tg?.setBackgroundColor?.('#10141b'); tg?.setBottomBarColor?.('#141922');
setLanguage(readLanguage());
void load();
