import { beginLogin, exchangeLogin, finishLogin, frontendUrl, getUser } from './auth.js';
import { defaultPool, main, nominations, prepareSuggestion, selectionPool } from './catalog.js';
import { error, json } from './response.js';
import { castSelectionBallot, manageSelection, selectionState } from './selection.js';
import { castFinalBallot, finalCategories, finalDashboard, finalState, manageFinal } from './final.js';

async function settings(db) {
  const row = await db.prepare('SELECT phase, extras, candidates, final_seed, selection_phase, selection_pool, maintenance FROM settings WHERE id = 1').first();
  const poolIds = JSON.parse(row.selection_pool);
  return {
    selectionPhase: row.selection_phase,
    extras: JSON.parse(row.extras),
    finalPhase: row.phase,
    finalSeed: row.final_seed,
    candidates: JSON.parse(row.candidates),
    poolIds,
    pool: selectionPool(poolIds.length ? poolIds : defaultPool, nominations),
    maintenance: row.maintenance === 1,
  };
}

async function dashboard(db, config) {
  const { results } = await db.prepare('SELECT voter_label, choices FROM selection_ballots ORDER BY voter_label, voter').all();
  const peopleByNomination = new Map(config.pool.map(({ id }) => [id, []]));
  for (const ballot of results) {
    const choices = JSON.parse(ballot.choices).filter((id) => peopleByNomination.has(id));
    const voter = { label: ballot.voter_label || 'Участник GitHub', choices };
    for (const id of choices) peopleByNomination.get(id).push(voter);
  }
  const { results: suggestions } = await db.prepare('SELECT id, kind, nomination, title FROM suggestions ORDER BY id DESC').all();
  return {
    phase: config.selectionPhase,
    final: await finalDashboard(db, config),
    suggestions,
    maintenance: config.maintenance,
    participants: results.length,
    finalists: config.selectionPhase === 'complete' ? config.extras : [],
    nominations: config.pool.map(({ id, name }) => {
      const voters = peopleByNomination.get(id);
      return { id, name, count: voters.length, voters };
    }),
  };
}

async function suggest(db, config, user, body) {
  if (!user) return error('Войди через GitHub, чтобы отправить предложение.', 401);
  const options = config.selectionPhase === 'complete' ? finalCategories(config) : [...main, ...config.pool];
  const entry = prepareSuggestion(body, options);
  if (!entry) return error('Проверь предложение и выбранную номинацию.');
  const saved = await db.prepare(`
    INSERT INTO suggestions (voter, kind, nomination, title, name_key) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(voter, kind, nomination, name_key) DO NOTHING
  `).bind(user.sub, entry.kind, entry.nomination, entry.title, entry.nameKey).run();
  return json({ alreadySent: !saved.meta.changes });
}

async function setMaintenance(db, config, enabled) {
  if (typeof enabled !== 'boolean') return error('Не удалось изменить видимость страницы.');
  if (config.selectionPhase !== 'complete') return error('Сначала заверши голосование за номинации.', 409);
  const result = await db.prepare("UPDATE settings SET maintenance = ? WHERE id = 1 AND phase = 'draft'")
    .bind(Number(enabled)).run();
  return result.meta.changes ? json({ maintenance: enabled }) : error('Страница обновления доступна между этапами.', 409);
}

function withCors(response, origin) {
  const headers = new Headers(response.headers);
  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Origin', origin);
  return new Response(response.body, { status: response.status, headers });
}

async function readJson(request, maxBytes) {
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json') || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(body + decoder.decode());
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' && pathname === '/auth/github') return beginLogin(request, env);
  if (request.method === 'GET' && pathname === '/auth/github/callback') return finishLogin(request, env);
  if (!['/api/state', '/api/selection', '/api/session', '/api/admin', '/api/vote', '/api/suggest'].includes(pathname)) return error('Страница не найдена.', 404);

  const trusted = frontendUrl(env).origin;
  const origin = request.headers.get('Origin');
  if (origin && origin !== trusted) return error('Этот адрес не подключён к голосованию.', 403);
  const respond = (response) => origin ? withCors(response, trusted) : response;
  if (request.method === 'OPTIONS') {
    if (origin !== trusted) return error('Запрос отклонён.', 403);
    return respond(new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '600',
    } }));
  }

  try {
    if (request.method === 'POST' && origin !== trusted) return respond(error('Запрос отклонён.', 403));
    const isPost = request.method === 'POST';
    let body;
    if (isPost) {
      if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json')) return respond(error('Ожидается запрос JSON.'));
      body = await readJson(request, pathname === '/api/admin' ? 768 * 1024 : 16 * 1024);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return respond(error('Некорректный запрос.'));
    }
    if (isPost && pathname === '/api/session') {
      const token = await exchangeLogin(env, body);
      return respond(token ? json({ token }) : error('Ссылка на вход истекла. Войди через GitHub заново.', 401));
    }

    const config = await settings(env.DB);
    const user = await getUser(request, env);
    if (request.method === 'GET' && pathname === '/api/state') {
      const round = await selectionState(env.DB, config, user?.sub);
      return respond(json({
        phase: round.phase, pool: round.pool, limit: round.limit, choices: round.choices,
        main: main.map(({ id, name }) => ({ id, name })),
        final: await finalState(env.DB, config, user?.sub),
        maintenance: config.maintenance, user: user ? { label: user.label, admin: user.admin } : null,
      }));
    }
    if (isPost && pathname === '/api/selection') return respond(await castSelectionBallot(env.DB, config, user, body));
    if (isPost && pathname === '/api/vote') return respond(await castFinalBallot(env.DB, config, user, body));
    if (isPost && pathname === '/api/suggest') return respond(await suggest(env.DB, config, user, body));
    if (pathname === '/api/admin') {
      if (!user?.admin) return respond(error('Доступно только организатору.', 403));
      if (request.method === 'GET') return respond(json(await dashboard(env.DB, config)));
      if (isPost && ['start-selection', 'close-selection'].includes(body.action)) {
        return respond(await manageSelection(env.DB, config, body.action));
      }
      if (isPost && ['save-candidates', 'open-final', 'close-final'].includes(body.action)) {
        return respond(await manageFinal(env.DB, config, body));
      }
      if (isPost && body.action === 'maintenance') return respond(await setMaintenance(env.DB, config, body.enabled));
    }
    return respond(error('Действие недоступно.', 405));
  } catch (failure) {
    console.error('West India Awards request failed:', failure.message);
    return respond(error('Сервис временно недоступен. Попробуй ещё раз.', 500));
  }
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (failure) {
      console.error('West India Awards configuration failed:', failure.message);
      return error('Сервер голосования ещё настраивается.', 503);
    }
  },
};
