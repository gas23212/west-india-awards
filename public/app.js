const byId = (id) => document.getElementById(id);
const escapeText = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const apiOrigin = window.WEST_INDIA_API_ORIGIN ?? '';
const demo = typeof window.westIndiaDemo === 'function';
const votingAvailable = demo || !!apiOrigin;
const authKey = 'west-india:github-session';
const flowKey = 'west-india:login-flow';
const nominationDescriptions = new Map(Object.entries({
  admin: 'За порядок в чате, помощь участникам и терпение, когда всё опять пошло по плану чата.',
  vibe: 'Тот, кто с помощью ИИ превращал идеи в работающие сайты, ботов и другие проекты.',
  art: 'Автор рисунков и меможаб, которые чат чаще всего пересылал и вспоминал.',
  phrase: 'За фразу, которую в чате до сих пор цитируют к месту и не к месту.',
  comeback: 'За возвращение, после которого в чате снова стало шумно.',
  discovery: 'За участника, который неожиданно раскрылся и стал своим в чате.',
  duo: 'За двоих, чьи совместные приколы, проекты или стримы запомнились больше всего.',
  project: 'За сайт, бота, игру или другую штуку, которой сообщество реально пользовалось.',
  legend: 'За человека, без которого этот чат был бы совсем другим.',
  youtube: 'За автора роликов, к которым возвращались и которые кидали друзьям.',
  trd: 'Тот, кто активнее всех распространял ТРД в этом году.',
  nahryuk: 'За нахрюк, который в чате вспоминали ещё долго.',
  chorh: 'За участника, который чаще всех удивлял чат своими выходками.',
  event: 'За день или историю, которую в чате до сих пор начинают со слов «а помните?».',
  nickname: 'За ник, который запомнился с первого раза и стал отдельным приколом.',
}));
let state;
let chosen = [];
let finalChoices = {};
let busy = false;
let messageTimer;
let dashboardRequest = 0;

