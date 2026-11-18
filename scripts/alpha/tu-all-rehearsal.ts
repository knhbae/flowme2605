import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

export const migrations=[
  '20261118132420_flowme_tu_stage2','20261118135916_flowme_tu_stage3','20261118143816_flowme_tu_stage3_fix',
  '20261118142210_flowme_tu_send_stop_v1','20261118144806_flowme_tu_migration_v1','20261118144807_flowme_tu_legacy_guard_v1',
  '20261118152537_flowme_tu_backup_v1','20261119160300_flowme_tu_flows_v1','20261119164000_flowme_tu_account_erase_v1',
  '20261119164500_flowme_tu_legacy_close_v1',
];
export const output='supabase/dryrun/tu-all-rehearsal.dryrun.sql';
const read=(path:string)=>readFileSync(resolve(path),'utf8').replace(/\r\n/g,'\n');
function replaceOne(input:string,pattern:RegExp,value:string){
  const hits=[...input.matchAll(new RegExp(pattern.source,pattern.flags+'g'))];
  if(hits.length!==1)throw Error('Expected one SQL fixture anchor: '+pattern);
  return input.replace(pattern,()=>value);
}
export function migrationBody(name:string){
  const file=read('supabase/migrations/'+name+'.sql');
  return replaceOne(replaceOne(file,/^begin;\r?\n/im,''),/^commit;[ \t]*\r?\n?$/im,'');
}
function fixture(path:string){
  const raw=read('supabase/dryrun/'+path);
  return replaceOne(replaceOne(raw,/^[\s\S]*?^begin;\n(?:set local [^\n]+\n)+/m,''),/^rollback;\s*$/m,'');
}

const beforeIsolation=[
  'savepoint before_install;',
  'create temp table tu_fixture_owners(id uuid primary key);',
  'create temp table tu_fixture_signing(active boolean not null, synthetic_key bytea not null);',
  'insert into pg_temp.tu_fixture_signing values(false,extensions.gen_random_bytes(32));',
  '-- Fresh replacement relations keep both original singleton rows, their values and all their row triggers out of the rehearsal.',
  'do $isolate$',
  'begin',
  "  if to_regclass('flowme_private.tu_rehearsal_original_key') is not null or to_regclass('flowme_private.tu_rehearsal_original_social') is not null then raise exception 'rehearsal relation name in use';end if;",
  '  begin',
  '    alter table flowme_private.alpha_command_signing_keys_v1 rename to tu_rehearsal_original_key;',
  '    alter table flowme_private.alpha_social_state_v1 rename to tu_rehearsal_original_social;',
  '    create table flowme_private.alpha_command_signing_keys_v1(id boolean primary key check(id), secret_key bytea not null);',
  '    create table flowme_private.alpha_social_state_v1(id boolean primary key check(id), repository jsonb not null);',
  '    revoke all on flowme_private.alpha_command_signing_keys_v1,flowme_private.alpha_social_state_v1 from public,anon,authenticated,service_role;',
  '    insert into flowme_private.alpha_command_signing_keys_v1 select true,m.synthetic_key from pg_temp.tu_fixture_signing m;',
  '    insert into flowme_private.alpha_social_state_v1 values(true,\'{"flows":[],"versions":[]}\');',
  '    update pg_temp.tu_fixture_signing set active=true;',
  '  exception when insufficient_privilege or lock_not_available then',
  "    raise notice 'SKIP signed migration and Flow publication RPCs: singleton isolation unavailable. Unsigned checks continue.';",
  '  end;',
  'end;',
  '$isolate$;',
].join('\n');

