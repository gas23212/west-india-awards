import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createContext, Script } from 'node:vm';
import worker from '../worker/index.js';

const front = 'https://west-india.github.io/awards/';
const frontOrigin = new URL(front).origin;
const backend = 'https://west-india.example.workers.dev';
const github = 'https://github.com';
const clientId = '12345';

function testDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...args) => ({
        first: async () => statement.get(...args) ?? null,
        all: async () => ({ results: statement.all(...args) }),
        run: async () => ({ meta: statement.run(...args) }),
      });
      return { ...bind(), bind };
    },
  };
}

test('GitHub Pages can complete GitHub handoff and run both voting rounds', async (t) => {
  const env = {
    DB: testDatabase(), FRONTEND_URL: front, PUBLIC_ORIGIN: backend,
    GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_ADMIN_IDS: '101',
  };
  const call = (path, { data, token, cookie, origin = frontOrigin, method } = {}) => {
    const headers = { Origin: origin };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (cookie) headers.Cookie = cookie;
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    return worker.fetch(new Request(backend + path, {
      method: method ?? (data === undefined ? 'GET' : 'POST'), headers, body: JSON.stringify(data),
    }), env);
  };

  const githubChallenges = new Map();
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    if (address === 'https://api.github.com/user') {
      const match = /^Bearer github-token-(\d+)$/.exec(options.headers.Authorization);
      assert.ok(match);
      assert.equal(options.headers['User-Agent'], 'West-India-Awards');
      return Response.json({ id: Number(match[1]), login: 'player_' + match[1] });
    }
    assert.equal(address, github + '/login/oauth/access_token');
    assert.equal(options.body.get('redirect_uri'), backend + '/auth/github/callback');
    assert.equal(options.body.get('client_secret'), env.GITHUB_CLIENT_SECRET);
    const code = options.body.get('code');
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(options.body.get('code_verifier')))).toString('base64url');
    assert.equal(digest, githubChallenges.get(code));
    return Response.json({ access_token: 'github-token-' + code, scope: '', token_type: 'bearer' });
  });

  async function login(id) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
    const begin = await call('/auth/github?challenge=' + challenge);
    assert.equal(begin.status, 303);
    const cookie = begin.headers.getSetCookie()[0].split(';')[0];
    const auth = new URL(begin.headers.get('Location'));
    assert.equal(auth.origin, github);
    assert.equal(auth.pathname, '/login/oauth/authorize');
    assert.equal(auth.searchParams.get('scope'), '');
    githubChallenges.set(id, auth.searchParams.get('code_challenge'));
    const denied = await call('/auth/github/callback?state=incorrect&code=' + id, { cookie });
    assert.match(denied.headers.get('Location'), /#login=failed$/);
    const callback = await call('/auth/github/callback?state=' + auth.searchParams.get('state') + '&code=' + id, { cookie });
    assert.equal(callback.status, 303);
    const back = new URL(callback.headers.get('Location'));
    assert.equal(back.origin + back.pathname, front);
    assert.equal(back.search, '');
    const code = new URLSearchParams(back.hash.slice(1)).get('auth');
    assert.ok(code);
    const exchange = (verifier) => call('/api/session', { data: { code, verifier } });
    assert.equal((await exchange(randomBytes(32).toString('base64url'))).status, 401);
    const result = await exchange(verifier);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('Access-Control-Allow-Origin'), frontOrigin);
    const { token } = await result.json();
    assert.equal((await exchange(verifier)).status, 401);
    assert.doesNotMatch(token, /github-token/);
    return token;
  }

  const preflight = await call('/api/admin', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  assert.equal((await call('/api/state', { origin: 'https://elsewhere.example' })).status, 403);
  const admin = await login('101');
  const voter = await login('102');
  assert.equal((await call('/api/admin', { token: voter })).status, 403);
  assert.equal((await call('/api/admin', { token: 'fake' })).status, 403);

  const update = (token, action, extra = {}) => call('/api/admin', { token, data: { action, ...extra } });
  assert.equal((await update(voter, 'start-selection')).status, 403);
  assert.equal((await update(admin, 'maintenance', { enabled: true })).status, 409);
  assert.equal((await update(admin, 'start-selection')).status, 200);
  const community = await (await call('/api/state', { token: voter })).json();
  assert.equal(community.pool.length, 12);
  assert.deepEqual(community.pool.slice(-2).map(({ name }) => name), ['Событие года', 'Ник года']);
  assert.equal(community.results, undefined);
  const firstSix = community.pool.slice(0, 6).map(({ id }) => id);
  const cast = (token, choices) => call('/api/selection', { token, data: { choices } });
  assert.equal((await cast(undefined, firstSix)).status, 401);
  assert.equal((await cast(voter, [...firstSix, 'nickname'])).status, 400);
  assert.equal((await cast(voter, firstSix)).status, 200);
  const finalVote = [firstSix[0], ...community.pool.slice(7, 12).map(({ id }) => id)];
  assert.equal((await cast(voter, finalVote)).status, 200);
  assert.equal((await cast(admin, firstSix)).status, 200);

  const dashboard = await (await call('/api/admin', { token: admin })).json();
  assert.equal(dashboard.participants, 2);
  assert.equal(dashboard.nominations.find((item) => item.id === firstSix[0]).count, 2);
  assert.deepEqual(dashboard.nominations.find((item) => item.id === 'nickname').voters, [{ label: '@player_102', choices: finalVote }]);
  assert.equal((await update(admin, 'close-selection')).status, 200);
  const closed = await (await call('/api/admin', { token: admin })).json();
  assert.equal(closed.finalists.length, 6);
  assert.ok(closed.finalists.includes(firstSix[0]));
  assert.equal((await cast(voter, firstSix)).status, 409);
  assert.equal((await update(admin, 'maintenance', { enabled: true })).status, 200);
  const publicView = await (await call('/api/state')).json();
  assert.equal(publicView.maintenance, true);
  assert.equal(publicView.voters, undefined);
  assert.equal(publicView.finalists, undefined);
  assert.doesNotMatch(JSON.stringify(publicView), /player_102/);
  assert.equal((await call('/api/admin', { token: admin })).status, 200);
  assert.equal((await update(admin, 'maintenance', { enabled: false })).status, 200);
  assert.equal((await (await call('/api/state')).json()).maintenance, false);

  const suggest = await call('/api/suggest', { token: voter, data: { kind: 'candidate', nomination: 'art', title: 'Новый участник' } });
  assert.equal(suggest.status, 200);
  const adminFinal = await (await call('/api/admin', { token: admin })).json();
  assert.equal(adminFinal.final.nominations.length, 9);
  assert.equal(adminFinal.suggestions[0].title, 'Новый участник');
  assert.deepEqual(adminFinal.final.nominations.filter((item) => !item.main).map(({ id }) => id).sort(), closed.finalists.slice().sort());
  const candidates = Object.fromEntries(adminFinal.final.nominations.map(({ id }) => [id, ['Первый', 'Второй', 'Третий', 'Четвёртый', 'Пятый']]));
  assert.equal((await update(voter, 'open-final', { candidates })).status, 403);
  assert.equal((await update(admin, 'open-final', { candidates: { ...candidates, art: ['Первый'] } })).status, 409);
  assert.equal((await update(admin, 'save-candidates', { candidates })).status, 200);
  assert.equal((await update(admin, 'maintenance', { enabled: true })).status, 200);
  assert.equal((await update(admin, 'open-final', { candidates })).status, 200);
  const finalView = await (await call('/api/state', { token: voter })).json();
  assert.equal(finalView.maintenance, false);
  assert.equal(finalView.final.phase, 'open');
  assert.equal(finalView.final.nominations.length, 9);
  const ballot = Object.fromEntries(finalView.final.nominations.map(({ id }) => [id, [0]]));
  const { art, ...incomplete } = ballot;
  const castFinal = (token, choices) => call('/api/vote', { token, data: { choices } });
  assert.equal((await castFinal(voter, incomplete)).status, 400);
  assert.equal((await castFinal(voter, { ...ballot, art: [0, 1, 2] })).status, 400);
  assert.equal((await castFinal(voter, { ...ballot, art: [0, 1] })).status, 200);
  assert.equal((await castFinal(voter, { ...ballot, art: [1, 2] })).status, 200);
  const adminCounts = await (await call('/api/admin', { token: admin })).json();
  assert.equal(adminCounts.final.participants, 1);
  assert.deepEqual(adminCounts.final.nominations.find((item) => item.id === 'art').counts[1].voters, ['@player_102']);
  assert.equal((await update(admin, 'close-final')).status, 200);
  const outcome = await (await call('/api/state')).json();
  assert.equal(outcome.final.phase, 'closed');
  const artPlaces = outcome.final.nominations.find((item) => item.id === 'art').result.places;
  assert.deepEqual(artPlaces.map((item) => item.place), [1, 1]);
  assert.deepEqual(artPlaces.map((item) => item.name).sort(), ['Второй', 'Третий']);
  assert.equal(artPlaces[0].count, undefined);
  assert.doesNotMatch(JSON.stringify(outcome), /player_102/);
  assert.equal((await castFinal(voter, { ...ballot, art })).status, 409);

});

