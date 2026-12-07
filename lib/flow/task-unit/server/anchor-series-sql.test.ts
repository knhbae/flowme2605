// 날짜 미정 일정 보관 묶음 A (20261207130000): static checks of the generated SQL against the app's model (no database here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { allBackupColumns } from './backup-format';

const root = path.resolve(__dirname, '../../../..');
const NAME = '20261207130000_flowme_tu_anchor_series_v1';
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const md5 = (s: string) => createHash('md5').update(s.replace(/\r/g, ''), 'utf8').digest('hex');
const fnRe = /create\s+(?:or\s+replace\s+)?function\s+(flowme_private|public)\.([a-z0-9_]+)\s*\(([^)]*)\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\4\s*;/gi;
const functions = (sql: string) => new Map([...sql.matchAll(fnRe)].map(m => [m[1] + '.' + m[2], m[5]]));

const migration = read(`supabase/migrations/${NAME}.sql`);
const rollback = read(`supabase/rollback/${NAME}.sql`);
const verify = read(`supabase/operator/${NAME}_verify.sql`);
const made = functions(migration);

test('묶음 A: every v1 function stays as it is; the v2 copies match the v1 bodies the guard pins', () => {
  const latest = new Map<string, string>();
  const dir = path.join(root, 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql') && f < NAME).sort())
    for (const [k, v] of functions(read('supabase/migrations/' + f))) latest.set(k, v);
  for (const name of ['tu_apply_v1', 'tu_pull_v1', 'tu_page_internal_v1', 'tu_backup_document_v1', 'tu_backup_v1', 'tu_flow_publish_v1']) {
    assert.ok(!made.has('flowme_private.' + name), name + ' is not redefined');
    const base = md5(latest.get('flowme_private.' + name)!);
    assert.ok(migration.includes(`'${base}',null::text)`), name + ' base md5 pinned in the guard');
  }
  // The only existing function changed in place: tu_account_clear_v1, both allowlists, on the base or the alarm body.
  assert.ok(!made.has('flowme_private.tu_account_clear_v1'));
  assert.match(migration, /old_text constant text:=\$q\$'tu_time_blocks_v1'\$q\$;/);
  assert.match(migration, /new_text constant text:=\$q\$'tu_time_blocks_v1','tu_anchor_series_v1'\$q\$;/);
  assert.match(migration, /expected 2d59b4fad4cf3330c85e4b3e1646c485 or dc133fcfb20ccf9932efb49178136188 got %/);
  // Each new function's md5 in the verify file follows its body.
  for (const [name, body] of made) {
    if (name.startsWith('public.')) continue;
    assert.ok(verify.includes(`'${md5(body)}')`), name + ' md5 in verify');
  }
  assert.deepEqual([...made.keys()].sort(), ['flowme_private.tu_anchor_series_guard_v1', 'flowme_private.tu_anchor_series_op_v1', 'flowme_private.tu_apply_v2', 'flowme_private.tu_backup_document_v2',
    'flowme_private.tu_backup_v2', 'flowme_private.tu_flow_publish_v2', 'flowme_private.tu_flow_read_v2', 'flowme_private.tu_operation_internal_v2',
    'flowme_private.tu_page_internal_v2', 'flowme_private.tu_pull_v2', 'public.flowme_tu_apply_v2', 'public.flowme_tu_backup_v2',
    'public.flowme_tu_flow_publish_v2', 'public.flowme_tu_flow_read_v2', 'public.flowme_tu_pull_v2']);
});

test('Codex r1 FIX 10: the guard stops when a v1 function it pins is missing (no silent pass on a null md5)', () => {
  const guard = migration.slice(0, migration.indexOf('create table if not exists flowme_private.tu_anchor_series_v1'));
  assert.match(guard, /if r\.base_md5 is not null and got is distinct from r\.base_md5/);
  assert.doesNotMatch(guard, /got is null then continue/);
  // A pinned base with no function: got is null, distinct from the pinned md5, so BASE_CHANGED.
  for (const name of ['tu_apply_v1', 'tu_pull_v1', 'tu_page_internal_v1', 'tu_backup_document_v1', 'tu_backup_v1', 'tu_flow_publish_v1', 'tu_flow_read_v1'])
    assert.match(guard, new RegExp(`\\('${name}\\([a-z,]*\\)','[0-9a-f]{32}',null::text\\)`), name + ' is pinned in the guard');
});

test('Codex r1 FIX 9 + alarm re-review: tu_account_clear_v1 goes base 2d59b4fa -> 645453af, alarm dc133fcf -> cc4eb79b, and back the same way', () => {
  assert.match(migration, /want:=case got when '2d59b4fad4cf3330c85e4b3e1646c485' then '645453af51ad52c144485fba3aa76e07' when 'dc133fcfb20ccf9932efb49178136188' then 'cc4eb79b093e8570ee0561474e17771d' end;/);
  assert.match(rollback, /want:=case got when '645453af51ad52c144485fba3aa76e07' then '2d59b4fad4cf3330c85e4b3e1646c485' when 'cc4eb79b093e8570ee0561474e17771d' then 'dc133fcfb20ccf9932efb49178136188' end;/);
  for (const sql of [migration, rollback]) assert.match(sql, /if got is distinct from want then\n\s+raise exception 'AFTER_MISMATCH tu_account_clear_v1\(\) expected % got %',want,got;/);
});

test('묶음 A: the table, the wire row and the backup columns are one shape', () => {
  const table = migration.slice(migration.indexOf('create table if not exists flowme_private.tu_anchor_series_v1'));
  const body = table.slice(0, table.indexOf('\n);'));
  const columns = [...body.matchAll(/^\s+([a-z_]+) (?:uuid|text|integer|bigint|jsonb|timestamptz)\b/gm)].map(m => m[1])
    .concat([...body.matchAll(/,\s+([a-z_]+) (?:bigint|text|timestamptz)\b/g)].map(m => m[1]));
  const want = allBackupColumns.tu_anchor_series_v1.split(' ');
  assert.deepEqual([...new Set(columns)].filter(c => c !== 'owner_id').sort(), [...want].sort());
  // series.put row keys = model/wire.ts seriesFields.
  assert.match(made.get('flowme_private.tu_anchor_series_op_v1')!, /array\['folder_id','anchor_task_id','anchor_title','start_unit','start_offset',\s*'end_count','until_offset','projection_id','origin','ext','definition'\]/);
});

test('묶음 A: apply refuses an 이정표 date save without its series (규칙 10), series ops are all-or-nothing, rollback keeps rows', () => {
  const apply = made.get('flowme_private.tu_apply_v2')!;
  assert.match(apply, /\^\(repeat\|occ\|memo\|settings\|stage3\|trash\|series\)\\\./);
  assert.match(apply, /series_unknown:=exists\(/);
  assert.match(apply, /if series_unknown then raise exception using errcode='TU001',message='exists'; end if;\n\s+exception when others then/);
  assert.match(apply, /tu_operation_internal_v2\(op,/);
  assert.match(apply, /tu_page_internal_v2\(/);
  // Codex r1 FIX 1: the series plan of an import undo is made by the app (flow-import editImport, which reads recordHolders
  // and occurrences through tu_flow_read_v2); publish v2 only writes the rows it is given.
  const publish = made.get('flowme_private.tu_flow_publish_v2')!;
  assert.match(publish, /jsonb_populate_recordset\(null::flowme_private\.tu_anchor_series_v1,coalesce\(data_rows->'anchorSeries','\[\]'::jsonb\)\)/);
  assert.doesNotMatch(publish, /undo_batch:=/);
  assert.match(made.get('flowme_private.tu_flow_read_v2')!, /'recordHolders',/);
  // Codex r1 FIX 8 + alarm re-review r2 item 6: the row check runs before anything changes, under an ACCESS EXCLUSIVE lock
  // held to commit, and the drop counts again and refuses with any row.
  const hold = rollback.indexOf('lock table flowme_private.tu_anchor_series_v1 in access exclusive mode;');
  assert.ok(hold > 0 && hold < rollback.indexOf('$clear_back$') && hold < rollback.indexOf('drop function'), 'lock and count first');
  assert.ok(rollback.indexOf('select count(*) into n from flowme_private.tu_anchor_series_v1;') > hold);
  assert.match(rollback, /set local lock_timeout='2s';/);
  assert.match(rollback, /if n>0 then raise exception 'HOLD: tu_anchor_series_v1 holds % rows; nothing changed',n; end if;\n\s+drop table flowme_private\.tu_anchor_series_v1;/);
  assert.doesNotMatch(rollback, /drop table if exists/);
  assert.match(rollback, /^begin isolation level read committed;$/m);
  assert.match(rollback, /^commit;$/m);
  // No v1 function is redefined; tu_account_clear_v1 changes only by its allowlist text (pg_get_functiondef, checked md5).
  assert.doesNotMatch(rollback, /create (or replace )?function|tu_(apply|pull|page_internal|backup|backup_document|flow_publish)_v1\(/);
});

test('r3 rule 4 (Codex r2 #8, alarm r3): READ COMMITTED is the first statement; nothing reads the table before its lock', () => {
  const statements = rollback.split('\n').filter(l => l.trim() && !l.startsWith('--'));
  assert.equal(statements[0], 'begin isolation level read committed;');
  const lock = rollback.indexOf('lock table flowme_private.tu_anchor_series_v1 in access exclusive mode;');
  const before = rollback.slice(0, lock);
  assert.doesNotMatch(before, /to_regclass|count\(\*\)|from flowme_private\.tu_anchor_series_v1/, 'no existence check or count before the lock');
  assert.match(rollback, /lock table flowme_private\.tu_anchor_series_v1 in access exclusive mode;\n\s+exception when undefined_table then return;/);
  // Every count of the table comes after the lock, in this one transaction (no commit between).
  for (const m of rollback.matchAll(/select count\(\*\) into n from flowme_private\.tu_anchor_series_v1;/g)) assert.ok(m.index! > lock);
  assert.equal(rollback.match(/^commit;$/gm)?.length, 1);
});

test('r4 rules 5, 6 (Codex r3 P0-06, P0-07): rollback is the app alone with every switch on; teardown only where writes never opened; no Edge step', () => {
  const head = (sql: string) => sql.slice(0, sql.search(/^begin/m));
  assert.match(head(migration), /Rollback \(r4 rule 5, Codex r3 P0-06\): the app rollback only/);
  assert.match(head(migration), /The\s+(?:--\s+)?write switch is never closed\./);
  assert.match(head(migration), /Item 6 deploys no Edge function/);
  assert.doesNotMatch(head(migration), /supabase functions deploy|ANCHOR_SERIES_WRITE=false|Close FLOWME_TU_SERIES_WRITE/);
  assert.match(head(rollback), /only for an install where FLOWME_TU_SERIES_WRITE was never turned on/);
  assert.doesNotMatch(head(rollback), /ANCHOR_SERIES_WRITE=false|close FLOWME_TU_SERIES_WRITE|0 rows/i);
  assert.match(rollback, /HOLD: tu_anchor_series_v1 holds % rows; nothing changed\. Do not tear down: roll back the app only/);
});

test('r3 (Codex r2 precheck): tu_account_clear_v1 is one line, the state its body matches', () => {
  const precheck = read(`supabase/operator/${NAME}_precheck.sql`);
  assert.equal(precheck.match(/'tu_account_clear_v1\(\)'/g)?.length, 1, 'one line');
  assert.equal(precheck.match(/to_regprocedure\('flowme_private\.tu_account_clear_v1\(\)'\)/g)?.length, 1, 'one lookup');
  assert.doesNotMatch(precheck, /alarm 03 first\]/);
  assert.match(precheck, /case got when '2d59b4fad4cf3330c85e4b3e1646c485' then 'BASE' when 'dc133fcfb20ccf9932efb49178136188' then 'BASE \(alarm 03 first\)'\n\s+when '645453af51ad52c144485fba3aa76e07' then 'APPLIED' when 'cc4eb79b093e8570ee0561474e17771d' then 'APPLIED \(alarm 03 first\)' else 'CHANGED' end/);
});

test('r3 rules 1, 7 and r4 rule 3 in SQL: task delete keeps another device\'s block/note, no rule left in a deleted folder, one active-rule count', () => {
  const dispatch = made.get('flowme_private.tu_operation_internal_v2')!;
  assert.match(dispatch, /if op->>'kind'='task\.delete' and flowme_private\.tu_uint_internal_v1\(op->'base'\) then\n\s+read_seq:=\(op->>'base'\)::bigint;/);
  assert.match(dispatch, /tu_time_blocks_v1 k where k\.owner_id=actor and k\.target_type='task' and k\.target_id=f\.id\n\s+and k\.deleted_at is null and k\.device_id<>mark->>'d' and k\.seq>read_seq/);
  assert.match(dispatch, /tu_record_notes_v1 n where n\.owner_id=actor and n\.target_type='task' and n\.target_id=f\.id\n\s+and n\.deleted_at is null and n\.device_id<>mark->>'d' and n\.seq>read_seq/);
  assert.ok(dispatch.indexOf("op->>'kind'='task.delete'") < dispatch.indexOf('tu_operation_internal_v1(op,mark)'), 'checked before v1 deletes');
  const apply = made.get('flowme_private.tu_apply_v2')!;
  // r5 rule 1 replaces r4 rule 3's after-ops check (series_fresh): the guard triggers hold it for every writer.
  assert.doesNotMatch(apply, /series_fresh/);
  const unknown = apply.slice(apply.indexOf('series_unknown:='), apply.indexOf('select o.* into stored'));
  assert.doesNotMatch(unknown, /folder\.delete/, 'a folder delete no longer carries a series detach');
  const op = made.get('flowme_private.tu_anchor_series_op_v1')!;
  const active = /\(select pg_catalog\.count\(\*\) from flowme_private\.tu_repeats_v1 p where p\.owner_id=actor and p\.deleted_at is null\)\n\s+\+ \(select pg_catalog\.count\(\*\) from flowme_private\.tu_anchor_series_v1 s where s\.owner_id=actor and s\.deleted_at is null\n\s+and not exists\(select 1 from flowme_private\.tu_repeats_v1 p where p\.owner_id=actor and p\.id=s\.projection_id and p\.deleted_at is null\)\)\)>=5000/g;
  assert.equal(op.match(active)?.length, 2, 'series.put (new) and series.restore');
  assert.ok(op.indexOf('>=5000') < op.indexOf('update flowme_private.tu_anchor_series_v1 s set deleted_at=null'), 'restore checks the limit before it applies');
});

test('r5 rule 1 (Codex r4 P0 롤백, P0-06): the tables keep the rule — triggers on folders, tasks and the series, every writer', () => {
  const guard = made.get('flowme_private.tu_anchor_series_guard_v1')!;
  // A live series written onto a folder or 이정표 that is not live is refused.
  assert.match(guard, /if tg_table_name='tu_anchor_series_v1' then\n\s+if new\.folder_id is not null and not exists\(select 1 from flowme_private\.tu_folders_v1 f where f\.owner_id=new\.owner_id and f\.id=new\.folder_id and f\.deleted_at is null\)\n\s+or new\.anchor_task_id is not null and not exists\(select 1 from flowme_private\.tu_tasks_v1 t where t\.owner_id=new\.owner_id and t\.id=new\.anchor_task_id and t\.deleted_at is null\) then\n\s+raise exception using errcode='TU001',message='exists';/);
  // A folder or task a live series points at is not trashed or deleted while the account is moved (erase and 다시 옮기기 pass).
  assert.match(guard, /s\.deleted_at is null\n\s+and \(case when tg_table_name='tu_folders_v1' then s\.folder_id else s\.anchor_task_id end\)=old\.id\)\n\s+and exists\(select 1 from flowme_private\.tu_accounts_v1 a where a\.owner_id=old\.owner_id and a\.state='moved'\) then\n\s+raise exception using errcode='TU001',message='exists';/);
  const at = (s: string) => { const i = migration.indexOf(s); assert.ok(i > 0, s); return i; };
  for (const [table, name, when, cond] of [['tu_anchor_series_v1', 'tu_anchor_series_guard_v1', 'before insert or update', 'when (new.deleted_at is null) '],
    ['tu_folders_v1', 'tu_anchor_series_guard_trash_v1', 'before update', 'when (old.deleted_at is null and new.deleted_at is not null) '],
    ['tu_folders_v1', 'tu_anchor_series_guard_purge_v1', 'before delete', ''],
    ['tu_tasks_v1', 'tu_anchor_series_guard_trash_v1', 'before update', 'when (old.deleted_at is null and new.deleted_at is not null) '],
    ['tu_tasks_v1', 'tu_anchor_series_guard_purge_v1', 'before delete', '']]) {
    // Immediate (not deferred): tu_apply_v1 refuses the one command, as its ops run.
    const i = at(`create trigger ${name} ${when} on flowme_private.${table} for each row ${cond}execute function flowme_private.tu_anchor_series_guard_v1();`);
    assert.ok(i > at('create table if not exists flowme_private.tu_anchor_series_v1'), 'after the table');
    assert.match(rollback, new RegExp(`drop trigger if exists ${name} on flowme_private\\.${table};`));
  }
  assert.doesNotMatch(migration, /constraint trigger|deferrable/i);
  assert.match(rollback, /flowme_private\.tu_anchor_series_guard_v1\(\);\ndo \$drop\$/);
  assert.ok(rollback.indexOf('$guard_off$') < rollback.indexOf('flowme_private.tu_anchor_series_guard_v1();\ndo $drop$'), 'triggers before their function');
  assert.match(verify, /raise exception 'ANCHOR_SERIES_GUARD_MISSING'/);
  // r5b (Codex r5 P1 3): only a trigger that fires on ordinary writes counts ('O' or 'A'; not 'R' replica-only or 'D').
  assert.match(verify, /not g\.tgisinternal and g\.tgenabled in \('O','A'\)\r?\n\s+and g\.tgfoid=to_regprocedure\('flowme_private\.tu_anchor_series_guard_v1\(\)'\)/);
  assert.doesNotMatch(verify, /tgenabled<>'D'/);
  // r5 rule 2 (Codex r4 P0-04): a put keeps the series' folder and 이정표.
  const op = made.get('flowme_private.tu_anchor_series_op_v1')!;
  assert.match(op, /if had_prior and \(prior\.folder_id is distinct from n_folder or prior\.anchor_task_id is distinct from n_anchor\) then\n\s+raise exception using errcode='TU001',message='shape';/);
});
