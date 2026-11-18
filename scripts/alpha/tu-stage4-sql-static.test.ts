import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration='20261118144806_flowme_tu_migration_v1.sql';
const guard='20261118144807_flowme_tu_legacy_guard_v1.sql';
const read=(dir:string,file:string)=>readFileSync('supabase/'+dir+'/'+file,'utf8').replace(/\r\n/g,'\n');
const up=read('migrations',migration), down=read('rollback',migration);
const guardUp=read('migrations',guard), guardDown=read('rollback',guard);
const dry=read('dryrun',migration.replace('.sql','.dryrun.sql'));
const frozen=read('migrations','20261118135916_flowme_tu_stage3.sql');
function definition(sql:string,name:string){
  const found=new RegExp('create (?:or replace )?function (?:public|flowme_private)\\.'+name+'\\([\\s\\S]*?as (\\$\\w+\\$)([\\s\\S]*?)\\1;','i').exec(sql);
  assert.ok(found,'missing definition '+name);
  return found[2];
}
function ordered(sql:string,...steps:string[]){
  let offset=0;
  for(const value of steps){
    const at=sql.indexOf(value,offset);
    assert.ok(at>=offset,'missing ordered step '+value);
    offset=at+value.length;
  }
}

test('stage 4 exposes three authenticated operations and restores the two replaced functions',()=>{
  const handlers=readFileSync('lib/flow/task-unit/server/migration-handler.ts','utf8');
  for(const [name,args] of [['read','action text'],['commit','commit_text text, proof text'],['action','action_text text, proof text']]){
    const publicName='flowme_tu_migrate_'+name+'_v1';
    assert.ok(up.includes('create function public.'+publicName+'('+args+')'));
    assert.match(definition(up,publicName),new RegExp('flowme_private\\.tu_migrate_'+name+'_v1'));
    assert.match(definition(up,'tu_migrate_'+name+'_v1'),/actor is null or flowme_private\.live_session_v1\(\) is not true/);
    assert.ok(down.includes('drop function public.'+publicName+'('));
  }
  assert.match(handlers,/commit_text:raw,proof/);assert.match(handlers,/action_text:raw,proof/);
  const grants=[...up.matchAll(/^grant execute on function (\S+) to (\w+);/gm)];
  assert.equal(grants.length,6);assert.ok(grants.every(m=>m[2]==='authenticated'));
  const added=[...up.matchAll(/^create function flowme_private\.(\w+)\(/gm)].map(m=>m[1]);
  for(const name of added){
    assert.ok(up.includes('revoke all on function flowme_private.'+name+'('));
    assert.ok(down.includes('drop function flowme_private.'+name+'('));
  }
  const replaces=[...up.matchAll(/^create or replace function flowme_private\.(\w+)\(/gm)].map(m=>m[1]);
  assert.deepEqual(replaces,['tu_repeat_valid_stage3','tu_matches_stage3']);
  for(const name of replaces)assert.equal(definition(down,name),definition(frozen,name));
  for(const name of ['tu_migrations_v1','tu_migration_ledger_v1','tu_review_items_v1','tu_flow_imports_v1']){
    assert.ok(up.includes('alter table flowme_private.'+name+' force row level security'));
    assert.ok(up.includes('revoke all on table flowme_private.'+name+' from public, anon, authenticated, service_role'));
  }
});

test('the signed transaction locks the source before the owner, verifies the ledger and preserves the previous frame',()=>{
  const sign=definition(up,'tu_migration_proof_v1');
  assert.ok(sign.includes("actor::text||E'\\nflowme-tu-migrate-'||domain_name||E'/1\\n'||raw_text"));
  const commit=definition(up,'tu_migrate_commit_v1');
  ordered(commit,"tu_migration_proof_v1('commit',commit_text,proof)",'from public.flowme_alpha_accounts a where a.owner_id=actor for update','g.tgfoid=to_regprocedure',
    'from flowme_private.tu_accounts_v1 a where a.owner_id=actor for update','live_session_v1()','into refs_before','tu_migration_install_v1','into refs_after','refs_after is distinct from refs_before');
  const install=definition(up,'tu_migration_install_v1');
  ordered(install,'source-changed','migration-check','for update','prior.request_hash=body_hash','discarded=jsonb_build_object','delete from','tu_migrations_v1(owner_id',
    "jsonb_build_object('account',original,'publishedFlows',published_refs)",'tu_migration_fill_v1','tu_migration_ledger_v1(owner_id','tu_review_items_v1(owner_id',
    'tu_migration_device_v1','tu_migration_check_v1',"set state='moved'");
  assert.match(install,/acc\.epoch\+1/);assert.match(install,/now\(\)\+interval '14 days'/);
  const verify=definition(up,'tu_migration_check_v1');
  for(const name of ['lines','tasks','subtasks','done','folders','dayRecords','dayMemos','review'])assert.ok(verify.includes("'"+name+"'"));
  assert.match(verify,/full join frozen_lines f using\(doc_id,line_index\)/);assert.match(verify,/s\.raw is distinct from f\.raw/);
  assert.match(verify,/l\.dest='folder' then l\.dest_id is null or exists/);
  assert.match(verify,/r\.owner_id=actor and r\.id=o\.repeat_id/);
  const social=definition(up,'tu_migration_public_refs_v1');
  ordered(social,"if owner_alias is null then return '[]'","f.item->>'ownerId'=owner_alias",'v.fid=o.fid and v.vid=o.current_id',"jsonb_build_object('flowId',o.fid,'versionId',v.vid)");
  assert.doesNotMatch(social,/title|summary|steps|content/);
  assert.doesNotMatch(up,/(?:insert into|delete from|update) (?:public\.flowme_alpha_accounts|flowme_private\.alpha_social_)/i);
});

test('the detached legacy guard serializes writes and late device or review changes fence a return',()=>{
  assert.doesNotMatch(up,/create trigger/);
  assert.match(guardUp,/before update of account on public\.flowme_alpha_accounts/);
  assert.match(guardUp,/a\.owner_id=old\.owner_id and a\.state='moved' for share/);
  ordered(guardDown,'lock table public.flowme_alpha_accounts in access exclusive mode',"a.state='moved'",'drop trigger');
  const act=definition(up,'tu_migration_act_v1');
  ordered(act,'for update','return_fence=fence','clock_timestamp()>=acc.return_until','tu_migration_changes_v1','export-changed',"set state='returned'");
  assert.match(act,/tu_migration_review_v1\(/);assert.match(act,/tu_migration_device_v1\(/);assert.match(act,/set seq=high/);
  const device=definition(up,'tu_migration_device_v1');
  assert.match(device,/on conflict\(owner_id,migration_id,id\) do nothing/);assert.match(device,/if found then high:=high\+1/);
  const review=definition(up,'tu_migration_review_v1');
  for(const value of ["'keep'","'memo'","'folder'","'day'",'tu_operation_internal_v1','review_row.resolution=decision_value'])assert.ok(review.includes(value));
  const delta=definition(up,'tu_migration_rows_v1');
  for(const value of ['operations','occurrences','dayRecords','reviews','imports','preferences'])assert.ok(delta.includes("'"+value+"'"));
  assert.match(dry,/^begin;/m);assert.match(dry,/rollback;\s*$/);assert.match(dry,/actor uuid:=gen_random_uuid\(\)/);
  assert.doesNotMatch(dry,/\bcommit;|\bauth\.users\b|insert into public\.flowme_alpha_accounts|alpha_command_signing_keys/);
  for(const risk of ['mismatched ledger','changed source','commit replay','old-form update','device replay','old export','return replay','second migration','published ID-only'])assert.ok(dry.includes(risk));
});

test('migrated intervals follow actual completion and clamp every month while fixed stage 3 schedules retain their branch',()=>{
  const valid=definition(up,'tu_repeat_valid_stage3'), match=definition(up,'tu_matches_stage3');
  assert.match(valid,/when 'daily' then 365 when 'weekly' then 52 else 24/);
  assert.match(valid,/jsonb_array_length\(rule->'weekdays'\)<>1/);
  assert.match(match,/if rule \? 'interval' then return flowme_private\.tu_migration_interval_date_v1\(r,target\)/);
  const sched=definition(up,'tu_migration_interval_date_v1');
  assert.match(sched,/o\.owner_id=actor and o\.repeat_id=series->>'id'/);
  assert.match(sched,/coalesce\(o\.done_on,o\.day\)/);assert.match(sched,/o\.status='done' and o\.day>=start_day/);
  assert.match(sched,/threshold:=least\(threshold,extract\(day from month_date\)/);
  assert.match(dry,/2027-03-28/);assert.match(dry,/2027-03-31/);
});
