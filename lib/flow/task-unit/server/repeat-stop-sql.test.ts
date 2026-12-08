// 20261208150000 (반복 지울지 멈출지, 12/8): pinned SQL text, the step after the next15 SQL line. No database here: the shared
// apply body differs from the fix's (20261208120000) only by the three intended pieces; the guard pins the next15 final
// state; the rollback restores the fix's statement byte for byte; the verify is read-only and checks the final state; the
// generator reproduces its files. Behaviour is in repeat-server-stop.test.ts (the synthetic server, same rule).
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
const BEFORE = 'f03faa0ea1cd96d8f33e956cabf15b2b', AFTER = '4cfc5d894425f4fc3549bb946f71c496';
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

test('20261208150000: only the shared apply body changes, by three pieces; guard, after-check, exact rollback, read-only verify', () => {
  const up = read(`migrations/${NAME}.sql`), down = read(`rollback/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const fix = fns(read(`migrations/${FIX1}.sql`)).get('tu_apply_internal_v1')!;
  const mine = fns(up), back = fns(down);
  assert.deepEqual([...mine.keys()], ['tu_apply_internal_v1']);
  assert.deepEqual([...back.keys()], ['tu_apply_internal_v1']);
  const body = mine.get('tu_apply_internal_v1')!.body;
  assert.equal(md5(fix.body), BEFORE, 'the base is the fix\'s body (next15 state)');
  assert.equal(md5(body), AFTER);
  assert.equal(mine.get('tu_apply_internal_v1')!.head, fix.head, 'same signature and attributes (invoker, empty search_path)');
  assert.equal(back.get('tu_apply_internal_v1')!.stmt, fix.stmt, 'rollback restores the fix\'s statement byte for byte');
  // Taken out, the three pieces leave the fix's body exactly.
  const removed = body
    .replace('  run_op jsonb;\n  stop_day date;\n', '')
    .replace(/ {10}-- 20261208150000 \(반복 지울지 멈출지[\s\S]*?\n {10}if op->>'kind'='stage3\.undo'[\s\S]*?outcome := '\{"result":"kept-other"\}'::jsonb;\n {10}elsif with_series then\n/, '          if with_series then\n')
    .replace(/tu_operation_internal_(v[12])\(run_op, /g, 'tu_operation_internal_$1(op, ')
    .replace(/ {10}-- 20261208150000: a delete the server stopped[\s\S]*?\n {10}end if;\n/, '');
  assert.equal(removed, fix.body, 'nothing else changes');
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
    assert.equal(sql.match(/create or replace function/g)?.length, 1, 'one function, nothing else');
  }
  assert.match(verify, /^[\s\S]*begin read only;/);
  assert.doesNotMatch(verify.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
  assert.match(verify, /rollback;\s*$/);
  // The fix's verify (the rest of the final state) is kept: item 6's pins, ACL / RLS / guard triggers, tu_account_clear_v1.
  const fixVerify = read(`operator/${FIX1}_verify.sql`);
  const acl = fixVerify.slice(fixVerify.indexOf('do $apply_acl$'), fixVerify.indexOf('-- Emptyings kept since'));
  assert.ok(acl.length > 500 && verify.includes(acl));
  for (const [, sig, h] of fixVerify.matchAll(/^ {6}\('([a-z0-9_]+\([a-z,]*\))','([0-9a-f]{32})'\)/gm))
    assert.ok(sig === SHARED || verify.includes(`('${sig}','${h}')`), sig);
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

test('20261208150000: the generator reproduces the committed files', () => {
  const files = [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`];
  const before = files.map(read);
  execFileSync(process.execPath, [path.join(root, 'supabase/generators/20261208150000_repeat_stop.mjs')], { cwd: root, stdio: 'pipe' });
  assert.deepEqual(files.map(read), before);
});
