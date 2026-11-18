import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

export const migrations=[
  '20261118132420_flowme_tu_stage2','20261118135916_flowme_tu_stage3','20261118143816_flowme_tu_stage3_fix',
  '20261118142210_flowme_tu_send_stop_v1','20261118144806_flowme_tu_migration_v1','20261118144807_flowme_tu_legacy_guard_v1',
  '20261118152537_flowme_tu_backup_v1','20261119160300_flowme_tu_flows_v1','20261119164000_flowme_tu_account_erase_v1',
  '20261119164500_flowme_tu_legacy_close_v1',
];
const guardName='20261118144807_flowme_tu_legacy_guard_v1';
export const output='supabase/dryrun/tu-all-rehearsal.dryrun.sql';
const read=(path:string)=>readFileSync(resolve(path),'utf8').replace(/\r\n/g,'\n');
function replaceOne(input:string,pattern:RegExp,value:string){
  const hits=[...input.matchAll(new RegExp(pattern.source,pattern.flags+'g'))];
  if(hits.length!==1)throw Error('Expected one SQL fixture anchor: '+pattern);
  return input.replace(pattern,()=>value);
}
function replaceLiteral(input:string,old:string,next:string){
  if(input.split(old).length!==2)throw Error('Expected one SQL fragment: '+old);
  return input.replace(old,()=>next);
}
export function migrationBody(name:string){
  const file=read('supabase/migrations/'+name+'.sql');
  if (/^\s*grant\s+[^;]*\bon\s+(?:all\s+)?(?:functions?|routines?)\b[^;]*\bto\b[^;]*\b(?:anon|public)\b/im.test(file)) {
    throw Error('Anonymous function grants require a separate approval file: '+name);
  }
  return replaceOne(replaceOne(file,/^begin;\n/im,''),/^commit;[ \t]*\n?$/im,'');
}
function fixture(path:string){
  const raw=read('supabase/dryrun/'+path);
  return replaceOne(replaceOne(raw,/^[\s\S]*?^begin;\n(?:set local [^\n]+\n)+/m,''),/^rollback;\s*$/m,'')
    .replace(/(jsonb_array_length\([^\n)]*\))<>(\d+)/g,'$1 is distinct from $2');
}
function check(name:string){return "insert into pg_temp.tu_fixture_checks values('"+name+"');";}
function after(sql:string,assertion:string,...names:string[]){
  return replaceLiteral(sql,assertion,assertion+'\n  '+names.map(check).join('\n  '));
}

function stage4(){
  let sql=fixture('step4-full.dryrun.sql');
  sql=replaceOne(sql,/do \$full\$/,'create function pg_temp.run_migration_fixture() returns void language plpgsql security invoker as $full$');
  sql=replaceOne(sql,/  -- A unique insert[^\n]*\n  if exists\(select 1 from flowme_private.alpha_command_signing_keys_v1\)[^\n]+\n  insert into flowme_private.alpha_command_signing_keys_v1[^\n]+/,'  -- Only the new synthetic key reaches these fixture calls.');
  sql=replaceOne(sql,/ephemeral_key bytea:=extensions.gen_random_bytes\(32\)/,'ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing)');
  sql=replaceOne(sql,/  domain_name:=case/,"  if mode in ('commit','review','return','device') and not (select active from pg_temp.tu_fixture_signing) then\n    return pg_temp.unsigned_migration_write(request_body,raw_text);\n  end if;\n  domain_name:=case");
  sql=replaceOne(sql,/  insert into auth.users\(id\) values\(actor\);/,'  insert into auth.users(id) values(actor);\n  insert into pg_temp.tu_fixture_owners values(actor);');
  sql=after(sql,"raise exception 'public source mismatch';end if;",'legacy_source');
  sql=after(sql,"raise exception 'commit receipt or replay mismatch';end if;",'preview_answers_migration_replay');
  sql=after(sql,"raise exception 'today, child, undated item or materialized record mismatch';end if;",'today_read');
  sql=replaceOne(sql,/  select t.r into strict before_task/,'  perform pg_temp.check_legacy_guard(actor);\n  '+check('guard_tu004')+'\n  select t.r into strict before_task');
  sql=after(sql,"raise exception 'device source or independent task was changed';end if;",'device_note_decisions');
  sql=after(sql,"raise exception 'legitimate ledger destinations were lost';end if;",'ledger_review');
  sql=replaceOne(sql,/  file_after:=pg_temp.stage4_fixture_rpc/,'  perform pg_temp.check_backup_restore(actor);\n  '+check('migration_backup_restore')+'\n  file_after:=pg_temp.stage4_fixture_rpc');
  sql=after(sql,"raise exception 'return did not preserve the original';end if;",'legacy_return');
  sql=replaceOne(sql,/end;\n\$full\$;/,"  insert into pg_temp.tu_fixture_checks select case when active then 'signed_migration_rpc' else 'unsigned_migration_internal' end from pg_temp.tu_fixture_signing;\nend;\n$full$;");
  return sql;
}

