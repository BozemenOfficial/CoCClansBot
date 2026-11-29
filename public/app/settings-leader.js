(() => {
  const $ = id => document.getElementById(id);
  const english = new Map(Object.entries({
    'Настройки': 'Settings', 'Язык': 'Language', 'Аккаунты': 'Accounts', 'Разработчик ·': 'Developer ·',
    'Один основной аккаунт и до пяти твинков.': 'One main account and up to five alternate accounts.',
    'Добавить твинк': 'Add account', 'Отвязать все аккаунты': 'Unlink all accounts',
    'Главная': 'Home', 'Управление': 'Management', 'Клан': 'Clan',
    'Панель главы': 'Clan leader', 'Тег клана': 'Clan tag', 'Твоя подтверждённая деревня': 'Your verified village',
    'Показать состав': 'Show roster', 'Подтвердите аккаунт': 'Verify your account', 'Выбери деревню': 'Choose a village',
    'Состав проверен': 'Roster checked', 'Основной': 'Main', 'Твинк': 'Alt',
    'Без привязки': 'Unlinked', 'В группе': 'In the group', 'Вне группы': 'Outside the group', 'Неизвестно': 'Unknown',
    'Подтверждён': 'Verified', 'Нужно подтвердить владение': 'Verification required', 'Без клана': 'No clan',
    'Сделать основным': 'Make main', 'Отвязать': 'Unlink',
    'Последняя успешная проверка': 'Last successful check', 'ещё не выполнена': 'not yet checked',
    'Синхронизация раз в сутки': 'Daily sync', 'Бот обновляет ник автоматически': 'The bot updates your nickname automatically',
    'Автоматическая проверка раз в сутки.': 'Checked automatically once a day.',
    'Открыть настройки': 'Open Settings', 'Профиль': 'Profile', 'Твой аккаунт': 'Your account',
    'Нужны подтверждённая деревня, роль главы клана и права администратора группы.': 'A verified village, clan leader role and Telegram group administrator rights are required.',
  }));
  let language = 'ru';
  try { if (window.localStorage.getItem('coc-language') === 'en') language = 'en'; } catch { /* Storage can be disabled. */ }
  const originals = new Map();
  const walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (english.has(node.textContent.trim())) originals.set(node, node.textContent);
  }
  let redraw = () => {};
  function translate(value) { return language === 'en' ? english.get(value) ?? value : value; }
  function updateLanguage() {
    document.documentElement.lang = language;
    $('language').value = language;
    for (const [node, value] of originals) node.textContent = value.replace(value.trim(), translate(value.trim()));
    redraw();
  }
  function connect(redrawAccounts) {
    redraw = redrawAccounts;
    updateLanguage();
    new window.StyledSelect($('language'), {animated: true});
    $('language').addEventListener('change', () => {
      language = $('language').value === 'en' ? 'en' : 'ru';
      try { window.localStorage.setItem('coc-language', language); } catch { /* Storage can be disabled. */ }
      updateLanguage();
    });
  }
  window.clanSettings = { connect, translate };
})();
