import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {previewSource,type MigrationArchive,type MigrationSource,type ReviewDecision} from '../../lib/flow/task-unit/migration/session';
import {MemoryMigration} from '../../lib/flow/task-unit/server/migration-memory';
import {TuMemoryBackend} from '../../lib/flow/task-unit/server/memory-backend';
import {runMigration} from '../../lib/flow/task-unit/server/migration-service';
import {stage4FullFixture} from './tu-stage4-full-fixture';

const read=(file:string)=>readFileSync('supabase/'+file,'utf8');
const main='20261118144806_flowme_tu_migration_v1.sql',guard='20261118144807_flowme_tu_legacy_guard_v1.sql';
const full=read('dryrun/step4-full.dryrun.sql'),guardCheck=read('dryrun/step4-guard.dryrun.sql');

test('the full rollback fixture is exactly the production two-answer verifier output, including native rows and the local today substitution',async()=>{
  const model=await stage4FullFixture(),wire=full.split('$fixture_json$');
  assert.equal(wire.length,3);assert.deepEqual(JSON.parse(wire[1]),model);
  const alternate=await stage4FullFixture('2024-02-29');
  assert.deepEqual(JSON.parse(wire[1].replaceAll('2099-11-17','2024-02-28').replaceAll('2099-11-18','2024-02-29')),alternate);
  assert.deepEqual(model.plan.counts,{lines:18,tasks:4,subtasks:1,done:2,folders:2,dayRecords:1,dayMemos:1,review:2});
  assert.deepEqual(model.plan.reviews.map(r=>r.line_id),['dry-a-6','dry-a-8']);
  const code=wire[0]+wire[2];assert.match(code,/^begin;\s+set local lock_timeout='2s';/m);assert.match(code,/rollback;\s*$/);
  for(const name of ['public.flowme_tu_migrate_commit_v1','public.flowme_tu_migrate_action_v1','public.flowme_tu_migrate_read_v1','public.flowme_tu_pull_v1'])assert.ok(code.includes(name));
  assert.match(code,/when mode='commit' then reply:=public\.flowme_tu_migrate_commit_v1\(raw_text,ticket\)/);
  assert.match(code,/set local role authenticated/);assert.match(code,/insert into public\.flowme_alpha_accounts\(owner_id,account\) values\(actor,original\)/);
  assert.match(code,/if exists\(select 1 from flowme_private\.alpha_command_signing_keys_v1\) then raise exception/);
  assert.doesNotMatch(code,/\bselect\s+(?:\w+\.)?secret_key\b|\b(?:update|delete from) flowme_private\.alpha_command_signing_keys_v1|\bcommit;/i);
});

test('moved and unreadable state have distinct fail-closed outcomes, bounded DDL waits and separate rollback-only guard coverage',()=>{
  const up=read('migrations/'+guard),back=read('rollback/'+guard);
  for(const src of [up,back,guardCheck])assert.match(src,/^set local lock_timeout='2s';/m);
  assert.match(up,/security definer set search_path='' set row_security=off/);
  const preflight=up.slice(0,up.indexOf('create function flowme_private.tu_legacy_guard_v1'));
  assert.match(preflight,/row_security_active\('flowme_private\.tu_accounts_v1'::regclass\)/);
  assert.match(preflight,/a\.owner_id is null and a\.state='moved' limit 0 for share/);
  assert.match(full,/device memo changed a task or the review/);
  const diagnostic=read('migrations/'+main).split("elsif action='legacy-write-state'")[1].split("elsif action='source'")[0];
  for(const check of ['r.rolbypassrls','has_schema_privilege','has_column_privilege','has_any_column_privilege','p.proowner',"g.tgenabled in ('O','A')","a.owner_id=actor"])
    assert.ok(diagnostic.includes(check));
  assert.match(up,/row_security_active\('flowme_private\.tu_accounts_v1'::regclass\) then\s+raise exception using errcode='TU005',message='legacy-guard-unavailable'/);
  assert.match(up,/errcode='TU004',message='legacy-write-blocked'/);assert.match(up,/exception when insufficient_privilege then raise/);
  assert.match(back,/where a\.state='moved'/);assert.doesNotMatch(back,/join flowme_private\.tu_migrations/);
  assert.match(guardCheck,/pg_get_functiondef\('flowme_private\.tu_legacy_guard_v1\(\)'::regprocedure\)/);
  assert.match(guardCheck,/alter function pg_temp\.tu_guard_restricted\(\) owner to authenticated/);
  assert.match(guardCheck,/update public\.flowme_alpha_accounts a set account=original where a.owner_id=actor/);
  assert.match(guardCheck,/exception when sqlstate 'TU005'/);assert.match(guardCheck,/rollback;\s*$/);
  const review=read('migrations/'+main).split('create function flowme_private.tu_migration_review_v1')[1].split('$fn$;')[0];
  assert.match(review,/elsif review_row\.source='migration' then/);assert.match(review,/l\.line_id=review_row\.line_id and l\.raw=review_row\.raw and l\.dest in \('task','subtask','task-memo','field'\)/);
});