test('GitHub build keeps assets project-relative, and the offline demo supports the same workflow', async () => {
  execFileSync(process.execPath, ['scripts/build-pages.mjs'], { env: { ...process.env, AWARDS_API_ORIGIN: backend } });
  const published = readFileSync('dist/pages/index.html', 'utf8');
  assert.match(published, /src="assets\/mascot.webp"/);
  assert.match(published, /connect-src 'self' https:\/\/west-india.example.workers.dev/);
  assert.doesNotMatch(published, /(src|href)="\//);
  assert.match(readFileSync('dist/pages/config.js', 'utf8'), /west-india.example.workers.dev/);

  execFileSync(process.execPath, ['scripts/build-pages.mjs', '--demo']);
  const offline = readFileSync('dist/west-india-awards-demo.html', 'utf8');
  assert.doesNotMatch(offline, /<script[^>]+src=|rel="stylesheet"/);
  const window = { addEventListener() {} };
  const ctx = createContext({ window, document: { addEventListener() {} }, crypto, TextEncoder, localStorage: { getItem: () => null, setItem() {} } });
  new Script(offline.match(/<script>([\s\S]+)<\/script>/)[1].replace('void start();', '')).runInContext(ctx);
  const api = window.westIndiaDemo;
  const state = await api('/api/state');
  assert.equal(state.pool.length, 12);
  await api('/api/selection', { choices: state.pool.slice(0, 6).map(({ id }) => id) });
  const counts = await api('/api/admin');
  assert.equal(counts.participants, 1);
  assert.equal(counts.nominations[0].voters[0].choices.length, 6);
  const render = new Script('panelMarkup(dashboard, new Set(["phrase"]))');
  ctx.dashboard = counts;
  assert.match(render.runInContext(ctx), /data-id="phrase" open[\s\S]*Демо-участник/);
  await api('/api/admin', { action: 'close-selection' });
  await api('/api/admin', { action: 'maintenance', enabled: true });
  assert.equal((await api('/api/state')).maintenance, true);
  const setup = await api('/api/admin');
  const candidates = Object.fromEntries(setup.final.nominations.map(({ id, candidates }) => [id, candidates]));
  await api('/api/admin', { action: 'open-final', candidates });
  const final = await api('/api/state');
  assert.equal(final.maintenance, false);
  assert.equal(final.final.nominations.length, 9);
  const picks = Object.fromEntries(final.final.nominations.map(({ id }) => [id, id === 'art' ? [0, 1] : [0]]));
  await api('/api/vote', { choices: picks });
  await api('/api/admin', { action: 'close-final' });
  assert.equal((await api('/api/state')).final.phase, 'closed');

});

test('final results award four places and keep the two shared winners in the art category', async () => {
  const { finalPlaces } = await import('../worker/catalog.js');
  const candidates = ['A', 'B', 'C', 'D', 'E', 'F'];
  const totals = new Map([[0, 10], [1, 8], [2, 6], [3, 5], [4, 3], [5, 2]]);
  const ordinary = await finalPlaces({ id: 'plain', candidates, limit: 1 }, totals, 'seed');
  assert.deepEqual(ordinary.places.map(({ place }) => place), [1, 2, 3, 4]);
  const art = await finalPlaces({ id: 'art', candidates, limit: 2 }, totals, 'seed');
  assert.deepEqual(art.places.map(({ place }) => place), [1, 1, 2, 3, 4]);
  const ties = new Map([[0, 10], [1, 8], [2, 6], [3, 5], [4, 3], [5, 3]]);
  const first = await finalPlaces({ id: 'art', candidates, limit: 2 }, ties, 'seed');
  const second = await finalPlaces({ id: 'art', candidates, limit: 2 }, ties, 'seed');
  assert.equal(first.draw, true);
  assert.deepEqual(first, second);
});
