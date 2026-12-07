import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { githubPagesUrl, prepareWorker } from '../scripts/prepare-worker.mjs';

const template = JSON.parse(await readFile(new URL('../wrangler.example.jsonc', import.meta.url), 'utf8'));
const env = {
  GITHUB_REPOSITORY: 'owner/west-india-awards',
  AWARDS_API_ORIGIN: 'https://west-india-awards.example.workers.dev',
  AWARDS_OAUTH_CLIENT_ID: 'test-login-id',
  AWARDS_ADMIN_IDS: '12345',
  CLOUDFLARE_ACCOUNT_ID: 'f'.repeat(32),
  CLOUDFLARE_API_TOKEN: 'test-cloudflare-token',
};

test('deployment automation reuses the named D1 database and keeps the token out of configuration', async () => {
  const calls = [];
  const config = await prepareWorker(template, env, async (url, opts) => {
    calls.push(opts.method);
    assert.equal(new URL(url).searchParams.get('name'), 'west-india-awards');
    assert.equal(opts.headers.Authorization, 'Bearer ' + env.CLOUDFLARE_API_TOKEN);
    return Response.json({ success: true, result: [{ name: 'west-india-awards', uuid: 'existing-id' }] });
  });
  assert.deepEqual(calls, ['GET']);
  assert.equal(config.d1_databases[0].database_id, 'existing-id');
  assert.equal(config.vars.FRONTEND_URL, 'https://owner.github.io/west-india-awards/');
  assert.equal(config.vars.GITHUB_CLIENT_ID, env.AWARDS_OAUTH_CLIENT_ID);
  assert.equal(config.vars.GITHUB_ADMIN_IDS, '12345');
  assert.doesNotMatch(JSON.stringify(config), /test-cloudflare-token/);
});

test('deployment automation provisions D1 for a new repository and supports a custom Pages URL', async () => {
  const calls = [];
  const config = await prepareWorker(template, { ...env, AWARDS_SITE_URL: 'https://awards.example.net/premia' }, async (url, opts) => {
    calls.push(opts.method);
    if (opts.method === 'GET') return Response.json({ success: true, result: [] });
    assert.equal(JSON.parse(opts.body).name, 'west-india-awards');
    return Response.json({ success: true, result: { uuid: 'new-id' } });
  });
  assert.deepEqual(calls, ['GET', 'POST']);
  assert.equal(config.d1_databases[0].database_id, 'new-id');
  assert.equal(config.vars.FRONTEND_URL, 'https://awards.example.net/premia/');
  assert.equal(githubPagesUrl('Owner/owner.github.io'), 'https://owner.github.io/');
});
