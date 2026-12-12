// 20261208150000 (반복 지울지 멈출지, 12/8): pinned SQL text, the step after the next15 SQL line. No database here: the shared
// apply body differs from the fix's (20261208120000) only by the intended pieces, and r2 (Codex FIX 9) changes three more
// bodies (tu_anchor_series_op_v1, tu_flow_publish_v1/v2) by one piece each (r3: one more in each publish body, and in the
// shared body a task purge and an 이정표 command check); the guard pins the next15 final state; the rollback restores each
// statement byte for byte; the verify is read-only and checks the final state; the generator reproduces its files.
// Behaviour is in repeat-server-stop.test.ts, repeat-server-stop-r2.test.ts and -r3.test.ts (the synthetic server).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(path.join(root, 'supabase', p), 'utf8').replace(/\r/g, '');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const NAME = '20261208150000_flowme_tu_repeat_stop_v1';
const FIX1 = '20261208120000_flowme_tu_fix1_v1';
const SHARED = 'tu_apply_internal_v1(text,text,boolean)';
const BEFORE = 'f03faa0ea1cd96d8f33e956cabf15b2b', AFTER = 'e49f4cdc0a20bc3184f728700140ed47';
/** r2: the other bodies this step changes — name, signature, the migration holding the next15 body, before → after. */
const CHANGED: [string, string, string, string, string][] = [
  ['tu_anchor_series_op_v1', 'tu_anchor_series_op_v1(jsonb,jsonb)', '20261207130000_flowme_tu_anchor_series_v1', '86a0d5956d8beb0a868250c433cd27d9', '059e7b3f44f7f4619841100b44032ed9'],
  ['tu_flow_publish_v1', 'tu_flow_publish_v1(text,text)', '20261205120000_flowme_tu_flow_link_v1', 'b822a4a8ecb0efac2f98649b5a0e68f6', '3ff30182783a25cd7871af5281c7f3b3'],
  ['tu_flow_publish_v2', 'tu_flow_publish_v2(text,text)', '20261207130000_flowme_tu_anchor_series_v1', '0b8732d60220da4d560e29013c425b5b', '9e636b7fc170b40e10d5c9aa8953e521'],
];
/** next15 final state (fingerprints 'after'), pinned unchanged. */
const UNCHANGED: [string, string][] = [
  ['tu_apply_v1(text,text)', 'b19082f2afa4f844e96fc2b6c1755188'],
  ['tu_apply_v2(text,text)', '27af2be32d5309f39ffbf7857aa58ab0'],
  ['tu_time_block_op_v1(jsonb,jsonb)', '0b63df1f43d6e8e0f8fbc67cdd440fda'],
  ['tu_operation_internal_v1(jsonb,jsonb)', 'df04b02ca482f8f34a9e7a9aa4360e64'],
  ['tu_operation_internal_v2(jsonb,jsonb)', 'b4a3b6efce159b007ae2c66178e773f4'],
  ['tu_page_internal_v2(bigint,bigint,integer,boolean)', 'cb64ad2763a201d3b2f8ba7824e54f60'],
  ['tu_dispatch_stage3(jsonb,jsonb)', '6904f43bf34e4d7805321f6cddec379c'],
];
const fns = (sql: string) => new Map([...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi)]
  .map(m => [m[1], { stmt: m[0], head: m[0].slice(0, m[0].indexOf(m[2])), body: m[3] }] as const));

