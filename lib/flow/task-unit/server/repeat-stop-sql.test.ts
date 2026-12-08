// 20261208150000 (반복 지울지 멈출지, 12/8): pinned SQL text, the step after the next15 SQL line. No database here: the shared
// apply body differs from the fix's (20261208120000) only by the intended pieces, and r2 (Codex FIX 9) changes three more
// bodies (tu_anchor_series_op_v1, tu_flow_publish_v1/v2) by one piece each; the guard pins the next15 final state; the
// rollback restores each statement byte for byte; the verify is read-only and checks the final state; the generator
// reproduces its files. Behaviour is in repeat-server-stop.test.ts and repeat-server-stop-r2.test.ts (the synthetic server).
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
const BEFORE = 'f03faa0ea1cd96d8f33e956cabf15b2b', AFTER = 'c551d97529f3b0ee9480d0cd2dc7b6bf';
/** r2: the other bodies this step changes — name, signature, the migration holding the next15 body, before → after. */
const CHANGED: [string, string, string, string, string][] = [
  ['tu_anchor_series_op_v1', 'tu_anchor_series_op_v1(jsonb,jsonb)', '20261207130000_flowme_tu_anchor_series_v1', '86a0d5956d8beb0a868250c433cd27d9', '059e7b3f44f7f4619841100b44032ed9'],
  ['tu_flow_publish_v1', 'tu_flow_publish_v1(text,text)', '20261205120000_flowme_tu_flow_link_v1', 'b822a4a8ecb0efac2f98649b5a0e68f6', '92cf1274de19c7281404350dfe935431'],
  ['tu_flow_publish_v2', 'tu_flow_publish_v2(text,text)', '20261207130000_flowme_tu_anchor_series_v1', '0b8732d60220da4d560e29013c425b5b', '891f8989068d53afdfb80235483bd6fc'],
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
  // Taken out, the pieces leave the fix's body exactly: r2's guard and purge, the conversion, the undo rule, the marks.
  const removed = body
    .replace('  run_op jsonb;\n  stop_day date;\n  kept record;\n  purge_kept boolean;\n', '')
    .replace(/ {10}-- 20261208150000 r2 \(Codex FIX 9 P1-2\)[\s\S]*?\n {10}if op->>'kind'='stage3\.undo'[\s\S]*?outcome := '\{"result":"kept-other"\}'::jsonb;\n {10}elsif with_series then\n/, '          if with_series then\n')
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
      : (s: string) => s.replace(/ -- 20261208150000 r2 \(Codex FIX 9 P0-1\)[\s\S]*?\n end if;\n(?= insert into flowme_private\.tu_repeats_v1\()/, '');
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

test('20261208150000 r2 P2-3: the SQL files are LF in Git and on disk', () => {
  for (const f of [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`])
    assert.equal(readFileSync(path.join(root, 'supabase', f)).includes(13), false, f + ' has no CR byte');
  // Pinned for every checkout (a Windows one with core.autocrlf too): this step and the line it follows.
  const attrs = readFileSync(path.join(root, '.gitattributes'), 'utf8').replace(/\r/g, '');
  for (const f of [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`, `migrations/${FIX1}.sql`, `rollback/${FIX1}.sql`,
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
