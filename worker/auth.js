const github = 'https://github.com';
const clientFlow = '__Host-westindia-flow';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const fiveMinutes = 300;
const sessionLifetime = 8 * 60 * 60;
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0));
}

function random() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

const now = () => Math.floor(Date.now() / 1000);

function cookie(name, value, age) {
  return name + '=' + value + '; Path=/; Max-Age=' + age + '; Secure; HttpOnly; SameSite=Lax';
}

function readCookie(request, name) {
  return (request.headers.get('Cookie') ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
}

async function signingKey(secret, purpose) {
  return crypto.subtle.importKey('raw', textEncoder.encode('west-india-github:' + purpose + ':' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function sign(value, secret, purpose) {
  const serialized = base64url(textEncoder.encode(JSON.stringify(value)));
  const signature = await crypto.subtle.sign('HMAC', await signingKey(secret, purpose), textEncoder.encode(serialized));
  return serialized + '.' + base64url(signature);
}

async function verify(value, secret, purpose) {
  if (!value || !secret || value.length > 2000) return null;
  try {
    const [serialized, signature, extra] = value.split('.');
    if (extra !== undefined || !signature) return null;
    const valid = await crypto.subtle.verify('HMAC', await signingKey(secret, purpose), fromBase64url(signature), textEncoder.encode(serialized));
    if (!valid) return null;
    const decoded = JSON.parse(textDecoder.decode(fromBase64url(serialized)));
    return Number.isInteger(decoded.exp) && decoded.exp > now() ? decoded : null;
  } catch {
    return null;
  }
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

export function frontendUrl(env) {
  const url = new URL(env.FRONTEND_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw new Error('Invalid FRONTEND_URL');
  return url;
}

function returnToPages(env, values, cookies = []) {
  const page = frontendUrl(env);
  page.hash = new URLSearchParams(values).toString();
  return redirect(page.href, cookies);
}

async function digest(value) {
  return base64url(await crypto.subtle.digest('SHA-256', textEncoder.encode(value)));
}

function callbackUrl(request, env) {
  return new URL('/auth/github/callback', env.PUBLIC_ORIGIN || request.url).href;
}

export async function beginLogin(request, env) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return returnToPages(env, { login: 'unavailable' });
  const challenge = new URL(request.url).searchParams.get('challenge');
  if (!tokenFormat.test(challenge ?? '')) return returnToPages(env, { login: 'failed' });
  const flow = { state: random(), verifier: random(), pageChallenge: challenge, exp: now() + fiveMinutes };
  const url = new URL(github + '/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: callbackUrl(request, env),
    scope: '',
    state: flow.state,
    code_challenge: await digest(flow.verifier),
    code_challenge_method: 'S256',
  }).toString();
  return redirect(url.href, [cookie(clientFlow, await sign(flow, env.GITHUB_CLIENT_SECRET, 'flow'), fiveMinutes)]);
}

async function githubIdentity(token) {
  const response = await fetch('https://api.github.com/user', {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'West-India-Awards' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('GitHub profile unavailable');
  const profile = await response.json();
  if (!Number.isSafeInteger(profile.id) || profile.id <= 0 || typeof profile.login !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(profile.login)) {
    throw new Error('Invalid GitHub profile');
  }
  const id = String(profile.id);
  return { sub: 'github:' + id, id, label: '@' + profile.login, exp: now() + sessionLifetime };
}

export async function finishLogin(request, env) {
  const clearFlow = cookie(clientFlow, '', 0);
  const failed = () => returnToPages(env, { login: 'failed' }, [clearFlow]);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return failed();
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const flow = await verify(readCookie(request, clientFlow), env.GITHUB_CLIENT_SECRET, 'flow');
  if (!flow || url.searchParams.get('state') !== flow.state || !tokenFormat.test(flow.pageChallenge ?? '') || !code) return failed();

  try {
    const result = await fetch(github + '/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        code,
        redirect_uri: callbackUrl(request, env),
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code_verifier: flow.verifier,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) return failed();
    const { access_token: token } = await result.json();
    if (typeof token !== 'string' || !token) return failed();
    const identity = await githubIdentity(token);
    const session = await sign(identity, env.GITHUB_CLIENT_SECRET, 'session');
    const handoff = random();
    await env.DB.prepare('DELETE FROM login_codes WHERE expires < ?').bind(now()).run();
    await env.DB.prepare('INSERT INTO login_codes (code_hash, challenge, session, expires) VALUES (?, ?, ?, ?)')
      .bind(await digest(handoff), flow.pageChallenge, session, now() + 120).run();
    return returnToPages(env, { auth: handoff }, [clearFlow]);
  } catch {
    return failed();
  }
}

export async function exchangeLogin(env, { code, verifier }) {
  if (typeof code !== 'string' || typeof verifier !== 'string' || !tokenFormat.test(code) || !tokenFormat.test(verifier)) return null;
  const row = await env.DB.prepare('DELETE FROM login_codes WHERE code_hash = ? AND challenge = ? AND expires >= ? RETURNING session')
    .bind(await digest(code), await digest(verifier), now()).first();
  return row?.session ?? null;
}

export async function getUser(request, env) {
  const bearer = request.headers.get('Authorization') ?? '';
  if (!bearer.startsWith('Bearer ')) return null;
  const session = await verify(bearer.slice(7), env.GITHUB_CLIENT_SECRET, 'session');
  if (!session) return null;
  const admins = (env.GITHUB_ADMIN_IDS ?? '').split(/[\s,]+/).filter(Boolean);
  return { sub: session.sub, label: session.label, admin: admins.includes(session.sub) || admins.includes(session.id) };
}