function readStorage(key) {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function flash(message) {
  const box = byId('feedback');
  clearTimeout(messageTimer);
  box.hidden = false;
  box.textContent = message;
  messageTimer = setTimeout(() => { box.hidden = true; }, 5400);
}

async function api(path, payload) {
  if (demo) return window.westIndiaDemo(path, payload);
  if (!apiOrigin) throw new Error('Сервер голосования ещё не подключён.');
  const headers = {};
  const token = readStorage(authKey);
  if (token) headers.Authorization = 'Bearer ' + token;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(apiOrigin + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    credentials: 'omit',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Не удалось связаться с сервером голосования.');
  // The deployed voting server may still return the old label for this ID.
  for (const nominations of [result.pool, result.nominations, result.final?.nominations]) {
    const nomination = nominations?.find(({ id }) => id === 'chorh');
    if (nomination) nomination.name = 'Фрик года';
  }
  return result;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function startLogin() {
  if (!apiOrigin) throw new Error('Сервер голосования ещё не подключён.');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const view = ['#admin', '#admin-final', '#final'].includes(location.hash) ? location.hash : '#nominations';
  sessionStorage.setItem(flowKey, JSON.stringify({ verifier, view }));
  location.assign(apiOrigin + '/auth/github?challenge=' + encodeURIComponent(challenge));
}

async function restoreLogin() {
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get('auth');
  if (!code && !params.has('login')) return;
  const flow = JSON.parse(readStorage(flowKey) || 'null');
  history.replaceState(null, '', location.pathname + location.search + (['#admin', '#admin-final', '#final'].includes(flow?.view) ? flow.view : '#nominations'));
  sessionStorage.removeItem(flowKey);
  if (!code || !flow?.verifier) {
    throw new Error(params.get('login') === 'unavailable' ? 'Вход через GitHub ещё не подключён.' : 'Вход не завершён. Попробуй ещё раз.');
  }
  const { token } = await api('/api/session', { code, verifier: flow.verifier });
  sessionStorage.setItem(authKey, token);
}

const login = '<button type="button" class="button secondary" data-action="login">Войти через GitHub</button>';
const votingLogin = '<div class="voting-login" data-voting-login hidden><p role="status">Чтобы проголосовать, войди через GitHub.</p>' + login + '</div>';

function showVotingLogin(form) {
  const notice = form.querySelector('[data-voting-login]');
  notice.hidden = false;
  notice.querySelector('button').focus();
}

function nominationDescription(id, tag = 'p') {
  const description = nominationDescriptions.get(id);
  return description ? '<' + tag + ' class="nomination-description">' + escapeText(description) + '</' + tag + '>' : '';
}

function nominationCopy({ id, name }) {
  return '<span class="nomination-copy"><strong>' + escapeText(name) + '</strong>' + nominationDescription(id, 'small') + '</span>';
}

function drawAccount() {
  if (!votingAvailable) return;
  const suggest = '<button type="button" class="button secondary" data-action="suggest">Предложить</button>';
  byId('account').innerHTML = suggest + (demo
    ? '<span class="phase">Демо</span><a class="button secondary" href="#admin">Демо-админка</a>'
    : state?.user
      ? (state.user.admin ? '<a class="button secondary" href="#admin">Админка</a>' : '') + '<button type="button" class="button secondary" data-action="logout">Выйти</button>'
      : login);
}

function drawBallot() {
  const form = byId('selection');
  const phase = byId('phase');
  if (!state) return;
  const open = state.phase === 'open';
  phase.textContent = { draft: 'Скоро начнётся', open: 'Голосование открыто', review: 'Идёт подсчёт', complete: 'Голосование завершено' }[state.phase];
  const options = state.pool.map((item) => open
    ? '<label class="option"><input type="checkbox" name="nomination" value="' + escapeText(item.id) + '"' + (chosen.includes(item.id) ? ' checked' : '') + '>' + nominationCopy(item) + '</label>'
    : '<div class="option">' + nominationCopy(item) + '</div>').join('');
  const heading = '<fieldset class="selection-options" aria-label="Дополнительные номинации">' + options + '</fieldset>';
  const notes = '<p class="muted">Организатор увидит имя твоего профиля GitHub и выбранные номинации.</p>'
    + '<p class="muted">При равном числе голосов за последнее проходное место сайт проведёт жеребьёвку.</p>';
  const demoNotice = '<p class="muted">Демо-голоса сохраняются в этом браузере.</p>';
  const voterNotes = state.user ? (demo ? demoNotice : notes) : votingLogin;
  form.innerHTML = heading + (open
    ? '<div class="selection-footer"><div>' + voterNotes + '<p id="selection-count" aria-live="polite"></p></div>'
      + '<button class="button primary" id="submit-vote" type="submit">Отправить голос</button></div>'
    : '');
  if (open) drawCount();
}

function drawCount() {
  const count = byId('selection-count');
  if (!count) return;
  count.textContent = 'Выбрано ' + chosen.length + ' из ' + state.limit;
  const button = byId('submit-vote');
  const unchanged = chosen.length === state.choices.length && state.choices.every((id) => chosen.includes(id));
  button.textContent = state.choices.length ? 'Обновить голос' : 'Отправить голос';
  button.disabled = busy || (!!state.user && (!chosen.length || unchanged));
}

function route() {
  const hash = location.hash;
  const admin = votingAvailable && (hash === '#admin' || hash === '#admin-final');
  const publicFinal = hash === '#final' || (!hash && ['open', 'closed'].includes(state?.final.phase));
  const maintenance = !admin && !!state?.maintenance;
  byId('admin-view').hidden = !admin;
  byId('maintenance-view').hidden = !maintenance;
  byId('public-view').hidden = admin || maintenance || publicFinal;
  byId('final-view').hidden = admin || maintenance || !publicFinal;
  setCurrent('selection-link', !admin && !publicFinal && !maintenance);
  setCurrent('final-link', !admin && publicFinal && !maintenance);
  setCurrent('admin-selection-link', hash === '#admin');
  setCurrent('admin-final-link', hash === '#admin-final');
  drawAccount();
  if (admin) void drawAdmin();
  else if (!maintenance && publicFinal) drawFinal();
  else if (!maintenance) drawBallot();
}

function setCurrent(id, current) {
  const link = byId(id);
  if (current) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
}

async function refresh() {
  state = await api('/api/state');
  if (!demo && !state.user && readStorage(authKey)) sessionStorage.removeItem(authKey);
  chosen = [...state.choices];
  finalChoices = structuredClone(state.final.choices);
  route();
}

function panelMarkup(data, expanded) {
  const byName = new Map(data.nominations.map(({ id, name }) => [id, name]));
  const rounds = data.phase === 'draft'
    ? '<button class="button primary" type="button" data-action="start-selection">Открыть отбор</button>'
    : ['open', 'review'].includes(data.phase)
      ? '<button class="button primary" type="button" data-action="close-selection">Завершить отбор</button>'
      : data.final.phase === 'draft'
        ? '<button class="button primary" type="button" data-action="maintenance">' + (data.maintenance ? 'Показать страницу отбора' : 'Включить «Сайт обновляется»') + '</button>'
        : '<a class="button primary" href="#admin-final">К финалу</a>';
  const toolbar = '<div class="admin-toolbar">' + rounds + '<button class="button secondary" type="button" data-action="refresh">Обновить результаты</button></div>'
    + '<p class="admin-note">Участников с голосом: ' + data.participants + '. Нажми на номинацию, чтобы увидеть участников и их выбор.</p>';
  const results = [...data.nominations].sort((a, b) => b.count - a.count).map(({ id, name, count, voters }) => {
    const people = voters.map((voter) => '<li><strong>' + escapeText(voter.label) + '</strong><span>'
      + escapeText(voter.choices.map((choice) => byName.get(choice)).join(', ')) + '</span></li>').join('');
    return '<details class="result" data-id="' + escapeText(id) + '"' + (expanded.has(id) ? ' open' : '') + '><summary>'
      + '<span class="result-title">' + escapeText(name) + '</span>' + (data.finalists.includes(id) ? '<span class="finalist">В финале</span>' : '')
      + '<strong class="votes" aria-label="Голосов: ' + count + '">' + count + '</strong></summary>'
      + (people ? '<ul class="voters">' + people + '</ul>' : '<p class="empty">Голосов пока нет.</p>') + '</details>';
  }).join('');
  return suggestionInbox(data) + toolbar + '<div class="results">' + results + '</div>';
}

async function drawAdmin() {
  const content = byId('admin-content');
  const current = ++dashboardRequest;
  const finalTab = location.hash === '#admin-final';
  byId('admin-subtitle').textContent = finalTab ? 'Кандидаты и финальное голосование' : 'Голосование за номинации';
  if (!state?.user?.admin) {
    content.innerHTML = '<div class="admin-toolbar"><p class="muted">Войди с аккаунта GitHub организатора.</p>' + (state?.user ? '' : login) + '</div>';
    return;
  }
  const expanded = new Set([...content.querySelectorAll('details[open]')].map((item) => item.dataset.id));
  if (!content.textContent.trim()) content.textContent = 'Загружаем результаты…';
  try {
    const data = await api('/api/admin');
    if (current === dashboardRequest) content.innerHTML = finalTab ? adminFinalMarkup(data, expanded) : panelMarkup(data, expanded);
  } catch (error) {
    if (current === dashboardRequest) content.textContent = error.message;
  }
}

async function submitVote(form) {
  if (state?.phase !== 'open' || busy) return;
  if (!state.user) return showVotingLogin(form);
  if (!chosen.length) return;
  busy = true;
  drawCount();
  const fieldset = byId('selection').querySelector('fieldset');
  if (fieldset) fieldset.disabled = true;
  try {
    const { choices } = await api('/api/selection', { choices: chosen });
    state.choices = choices;
    flash(demo ? 'Голос сохранён в демо.' : 'Голос принят.');
  } catch (error) {
    flash(error.message);
  } finally {
    busy = false;
    if (fieldset) fieldset.disabled = false;
    drawCount();
  }
}

function drawFinal() {
  if (!state) return;
  const { phase, nominations } = state.final;
  const form = byId('final-ballot');
  const status = byId('final-status');
  status.textContent = phase === 'closed' ? 'Голосование завершено. Ниже места с первого по четвёртое.'
    : phase === 'open' ? 'Выбери кандидата в каждой номинации и отправь бюллетень.'
    : state.phase === 'complete' ? 'Собираем кандидатов для финала.' : 'Финал откроется после отбора номинаций.';
  if (phase === 'draft') {
    const categories = nominations.length ? nominations : state.main;
    form.innerHTML = '<div class="panel"><h2>Номинации финала</h2>'
      + (!nominations.length ? '<p class="muted">К основным номинациям добавятся шесть лидеров первого этапа.</p>' : '')
      + '<ul class="finalists">' + categories.map((item) => '<li>' + nominationCopy(item) + '</li>').join('') + '</ul></div>';
    return;
  }
  if (phase === 'closed') {
    form.innerHTML = nominations.map((item) => '<section class="panel final-category"><h2>' + escapeText(item.name) + '</h2>'
      + nominationDescription(item.id)
      + (item.result.places.length ? '<ol class="places">' + item.result.places.map(({ name, place }) =>
        '<li><strong>' + place + '-е место</strong><span>' + escapeText(name) + '</span></li>').join('') + '</ol>' : '<p class="muted">Голосов не было.</p>')
      + (item.result.draw ? '<p class="muted">При равном числе голосов места определены по жребию.</p>' : '') + '</section>').join('');
    return;
  }
  form.innerHTML = nominations.map(({ id, name, limit, candidates }) => {
    const picked = finalChoices[id] ?? [];
    const radio = limit === 2 ? 'checkbox' : 'radio';
    return '<fieldset class="panel final-category" data-id="' + escapeText(id) + '"' + (busy ? ' disabled' : '') + '>'
      + '<legend>' + escapeText(name) + '</legend>'
      + nominationDescription(id)
      + (limit === 2 ? '<p class="muted">Можно выбрать одного или двух кандидатов. Два лидера разделят первое место.</p>' : '')
      + '<div class="candidate-options">' + candidates.map((candidate, at) => '<label class="option"><input type="' + radio + '" name="candidate-'
        + escapeText(id) + '" value="' + at + '"' + (picked.includes(at) ? ' checked' : '') + '><span>' + escapeText(candidate) + '</span></label>').join('')
      + '</div></fieldset>';
  }).join('') + '<div class="panel selection-footer final-footer"><div><p id="final-count" aria-live="polite"></p>'
    + (state.user ? '<p class="muted">Организатор увидит твой профиль GitHub и выбор.</p>' : votingLogin)
    + '</div><button id="submit-final" class="button primary" type="submit">Отправить бюллетень</button></div>';
  drawFinalCount();
}

function drawFinalCount() {
  const count = byId('final-count');
  if (!count) return;
  const { choices, nominations } = state.final;
  const filled = nominations.filter(({ id }) => finalChoices[id]?.length).length;
  const recorded = Object.keys(choices).length > 0;
  const unchanged = recorded && nominations.every(({ id }) => {
    const saved = choices[id] ?? [];
    const next = finalChoices[id] ?? [];
    return saved.length === next.length && saved.every((item) => next.includes(item));
  });
  count.textContent = unchanged ? 'Бюллетень принят' : 'Заполнено ' + filled + ' из ' + nominations.length;
  const submit = byId('submit-final');
  submit.textContent = recorded && !unchanged ? 'Обновить бюллетень' : 'Отправить бюллетень';
  submit.disabled = busy || (!!state.user && (unchanged || filled !== nominations.length));
}

function changeCandidate(input) {
  if (busy || state?.final.phase !== 'open') return;
  const group = input.closest('.final-category');
  const id = group.dataset.id;
  const category = state.final.nominations.find((item) => item.id === id);
  const picks = [...group.querySelectorAll('input:checked')].map((item) => Number(item.value));
  if (picks.length > category.limit) {
    input.checked = false;
    flash('В этой номинации можно выбрать максимум двоих.');
    return;
  }
  finalChoices[id] = picks;
  drawFinalCount();
}

async function submitFinal(form) {
  const round = state?.final;
  if (busy || round?.phase !== 'open') return;
  if (!state.user) return showVotingLogin(form);
  if (round.nominations.some(({ id }) => !finalChoices[id]?.length)) return;
  busy = true;
  drawFinal();
  try {
    round.choices = (await api('/api/vote', { choices: finalChoices })).choices;
    flash(demo ? 'Демо-бюллетень сохранён.' : 'Бюллетень принят.');
  } catch (error) {
    flash(error.message);
  } finally {
    busy = false;
    drawFinal();
  }
}

function suggestionInbox(data) {
  const { suggestions } = data;
  const categories = [...(state?.main ?? []), ...data.nominations, ...data.final.nominations];
  const byName = new Map(categories.map(({ id, name }) => [id, name]));
  const items = suggestions.map(({ title, nomination, kind }) => '<li><strong>' + escapeText(title) + '</strong><span>'
    + escapeText(kind === 'nomination' ? 'Новая номинация' : 'Кандидат · ' + (byName.get(nomination) ?? 'Номинация')) + '</span></li>').join('');
  return '<section class="inbox" aria-labelledby="inbox-title"><div class="inbox-header"><h2 id="inbox-title">Предложения участников</h2>'
    + '<span class="phase" aria-label="Предложений: ' + suggestions.length + '">' + suggestions.length + '</span>'
    + '<button class="button secondary" type="button" data-action="refresh">Обновить</button></div>'
    + (items ? '<ul class="inbox-list">' + items + '</ul>' : '<p class="muted">Предложений пока нет.</p>') + '</section>';
}

function adminFinalMarkup(data, expanded) {
  const inbox = suggestionInbox(data);
  if (data.phase !== 'complete') return inbox + '<p class="muted">Кандидатов можно добавить после отбора номинаций.</p>';
  const { final } = data;
  if (final.phase === 'draft') {
    return inbox + '<form id="candidate-editor" class="candidate-editor"><p class="muted">Впиши по одному имени на строку. Список закрепится при открытии финала.</p>'
      + final.nominations.map(({ id, name, candidates }) => '<label>' + escapeText(name) + '<textarea name="'
        + escapeText(id) + '" rows="3">' + escapeText(candidates.join('\n')) + '</textarea></label>').join('')
      + '<div class="admin-toolbar"><button class="button secondary" name="save">Сохранить кандидатов</button><button class="button primary" name="open">Открыть финал</button></div></form>';
  }
  const buttons = '<div class="admin-toolbar">' + (final.phase === 'open'
    ? '<button class="button primary" type="button" data-action="close-final">Закрыть финал и показать результаты</button>' : '<a class="button primary" href="#final">Открыть результаты</a>')
    + '<button class="button secondary" type="button" data-action="refresh">Обновить подсчёт</button></div>';
  return buttons + inbox + '<p class="admin-note">Бюллетеней: ' + final.participants + '</p><div class="results">'
    + final.nominations.map(({ id, name, candidates, counts }) => '<details class="result" data-id="' + escapeText(id) + '"' + (expanded.has(id) ? ' open' : '') + '>'
      + '<summary><span class="result-title">' + escapeText(name) + '</span></summary><ul class="voters">'
      + candidates.map((candidate, index) => {
        const { count, voters } = counts[index];
        return '<li><strong>' + escapeText(candidate) + ' · ' + count + '</strong><span>' + escapeText(voters.join(', ')) + '</span></li>';
      }).join('') + '</ul></details>').join('') + '</div>';
}

async function saveCandidates(form, submitter) {
  const open = submitter?.name === 'open';
  if (open && !window.confirm('Открыть финал с этим списком кандидатов?')) return;
  const candidates = Object.fromEntries([...new FormData(form)].map(([id, value]) => [id, value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)]));
  for (const button of form.querySelectorAll('button')) button.disabled = true;
  try {
    await api('/api/admin', { action: open ? 'open-final' : 'save-candidates', candidates });
    await refresh();
    flash(open ? 'Финал открыт.' : 'Кандидаты сохранены.');
  } catch (error) {
    flash(error.message);
  } finally {
    for (const button of form.querySelectorAll('button')) button.disabled = false;
  }
}

function showSuggestion() {
  const content = byId('suggest-content');
  let firstField;
  if (!state?.user) {
    content.innerHTML = '<div class="suggest-gate"><p>Войди через GitHub, чтобы предложить кандидата или номинацию.</p>' + login + '</div>';
  }
  else {
    const options = state.phase === 'complete' ? state.final.nominations : [...state.main, ...state.pool];
    content.innerHTML = '<form id="suggest-form" class="suggest-form"><fieldset class="suggest-kind"><legend>Что предложить</legend>'
      + '<label><input type="radio" name="kind" value="candidate"' + (options.length ? ' checked' : ' disabled') + '><span>Кандидата</span></label>'
      + '<label><input type="radio" name="kind" value="nomination"' + (options.length ? '' : ' checked') + '><span>Номинацию</span></label></fieldset>'
      + '<label id="suggest-category" class="suggest-field">В какую номинацию<select name="nomination" required>'
      + '<option value="" disabled selected>Выбери номинацию</option>'
      + options.map(({ id, name }) => '<option value="' + escapeText(id) + '">' + escapeText(name) + '</option>').join('')
      + '</select></label><label class="suggest-field"><span id="suggest-title-label">Имя или ник кандидата</span>'
      + '<input name="title" maxlength="160" required></label>'
      + '<p class="suggest-message" role="status" hidden></p>'
      + '<div class="suggest-footer"><p class="muted">Предложение увидит организатор.</p>'
      + '<button class="button primary" type="submit">Отправить</button></div></form>';
    const form = byId('suggest-form');
    updateSuggestionFields(form);
    firstField = form.querySelector('[name="kind"]:checked');
  }
  byId('suggest-dialog').showModal();
  (firstField ?? content.querySelector('[data-action="login"]')).focus();
}

function updateSuggestionFields(form) {
  const candidate = form.elements.kind.value === 'candidate';
  const category = form.elements.nomination;
  category.required = candidate;
  category.disabled = !candidate;
  byId('suggest-category').hidden = !candidate;
  byId('suggest-title-label').textContent = candidate ? 'Имя или ник кандидата' : 'Название номинации';
  form.elements.title.placeholder = candidate ? 'Например, @nickname' : 'Например, Стрим года';
  form.querySelector('.suggest-message').hidden = true;
}

async function submitSuggestion(form) {
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  const entry = Object.fromEntries(new FormData(form));
  const message = form.querySelector('.suggest-message');
  entry.title = entry.title.trim();
  if (!entry.title) {
    message.textContent = 'Впиши имя кандидата или название номинации.';
    message.hidden = false;
    form.elements.title.focus();
    return;
  }
  button.disabled = true;
  button.textContent = 'Отправляем…';
  message.hidden = true;
  try {
    const result = await api('/api/suggest', entry);
    if (!form.isConnected) return;
    const content = byId('suggest-content');
    content.innerHTML = '<div class="suggest-gate"><p role="status">' + (result.alreadySent
      ? 'Такое предложение уже есть у организатора.' : 'Предложение отправлено организатору.')
      + '</p><form method="dialog"><button class="button primary">Готово</button></form></div>';
    content.querySelector('button').focus();
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Отправить';
  }
}

document.addEventListener('change', (event) => {
  const input = event.target;
  if (input.name?.startsWith('candidate-')) return changeCandidate(input);
  if (input.matches('#suggest-form [name="kind"]')) return updateSuggestionFields(input.form);
  if (input.name !== 'nomination' || !input.matches('input[type="checkbox"]') || !state) return;
  if (input.checked && chosen.length >= state.limit) {
    input.checked = false;
    flash('Можно выбрать максимум шесть номинаций.');
    return;
  }
  chosen = input.checked ? [...chosen, input.value] : chosen.filter((id) => id !== input.value);
  drawCount();
});

document.addEventListener('submit', (event) => {
  const form = event.target;
  const action = {
    selection: submitVote, 'final-ballot': submitFinal,
    'candidate-editor': saveCandidates, 'suggest-form': submitSuggestion,
  }[form.id];
  if (!action) return;
  event.preventDefault();
  void action(form, event.submitter);
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  button.disabled = true;
  try {
    if (action === 'login') await startLogin();
    if (action === 'suggest') showSuggestion();
    if (action === 'logout') {
      sessionStorage.removeItem(authKey);
      dashboardRequest++;
      byId('admin-content').replaceChildren();
      location.hash = '';
      await refresh();
    }
    if (action === 'refresh') await drawAdmin();
    if (['start-selection', 'close-selection', 'maintenance', 'close-final'].includes(action)) {
      if (action === 'close-selection' && !window.confirm('Завершить приём голосов за номинации?')) return;
      if (action === 'close-final' && !window.confirm('Закрыть финал и показать итоги?')) return;
      await api('/api/admin', { action, ...(action === 'maintenance' ? { enabled: !state.maintenance } : {}) });
      if (action === 'maintenance' && !state.maintenance) location.hash = '';
      await refresh();
    }
  } catch (error) {
    flash(error.message);
  } finally {
    button.disabled = false;
  }
});

window.addEventListener('hashchange', route);

async function start() {
  drawAccount();
  if (!votingAvailable) {
    byId('phase').textContent = 'Скоро начнётся';
    try {
      const response = await fetch('nominations.json');
      if (!response.ok) throw new Error('Список номинаций недоступен.');
      const nominations = await response.json();
      state = {
        phase: 'draft',
        pool: nominations.filter((item) => !item.main),
        final: { phase: 'draft', nominations: nominations.filter((item) => item.main) },
      };
      route();
    } catch {
      byId('selection').textContent = 'Список номинаций временно недоступен.';
    }
    return;
  }
  try {
    if (!demo) await restoreLogin();
  } catch (error) {
    flash(error.message);
  }
  try {
    await refresh();
  } catch (error) {
    byId('phase').textContent = 'Ожидание запуска';
    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = error.message;
    byId('selection').replaceChildren(message);
  }
}
void start();
