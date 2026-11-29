/* Данные запуска Telegram остаются в памяти и передаются API текущего сайта. */
const tg = window.Telegram?.WebApp;
const launchData = tg?.initData || '';
const $ = (id) => document.getElementById(id);
let state = null;
const requestedTab = new URLSearchParams(window.location.search).get('tab');
let currentTab = requestedTab === 'settings' ? 'settings' : 'profile';
let busy = false;
let noticeTimer;
let playerChoices=[];
const playerPicker=new window.PlayerPicker($('player-picker'));
function renderPlayerChoices(selected='') {
  // В списке только имена из полученного состава клана. Тег остаётся скрытым значением.
  playerPicker.setPlayers(playerChoices,selected);
}
async function loadPlayerChoices() {
  const selected=$('player-tag').value || state?.player?.tag || '';
  try {
    const data=await api('players');
    const current=$('player-tag').value || selected;
    playerChoices=data.players || [];
    renderPlayerChoices(current);
    text('tag-hint',playerChoices.length ? 'Начни писать ник и выбери себя из списка.' : 'Если себя нет в списке, введи Player Tag.');
  } catch {
    text('tag-hint','Список клана сейчас недоступен. Открой форму повторно чуть позже.');
  }
}
// Часовой пояс устройства не влияет на даты проверок: везде показываем Москву.
const moscowDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function formatMoscowTime(value){return moscowDate.format(new Date(value*1000))+' МСК';}
const number = (value) => value == null ? '—' : new Intl.NumberFormat('ru-RU').format(value);
function text(id, value) { $(id).textContent = value; }
function notice(message, error = false) {
  clearTimeout(noticeTimer);
  text('notice', window.clanSettings.translate(message));
  $('notice').classList.toggle('error', error);
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, error ? 10000 : 6500);
}
function navigate(tab) {
  clearTimeout(noticeTimer);$('notice').hidden=true;
  currentTab = tab;
  for (const name of ['profile', 'sync', 'settings','admin']) $('view-' + name).hidden = name !== tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  if(tab==='admin') void loadAdmin();
  tg?.HapticFeedback?.selectionChanged();
}
function groups() {
  const container = $('groups');
  container.replaceChildren();
  const outcomes = {
    pending: 'Группа подключена. Первая проверка ника ожидается.',
    join_pending: 'Заявка ожидает одобрения. Подтверди аккаунт из этого клана.',
    not_member: 'Последняя проверка — пользователь отсутствует в группе.',
    not_in_clan: 'Последняя проверка — подтверждённый аккаунт в клане не найден.',
    ok: 'Тег соответствует игровому нику', administrator: 'Администратор: Telegram не меняет тег через бота',
    missing_rights: 'Боту нужно право управлять тегами', telegram_error: 'Не удалось обновить тег. Администратор может запустить /sync',
    rate_limited: 'Telegram попросил подождать. Проверим позже',
    game_error: 'Не удалось сверить состав клана. Бот повторит проверку.',
  };
  if (!state.groups?.length) {
    const empty = document.createElement('p');
    empty.className = 'card empty-groups';
    empty.textContent = 'Пока нет связанных групп. Тег появится после вступления в Telegram-группу клана.';
    container.append(empty);
    return;
  }
  for (const group of state.groups) {
    const row = document.createElement('article');
    row.className = 'card group-row';
    const content = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = group.title || group.clan_name;
    const description = document.createElement('p');
    description.textContent = (group.title ? group.clan_name+' · ' : '')+(outcomes[group.outcome] || 'Проверка сохранена. Следующее обновление — автоматически.');
    const time = document.createElement('p');
    time.textContent = group.checked_at ? (group.outcome==='ok' ? 'Последняя синхронизация была в: ' : 'Последняя проверка синхронизации: ')+formatMoscowTime(group.checked_at) : 'Ник ещё не проверялся. Администратор может запустить /sync.';
    content.append(title, description, time);
    row.append(content);
    container.append(row);
  }
}
function render(data) {
  state = data;
  $('loading').hidden = true;
  $('gate').hidden = true;
  $('content').hidden = false;
  $('onboarding').hidden = true;
  $('linked-content').hidden = false;
  $('navigation').hidden = false;
  $('account-form-panel').hidden = true;
  $('cancel-add').hidden = !data.linked;
  renderPlayerChoices(data.player?.tag || '');
  text('join-status', data.requests?.length ? 'Заявка ожидает подтверждённого аккаунта в нужном клане. При ошибке API бот повторит проверку автоматически.' : '');
  const accounts=$('accounts');
  accounts.replaceChildren();
  // Создаём строки аккаунтов через textContent, чтобы игровые имена отображались безопасно.
  for (const account of data.accounts || []) {
    const row=document.createElement('article');
    row.className='account-row';
    const title=document.createElement('strong');
    title.textContent=account.name+' · '+account.player_tag;
    const info=document.createElement('p');
    info.textContent=[account.verified_at ? 'Подтверждён' : 'Нужно подтвердить владение', account.preferred ? 'Основной' : 'Твинк'].map(window.clanSettings.translate).join(' · ')+' · '+(account.clan_name || window.clanSettings.translate('Без клана'));
    const checked=document.createElement('p');
    checked.className='hint';
    checked.textContent='Последняя успешная проверка '+(account.last_checked_at ? formatMoscowTime(account.last_checked_at) : 'ещё не выполнена');
    row.append(title,info,checked);
    if (account.verified_at && !account.preferred) {
      const prefer=document.createElement('button');
      prefer.className='button secondary';
      prefer.textContent=window.clanSettings.translate('Сделать основным');
      prefer.addEventListener('click',()=>{ void action(async()=>render(await api('prefer',{tag:account.player_tag}))); });
      row.append(prefer);
    }
    const remove=document.createElement('button');
    remove.className='button danger';
    remove.textContent=window.clanSettings.translate('Отвязать')+' '+account.player_tag;
    remove.addEventListener('click',()=>{
      if (window.confirm('Отвязать '+account.player_tag+'? Доступ к группе будет пересмотрен после проверок.')) void action(async()=>render(await api('remove',{tag:account.player_tag})));
    });
    row.append(remove);
    accounts.append(row);
  }
  $('home-connect').hidden=(data.accounts||[]).some(a=>a.verified_at);
  text('profile-link-state',data.linked ? 'Аккаунт привязан':'Нет подтверждённого аккаунта');
  $('unlink').hidden=!data.linked;
  const player = data.player;
  text('profile-updated', (data.stale ? 'Сохранённые данные игры от: ' : 'Данные игры обновлены: ') + (data.updatedAt ? formatMoscowTime(data.updatedAt) : 'время неизвестно'));
  text('player-name', player?.name || 'Игровой аккаунт');
  text('player-id', player?.tag || '—');
  text('clan-name', player?.clan?.name || 'Без клана');
  text('townhall', number(player?.townHallLevel));
  text('trophies', number(player?.trophies));
  text('level', number(player?.expLevel));
  const initials = Array.from(player?.name || 'C').slice(0, 1).join('').toUpperCase();
  text('avatar', initials); text('mini-avatar', initials);
  text('telegram-name', data.user.firstName);
  text('group-tag', data.tagPreview || player?.name || '—');
  text('summary-status', window.clanSettings.translate('Синхронизация раз в сутки'));
  text('summary-detail', window.clanSettings.translate('Бот обновляет ник автоматически'));
  text('settings-name', player?.name || 'Игровой аккаунт');
  text('settings-tag', player?.tag || '—');
  groups(); navigate(currentTab);
  if (data.notice) notice(data.notice + (data.updatedAt ? ' Обновлено: ' + formatMoscowTime(data.updatedAt) : ''));
}
async function api(path, data) {
  const pending = fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'X-Telegram-Init-Data': launchData, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    signal: AbortSignal.timeout(55000),
    cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer',
  });
  // JSON уже передан fetch. Очищаем свой объект до ожидания сетевого ответа.
  if (path==='link' && data) data.token='';
  const response=await pending;
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { showGate(result.error, false); }
    throw new Error(result.error || 'Не получилось выполнить действие. Попробуй ещё раз.');
  }
  return result;
}
function showGate(message, retry = false) {
  $('loading').hidden = true; $('content').hidden = true; $('navigation').hidden = true;
  $('gate').hidden = false; text('gate-message', message); $('retry').hidden = !retry;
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
    try {
      const request=api('link', { tag: $('player-tag').value.trim(), token: $('player-token').value.trim() });
      // Очищаем поле сразу после формирования запроса, включая последующий отказ сервера.
      $('player-token').value='';
      const data=await request;
      currentTab = 'profile'; render(data); await discoverAdmin(); syncFeedback(data.result); tg?.HapticFeedback?.notificationOccurred('success');
    } finally { $('player-token').value=''; }
  });
});
$('home-connect').addEventListener('click',()=>{navigate('settings');$('add-account').click();});
$('add-account').addEventListener('click',()=>{
  clearTimeout(noticeTimer);
  $('notice').hidden=true;
  $('account-form-panel').hidden=false;
  $('cancel-add').hidden=false;
  // На время добавления показываем отдельную форму, чтобы список и кнопки настроек не дублировались ниже.
  $('linked-content').hidden=true;
  $('navigation').hidden=true;
  renderPlayerChoices(state?.player?.tag || '');
  void loadPlayerChoices();
  $('player-token').value='';
  $('player-search').focus();
});
// Если вставлен текст с тегом и токеном, извлекаем оба значения без ручного ввода тега.
$('player-token').addEventListener('paste',event=>{
  const pasted=event.clipboardData?.getData('text') || '';
  const tags=pasted.match(/#[0289PYLQGRJCUV]{3,14}\b/gi) || [];
  if (tags.length!==1) return;
  const tag=tags[0].toUpperCase();
  const rest=pasted.replace(tags[0],'').trim();
  const match=/^(?:(?:api\s*token|token|токен)\s*[:=]?\s*)?([a-z0-9]{6,128})$/i.exec(rest);
  if (!match) {
    event.preventDefault();
    $('player-token').value='';
    notice('Вставь только API Token. Аккаунт можно выбрать по нику.',true);
    return;
  }
  event.preventDefault();
  playerPicker.select(tag);
  $('player-token').value=match[1];
});
// Закрытие или сворачивание приложения очищает незавершённый ввод токена.
window.addEventListener('pagehide',()=>{ $('player-token').value=''; });
document.addEventListener('visibilitychange',()=>{ if (document.hidden) $('player-token').value=''; });
$('cancel-add').addEventListener('click',()=>{
  $('account-form-panel').hidden=true;
  $('player-token').value='';
  $('linked-content').hidden=false;
  $('navigation').hidden=false;
  navigate(currentTab);
});
$('refresh-profile').addEventListener('click', () => { void action(async () => { const data = await api('me'); render(data); if (!data.stale) notice('Данные профиля обновлены. Тег в группе проверяется раз в сутки.'); }); });
$('unlink').addEventListener('click', () => $('unlink-dialog').showModal());
$('cancel-unlink').addEventListener('click', () => $('unlink-dialog').close());
$('confirm-unlink').addEventListener('click', () => {
  void action(async () => { const data = await api('unlink', { confirm: true }); $('unlink-dialog').close(); currentTab = 'profile'; render(data); notice(data.cleanupIncomplete ? 'Привязка удалена, но очистка тега не завершена. Обратись к администратору.' : 'Аккаунт отвязан. Можно привязать другой.'); });
});
window.clanSettings.connect(() => { if (state) render(state); });
for (const button of document.querySelectorAll('[data-tab],[data-navigate]')) button.addEventListener('click', () => navigate(button.dataset.tab || button.dataset.navigate));
// Отдельное состояние страниц управления; запоздавший ответ другой группы не отображается.
let adminSection='clan',adminCursor=0,adminGeneration=0;
let nextStatisticsRefreshAt=Date.now()+3600000;
const groupPicker=new window.StyledSelect($('admin-group'));
const filterPicker=new window.StyledSelect($('admin-filter'));
async function discoverAdmin(){
  try{
    const data=await api('admin/groups');
    const select=$('admin-group');select.replaceChildren();
    for(const group of data.groups){const option=document.createElement('option');option.value=group.chatId;option.textContent=group.title===group.clanName?group.title:group.title+' · '+group.clanName;select.append(option);}
    groupPicker.refresh();
    $('admin-nav').hidden=!data.groups.length;
    text('admin-discovery',data.incomplete?'Список групп неполный: часть прав сейчас не удалось проверить. Обнови приложение позже.':'Доступ проверяется при каждом запросе.');
  }catch{$('admin-nav').hidden=true;}
}
function adminCard(title,lines){
  const card=document.createElement('article');card.className='card admin-card';
  const heading=document.createElement('h3');heading.textContent=title;card.append(heading);
  for(const line of lines){const p=document.createElement('p');p.textContent=line;card.append(p);}
  $('admin-body').append(card);
}
const when=value=>value?formatMoscowTime(value):'Нет данных';
const reason={ok:'Ник совпадает',administrator:'Администратор: тег защищён',missing_rights:'Боту не хватает права управлять тегами',not_member:'Последняя проверка: нет в группе',not_in_clan:'Подтверждённая деревня в клане не найдена',telegram_error:'Ошибка Telegram, повторим позже',rate_limited:'Telegram просит подождать'};
async function loadAdmin(append=false){
  const chat=$('admin-group').value;if(!chat)return;
  const generation=++adminGeneration;
  if(!append){adminCursor=0;$('admin-body').replaceChildren();}
  $('admin-more').hidden=true;$('admin-search-panel').hidden=adminSection!=='members';text('admin-status','Загрузка…');
  for(const button of document.querySelectorAll('[data-admin]')) button.setAttribute('aria-pressed',String(button.dataset.admin===adminSection));
  const params=new URLSearchParams({chatId:chat,cursor:String(adminCursor)});
  if(adminSection==='members'){params.set('filter',$('admin-filter').value);params.set('search',$('admin-search').value.trim());}
  const route=adminSection==='members'?'members':adminSection==='requests'?'requests':'group';
  try{
    const data=await api('admin/'+route+'?'+params);
    if(generation!==adminGeneration)return;
    nextStatisticsRefreshAt=(data.nextRefreshAt??Date.now()/1000+3600)*1000+1000;
    text('admin-status',data.total!==undefined?'Найдено: '+data.total:'Статистика обновляется раз в час. Состав: '+when(data.clanCheckedAt));
    if(adminSection==='members')for(const m of data.members){
      const lines=[(m.username?'@'+m.username+' · ':'')+'ID '+m.telegram_id,
        'Личный бот: '+(m.private_started_at?'запуск подтверждён':'нет данных'),
        'Владение: '+(m.verified?'подтверждено':'не подтверждено')+' · В нужном клане: '+(m.in_clan?'подтверждено за последний час':'нет свежего подтверждения'),
        'Ник: '+(m.sync_enabled===1?'синхронизация включена':m.sync_enabled===0?'синхронизация выключена':'нет настройки'),
        (reason[m.outcome]||'Ник ещё не проверен')+' · '+when(m.checked_at),
        'Проверка доступа: '+({clear:'очередная проверка',observing:'повторная проверка отсутствия',banning:'сверка исключения',unban_pending:'сверка снятия бана',removed:'исключён; данные временно сохранены'}[m.phase]||'ещё не выполнялась'),
        ...m.accountsList.map(a=>(a.preferred?'⭐ Основной: ':'Твинк: ')+a.name+' '+a.tag+' · '+(a.verified?'владение подтверждено':'нужно подтверждение')+' · '+(a.clan||'без клана')+' · '+when(a.checkedAt))];
      adminCard(m.display_name||'Участник',lines);
    }
    else if(adminSection==='requests')for(const r of data.requests)adminCard(r.display_name||'Заявитель',['ID '+r.telegram_id,when(r.requested_at),r.reason]);
    else if(adminSection==='clan'){
      if(!data.clan)adminCard('Игра недоступна',['Состав не получен. Это не означает выход участников.']);
      else{ text('admin-status',(data.clanStale?'Сохранённый состав (обновление не удалось): ':'Состав обновлён: ')+when(data.clanCheckedAt)+' · Автообновление раз в час');for(const p of data.clan.players)adminCard(p.name,[p.tag,({main:'Подтверждён · основной',alt:'Подтверждён · твинк',unverified:'Аккаунт не подтверждён'}[p.account])+ ' · '+({present:'В группе',absent:'Вне группы',unknown:'Присутствие неизвестно'}[p.presence])]);}
    }else if(adminSection==='checks'){
      const p=data.policy,q=data.queue;
      const event={roster_drop:'Численность клана снизилась более чем на 30%',mass_absence:'Отсутствуют минимум 3 человека и не менее 30% проверяемых',admin_resumed:'Администратор возобновил проверки'}[data.event?.event];
      adminCard(p.blocked?'⏸ Исключения остановлены':'🛡 Проверки включены',[p.blocked?(event||'Защитная остановка; проверь состав клана'):'Повторные успешные проверки обязательны',p.grace_until>Date.now()/1000?'Защитный период до '+when(p.grace_until):'Защитный период завершён','Не более одного исключения в час']);
      adminCard('Очередь',['Учтено проверок: '+(q?.total??0),'Ожидают по времени: '+(q?.due??0),'Последняя проверка: '+when(q?.latest),'Самая старая: '+when(q?.oldest),'Один участник за такт. Оценка при равномерной нагрузке: '+data.estimatedSlotMinutes+' мин на участника группы. Повторы и ошибки увеличивают срок.']);
      adminCard('Синхронизация ников',data.sync?['Состояние: '+(data.sync.state==='pending'?'в очереди':'завершена'),'Проверено '+data.sync.checked+' · обновлено '+data.sync.updated+' · ошибок '+data.sync.failed]:['Ручная проверка ещё не запускалась']);
    }else{
      const a=data.summary;
      adminCard(data.group.title||'Telegram-группа',[data.group.clanName+' '+data.group.clanTag]);
      adminCard('Участники',['Telegram всего: '+(data.telegramTotal??'недоступно')+' (включая ботов)','Известны боту: '+a.known,'Запуск личного бота подтверждён: '+a.started,'О запуске нет данных: '+a.start_unknown,'Есть привязка: '+a.linked,'Владение подтверждено: '+a.verified,'В нужном клане по данным за последний час: '+a.in_clan,'Только неподтверждённые: '+a.unverified,'Без привязок среди известных: '+a.unlinked,'Синхронизация выключена: '+a.sync_disabled,'Ожидающие заявки: '+(data.pending??'нет данных')]);
      adminCard('Актуальность',['Состав клана: '+(data.clan?when(data.clanCheckedAt)+(data.clanStale?' · устарел':''):'API недоступен'),'Счётчик Telegram: '+when(data.telegramCheckedAt)+(data.telegramStale?' · устарел':''),'Автообновление состава и счётчика Telegram — раз в час.','Участники — по сохранённым связям и событиям Telegram. Членство может измениться; полный список недоступен.','Сведения о привязках — из базы на момент запроса.','Последняя проверка доступа: '+when(data.queue?.latest),'Синхронизация: '+(data.sync?.state==='pending'?'в очереди':data.sync?'завершена':'ещё не запускалась'),'Заявки — в отдельном разделе.']);
    }
    if(data.nextCursor!==undefined){adminCursor=data.nextCursor;$('admin-more').hidden=adminCursor===null;}
    if(!$('admin-body').childElementCount)adminCard('Пока пусто',['Для этой выборки данных нет.']);
  }catch(error){if(generation===adminGeneration){$('admin-body').replaceChildren();text('admin-status',error.message);}}
}
for(const button of document.querySelectorAll('[data-admin]'))button.addEventListener('click',()=>{adminSection=button.dataset.admin;void loadAdmin();});
$('admin-group').addEventListener('change',()=>{adminSection='clan';$('admin-search').value='';$('admin-filter').value='all';filterPicker.refresh();void loadAdmin();});
$('admin-refresh').addEventListener('click',()=>{void loadAdmin();});
$('admin-find').addEventListener('click',()=>{void loadAdmin();});
$('admin-filter').addEventListener('change',()=>{void loadAdmin();});
$('admin-search').addEventListener('input',()=>{adminCursor=0;adminGeneration++;$('admin-more').hidden=true;$('admin-body').replaceChildren();text('admin-status','Нажми «Найти», чтобы обновить выборку.');});
$('admin-more').addEventListener('click',()=>{void loadAdmin(true);});
$('admin-sync').addEventListener('click',()=>{void action(async()=>{if(!$('admin-group').value)return;const result=await api('admin/sync?chatId='+encodeURIComponent($('admin-group').value),{});notice(result.state==='queued'?'Проверка ников поставлена в очередь.':'Проверка уже выполняется.');});});
// Таймер обновляет видимую статистику; сервер проверяет права заново на каждом запросе.
function autoRefreshStatistics(){
  if(document.hidden || busy || currentTab!=='admin' || $('content').hidden || !$('account-form-panel').hidden)return;
  if(Date.now()>=nextStatisticsRefreshAt){nextStatisticsRefreshAt=Date.now()+3600000;void loadAdmin();}
}
window.setInterval(autoRefreshStatistics,60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)autoRefreshStatistics();});
async function load() {
  if (!launchData) { showGate('Открой приложение через бота, чтобы войти в свой аккаунт Telegram.'); return; }
  try { render(await api('me')); await discoverAdmin(); }
  catch (error) { showGate(error instanceof Error ? error.message : 'Не удалось подключиться. Проверь сеть.', true); }
}
$('retry').addEventListener('click', () => { void action(load); });
tg?.ready(); tg?.expand(); tg?.setHeaderColor?.('#1b2234'); tg?.setBackgroundColor?.('#101112'); tg?.setBottomBarColor?.('#101112');
const homeGroups=document.createElement('section');
const groupHeading=document.createElement('h2');groupHeading.textContent='Группы';homeGroups.append(groupHeading,$('groups'));$('view-profile').append(homeGroups);
void load();
