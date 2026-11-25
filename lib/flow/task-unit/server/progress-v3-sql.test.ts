/**
 * 20261124140000 (기록 종류 v3), static: the migration only adds nullable columns and replaces thirteen functions plus six
 * helpers with no grants; every row sender sends the new keys only with values; the guard knows each deployed body; the
 * rollback restores six deployed bodies verbatim, the record and stage3 functions with one refusal each (an undo of a receipt the
 * migration wrote is refused, Neon review of 17819716 P1-4) and the operation function refusing every undo (Codex r6d), the three row senders with the new keys always removed and the backup
 * function writing the kept columns on rows that have a value (Codex int-g r2); the dry run
 * runs the migration and always rolls back; the SQL limits are the app's (model/goal.ts). Applied, rolled back and
 * re-applied on a local Postgres 17 by D:\flowme-claude-scratch\dev-a-progress\local\run.ps1 (not part of this test).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {AMOUNT_MAX,GOAL_TARGET_MAX,GOAL_UNIT_MAX} from '../model/goal';

const root=join(__dirname,'../../../..'),name='20261124140000_flowme_tu_progress_v1';
const read=(p:string)=>readFileSync(join(root,p),'utf8').replace(/\r\n/g,'\n');
const migration=read('supabase/migrations/'+name+'.sql'),rollback=read('supabase/rollback/'+name+'.sql'),dryrun=read('supabase/dryrun/'+name+'.dryrun.sql');
const code=(sql:string)=>sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
const md5=(s:string)=>createHash('md5').update(s,'utf8').digest('hex');

/** The last `create … function flowme_private.<fn>(` block in a migration, through its closing tag (and its revoke when next). */
function cut(file:string,fn:string){
  const s=read('supabase/migrations/'+file);
  const re=new RegExp('create (?:or replace )?function flowme_private\\.'+fn+'\\(','g');
  let m,start=-1;while((m=re.exec(s)))start=m.index;
  assert.ok(start>=0,fn+' in '+file);
  const tag=/\nas (\$[a-z0-9_]*\$)/.exec(s.slice(start))![1];
  const bodyEnd=s.indexOf('\n'+tag+';',start),altEnd=s.indexOf(tag+';',s.indexOf(tag,start)+tag.length);
  const end=(bodyEnd>=0?bodyEnd+1:altEnd)+tag.length+1;
  let block=s.slice(start,end);
  const after=s.slice(end).match(/^\s*\n(revoke all on function flowme_private\.[^\n]+;)/);
  if(after)block+='\n'+after[1];
  return block.replace(/^create function/,'create or replace function');
}
const bodyOf=(block:string)=>{const tag=/\nas (\$[a-z0-9_]*\$)/.exec(block)![1];const i=block.indexOf(tag)+tag.length;return block.slice(i,block.indexOf(tag,i));};
const deployed:Record<string,string>={
  tu_operation_before_flow_v1:cut('20261118135916_flowme_tu_stage3.sql','tu_operation_internal_v1').replace(/flowme_private\.tu_operation_internal_v1\(/g,'flowme_private.tu_operation_before_flow_v1('),
  tu_progress_stage2:cut('20261118132420_flowme_tu_stage2.sql','tu_progress_stage2'),
  // Codex r5b (r6): a move undo keeps a day row with a number, a timer or an ending.
  tu_move_effect_internal_v1:cut('20261118132420_flowme_tu_stage2.sql','tu_move_effect_internal_v1'),
  tu_value_internal_v1:cut('20261122053322_flowme_tu_task_extra_v1.sql','tu_value_internal_v1'),
  tu_dispatch_stage3:cut('20261118143816_flowme_tu_stage3_fix.sql','tu_dispatch_stage3'),
  tu_repeat_valid_stage3:cut('20261118144806_flowme_tu_migration_v1.sql','tu_repeat_valid_stage3'),
  tu_write_stage3:cut('20261118135916_flowme_tu_stage3.sql','tu_write_stage3'),
  tu_backup_document_v1:cut('20261119160300_flowme_tu_flows_v1.sql','tu_backup_document_v1'),
  tu_flow_publish_v1:cut('20261119160300_flowme_tu_flows_v1.sql','tu_flow_publish_v1'),
  tu_flow_project_v1:cut('20261124100000_flowme_tu_flow_plan_text_v1.sql','tu_flow_project_v1'),
  tu_page_internal_v1:cut('20261118143816_flowme_tu_stage3_fix.sql','tu_page_internal_v1'),
  tu_migration_rows_v1:cut('20261118144806_flowme_tu_migration_v1.sql','tu_migration_rows_v1'),
  tu_flow_read_v1:cut('20261119160300_flowme_tu_flows_v1.sql','tu_flow_read_v1'),
};
const senders=['tu_page_internal_v1','tu_migration_rows_v1','tu_flow_read_v1'];
const helpers=['tu_goal_valid_v1','tu_amount_valid_v1','tu_amount_delta_valid_v1','tu_stamp_valid_v1','tu_quiet_progress_v1','tu_quiet_goal_v1','tu_record_version_v1','tu_day_record_version_v1','tu_undo_floor_v1','tu_occ_record_version_v1'];
/** r6 (Codex r5b): the one trigger, which keeps a task's record version (model/version.ts withRecordVersion does the same). */
const triggers=['create or replace trigger tu_record_version_v1 before update on flowme_private.tu_tasks_v1\n  for each row execute function flowme_private.tu_record_version_v1();',
  // r8 (Codex r6d): the day rows' record version.
  'create or replace trigger tu_day_record_version_v1 before update on flowme_private.tu_day_records_v1\n  for each row execute function flowme_private.tu_day_record_version_v1();',
  // r9 (Neon r6e P2-2): the rounds' record version.
  'create or replace trigger tu_occ_record_version_v1 before update on flowme_private.tu_occurrences_v1\n  for each row execute function flowme_private.tu_occ_record_version_v1();'];
/** A file's text with every function block and DO block taken out: what is left runs as plain statements. */
const outside=(sql:string)=>code(sql).replace(/create or replace function[\s\S]*?\nas (\$[a-z0-9_]*\$)[\s\S]*?\1;/g,'').replace(/do (\$[a-z0-9_]*\$)[\s\S]*?\1;/g,'');
/** The block for one function in a generated file. */
const blockIn=(sql:string,fn:string)=>{const i=sql.indexOf('create or replace function flowme_private.'+fn+'(');assert.ok(i>=0,fn);const tag=/\nas (\$[a-z0-9_]*\$)/.exec(sql.slice(i))![1];return sql.slice(i,sql.indexOf(tag,sql.indexOf(tag,i)+tag.length)+tag.length+1);};

test('SQL: additive only: three tables get nullable columns, tu_tasks_v1, tu_day_records_v1 and tu_occurrences_v1 one trigger each; no drop, grant, policy, table, index or data change',()=>{
  let plain=outside(migration);
  for(const t of triggers){assert.equal(plain.split(t).length,2,'a record-version trigger, once: '+t.slice(26,60));plain=plain.replace(t,'');}
  // r8: the undo floor is decided and written in two DO blocks (a comment on tu_undo_floor_v1), no data written.
  assert.match(migration,/do \$floor\$[\s\S]*?set_config\('flowme\.undo_floor'[\s\S]*?\$floor\$;/);
  assert.match(migration,/comment on function flowme_private\.tu_undo_floor_v1\(\) is %L/);
  const alters=[...plain.matchAll(/alter table ([a-z0-9_.]+)\n([\s\S]*?);/g)];
  assert.deepEqual(alters.map(a=>a[1]),['flowme_private.tu_day_records_v1','flowme_private.tu_occurrences_v1','flowme_private.tu_repeats_v1']);
  for(const a of alters)for(const clause of a[2].split(/,\n/))assert.match(clause.trim(),/^add column if not exists [a-z_]+ [a-z]+ null( check \(.*\))?$/,clause);
  for(const word of [/\bdrop\b/i,/\bgrant\b/i,/\bpolicy\b/i,/create table/i,/create index/i,/\binsert\b/i,/\bupdate\b/i,/\bdelete\b/i,/\bdefault\b/i])
    assert.doesNotMatch(plain,word,String(word));
  assert.match(migration,/^begin;\nset local lock_timeout='2s';/m);
  assert.match(migration,/\ncommit;\n\nnotify pgrst, 'reload schema';\n$/);
});

test('SQL: the thirteen functions are replaced and seven helpers added, each revoked from every API role',()=>{
  const names=[...code(migration).matchAll(/create or replace function flowme_private\.([a-z0-9_]+)\(/g)].map(m=>m[1]);
  assert.deepEqual([...names].sort(),[...Object.keys(deployed),...helpers].sort());
  // create or replace keeps a function's privileges (checked on a local Postgres); the helpers are new, so each is revoked.
  for(const fn of helpers)assert.match(migration,new RegExp('revoke all on function flowme_private\\.'+fn+'\\([^)]*\\) from public, anon, authenticated, service_role;'),fn);
  for(const fn of Object.keys(deployed)){
    const revoke=/\n(revoke all on function [^\n]+;)$/.exec(deployed[fn]);
    if(revoke)assert.ok(blockIn(migration,fn)&&migration.includes(revoke[1]),fn+': its revoke, as deployed');
  }
  // Same signature, language, volatility and security mode as deployed: only the body changes.
  const head=(b:string)=>b.slice(0,b.search(/\nas \$/)).replace(/^create or replace function /,'');
  for(const fn of Object.keys(deployed))assert.equal(head(blockIn(migration,fn)),head(deployed[fn]),fn);
  for(const fn of helpers)assert.match(blockIn(migration,fn),/security invoker set search_path = ''/,fn);
});

test('SQL: every row sender sends amount/started_at/done_kind/goal only on rows that have them',()=>{
  for(const fn of senders){
    // Each to_jsonb(row) - 'owner_id' read from one of the three tables is followed by the quiet keys for that row.
    const reads=[...blockIn(migration,fn).matchAll(/to_jsonb\(([a-z_]+)\)\s*-\s*'owner_id'\s*(-flowme_private\.tu_quiet_[a-z_]+_v1\([^)]*\))?[^;]*?from flowme_private\.(tu_[a-z_]+_v1) ([a-z_]+)/g)]
      .filter(m=>/^tu_(day_records|occurrences|repeats)_v1$/.test(m[3]));
    assert.equal(reads.length,3,fn);
    for(const m of reads){
      assert.equal(m[1],m[4],fn+': the row read is the row sent');
      assert.equal(m[2],m[3]==='tu_repeats_v1'?'-flowme_private.tu_quiet_goal_v1('+m[1]+'.goal)':'-flowme_private.tu_quiet_progress_v1('+m[1]+'.amount,'+m[1]+'.started_at,'+m[1]+'.done_kind)',fn+' '+m[3]);
    }
  }
  const backup=blockIn(migration,'tu_backup_document_v1');
  assert.match(backup,/'tu_day_records_v1',coalesce\(\(select jsonb_agg\(to_jsonb\(row_data\)-flowme_private\.tu_quiet_progress_v1\(/);
  assert.match(backup,/'tu_occurrences_v1',coalesce\(\(select jsonb_agg\(to_jsonb\(row_data\)-flowme_private\.tu_quiet_progress_v1\(/);
  assert.match(backup,/'tu_repeats_v1',coalesce\(\(select jsonb_agg\(to_jsonb\(row_data\)-flowme_private\.tu_quiet_goal_v1\(/);
  assert.match(migration,/tu_quiet_progress_v1\(a numeric, s timestamptz, k text\)[\s\S]*?when a is null and s is null and k is null then array\['amount','started_at','done_kind'\] else '\{\}'::text\[\] end/);
  assert.match(migration,/tu_quiet_goal_v1\(g jsonb\)[\s\S]*?when g is null then array\['goal'\] else '\{\}'::text\[\] end/);
});

test('SQL: the guard knows each deployed body; the migration, its rollback and its dry run all start with it',()=>{
  const guard=migration.slice(migration.indexOf('do $base$'),migration.indexOf('end;$base$;')+'end;$base$;'.length);
  for(const [fn,block] of Object.entries(deployed)){
    const line=guard.split('\n').find(l=>l.startsWith("  ('"+fn+"',"));
    assert.ok(line,fn);
    assert.ok(line.includes("'"+md5(bodyOf(block))+"'"),fn+': deployed body md5');
    assert.ok(line.includes("'"+md5(bodyOf(blockIn(migration,fn)))+"'"),fn+': own body md5 (running it again is harmless)');
  }
  assert.match(guard,/md5\(replace\(p\.prosrc,E'\\r',''\)\)=any\(e\.ok\)/);
  assert.match(guard,/raise exception 'BASE_CHANGED: %'/);
  // 총괄 11/25: production's tu_flow_project_v1 differs from the repo body of 20261124100000 only in one comment (two lines
  // written as one; md5 b257c5ae…). The apply and the dry run accept it too; the rollback guard does not (it runs after the apply).
  const production="'b257c5aef883dae1d778089cb839bb4e'";
  assert.ok(guard.split('\n').find(l=>l.startsWith("  ('tu_flow_project_v1',"))!.includes(production),'the apply accepts production tu_flow_project_v1');
  assert.equal(guard.split(production).length,2,'only for tu_flow_project_v1');
  assert.ok(dryrun.includes(guard)&&rollback.includes(guard.replace(','+production,'')));
  assert.ok(!rollback.includes(production),'the rollback guard is as before');
  assert.ok(migration.indexOf(guard)<migration.indexOf('alter table'),'checked before anything changes');
});

test('SQL: the rollback restores six deployed bodies verbatim, three with one refusal, the three senders with the new keys always removed, the backup with the kept columns',()=>{
  const refusing:Record<string,[string,string]>={
    tu_progress_stage2:[" or original.effect ? 's' then raise exception using errcode='TU001',message='undo-missing'"," then raise exception using errcode='TU001',message='undo-missing'"],
    tu_dispatch_stage3:[" and not(p.effect ? 'v3')",''],
    // r8 (Codex r6d): while rolled back, every undo is refused.
    tu_operation_before_flow_v1:["  -- 20261124140000 rollback (Codex r6d, 총괄 11/25): while rolled back every undo is refused and changes nothing; the re-apply\n  -- voids the receipts issued before it.\n  if op ? 'undoOf' then raise exception using errcode='TU001',message='undo-missing'; end if;\n",''],
  };
  for(const [fn,block] of Object.entries(deployed)){
    if(senders.includes(fn)||fn==='tu_backup_document_v1'||fn in refusing)continue;
    assert.ok(rollback.includes(block),fn+': deployed body and its revoke, verbatim');
  }
  // Neon review of 17819716 (P1-4): after the rollback an undo of a receipt the migration wrote is refused, nothing else changes.
  for(const [fn,[added,plain]] of Object.entries(refusing)){
    const back=blockIn(rollback,fn);
    assert.equal(back.split(added).length,2,fn+': the refusal, once');
    assert.ok(deployed[fn].startsWith(back.replace(added,plain)),fn+': the deployed body once the refusal is taken out');
  }
  assert.ok(blockIn(migration,'tu_dispatch_stage3').includes("jsonb_build_object('stage3',effect,'v3',true)"),'v3 receipts are marked');
  assert.match(blockIn(migration,'tu_progress_stage2'),/'s',n,'mark',task.groups->'done'/,'record.put receipts carry s');
  // Codex int-g r2: after the rollback the columns stay, so a backup made then still carries the numbers and goals (only on
  // rows that have them, read through to_jsonb so a later column drop does not break it); otherwise the deployed body.
  const backup=blockIn(rollback,'tu_backup_document_v1');
  for(const t of ['tu_day_records_v1','tu_repeats_v1','tu_occurrences_v1'])
    assert.ok(backup.includes("'"+t+"',coalesce((select jsonb_agg((to_jsonb(row_data)-'v3')||row_data.v3 order by"),t);
  assert.ok(!/\br\.(amount|started_at|done_kind|goal)\b/.test(backup)&&!backup.includes('tu_quiet_'),'no column or helper named');
  const plainBackup=backup.replace(/\(to_jsonb\(row_data\)-'v3'\)\|\|row_data\.v3/g,'to_jsonb(row_data)').replace(/,\n {8}case when coalesce\(to_jsonb\(r\)[^\n]*(\n {10}else [^\n]*)? end v3/g,'');
  assert.ok(deployed.tu_backup_document_v1.startsWith(plainBackup),'the deployed body once the kept columns are taken out');
  for(const fn of senders){
    const back=blockIn(rollback,fn);
    assert.ok(back.includes("-array['amount','started_at','done_kind']")&&back.includes("-'goal'"),fn);
    const plain=back.split(" -array['amount','started_at','done_kind']").join('').split("-array['amount','started_at','done_kind']").join('').split("-'goal'").join('');
    assert.ok(deployed[fn].startsWith(plain),fn+': the deployed body once the removals are taken out');
  }
  const plain=outside(rollback);
  assert.deepEqual([...plain.matchAll(/drop function if exists flowme_private\.([a-z0-9_]+)\(/g)].map(m=>m[1]).sort(),[...helpers].sort());
  for(const word of [/drop column/i,/drop table/i,/\balter\b/i,/\bgrant\b/i])assert.doesNotMatch(plain,word,String(word));
  assert.ok(plain.includes('drop trigger if exists tu_record_version_v1 on flowme_private.tu_tasks_v1;'),'the trigger goes with the rollback');
  assert.ok(plain.includes('drop trigger if exists tu_day_record_version_v1 on flowme_private.tu_day_records_v1;'),'the day-row trigger goes with the rollback');
  assert.ok(plain.includes('drop trigger if exists tu_occ_record_version_v1 on flowme_private.tu_occurrences_v1;'),'the round trigger goes with the rollback');
  assert.match(rollback,/--\s+alter table flowme_private\.tu_day_records_v1 drop column amount/,'the column drop is written out, commented, for its own approval');
});

test('SQL: the dry run runs the migration body and always rolls back',()=>{
  const body=migration.slice(migration.indexOf('do $base$'),migration.lastIndexOf('commit;')).trimEnd();
  assert.ok(dryrun.includes(body));
  assert.match(dryrun,/raise exception 'DRYRUN_OK/);
  assert.match(dryrun,/raise exception 'DRYRUN_ROWS_CHANGED %'/);
  assert.match(dryrun,/raise exception 'DRYRUN_CHANGED %'/);
  assert.match(dryrun,/rollback;\s*$/);
  assert.doesNotMatch(code(dryrun),/\bcommit;/);
});

test('SQL: the limits are the app\'s (model/goal.ts)',()=>{
  assert.equal(GOAL_TARGET_MAX,1000000);assert.equal(AMOUNT_MAX,1000000);assert.equal(GOAL_UNIT_MAX,10);
  const goal=blockIn(migration,'tu_goal_valid_v1');
  assert.match(goal,/t <= 0 or t > 1000000 or t <> pg_catalog\.round\(t, 2\)/);
  assert.match(goal,/char_length\(u\) < 1 or pg_catalog\.char_length\(u\) > 10/);
  assert.match(goal,/return u <> '%' or t = 100;/);
  assert.match(blockIn(migration,'tu_amount_valid_v1'),/between 0 and 1000000/);
  assert.match(blockIn(migration,'tu_amount_delta_valid_v1'),/<> 0 and pg_catalog\.abs\(\(a#>>'\{\}'\)::numeric\) <= 1000000/);
  assert.match(outside(migration),/amount numeric null check \(amount is null or \(amount >= 0 and amount <= 1000000 and amount = round\(amount, 2\)\)\)/);
  assert.match(outside(migration),/done_kind text null check \(done_kind is null or done_kind in \('full','partial'\)\)/);
});
