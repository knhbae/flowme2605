#!/usr/bin/env node
// Morning summary push: make the VAPID key pair and the cron token and put them straight into Supabase Vault, so no
// person sees the private key or the token. Values go only to psql's stdin: never argv, a file, or this terminal.
// Prints only VAPID_PUBLIC_KEY=<value> (for the app server env FLOWME_ALPHA_PUSH_PUBLIC_KEY) and OK.
//
//   node scripts/alpha/push-secrets-to-vault.mjs --dry-run   everything inside one transaction, then rollback
//   node scripts/alpha/push-secrets-to-vault.mjs             create the four secrets (refuses if any exists)
//   node scripts/alpha/push-secrets-to-vault.mjs --rotate    replace existing ones (vault.update_secret), create missing
//
// Connection: psql reads the PG* variables of this shell (PGHOST, PGUSER, PGDATABASE, PGPASSFILE, ...); this script
// never reads them. Needs migration 20261123120000 for the Edge Function to read the values; the script itself does not.
// Rotating the VAPID pair makes every saved browser subscription stale: people turn the switch on again.
import { spawn } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const PSQL = 'D:/flowme-tools/pgsql-17.11/pgsql/bin/psql.exe';
export const VAPID_SUBJECT = 'https://alpha.wikiplans.com';
export const SECRET_NAMES = { public: 'flowme_push_vapid_public', private: 'flowme_push_vapid_private', subject: 'flowme_push_vapid_subject', token: 'flowme_morning_push_cron_token' };
const SAFE = /^[A-Za-z0-9_-]{20,200}$/;

export async function makeSecrets() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
  if (raw.length !== 65 || !jwk.d) throw new Error('unexpected key shape');
  return { public: Buffer.from(raw).toString('base64url'), private: jwk.d, subject: VAPID_SUBJECT, token: randomBytes(32).toString('base64url') };
}

/** The whole psql input: one transaction, refusing existing secrets unless rotate, ending in commit or rollback. */
export function buildSql(values, { rotate = false, dryRun = false } = {}) {
  for (const key of ['public', 'private', 'token']) if (!SAFE.test(values[key])) throw new Error('unexpected ' + key + ' shape');
  if (values.subject !== VAPID_SUBJECT) throw new Error('unexpected subject');
  const rows = Object.entries(SECRET_NAMES).map(([key, name]) => `('${name}', '${values[key]}')`).join(',\n    ');
  return `\\set ON_ERROR_STOP 1
\\set VERBOSITY terse
\\set QUIET 1
begin;
do $vault$
declare
  rotate boolean := ${rotate ? 'true' : 'false'};
  item record;
  found uuid;
  stored int;
begin
  for item in select * from (values
    ${rows}
  ) v(name, secret) loop
    select s.id into found from vault.secrets s where s.name = item.name;
    if found is not null and not rotate then
      raise exception 'secret % already exists; rerun with --rotate to replace it', item.name;
    elsif found is not null then
      perform vault.update_secret(found, item.secret);
    else
      perform vault.create_secret(item.secret, item.name, 'FlowMe morning push (scripts/alpha/push-secrets-to-vault.mjs)');
    end if;
  end loop;
  select count(*) into stored from vault.decrypted_secrets s
   where s.name in ('${Object.values(SECRET_NAMES).join("', '")}') and coalesce(s.decrypted_secret, '') <> '';
  if stored <> ${Object.keys(SECRET_NAMES).length} then raise exception 'expected % readable secrets, found %', ${Object.keys(SECRET_NAMES).length}, stored; end if;
end
$vault$;
${dryRun ? 'rollback' : 'commit'};
`;
}

/** psql messages with every secret value blanked and the statement echo lines dropped. */
export function redact(text, values) {
  let out = text;
  for (const v of Object.values(values)) if (v && v.length >= 20) out = out.split(v).join('<redacted>');
  return out.split(/\r?\n/).filter(line => !/^\s*(LINE \d+:|\^)/.test(line)).join('\n').trim();
}

async function main(argv) {
  const known = new Set(['--rotate', '--dry-run']);
  const unknown = argv.filter(a => !known.has(a));
  if (unknown.length) { process.stderr.write('unknown option: ' + unknown.join(' ') + '\n'); return 2; }
  const rotate = argv.includes('--rotate'), dryRun = argv.includes('--dry-run');
  const values = await makeSecrets();
  const sql = buildSql(values, { rotate, dryRun });
  const child = spawn(PSQL, ['-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stdout.resume(); // nothing in it is printed
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const code = await new Promise(resolve => {
    child.on('error', () => resolve(-1));
    child.on('close', resolve);
    child.stdin.on('error', () => {});
    child.stdin.end(sql);
  });
  if (code !== 0) {
    process.stderr.write('FAILED (psql exit ' + code + '); nothing was stored.\n');
    const message = redact(stderr, values);
    if (message) process.stderr.write(message + '\n');
    return 1;
  }
  if (dryRun) { process.stdout.write('OK dry-run: all four secrets written and read back, then rolled back. Nothing stored.\n'); return 0; }
  process.stdout.write('VAPID_PUBLIC_KEY=' + values.public + '\n');
  process.stdout.write('OK' + (rotate ? ' (rotated)' : '') + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, () => { process.stderr.write('FAILED; nothing was stored.\n'); process.exitCode = 1; });
}