test('colliding device line numbers create independent notes; kept, repeated and stale choices preserve both originals',async()=>{
  const f=await stage4FullFixture(),owner=randomUUID(),clock=()=>Date.UTC(2026,10,18);
  const backend=new TuMemoryBackend([],clock),memory=new MemoryMigration(backend,new Map([[owner,{revision:7,account:{space:f.space}}]]),clock);
  const repo=memory.repo(owner),id=randomUUID(),source=await repo.read('source');assert.ok(source.ok);
  const src=source.value as MigrationSource,preview=previewSource(src,f.answers,f.deviceLines);assert.equal(preview.status,'preview');
  assert.ok((await runMigration({kind:'commit',id,expectedRevision:7,sourceToken:src.sourceToken,answers:f.answers,
    previewDigest:preview.previewDigest,deviceLines:f.deviceLines},repo)).ok);
  const state=()=>backend.inspectMigration(owner).rows,tasksBefore=structuredClone(state().tasks);
  const archive=await repo.read('archive');assert.ok(archive.ok);const reviews=(archive.value as MigrationArchive).reviews;
  const [day,folder]=f.deviceLines.map(line=>reviews.find(r=>r.source==='device'&&r.raw===line.raw)!.id);
  const decide=(reviewId:string,decision:ReviewDecision)=>repo.action({kind:'review',id,reviewId,decision});
  const before=structuredClone(backend.inspectMigration(owner));
  assert.deepEqual(await decide(day,{kind:'memo'}),{ok:false,reason:'invalid'});
  assert.deepEqual(backend.inspectMigration(owner),before);
  assert.deepEqual(await repo.read('archive'),archive);
  const kept=await decide(day,{kind:'keep'});assert.ok(kept.ok);assert.deepEqual(await decide(day,{kind:'keep'}),kept);
  assert.deepEqual(await decide(day,{kind:'memo'}),{ok:false,reason:'invalid'});
  const placed=await decide(day,{kind:'day',day:'2099-11-25'});assert.ok(placed.ok);
  assert.deepEqual(await decide(day,{kind:'day',day:'2099-11-25'}),placed);
  assert.deepEqual(await decide(day,{kind:'keep'}),{ok:false,reason:'review-changed'});
  assert.deepEqual(await decide(folder,{kind:'folder',folderId:'missing'}),{ok:false,reason:'review-changed'});
  assert.ok((await decide(folder,{kind:'folder',folderId:'target-folder'})).ok);
  assert.deepEqual(state().tasks,tasksBefore);
  const memos=state().dayMemos!;
  assert.equal(memos.filter(m=>m.body===f.deviceLines[0].raw&&m.day==='2099-11-25'&&m.folder_id===null).length,1);
  assert.equal(memos.filter(m=>m.body===f.deviceLines[1].raw&&m.day===null&&m.folder_id==='target-folder').length,1);
  const moved=reviews.find(r=>r.source==='migration'&&r.line_id==='dry-a-6')!.id;
  const filed=reviews.find(r=>r.source==='migration'&&r.line_id==='dry-a-8')!.id;
  assert.ok((await decide(moved,{kind:'day',day:'2099-11-26'})).ok);
  assert.ok((await decide(filed,{kind:'folder',folderId:'fixture-folder'})).ok);
  assert.equal(state().tasks.find(t=>t.id==='dry-a-6')?.do_date,'2099-11-26');
  assert.equal(state().tasks.find(t=>t.id==='dry-a-8')?.folder_id,'fixture-folder');
  const again=await repo.read('archive');assert.ok(again.ok);const closed=(again.value as MigrationArchive).reviews;
  for(const r of reviews)assert.equal(closed.find(cl=>cl.id===r.id)?.raw,r.raw);
});