function stage6(){
  let sql=fixture('20261119160300_flowme_tu_flows_v1.dryrun.sql');
  sql=replaceOne(sql,/do \$fixture\$/,'create function pg_temp.run_flow_fixture() returns void language plpgsql security invoker as $fixture$');
  sql=replaceOne(sql,/ if exists\(select 1 from flowme_private.alpha_command_signing_keys_v1\)[^\n]+\n insert into flowme_private.alpha_command_signing_keys_v1[^\n]+/,' -- The stage 4 and stage 6 signing fixtures share the synthetic key.');
  sql=replaceOne(sql,/ephemeral_key bytea:=extensions.gen_random_bytes\(32\)/,'ephemeral_key bytea:=(select synthetic_key from pg_temp.tu_fixture_signing)');
  sql=replaceOne(sql,/ insert into auth.users\(id\) values\(owner_a\),\(owner_b\);/,' insert into auth.users(id) values(owner_a),(owner_b);\n insert into pg_temp.tu_fixture_owners values(owner_a),(owner_b);');
  sql=replaceOne(sql,/ h:=jsonb_build_object\('id',f,/," if not (select active from pg_temp.tu_fixture_signing) then\n  perform pg_temp.check_unsigned_editions(owner_a);\n  "+check('unsigned_edition_fixture')+"\n else\n h:=jsonb_build_object('id',f,");
  sql=replaceOne(sql,/ -- End current-edition check\./,' -- End current-edition check.\n '+check('signed_publication_rpc')+'\n end if;\n '+check('current_public_edition')+'\n perform pg_temp.check_backup_restore(owner_a);\n '+check('flow_backup_restore'));
  sql=after(sql,"raise exception 'separate public approval must be closed';end if;",'flow_owner_and_anon');
  return sql;
}

export function rehearsal(){
  const spec=read('docs/specs/2026-11-18-writing-task-unit/tasks.md');
  const fingerprint=spec.match(/begin read only;\n(select md5\(string_agg\(line,[\s\S]*?\n\) s;)\nrollback;/)?.[1];
  if(!fingerprint)throw Error('Baseline fingerprint query missing from tasks.md');
  const guard=migrationBody(guardName);
  const trigger=guard.match(/^create trigger flowme_tu_legacy_guard_v1 before update of account on public\.flowme_alpha_accounts\n  for each row execute function flowme_private\.tu_legacy_guard_v1\(\);$/m)?.[0];
  if(!trigger)throw Error('Expected complete standalone stage 4 legacy guard trigger');
  const setup=replaceLiteral(read('supabase/dryrun/tu-rehearsal-setup.sql.inc'),'-- @baseline-fingerprint',fingerprint);
  const run=replaceLiteral(read('supabase/dryrun/tu-rehearsal-run.sql.inc'),'-- @late-legacy-guard',trigger);
  return [
    setup,
    ...migrations.map(name=>'-- Install '+name+'\n'+(name===guardName?replaceLiteral(guard,trigger+'\n',''):migrationBody(name))+'\n-- End '+name),
    read('supabase/operator/tu-backup-restore.sql'),
    read('supabase/dryrun/tu-rehearsal-fixtures.sql.inc'),
    stage4(),stage6(),run,
  ].join('\n');
}

if(process.argv[1]&&resolve(process.argv[1])===__filename)writeFileSync(resolve(output),rehearsal());