function stage4(){
  let sql=fixture('step4-full.dryrun.sql');
  sql=replaceOne(sql,/  -- A unique insert[^\n]*\n  if exists\(select 1 from flowme_private.alpha_command_signing_keys_v1\)[^\n]+\n  insert into flowme_private.alpha_command_signing_keys_v1[^\n]+/,'  -- Only the new synthetic key reaches these fixture calls.');
  sql=replaceOne(sql,/ephemeral_key bytea:=extensions.gen_random_bytes\(32\)/,'ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing)');
  sql=replaceOne(sql,/  domain_name:=case/,"  if mode in ('commit','review','return','device') and not (select active from pg_temp.tu_fixture_signing) then\n    return pg_temp.unsigned_migration_write(request_body,raw_text);\n  end if;\n  domain_name:=case");
  sql=replaceOne(sql,/  insert into auth.users\(id\) values\(actor\);/,'  insert into auth.users(id) values(actor);\n  insert into pg_temp.tu_fixture_owners values(actor);');
  sql=replaceOne(sql,/  select t.r into strict before_task/,'  perform pg_temp.check_legacy_guard(actor);\n  select t.r into strict before_task');
  sql=replaceOne(sql,/  file_after:=pg_temp.stage4_fixture_rpc/,'  perform pg_temp.check_backup_restore(actor);\n  file_after:=pg_temp.stage4_fixture_rpc');
  return sql;
}
function stage6(){
  let sql=fixture('20261119160300_flowme_tu_flows_v1.dryrun.sql');
  sql=replaceOne(sql,/ if exists\(select 1 from flowme_private.alpha_command_signing_keys_v1\)[^\n]+\n insert into flowme_private.alpha_command_signing_keys_v1[^\n]+/,' -- The stage 4 and stage 6 signing fixtures share the synthetic key.');
  sql=replaceOne(sql,/ephemeral_key bytea:=extensions.gen_random_bytes\(32\)/,'ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing)');
  sql=replaceOne(sql,/ insert into auth.users\(id\) values\(owner_a\),\(owner_b\);/,' insert into auth.users(id) values(owner_a),(owner_b);\n insert into pg_temp.tu_fixture_owners values(owner_a),(owner_b);');
  sql=replaceOne(sql,/ h:=jsonb_build_object\('id',f,/," if not (select active from pg_temp.tu_fixture_signing) then\n  perform pg_temp.check_unsigned_editions(owner_a);\n  return;\n end if;\n h:=jsonb_build_object('id',f,");
  sql=replaceOne(sql,/ -- End current-edition check\./,' -- End current-edition check.\n perform pg_temp.check_backup_restore(owner_a);');
  return sql;
}

export function rehearsal(){
  const spec=read('docs/specs/2026-11-18-writing-task-unit/tasks.md');
  const fingerprint=spec.match(/begin read only;\n(select md5\(string_agg\(line,[\s\S]*?\n\) s;)\nrollback;/)?.[1];
  if(!fingerprint)throw Error('Baseline fingerprint query missing from tasks.md');
  return [
    'BEGIN;', "set local lock_timeout='2s';","set local statement_timeout='30s';",
    '-- Generated by scripts/alpha/tu-all-rehearsal.ts. Run this file as one transaction against the stage-1-only baseline.',
    'create temp view tu_rehearsal_fingerprint as',fingerprint,
    'create temp table tu_rehearsal_before as select f.*, (select count(*) from public.flowme_alpha_accounts) as accounts,',
    "  'flowme_private.alpha_command_signing_keys_v1'::regclass::oid as key_oid, 'flowme_private.alpha_social_state_v1'::regclass::oid as social_oid",
    '  from pg_temp.tu_rehearsal_fingerprint f;',
    '-- Sequence advancement survives rollback to the savepoint. A client that continues after an SQL error cannot report success.',
    'create temp sequence tu_rehearsal_complete;',
    beforeIsolation,
    ...migrations.map(name=>'-- Install '+name+'\n'+migrationBody(name)+'\n-- End '+name),
    read('supabase/operator/tu-backup-restore.sql'),
    read('supabase/dryrun/tu-rehearsal-fixtures.sql.inc'),
    stage4(),stage6(),
    'set constraints all immediate;',
    "do $done$ begin perform nextval('pg_temp.tu_rehearsal_complete'::regclass);end; $done$;",
    'rollback to savepoint before_install;',
    'do $verify$',
    'declare original record; final_state record;',
    'begin',
    "  if (select is_called from pg_temp.tu_rehearsal_complete) is not true then raise exception 'a fixture or installation failed';end if;",
    '  select * into strict original from pg_temp.tu_rehearsal_before;',
    '  select * into strict final_state from pg_temp.tu_rehearsal_fingerprint;',
    '  if final_state.fingerprint is distinct from original.fingerprint or final_state.objects is distinct from original.objects',
    "    or (select count(*) from public.flowme_alpha_accounts) is distinct from original.accounts then raise exception 'baseline fingerprint or legacy account count changed';end if;",
    "  if 'flowme_private.alpha_command_signing_keys_v1'::regclass::oid is distinct from original.key_oid or",
    "    'flowme_private.alpha_social_state_v1'::regclass::oid is distinct from original.social_oid then raise exception 'singleton identity changed';end if;",
    "  raise notice 'Verified baseline object count %, fingerprint %, legacy account count %',original.objects,original.fingerprint,original.accounts;",
    'end;',
    '$verify$;',
    'ROLLBACK;','',
  ].join('\n');
}

if(process.argv[1]&&resolve(process.argv[1])===__filename)writeFileSync(resolve(output),rehearsal());
