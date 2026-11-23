import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error plain .mjs script without types
import {buildSql, redact, makeSecrets, SECRET_NAMES, VAPID_SUBJECT} from './push-secrets-to-vault.mjs';

const n='20261123120000_flowme_tu_push_config_v1';
const read=(p:string)=>readFileSync(resolve('supabase',p),'utf8').replaceAll('\r','');
const up=read('migrations/'+n+'.sql'),down=read('rollback/'+n+'.sql');
const push=read('migrations/20261123090000_flowme_tu_morning_push_v1.sql');

test('config reader: security definer, empty search_path, the four Vault names, service_role only on both',()=>{
  assert.match(up,/create function flowme_private\.tu_push_config_v1\(\)\s*returns table \(vapid_public text, vapid_private text, vapid_subject text, cron_token text\)\s*language sql stable security definer set search_path = ''/);
  for(const name of Object.values(SECRET_NAMES) as string[])assert.match(up,new RegExp("vault\\.decrypted_secrets s where s\\.name = '"+name+"'"),name);
  assert.ok(push.includes("name = 'flowme_morning_push_cron_token'"),'the cron job reads the same token name');
  for(const fn of ['flowme_private.tu_push_config_v1()','public.flowme_tu_push_config_v1()']){
    assert.ok(up.includes('revoke all on function '+fn+' from public, anon, authenticated, service_role;'),fn);
    assert.ok(up.includes('grant execute on function '+fn+' to service_role;'),fn);
  }
  assert.doesNotMatch(up,/to (anon|authenticated|public)\s*;/);
  assert.match(up,/create function public\.flowme_tu_push_config_v1\(\)[\s\S]*?security invoker set search_path = ''/);
  assert.doesNotMatch(up,/vault\.create_secret|vault\.update_secret/,'the migration stores no value');
  for(const sql of [up,down])assert.match(sql,/commit;\s*\n\s*notify pgrst, 'reload schema';\s*$/);
  assert.match(down,/drop function if exists public\.flowme_tu_push_config_v1\(\);\s*drop function if exists flowme_private\.tu_push_config_v1\(\);/);
});

test('service_role has USAGE on flowme_private, so its invoker wrappers reach their private functions (11/23 403)',()=>{
  const u='20261123130000_flowme_tu_service_role_usage_v1';
  const grant=read('migrations/'+u+'.sql'),revoke=read('rollback/'+u+'.sql');
  assert.match(grant,/^grant usage on schema flowme_private to service_role;$/m);
  assert.match(grant,/ALREADY APPLIED/);
  assert.match(revoke,/^revoke usage on schema flowme_private from service_role;$/m);
  for(const sql of [grant,revoke])assert.match(sql,/notify pgrst, 'reload schema';\s*$/);
  // Nothing wider than USAGE, and nobody else.
  assert.doesNotMatch(grant,/grant (all|create)|to (anon|authenticated|public)\b/);
  // Every service_role wrapper is an invoker over flowme_private, which is why the grant is needed.
  for(const fn of ['flowme_tu_push_config_v1()'])assert.ok(up.includes('grant execute on function public.'+fn+' to service_role;'),fn);
  assert.ok(push.includes('grant execute on function public.flowme_tu_morning_claim_v1(date), public.flowme_tu_push_drop_v1(jsonb) to service_role;'));
});

test('vault script: fresh values each run, one transaction, refuses existing secrets unless --rotate, dry-run rolls back',async()=>{
  const a=await makeSecrets(),b=await makeSecrets();
  assert.notEqual(a.private,b.private);assert.notEqual(a.token,b.token);
  assert.equal(Buffer.from(a.public,'base64url').length,65);assert.equal(Buffer.from(a.private,'base64url').length,32);assert.equal(Buffer.from(a.token,'base64url').length,32);
  assert.equal(a.subject,VAPID_SUBJECT);assert.equal(VAPID_SUBJECT,'https://alpha.wikiplans.com');
  const create=buildSql(a),rotate=buildSql(a,{rotate:true}),dry=buildSql(a,{dryRun:true});
  assert.match(create,/^\\set ON_ERROR_STOP 1\n\\set VERBOSITY terse\n/);
  assert.equal(create.split('begin;').length-1,1);assert.match(create,/\ncommit;\n$/);assert.match(dry,/\nrollback;\n$/);assert.doesNotMatch(dry,/\ncommit;/);
  assert.match(create,/rotate boolean := false/);assert.match(rotate,/rotate boolean := true/);
  assert.match(create,/raise exception 'secret % already exists; rerun with --rotate/);
  assert.match(create,/perform vault\.update_secret\(found, item\.secret\)/);assert.match(create,/perform vault\.create_secret\(item\.secret, item\.name,/);
  for(const [key,name] of Object.entries(SECRET_NAMES) as [string,string][])assert.ok(create.includes(`('${name}', '${(a as Record<string,string>)[key]}')`),name);
  assert.match(create,/if stored <> 4 then raise exception/);
  assert.throws(()=>buildSql({...a,token:"x'; drop table y; --"}),/unexpected token/);
  assert.throws(()=>buildSql({...a,subject:'https://evil.example'}),/unexpected subject/);
});

test('vault script: values never reach argv or stdout; psql errors are printed redacted',()=>{
  const src=readFileSync(resolve('scripts/alpha/push-secrets-to-vault.mjs'),'utf8');
  assert.match(src,/spawn\(PSQL, \['-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-f', '-'\]/);
  assert.match(src,/child\.stdin\.end\(sql\)/);
  assert.doesNotMatch(src,/writeFile|appendFile|console\.log/);
  const out=[...src.matchAll(/process\.stdout\.write\(([^;]*)\);/g)].map(m=>m[1]);
  assert.deepEqual(out.filter(o=>/values\./.test(o)),["'VAPID_PUBLIC_KEY=' + values.public + '\\n'"],'only the public key is printed');
  const values={public:'P'.repeat(87),private:'Q'.repeat(43),subject:VAPID_SUBJECT,token:'T'.repeat(43)};
  const msg=redact(`psql:<stdin>:9: ERROR:  bad ${values.private} and ${values.token}\nLINE 3: ('flowme_push_vapid_private', '${values.private}')\n        ^`,values);
  assert.ok(!msg.includes(values.private)&&!msg.includes(values.token));assert.match(msg,/ERROR: {2}bad <redacted> and <redacted>/);assert.doesNotMatch(msg,/LINE 3|\^/);
});