test('20261208150000: the shared apply body changes by its pieces, three more by one each; guard, after-check, exact rollback, read-only verify', () => {
  const up = read(`migrations/${NAME}.sql`), down = read(`rollback/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const fix = fns(read(`migrations/${FIX1}.sql`)).get('tu_apply_internal_v1')!;
  const mine = fns(up), back = fns(down);
  assert.deepEqual([...mine.keys()], ['tu_apply_internal_v1', ...CHANGED.map(c => c[0])]);
  assert.deepEqual([...back.keys()], ['tu_apply_internal_v1', ...CHANGED.map(c => c[0])]);
  const body = mine.get('tu_apply_internal_v1')!.body;
  assert.equal(md5(fix.body), BEFORE, 'the base is the fix\'s body (next15 state)');
  assert.equal(md5(body), AFTER);
  assert.equal(mine.get('tu_apply_internal_v1')!.head, fix.head, 'same signature and attributes (invoker, empty search_path)');
  assert.equal(back.get('tu_apply_internal_v1')!.stmt, fix.stmt, 'rollback restores the fix\'s statement byte for byte');
  // Taken out, the pieces leave the fix's body exactly: r2's guard and purge (r3's task purge in it), the conversion, the
  // undo rule, the marks, and r3's 이정표 command check.
  const removed = body
    .replace('  run_op jsonb;\n  stop_day date;\n  kept record;\n  purge_kept boolean;\n', '')
    .replace(/ {6}-- 20261208150000 r3 \(Codex r2 P1\)[\s\S]*?\n {6}end if;\n/, '')
    .replace(/ {10}-- 20261208150000 r2 \(Codex FIX 9 P1-2\)[\s\S]*?\n {10}elsif op->>'kind'='stage3\.undo'[\s\S]*?outcome := '\{"result":"kept-other"\}'::jsonb;\n {10}elsif with_series then\n/, '          if with_series then\n')
    .replace(/tu_operation_internal_(v[12])\(run_op, /g, 'tu_operation_internal_$1(op, ')
    .replace(/ {10}-- 20261208150000: a delete the server stopped[\s\S]*?\n {10}end if;\n {10}-- 20261208150000 r2: [\s\S]*?\n {10}end if;\n/, '');
  assert.equal(removed, fix.body, 'nothing else changes');
  // r2: each other body is its next15 statement plus one piece, same head; the rollback restores the statement.
  for (const [name, sig, file, base, after] of CHANGED) {
    const was = fns(read(`migrations/${file}.sql`)).get(name)!, now = mine.get(name)!;
    assert.equal(md5(was.body), base, name + ': base');
    assert.equal(md5(now.body), after, name + ': after');
    assert.equal(now.head, was.head, name + ': same signature and attributes');
    assert.equal(back.get(name)!.stmt, was.stmt, name + ': rollback byte for byte');
    const piece = name === 'tu_anchor_series_op_v1'
      ? (s: string) => s.replace(/ {2}-- 20261208150000 r2 \(Codex FIX 9 P1-1\)[\s\S]*?\n(?= {2}if had_prior)/, '')
        .replace(/p\.id=prior\.projection_id\n {7}and \(p\.deleted_at is not null or not \(case [^\n]*\)\)\)\n/, 'p.id=prior.projection_id and p.deleted_at is not null)\n')
      : (s: string) => s.replace(/ -- 20261208150000 r2 \(Codex FIX 9 P0-1\)[\s\S]*?\n end if;\n(?= insert into flowme_private\.tu_repeats_v1\()/, '')
        .replace(/ -- 20261208150000 r3 \(Codex r2 P0\)[\s\S]*?\n end if;\n(?= insert into flowme_private\.tu_tasks_v1\()/, '');
    assert.equal(piece(now.body), was.body, name + ': nothing else changes');
    for (const sql of [up, down]) assert.ok(sql.includes(`('${sig}','${sql === up ? base : after}','${sql === up ? after : base}')`), sig + ': guard');
    assert.ok(up.includes(`if got is distinct from '${after}' then raise exception 'BODY_DRIFT ${sig}`) && down.includes(`if got is distinct from '${base}' then raise exception 'BODY_DRIFT ${sig}`));
    assert.ok(verify.includes(`('${sig}','${after}')`) && !verify.includes(base), sig + ': verify');
  }
  // The conversion: a well-formed delete of a live repeat holding a record (the three record tables, as the app's rule) runs
  // as a stop from the command's day in Seoul, its start at the latest; the receipt keeps the op as sent.
  assert.match(body, /if op->>'kind'='repeat\.delete'\n\s+and flowme_private\.tu_keys_internal_v1\(op,array\['opId','kind','id','at','base','deleteBatch'\]\)/);
  assert.match(body, /select greatest\(r\.start_date,\(pg_catalog\.to_timestamp\(least\(\(op->'at'\)::bigint, now_ms\)::double precision \/ 1000\) at time zone 'Asia\/Seoul'\)::date\)/);
  assert.match(body, /where r\.owner_id=actor and r\.id=op->>'id' and r\.deleted_at is null/);
  for (const t of ['tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=r.id and o.deleted_at is null',
    "tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=r.id and n.deleted_at is null",
    "tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=r.id and k.deleted_at is null"])
    assert.ok(body.includes(t), t);
  assert.match(body, /run_op := pg_catalog\.jsonb_build_object\('opId',op->'opId','kind','repeat\.stop','id',op->'id','at',op->'at','base',op->'base',\n\s+'day',pg_catalog\.to_char\(stop_day,'YYYY-MM-DD'\)\);/);
  assert.match(body, /op->>'kind',op->>'id',op,result_name,effect_value,/, 'the receipt stores the op as sent (replay compares it)');
  assert.match(body, /if stop_day is not null and result_name='applied' then\n\s+effect_value := effect_value \|\| pg_catalog\.jsonb_build_object\('stopped'/);
  assert.match(body, /and \(e\.entry->'before'='null'::jsonb or e\.entry->'before'->>'deleted_at' is not null\)/, 'undo of a create or a restore');
  // Guard and after-check: the shared body before → after; everything it leans on pinned unchanged.
  assert.ok(up.includes(`('${SHARED}','${BEFORE}','${AFTER}')`) && down.includes(`('${SHARED}','${AFTER}','${BEFORE}')`));
  assert.ok(up.includes(`if got is distinct from '${AFTER}' then raise exception 'BODY_DRIFT ${SHARED}`));
  assert.ok(down.includes(`if got is distinct from '${BEFORE}' then raise exception 'BODY_DRIFT ${SHARED}`));
  for (const [sig, h] of UNCHANGED) {
    for (const sql of [up, down]) {
      assert.ok(sql.includes(`('${sig}','${h}','${h}')`), sig + ': guard pins it unchanged');
      assert.ok(sql.includes(`if got is distinct from '${h}' then raise exception 'BODY_DRIFT ${sig}`), sig + ': after-check');
    }
    assert.ok(verify.includes(`('${sig}','${h}')`), sig + ': verify');
  }
  assert.ok(verify.includes(`('${SHARED}','${AFTER}')`) && !verify.includes(BEFORE));
  for (const sql of [up, down]) {
    assert.match(sql, /raise exception 'BASE_CHANGED % expected % or % got %'/);
    assert.match(sql, /APPLY_OWNER_DIFFERS/);
    assert.ok(sql.includes(`revoke all on function flowme_private.${SHARED} from public,anon,authenticated,service_role;`));
    const outside = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
    assert.equal(outside.match(/\bbegin;/g)?.length, 1);
    assert.ok(outside.trimEnd().endsWith('commit;'));
    assert.doesNotMatch(outside, /\bgrant\b|\btruncate\b|\bdelete from\b|\balter table\b|\bdrop\b/i);
    assert.equal(sql.match(/create or replace function/g)?.length, 4, 'four functions, nothing else');
    // Owners and ACLs stay: only the two functions whose next15 statements revoke are revoked again (as before).
    assert.deepEqual(outside.match(/revoke all on function flowme_private\.[a-z0-9_]+/g), ['revoke all on function flowme_private.tu_apply_internal_v1',
      'revoke all on function flowme_private.tu_anchor_series_op_v1']);
  }
  assert.match(verify, /^[\s\S]*begin read only;/);
  assert.doesNotMatch(verify.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
  assert.match(verify, /rollback;\s*$/);
  // The fix's verify (the rest of the final state) is kept: item 6's pins, ACL / RLS / guard triggers, tu_account_clear_v1.
  const fixVerify = read(`operator/${FIX1}_verify.sql`);
  const acl = fixVerify.slice(fixVerify.indexOf('do $apply_acl$'), fixVerify.indexOf('-- Emptyings kept since'));
  assert.ok(acl.length > 500 && verify.includes(acl));
  for (const [, sig, h] of fixVerify.matchAll(/^ {6}\('([a-z0-9_]+\([a-z,]*\))','([0-9a-f]{32})'\)/gm))
    assert.ok(sig === SHARED || CHANGED.some(c => c[1] === sig) || verify.includes(`('${sig}','${h}')`), sig);
});

test('20261208150000 is the step after the fix: file order, and the fix stays as committed', () => {
  const files = ['20261207100000_flowme_tu_alarm_repeat_v1', '20261207110000_flowme_tu_alarm_wire_v1', '20261207120000_flowme_tu_alarm_dispatch_v1',
    '20261207130000_flowme_tu_anchor_series_v1', FIX1, NAME];
  assert.ok(files.every((n, i) => i === 0 || files[i - 1] < n));
  assert.match(read(`migrations/${NAME}.sql`), /alarm 00 → 01 → 02 → item 6 → fix \(20261208120000_flowme_tu_fix1_v1, then its _verify\) → this → this _verify/);
  assert.match(read(`rollback/${NAME}.sql`), /this → fix rollback → item 6 teardown → alarm 90/);
  // tu_dispatch_stage3 (alarm 02, in place) and tu_purge_stage3 are read only by the pins.
  const code = read(`migrations/${NAME}.sql`).replace(/--[^\n]*/g, '');
  assert.equal(code.match(/tu_dispatch_stage3/g)?.length, 3, 'guard row and after-check (read, message) only');
  assert.doesNotMatch(code, /tu_purge_stage3|tu_prune_repeat_notes_v2/);
});

/** The one record condition (repeat/stop-day holdsRecord): a live round row, record note or time block on the repeat. */
const HOLDS = (id: string, owner = 'actor') => [
  `exists(select 1 from flowme_private.tu_occurrences_v1 o where o.owner_id=${owner} and o.repeat_id=${id} and o.deleted_at is null)`,
  `exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=${owner} and n.target_type='repeat' and n.target_id=${id} and n.deleted_at is null)`,
  `exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=${owner} and k.target_type='repeat' and k.target_id=${id} and k.deleted_at is null)`];
const holds = (text: string, id: string, owner?: string) => HOLDS(id, owner).every(t => text.includes(t));

test('20261208150000 r2 (Codex FIX 9): every server path that trashes or purges a repeat reads the same three records', () => {
  const up = read(`migrations/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const mine = fns(up);
  const shared = mine.get('tu_apply_internal_v1')!.body;
  // P0-2: before 휴지통 비우기 (tu_purge_stage3, unchanged) a trashed repeat it would take while holding a record comes back
  // stopped from the day it was deleted, each with its own seq.
  assert.match(shared, /if op->>'kind'='trash\.purge' and op->>'id'='account'/);
  assert.match(shared, /greatest\(r\.start_date,\(r\.deleted_at at time zone 'Asia\/Seoul'\)::date\) as day/);
  assert.match(shared, /where r\.owner_id=actor and r\.deleted_at<pg_catalog\.now\(\)-interval '30 days'/);
  assert.match(shared, /update flowme_private\.tu_repeats_v1 r set deleted_at=null,delete_batch=null,\n\s+stopped_on=case when r\.stopped_on<=kept\.day then r\.stopped_on else kept\.day end,seq=current_seq/);
  assert.ok(holds(shared, 'r.id') && holds(shared, `e.entry->>'key'`), 'the delete, the purge and the undo read one condition');
  // P1-2: the version check reads a missing writer (a Flow write, an import) as another writer.
  assert.match(shared, /and r\.seq>\(op->>'base'\)::bigint and r\.groups#>>'\{change,d\}' is distinct from batch->>'deviceId'\) then\n\s+raise exception using errcode='TU001',message='exists';/);
  // P0-1: a Flow plan's write that trashes a live repeat holding a record stops it (v1 and v2, before the repeats are written).
  for (const name of ['tu_flow_publish_v1', 'tu_flow_publish_v2']) {
    const body = mine.get(name)?.body ?? '';
    assert.ok(holds(body, `x.v->>'id'`), name);
    const at = body.indexOf(`data_rows:=jsonb_set(data_rows,'{repeats}'`);
    assert.ok(at > 0 && at < body.indexOf('insert into flowme_private.tu_repeats_v1('), name);
    assert.match(body, /greatest\(\(x\.v->>'start_date'\)::date,\(now\(\) at time zone 'Asia\/Seoul'\)::date\) as day/);
  }
  // P1-1: a series put that lets go of a live projection holding a record keeps it in its past list, or is refused whole.
  assert.match(mine.get('tu_anchor_series_op_v1')?.body ?? '', /and \(p\.deleted_at is not null or not \(case when jsonb_typeof\(r#>'\{ext,past\}'\)='array' then \(r#>'\{ext,past\}'\) \? prior\.projection_id else false end\)\)\)/);
  // P2-1: the verify counts the trash with the same three.
  assert.ok(holds(verify, 'r.id', 'r.owner_id'), 'trashed_with_records');
});

/** r3 (Codex r2): a task's records — a live day record, record note or time block on it — on one day when given. */
const TASK_HOLDS = (id: string, owner = 'actor') => [
  `exists(select 1 from flowme_private.tu_day_records_v1 o where o.owner_id=${owner} and o.task_id=${id} and o.deleted_at is null)`,
  `exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=${owner} and n.target_type='task' and n.target_id=${id} and n.deleted_at is null)`,
  `exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=${owner} and k.target_type='task' and k.target_id=${id} and k.deleted_at is null)`];
/**
 * r4 (Codex r3): a task's tree — it and every task under it now, at any depth, by the current parent links (as far as
 * 휴지통 비우기 reaches) — read by one recursive statement in every place.
 */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tree = (text: string, id: string, owner = 'actor') =>
  new RegExp([`exists(with recursive tree(id) as (select ${id}`,
    `union select u.id from flowme_private.tu_tasks_v1 u join tree on u.parent_id=tree.id where u.owner_id=${owner})`,
    'select 1 from tree where ('].map(esc).join('\n +')).test(text) && TASK_HOLDS('tree.id', owner).every(t => text.includes(t));
const FLOW_BATCH = (col: string) => `(${col} like 'flow-omit-%' or ${col} like 'flow-promote-%')`;

test('20261208150000 r3 (Codex r2), r4 (Codex r3): a task a Flow plan would trash or 휴지통 비우기 purge stays while its whole tree holds a record; an 이정표 move cuts no round of today with one', () => {
  const up = read(`migrations/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const mine = fns(up);
  const shared = mine.get('tu_apply_internal_v1')!.body;
  // P0, the Flow write: a plan row trashing a live task (빼기 or a step made a repeat again) is written live while its tree
  // holds a record.
  for (const name of ['tu_flow_publish_v1', 'tu_flow_publish_v2']) {
    const body = mine.get(name)?.body ?? '';
    const at = body.indexOf(`data_rows:=jsonb_set(data_rows,'{tasks}'`);
    assert.ok(at > 0 && at < body.indexOf('insert into flowme_private.tu_tasks_v1('), name + ': before the tasks go in');
    assert.ok(body.includes(FLOW_BATCH(`x.v->>'delete_batch'`)), name + ': both Flow batches');
    assert.ok(tree(body, `x.v->>'id'`), name + ': the whole tree');
    assert.match(body, /and exists\(select 1 from flowme_private\.tu_tasks_v1 b where b\.owner_id=actor and b\.id=x\.v->>'id' and b\.deleted_at is null\)/);
    assert.match(body, /x\.v\|\|'\{"deleted_at":null,"delete_batch":null\}'::jsonb end order by x\.n/);
  }
  // P0, 휴지통 비우기: such a task already in the trash comes back live, the same id, with its own seq.
  assert.ok(shared.includes(`for kept in select t.id from flowme_private.tu_tasks_v1 t\n                where t.owner_id=actor and t.deleted_at<pg_catalog.now()-interval '30 days'\n                  and (${FLOW_BATCH('t.delete_batch')} and exists(with recursive tree(id) as (select t.id`));
  assert.ok(tree(shared, 't.id'), 'the whole tree');
  assert.match(shared, /update flowme_private\.tu_tasks_v1 t set deleted_at=null,delete_batch=null,seq=current_seq,/);
  // No record check is left that reads one level down only (r3's family by the batch's task).
  for (const text of [up, verify]) assert.doesNotMatch(text, /f\.parent_id=pg_catalog\.substr|substr\(t\.delete_batch/);
  // P1: the 규칙 10 command check also refuses a move that stops a projection on or before today while the series' repeats
  // hold a record on today (Seoul).
  assert.match(shared, /if with_series and not series_unknown then\n\s+series_unknown:=exists\(/);
  assert.match(shared, /where q->>'kind'='repeat\.stop' and \(q->>'day'\) collate pg_catalog\."C"<=pg_catalog\.to_char\(d\.today,'YYYY-MM-DD'\)/);
  assert.match(shared, /x->>'kind'='series\.put' and x->>'id'=s\.id\n\s+and x#>>'\{row,projection_id\}' is distinct from s\.projection_id/);
  for (const t of ['tu_occurrences_v1 o where o.owner_id=actor and o.repeat_id=h.id and o.day=d.today and o.deleted_at is null',
    "tu_record_notes_v1 n where n.owner_id=actor and n.target_type='repeat' and n.target_id=h.id and n.day=d.today and n.deleted_at is null",
    "tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='repeat' and k.target_id=h.id and k.day=d.today and k.deleted_at is null"])
    assert.ok(shared.includes(t), t);
  assert.ok(shared.indexOf('if with_series and not series_unknown then') < shared.indexOf('select o.* into stored'), 'read before the ops run');
  // The verify counts such tasks in the trash, over the same tree.
  assert.ok(verify.includes('as flow_trashed_with_records') && verify.includes(FLOW_BATCH('t.delete_batch')) && tree(verify, 't.id', 't.owner_id'));
});

/**
 * r5 rule A (Codex r4): one statement — anywhere a delete reaches (the roots and every task under them now, at any depth,
 * with no live-only filter, so through a task in the trash too), something another device wrote after the read: a mark on a
 * task's fields, a day record, record note or time block.
 */
const UNSEEN = (roots: string, read: string, device = `batch->>'deviceId'`, batch = `batch->>'batchId'`) => [
  `exists(with recursive tree(id) as (${roots}`,
  'union select u.id from flowme_private.tu_tasks_v1 u join tree on u.parent_id=tree.id where u.owner_id=actor)',
  'select 1 from tree where exists(select 1 from flowme_private.tu_tasks_v1 w cross join lateral pg_catalog.jsonb_each(w.groups) g',
  `where w.owner_id=actor and w.id=tree.id and (g.value->>'s')::bigint>${read} and g.value->>'d' is distinct from ${device})`,
  'or exists(select 1 from flowme_private.tu_day_records_v1 o where o.owner_id=actor and o.task_id=tree.id and o.deleted_at is null',
  `and o.seq>${read} and o.device_id is distinct from ${device})`,
  "or exists(select 1 from flowme_private.tu_record_notes_v1 n where n.owner_id=actor and n.target_type='task' and n.target_id=tree.id and n.deleted_at is null",
  `and n.seq>${read} and n.device_id is distinct from ${device})`,
  "or exists(select 1 from flowme_private.tu_time_blocks_v1 k where k.owner_id=actor and k.target_type='task' and k.target_id=tree.id and k.deleted_at is null",
  `and k.seq>${read} and k.device_id is distinct from ${device})`,
  // r6 (Codex r5): an op another device sent after the read that wrote in the tree (its receipt) counts too.
  `or exists(select 1 from flowme_private.tu_ops_v1 rc where rc.owner_id=actor and rc.seq>${read}`,
  "and rc.result in ('applied','conflict','revived') and (rc.entity_id=tree.id or rc.kind='block.put' and rc.payload->>'targetId'=tree.id)",
  // P2 (Codex r6 closure): the deleting tab's read. Another batch of the same device counts (another tab); a day row the
  // deleting batch's record.put took over keeps what it held (ver/dev; later days not written by that batch).
  `and (rc.device_id is distinct from ${device} or ${batch} is not null and ${read}>0 and rc.batch_id is distinct from ${batch}`,
  `or rc.kind='record.put' and ((rc.effect->>'ver')::bigint>${read} and rc.effect->>'dev' is distinct from ${device}`,
  "or exists(select 1 from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(rc.effect->'later')='array' then rc.effect->'later' else '[]'::jsonb end) l(v)",
  `where (l.v->>3)::bigint>${read} and not exists(select 1 from flowme_private.tu_ops_v1 b where b.owner_id=actor and b.seq=(l.v->>3)::bigint`,
  `and b.result in ('applied','conflict','revived') and b.device_id is not distinct from ${device} and (${batch} is null or ${read}=0 or b.batch_id=${batch})))))))`].map(esc).join('\n +');

test('20261208150000 r5 (Codex r4): every delete a user sends reads one judgment wherever it reaches; 휴지통 비우기 takes no live task; nothing goes in under a task in the trash', () => {
  const up = read(`migrations/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const shared = fns(up).get('tu_apply_internal_v1')!.body;
  // A: 할 일 지우기 (v1 and v2: before either operation function), the folder's '할 일도 같이 지우기' and 사본 되돌리기.
  const ruleA = shared.slice(shared.indexOf('-- r5 rule A'), shared.indexOf("elsif op->>'kind'='stage3.undo'"));
  assert.ok(ruleA.length > 0 && shared.indexOf('-- r5 rule A') < shared.indexOf('outcome := flowme_private.tu_operation_internal_v2(run_op'));
  assert.equal(ruleA.match(/with recursive tree\(id\)/g)?.length, 3, 'one statement, three deletes');
  assert.doesNotMatch(ruleA, /join tree on u\.parent_id=tree\.id where u\.owner_id=actor and/, 'no live-only filter: through a task in the trash too');
  assert.match(ruleA, /op->'withTasks'='true'::jsonb/);
  assert.match(ruleA, /p\.kind='conflict\.resolve' and p\.entity_id=op->>'id' and p\.result='applied'\n\s+and p\.device_id=batch->>'deviceId' and p\.epoch=account\.epoch and not \(p\.effect \? 'undone_by'\)/);
  assert.match(ruleA, /then\n\s+outcome := '\{"result":"kept-other"\}'::jsonb;/);
  // B: before the purge runs, a live task under one it takes (a task deleted over 30 days ago, or in the trash under one)
  // comes off it into its folder, each with its own seq; then a put under a task in the trash goes in at the top and a
  // move under one is refused.
  const purge = shared.slice(shared.indexOf('-- r5 rule B (Codex r4): 휴지통 비우기'), shared.indexOf('-- 20261208150000 (반복 지울지 멈출지'));
  assert.match(purge, /select d\.id from flowme_private\.tu_tasks_v1 d where d\.owner_id=actor and d\.deleted_at<pg_catalog\.now\(\)-interval '30 days'\n\s+union select u\.id from flowme_private\.tu_tasks_v1 u join doomed on u\.parent_id=doomed\.id where u\.owner_id=actor and u\.deleted_at is not null\)/);
  assert.match(purge, /from flowme_private\.tu_tasks_v1 t join doomed on t\.parent_id=doomed\.id\n\s+where t\.owner_id=actor and t\.deleted_at is null\n\s+order by t\.id collate pg_catalog\."C" loop/);
  assert.match(purge, /update flowme_private\.tu_tasks_v1 t set parent_id=null,folder_id=kept\.folder,seq=current_seq,/);
  assert.ok(shared.indexOf('-- r5 rule B (Codex r4): 휴지통 비우기') < shared.indexOf('outcome := flowme_private.tu_operation_internal_v1(run_op'), 'before the purge runs');
  const FOLDER_ABOVE = /\(select case when exists\(select 1 from flowme_private\.tu_folders_v1 f where f\.owner_id=actor and f\.id=top\.folder_id and f\.deleted_at is null\) then top\.folder_id end/g;
  assert.equal(shared.match(FOLDER_ABOVE)?.length, 2, 'one folder rule for the purge and the put');
  assert.match(shared, /if op->>'kind'='task\.set' and op->>'group'='parent'\n\s+and exists\(select 1 from flowme_private\.tu_tasks_v1 d where d\.owner_id=actor and d\.id=op#>>'\{value,parent_id\}' and d\.deleted_at is not null\) then\n\s+raise exception using errcode='TU001',message='parent-missing';/);
  assert.match(shared, /run_op := pg_catalog\.jsonb_set\(op,'\{row\}',\(op->'row'\)\|\|pg_catalog\.jsonb_build_object\('parent_id',null,/);
  assert.ok(shared.indexOf("if op->>'kind'='task.put' and pg_catalog.jsonb_typeof") > shared.indexOf('run_op := op;'), 'after run_op is set');
  assert.match(verify, /as live_under_trash from flowme_private\.tu_tasks_v1 t\n\s+join flowme_private\.tu_tasks_v1 p on p\.owner_id=t\.owner_id and p\.id=t\.parent_id\n\s+where t\.deleted_at is null and p\.deleted_at is not null;/);
});

function checkReceipts(mine: ReturnType<typeof fns>) {
  const shared = mine.get('tu_apply_internal_v1')!.body;
  const count = (text: string) => text.match(/from flowme_private\.tu_ops_v1 rc where rc\.owner_id=actor/g)?.length ?? 0;
  // A delete a user sends: the three of r5, each with the receipts.
  const ruleA = shared.slice(shared.indexOf('-- r5 rule A'), shared.indexOf("elsif op->>'kind'='stage3.undo'"));
  assert.equal(count(ruleA), 3);
  assert.match(ruleA, new RegExp(UNSEEN("select op->>'id'", "(op->>'base')::bigint")));
  assert.match(ruleA, new RegExp(UNSEEN("select d.id from flowme_private.tu_tasks_v1 d where d.owner_id=actor and d.folder_id=op->>'id' and d.deleted_at is null", "(op->>'base')::bigint")));
  assert.match(ruleA, new RegExp(UNSEEN("select p.effect->>'copyId'", "(p.effect->>'s')::bigint", "batch->>'deviceId'", 'null::text')));
  // 빼기 (and a step made a repeat again): the plan's read, every writer but the Flow, after the record rule.
  for (const name of ['tu_flow_publish_v1', 'tu_flow_publish_v2']) {
    const body = mine.get(name)!.body;
    assert.match(body, new RegExp(esc(`and (exists(with recursive tree(id) as (select x.v->>'id'`) + '[\\s\\S]*?\\)\\)\\)\\n +' + esc(`or p->>'read' is not null and `)
      + UNSEEN(`select x.v->>'id'`, `(p->>'read')::bigint`, `'flow'`, 'null::text') + esc(')) held on true));')), name);
    assert.equal(count(body), 1, name);
  }
  // 휴지통 비우기: an older server's delete, read from its receipt (its batch and base; a copy's resolve, undone by the reopen).
  const purge = shared.slice(shared.indexOf('for kept in select t.id from flowme_private.tu_tasks_v1 t'), shared.indexOf('-- r5 rule B (Codex r4): 휴지통 비우기'));
  assert.match(purge, new RegExp(esc(`or exists(select 1 from flowme_private.tu_ops_v1 d where d.owner_id=actor and d.result='applied'`) + '\\n +'
    + esc(`and (d.kind in ('task.delete','folder.delete') and d.payload->>'deleteBatch'=t.delete_batch`) + '\\n +'
    + esc(`or d.kind='conflict.resolve' and d.effect->>'undone_by'=t.delete_batch and d.effect->>'copyId'=t.id)`) + '\\n +and '
    + UNSEEN('select t.id', `(case when d.kind='conflict.resolve' then d.effect->>'s' else d.payload->>'base' end)::bigint`, 'd.device_id',
      `(case when d.kind<>'conflict.resolve' then d.batch_id end)`) + esc(')')));
  assert.equal(count(shared), 4, 'three deletes and the purge: one statement');
}

const FIX_A = '20261213010000_flowme_tu_repeat_stop_rule_a_fix_v1';
const TRASH = '20261213020000_flowme_tu_trash_31d_v1';
test('20261208150000 r6 and #23/#33: all six delete paths use the P2 receipt predicate', () => {
  checkReceipts(fns(read('migrations/' + NAME + '.sql')));
  const old = fns(read('rollback/' + FIX_A + '.sql'));
  const fixed = fns(read('migrations/' + FIX_A + '.sql'));
  checkReceipts(fixed);
  checkReceipts(new Map([...fixed, ...fns(read('migrations/' + TRASH + '.sql'))]));
  for (const [name, fn] of old) {
    // Independently substituting each old body must break the positive check.
    assert.throws(() => checkReceipts(new Map(fixed).set(name, fn)), assert.AssertionError, name);
  }
});

test('20261208150000 r3 (Codex r2 P2): the rollback puts back each of the four statements as its migration holds it on disk, before any CR is taken out', () => {
  const raw = (p: string) => readFileSync(path.join(root, 'supabase', p), 'utf8');
  const back = fns(raw(`rollback/${NAME}.sql`));
  for (const [name, file] of [['tu_apply_internal_v1', FIX1], ...CHANGED.map(c => [c[0], c[2]])]) {
    const text = raw(`migrations/${file}.sql`);
    assert.equal(text.includes('\r'), false, file + ' has no CR on disk');
    assert.equal(back.get(name)!.stmt, fns(text).get(name)!.stmt, name + ': byte for byte');
  }
});

test('20261208150000 r2 P2-3: the SQL files are LF in Git and on disk', () => {
  for (const f of [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`, 'migrations/20261205120000_flowme_tu_flow_link_v1.sql'])
    assert.equal(readFileSync(path.join(root, 'supabase', f)).includes(13), false, f + ' has no CR byte');
  // Pinned for every checkout (a Windows one with core.autocrlf too): this step, the line it follows and (r3) the 12/5 Flow
  // link migration whose tu_flow_publish_v1 the rollback puts back.
  const attrs = readFileSync(path.join(root, '.gitattributes'), 'utf8').replace(/\r/g, '');
  for (const f of ['migrations/20261205120000_flowme_tu_flow_link_v1.sql', `migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`, `migrations/${FIX1}.sql`, `rollback/${FIX1}.sql`,
    `operator/${FIX1}_verify.sql`, 'migrations/20261207130000_flowme_tu_anchor_series_v1.sql', 'rollback/20261207130000_flowme_tu_anchor_series_v1.sql',
    'operator/20261207130000_flowme_tu_anchor_series_v1_verify.sql', 'operator/20261207130000_flowme_tu_anchor_series_v1_precheck.sql'])
    assert.ok(attrs.split('\n').includes(`supabase/${f} text eol=lf`), f);
});

test('20261208150000: the generator reproduces the committed files, byte for byte', () => {
  const files = [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`];
  const raw = (f: string) => readFileSync(path.join(root, 'supabase', f));
  const before = files.map(raw);
  execFileSync(process.execPath, [path.join(root, 'supabase/generators/20261208150000_repeat_stop.mjs')], { cwd: root, stdio: 'pipe' });
  files.forEach((f, i) => assert.ok(raw(f).equals(before[i]), f));
});

test('#23 and #33: ordered, pinned, reversible migrations leave the event, base-date and same-link changes intact', () => {
  const apply = 'tu_apply_internal_v1', publish1 = 'tu_flow_publish_v1', publish2 = 'tu_flow_publish_v2';
  const pins = [
    [FIX_A, [
      [apply, '6d4705165b9353664ad5d81115561b4a', 'bf5535ca1db729d7c75ff8dfb1ced9fa'],
      [publish1, '3d1c20b519237231a059fcef14227473', '70dffd202abaa45df38aade493b0fb66'],
      [publish2, '11b4f566ce601e1eb88860ee53f4a978', 'e3b7c0a8bd3baa0ec62ef9a25b1815d4'],
    ]],
    [TRASH, [
      [apply, 'bf5535ca1db729d7c75ff8dfb1ced9fa', '5eb416c035283b37db31affc9abb0272'],
      ['tu_purge_stage3', '7f3900e3ab750df2bd73a2df175ffbef', '085147164576e50b39026bf641984870'],
      ['tu_operation_internal_v2', 'b4a3b6efce159b007ae2c66178e773f4', '51839f5819df2842bd488d22e915a91e'],
    ]],
  ] as const;
  const attrs = readFileSync(path.join(root, '.gitattributes'), 'utf8').replace(/\r/g, '').split('\n');
  for (const [step, changes] of pins) {
    const files = ['migrations/' + step + '.sql', 'rollback/' + step + '.sql', 'operator/' + step + '_verify.sql'];
    const [up, down, verify] = files.map(file => {
      assert.ok(attrs.includes('supabase/' + file + ' text eol=lf'));
      const raw = readFileSync(path.join(root, 'supabase', file), 'utf8');
      assert.ok(!raw.includes('\r'));
      return raw;
    });
    assert.ok(verify.includes('begin read only;') && verify.includes("else 'HOLD'"));
    assert.deepEqual([...fns(up).keys()], changes.map(c => c[0]));
    assert.deepEqual([...fns(down).keys()], changes.map(c => c[0]));
    for (const [name, before, after] of changes) {
      assert.equal(md5(fns(up).get(name)!.body), after);
      assert.equal(md5(fns(down).get(name)!.body), before);
      assert.equal(fns(up).get(name)!.head, fns(down).get(name)!.head);
      assert.ok(verify.includes(after));
      for (const [file, pre, post] of [[up, before, after], [down, after, before]]) {
        assert.ok(file.slice(0, file.indexOf('create or replace')).includes(pre));
        assert.ok(file.slice(file.lastIndexOf('do $check$')).includes(post));
        assert.equal(file.match(/if got is distinct from r.hash then/g)?.length, 2);
        assert.doesNotMatch(file, /^(grant|revoke|drop|alter)\b/im);
      }
    }
  }
  const a = fns(read('migrations/' + FIX_A + '.sql')), b = fns(read('migrations/' + TRASH + '.sql'));
  assert.equal(fns(read('rollback/' + TRASH + '.sql')).get(apply)!.stmt, a.get(apply)!.stmt);
  for (const fn of [a.get(apply)!, b.get(apply)!])
    assert.match(fn.body, /FLOWME-EVENT-ROW-BEGIN[\s\S]*?q->>'kind'='task.kind'[\s\S]*?FLOWME-EVENT-ROW-END/);
  for (const name of [publish1, publish2]) {
    assert.match(a.get(name)!.body, /'link.create','link.update','import.create'/);
    assert.match(a.get(name)!.body, /c->>'kind'='link.update'.*v.ext->'ask' is null/);
  }
  for (const [name, fn] of b) {
    assert.equal(fn.body.match(/now\(\)-interval '744 hours'/g)?.length, name === apply ? 3 : 1);
    assert.doesNotMatch(fn.body, /interval '(30|31) days'|deleted_at\s*<=/);
  }
  execFileSync(process.execPath, [path.join(root, 'supabase/generators/20261213010000_rule_a_and_trash.mjs'), '--check']);
});
