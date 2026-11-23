import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPushConfig, PUSH_ENV } from '../../../../supabase/functions/_shared/morning/config.ts';

const ENV_ALL = { [PUSH_ENV.publicKey]: 'env-pub', [PUSH_ENV.privateKey]: 'env-priv', [PUSH_ENV.subject]: 'https://env', [PUSH_ENV.cronToken]: 'env-token' };
const VAULT = [{ vapid_public: 'v-pub', vapid_private: 'v-priv', vapid_subject: 'https://alpha.wikiplans.com', cron_token: 'v-token' }];
const getter = (env: Record<string, string>) => (name: string) => env[name];

test('push config: Edge secrets win and the Vault is not read when all four are set', async () => {
  let reads = 0;
  const config = await loadPushConfig(getter(ENV_ALL), async () => { reads++; return VAULT; });
  assert.deepEqual(config, { keys: { publicKey: 'env-pub', privateKey: 'env-priv', subject: 'https://env' }, cronToken: 'env-token' });
  assert.equal(reads, 0);
});
test('push config: no Edge secrets -> one Vault read (PostgREST array or a single row)', async () => {
  let reads = 0;
  const config = await loadPushConfig(getter({}), async () => { reads++; return VAULT; });
  assert.deepEqual(config, { keys: { publicKey: 'v-pub', privateKey: 'v-priv', subject: 'https://alpha.wikiplans.com' }, cronToken: 'v-token' });
  assert.equal(reads, 1);
  assert.equal((await loadPushConfig(getter({}), async () => VAULT[0]))?.cronToken, 'v-token');
});
test('push config: a value set in the env is used, the rest come from the Vault', async () => {
  const config = await loadPushConfig(getter({ [PUSH_ENV.cronToken]: 'env-token', [PUSH_ENV.subject]: '  ' }), async () => VAULT);
  assert.equal(config?.cronToken, 'env-token');
  assert.equal(config?.keys.subject, 'https://alpha.wikiplans.com', 'a blank env value counts as unset');
  assert.equal(config?.keys.privateKey, 'v-priv');
});
test('push config: missing anywhere, an empty Vault, or a failed Vault read -> null (the function answers 500)', async () => {
  assert.equal(await loadPushConfig(getter({}), async () => [{ ...VAULT[0], vapid_private: null }]), null);
  assert.equal(await loadPushConfig(getter({}), async () => []), null);
  assert.equal(await loadPushConfig(getter({}), async () => null), null);
  assert.equal(await loadPushConfig(getter({}), async () => { throw new Error('rpc flowme_tu_push_config_v1 404'); }), null);
  const { [PUSH_ENV.privateKey]: _drop, ...rest } = ENV_ALL;
  assert.equal(await loadPushConfig(getter(rest), async () => [{ cron_token: 'x' }]), null);
});
test('morning-push: secrets come from loadPushConfig; missing -> 500 that names no value; the cron check uses the same source', () => {
  const src = readFileSync(join(process.cwd(), 'supabase/functions/morning-push/index.ts'), 'utf8');
  assert.match(src, /loadPushConfig\(name => Deno\.env\.get\(name\),/);
  assert.match(src, /rpc\('flowme_tu_push_config_v1', \{\}, service, service\)/);
  assert.match(src, /if \(!config\) return json\(\{ ok: false, reason: 'unavailable' \}, 500\);/);
  assert.match(src, /equal\(bearer, config\.cronToken\)/);
  for (const name of Object.values(PUSH_ENV)) assert.ok(!src.includes("env('" + name + "')"), name + ' is no longer read directly');
});
