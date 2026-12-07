import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

function httpsUrl(value, name) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(name + ' должен быть HTTPS-адресом.');
  }
  return url;
}

export function githubPagesUrl(repo) {
  const pair = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(repo ?? '');
  if (!pair) throw new Error('Укажи AWARDS_SITE_URL или запусти workflow из репозитория GitHub.');
  const [, owner, name] = pair;
  return 'https://' + owner.toLowerCase() + '.github.io/' + (name.toLowerCase() === owner.toLowerCase() + '.github.io' ? '' : name + '/');
}

async function databaseId(env, name, request) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!/^[0-9a-f]{32}$/i.test(account ?? '')) throw new Error('Укажи CLOUDFLARE_ACCOUNT_ID.');
  if (!token) throw new Error('Укажи CLOUDFLARE_API_TOKEN в Actions secrets.');
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/d1/database';
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  async function cloudflare(url, method, body) {
    const response = await request(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) throw new Error('Cloudflare D1 вернул ошибку ' + response.status + '. Проверь доступ токена к D1.');
    return payload.result;
  }
  const databases = await cloudflare(endpoint + '?name=' + encodeURIComponent(name), 'GET');
  const existing = databases.find((item) => item.name === name);
  const database = existing ?? await cloudflare(endpoint, 'POST', JSON.stringify({ name }));
  if (typeof database?.uuid !== 'string' || !database.uuid) throw new Error('Cloudflare не вернул идентификатор базы D1.');
  return database.uuid;
}

export async function prepareWorker(template, env, request = fetch) {
  const frontend = httpsUrl(env.AWARDS_SITE_URL || githubPagesUrl(env.GITHUB_REPOSITORY), 'AWARDS_SITE_URL');
  if (!frontend.pathname.endsWith('/')) frontend.pathname += '/';
  const api = httpsUrl(env.AWARDS_API_ORIGIN, 'AWARDS_API_ORIGIN');
  if (api.pathname !== '/') throw new Error('AWARDS_API_ORIGIN должен быть адресом Worker без пути.');
  if (!env.AWARDS_OAUTH_CLIENT_ID?.trim()) throw new Error('Укажи Client ID OAuth App в AWARDS_OAUTH_CLIENT_ID.');
  if (!/^\d+(\s*,\s*\d+)*$/.test(env.AWARDS_ADMIN_IDS ?? '')) throw new Error('Укажи числовой GitHub ID организатора.');
  const config = structuredClone(template);
  config.vars = {
    FRONTEND_URL: frontend.href,
    PUBLIC_ORIGIN: api.origin,
    GITHUB_CLIENT_ID: env.AWARDS_OAUTH_CLIENT_ID,
    GITHUB_ADMIN_IDS: env.AWARDS_ADMIN_IDS,
  };
  const d1 = config.d1_databases[0];
  d1.database_id = await databaseId(env, d1.database_name, request);
  return config;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const template = JSON.parse(await readFile(new URL('wrangler.example.jsonc', root), 'utf8'));
  const config = await prepareWorker(template, process.env);
  await writeFile(new URL('wrangler.jsonc', root), JSON.stringify(config, null, 2) + '\n');
}
