// 20261208120000 (fix1 P0-2, P1-1, fix3, fix4), rebased on item 6 (20261207130000) as one SQL line: pinned SQL text. No
// database here: the block function differs from the applied one only by the intended lines; tu_apply_v1 and tu_apply_v2 are
// one shared body whose with_series=false / true branches are exactly the applied v1 / item 6 v2 bodies plus the two fix
// rules; the guard pins item 6's state and the result, the rollback restores the applied statements byte for byte, the
// verify file is read-only and checks the final state, and the generators reproduce their files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(path.join(root, 'supabase', p), 'utf8').replace(/\r/g, '');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const NAME = '20261208120000_flowme_tu_fix1_v1';
const ITEM6 = '20261207130000_flowme_tu_anchor_series_v1';
const SHARED = 'tu_apply_internal_v1(text,text,boolean)';
const PIN = {
  tu_time_block_op_v1: { sig: 'tu_time_block_op_v1(jsonb,jsonb)', base: '187d1769e40eb8b2d82b1b60342dbe05', after: '0b63df1f43d6e8e0f8fbc67cdd440fda', from: 'migrations/20261202110000_flowme_tu_time_blocks_v1.sql' },
  tu_apply_v1: { sig: 'tu_apply_v1(text,text)', base: 'cb2fe1b028064d343dfa982f2040fd77', after: 'b19082f2afa4f844e96fc2b6c1755188', from: 'migrations/20261204100000_flowme_tu_batch_v14.sql' },
  tu_apply_v2: { sig: 'tu_apply_v2(text,text)', base: 'b798c3baf087775102f69d4ed8f6854b', after: '27af2be32d5309f39ffbf7857aa58ab0', from: `migrations/${ITEM6}.sql` },
} as const;
const SHARED_MD5 = 'f03faa0ea1cd96d8f33e956cabf15b2b';
const fns = (sql: string) => new Map([...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi)]
  .map(m => [m[1], { stmt: m[0], head: m[0].slice(0, m[0].indexOf(m[2])), body: m[3] }] as const));

// The two fix rules, the same lines in v1 and v2: taken out, the body is the applied one.
const blockKept = `        -- 20261208120000 (fix4): a block op's kept-other is no failure (the block stays, quietly), so it never refuses the rest.
        if phase3_compound and (result_name='conflict' or result_name='kept-other' and op->>'kind' not like 'block.%') then
          raise exception using errcode='TU001',message='exists';
        end if;
`;
const withoutFix = (body: string) => body.replace(`)
      -- 20261208120000 (fix1 P1-1): one 되돌리기 of several changes (store undoGroup) lands whole or not at all.
      or exists(select 1 from jsonb_array_elements(command->'ops') q where q ? 'undoOf' and q->>'kind'<>'task.move'));
`, `));
`).replace(blockKept, `        if phase3_compound and result_name in ('kept-other','conflict') then raise exception using errcode='TU001',message='exists'; end if;
`);
// The shared body read with with_series fixed: each `if with_series` keeps one branch (one indent less), the series rule 10
// statement and its variable exist only for true, and the phase-3 pattern is v1's or item 6's.
const dedent = (s: string) => s.replace(/^ {2}/gm, '');
function branch(body: string, on: boolean) {
  let b = body.replace(/^ {6}-- 20261208120000: v1 \(with_series false\)[^\n]*\n {6}series_unknown:=false;\n {6}if with_series then\n([\s\S]*?)^ {6}end if;\n/m,
    (_, stmt: string) => (on ? dedent(stmt) : ''));
  b = b.replace(/^( *)if with_series then\n([\s\S]*?)^\1else\n([\s\S]*?)^\1end if;\n/gm, (_, _pad, yes: string, no: string) => dedent(on ? yes : no));
  b = b.replace(`(q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)\\.' or with_series and q->>'kind' like 'series.%')`,
    on ? `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash|series)\\.'` : `q->>'kind' ~ '^(repeat|occ|memo|settings|stage3|trash)\\.'`);
  if (!on) b = b.replace(/^ {6}-- 20261207130000 \(날짜 미정 일정 보관[\s\S]*?(?=^ {6}for op in)/m, '')
    .replace('  series_unknown boolean;\n', '')
    .replace(`      if series_unknown then raise exception using errcode='TU001',message='exists'; end if;\n`, '');
  return b;
}

test('20261208120000: only the intended lines change; one shared apply body; guard, after-check, exact rollback, read-only verify', () => {
  const up = read(`migrations/${NAME}.sql`), down = read(`rollback/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const mine = fns(up), back = fns(down);
  assert.deepEqual([...mine.keys()], ['tu_time_block_op_v1', 'tu_apply_internal_v1', 'tu_apply_v1', 'tu_apply_v2']);
  assert.deepEqual([...back.keys()], ['tu_time_block_op_v1', 'tu_apply_v1', 'tu_apply_v2']);
  for (const [fn, pin] of Object.entries(PIN)) {
    const prior = fns(read(pin.from)).get(fn)!;
    assert.equal(md5(prior.body), pin.base, fn + ': base is the applied body (item 6 state)');
    assert.equal(md5(mine.get(fn)!.body), pin.after, fn + ': the new body');
    assert.equal(mine.get(fn)!.head, prior.head, fn + ': same signature and attributes');
    assert.equal(back.get(fn)!.stmt, prior.stmt, fn + ': rollback restores the applied statement byte for byte');
    assert.ok(up.includes(`('${pin.sig}','${pin.base}','${pin.after}')`), fn + ': guard pins base and result');
    assert.ok(down.includes(`('${pin.sig}','${pin.after}','${pin.base}')`), fn + ': rollback guard');
    assert.ok(up.includes(`if got is distinct from '${pin.after}' then raise exception 'BODY_DRIFT ${pin.sig}`));
    assert.ok(down.includes(`if got is distinct from '${pin.base}' then raise exception 'BODY_DRIFT ${pin.sig}`));
    assert.ok(verify.includes(`('${pin.sig}','${pin.after}')`), fn + ': verify pins the result');
  }
  // The shared body: new, invoker, no grant; absent before (guard), gone after the rollback.
  const shared = mine.get('tu_apply_internal_v1')!;
  assert.equal(md5(shared.body), SHARED_MD5);
  assert.match(shared.head, /^create or replace function flowme_private\.tu_apply_internal_v1\(batch_text text, proof text, with_series boolean\)\nreturns jsonb language plpgsql volatile security invoker set search_path = ''\nas $/);
  assert.ok(up.includes(`('${SHARED}',null::text,'${SHARED_MD5}')`) && down.includes(`('${SHARED}','${SHARED_MD5}',null::text)`));
  assert.ok(up.includes(`revoke all on function flowme_private.${SHARED} from public,anon,authenticated,service_role;`));
  assert.ok(down.includes(`drop function if exists flowme_private.${SHARED};`) && down.includes(`if got is distinct from null::text then raise exception 'BODY_DRIFT ${SHARED}`));
  assert.ok(verify.includes(`('${SHARED}','${SHARED_MD5}')`));
  // with_series false is tu_apply_v1 as applied, true is item 6's tu_apply_v2, each plus the two fix rules and nothing else.
  const v1Prior = fns(read(PIN.tu_apply_v1.from)).get('tu_apply_v1')!.body, v2Prior = fns(read(PIN.tu_apply_v2.from)).get('tu_apply_v2')!.body;
  assert.ok(branch(shared.body, false).includes(blockKept) && branch(shared.body, true).includes(blockKept), 'apply: kept-other of a block op passes');
  assert.equal(withoutFix(branch(shared.body, false)), v1Prior, 'with_series false: tu_apply_v1 plus the fix');
  assert.equal(withoutFix(branch(shared.body, true)), v2Prior, 'with_series true: item 6 tu_apply_v2 plus the fix');
  assert.doesNotMatch(branch(shared.body, false), /series|_v2\(/, 'v1 reads no series row and calls no v2 function');
  // The wrappers only call it, v1 with false and v2 with true.
  for (const [fn, on] of [['tu_apply_v1', false], ['tu_apply_v2', true]] as const)
    assert.equal(mine.get(fn)!.body.replace(/^ *--[^\n]*\n/gm, ''), `\nbegin\n  return flowme_private.tu_apply_internal_v1(batch_text, proof, ${on});\nend;\n`);
  // tu_time_block_op_v1: the delete takes an optional base and keeps a block that moved; nothing else changes.
  const block = mine.get('tu_time_block_op_v1')!.body, blockPrior = fns(read(PIN.tu_time_block_op_v1.from)).get('tu_time_block_op_v1')!.body;
  const removed = block
    .replace(/    -- 20261208120000 \(fix1 P0-2\)[^\n]*\n/, '')
    .replace(/,array\['base'\]\) or not flowme_private\.tu_text_internal_v1\(op->'id',1,160\)\n[\s\S]*?\(op->'base'->>'start'\)::numeric\+\(op->'base'->>'minutes'\)::numeric>1440\)\) then\n/,
      ") or not flowme_private.tu_text_internal_v1(op->'id',1,160) then\n")
    .replace(/    -- A block another device moved[^\n]*\n    if op \? 'base'[\s\S]*?return '\{"result":"kept-other"\}'::jsonb;\n    end if;\n/, '')
    // fix3: the put's optional base (a restore) and its kept-other branch.
    .replace(/    -- 20261208120000 \(fix3\): an optional base[^\n]*\n/, '')
    .replace(/,array\['base'\]\)\n       or \(op \? 'base'[\s\S]*?::numeric>1440\)\)\n       or op->>'target'/, ")\n       or op->>'target'")
    .replace(/  -- 20261208120000 \(fix3\): a restore[^\n]*\n  --[^\n]*\n  if op \? 'base' and not \(had_prior and prior\.deleted_at is not null[\s\S]*?return '\{"result":"kept-other"\}'::jsonb;\n  end if;\n/, '');
  assert.equal(removed, blockPrior, 'block function: base shape and the kept-other branches are the only changes');
  assert.match(block, /if op \? 'base' and not \(had_prior and prior\.deleted_at is not null and prior\.day=\(op->'base'->>'day'\)::date/, 'a restore needs the deleted block in its slot');
  assert.match(block, /tu_keys_internal_v1\(op->'base',array\['day','start','minutes'\]\)/);
  assert.doesNotMatch(block, /"reason"/, 'kept-other carries no reason (wire: a reason only with rejected)');
  for (const [sql, drops] of [[up, 0], [down, 1]] as const) {
    assert.match(sql, /revoke all on function flowme_private\.tu_time_block_op_v1\(jsonb,jsonb\) from public,anon,authenticated,service_role;/);
    const outside = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
    assert.equal(outside.match(/\bbegin;/g)?.length, 1);
    assert.ok(outside.trimEnd().endsWith('commit;'));
    assert.doesNotMatch(outside, /\bgrant\b|\btruncate\b|\bdelete from\b|\balter table\b/i);
    assert.equal(outside.match(/\bdrop\b/gi)?.length ?? 0, drops, 'only the shared body is dropped, by the rollback');
  }
  assert.ok(down.indexOf('drop function') > down.lastIndexOf('create or replace function'), 'the wrappers are restored before the shared body goes');
  assert.match(up, /APPLY_OWNER_DIFFERS/, 'the wrappers and the shared body have one owner');
  assert.match(verify, /^[\s\S]*begin read only;/);
  assert.doesNotMatch(verify.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
  assert.match(verify, /rollback;\s*$/);
});

test('one SQL line: the fix expects item 6, checks the final state, and each rollback step stops while a later step is applied', () => {
  const up = read(`migrations/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const i6up = read(`migrations/${ITEM6}.sql`), i6verify = read(`operator/${ITEM6}_verify.sql`), i6down = read(`rollback/${ITEM6}.sql`);
  // Apply order is file order: alarm 100000 → 110000 → 120000 → item 6 → fix.
  assert.ok(['20261207100000_flowme_tu_alarm_repeat_v1', '20261207110000_flowme_tu_alarm_wire_v1', '20261207120000_flowme_tu_alarm_dispatch_v1', ITEM6, NAME]
    .every((n, i, all) => i === 0 || all[i - 1] < n));
  // The guard expects item 6's v2 functions as item 6 made them (the shared body calls two of them).
  const item6Fns = fns(i6up);
  for (const fn of ['tu_operation_internal_v2', 'tu_page_internal_v2']) {
    const h = md5(item6Fns.get(fn)!.body);
    assert.ok(up.match(new RegExp(`\\('${fn}\\([a-z,]*\\)','${h}','${h}'\\)`)), fn + ' pinned unchanged');
  }
  assert.equal(md5(item6Fns.get('tu_apply_v2')!.body), PIN.tu_apply_v2.base);
  // The final verify pins everything item 6's verify pins, but tu_apply_v1 / v2, which are the wrappers now.
  const pins = [...i6verify.matchAll(/^ {6}\('([a-z0-9_]+\([a-z,]*\))','([0-9a-f]{32})'\)/gm)].map(m => [m[1], m[2]]);
  assert.ok(pins.length >= 20, 'item 6 verify pins');
  for (const [sig, h] of pins) {
    if (sig === 'tu_apply_v1(text,text)' || sig === 'tu_apply_v2(text,text)') assert.ok(!verify.includes(`('${sig}','${h}')`), sig + ' is not item 6\'s any more');
    else assert.ok(verify.includes(`('${sig}','${h}')`), sig + ' kept as item 6 made it');
  }
  // tu_account_clear_v1 with item 6, with or without alarm 03; item 6's ACL, RLS and five guard triggers, the same text.
  assert.match(verify, /got not in \('645453af51ad52c144485fba3aa76e07','cc4eb79b093e8570ee0561474e17771d'\)/);
  const acl = i6verify.slice(i6verify.indexOf('do $acl$'), i6verify.indexOf('$acl$;') + 6);
  assert.ok(acl.length > 100 && verify.includes(acl), 'item 6 ACL / RLS / trigger check in the final verify');
  for (const t of ['tu_anchor_series_guard_v1', 'tu_anchor_series_guard_trash_v1', 'tu_anchor_series_guard_purge_v1']) assert.ok(acl.includes(`'${t}')`));
  assert.match(acl, /\)<>5 then\n\s+raise exception 'ANCHOR_SERIES_GUARD_MISSING';/);
  // Item 6's verify is the stage check before the fix: once the fix is applied it stops with STAGE_PASSED, before its pins.
  assert.match(i6verify, /^-- 고침 전 단계 검사/);
  const stage = i6verify.indexOf(`if to_regprocedure('flowme_private.${SHARED}') is not null then\n    raise exception 'STAGE_PASSED`);
  assert.ok(stage > 0 && stage < i6verify.indexOf('do $guard$'));
  // Item 6's teardown stops while the fix is applied, before its lock and before anything changes.
  const hold = i6down.indexOf(`if to_regprocedure('flowme_private.${SHARED}') is not null then\n    raise exception 'HOLD: ${NAME} is applied`);
  assert.ok(hold > i6down.indexOf('begin isolation level read committed;') && hold < i6down.indexOf('lock table'));
  // Alarm 02 (tu_dispatch_stage3) and alarm 03 are not touched by the fix.
  for (const sql of [up, read(`rollback/${NAME}.sql`)]) assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /tu_dispatch_stage3|tu_alarm_|tu_account_clear_v1/);
});

test('20261208120000 and 20261207130000: the generators reproduce the committed files', () => {
  const files = [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`,
    `migrations/${ITEM6}.sql`, `rollback/${ITEM6}.sql`, `operator/${ITEM6}_precheck.sql`, `operator/${ITEM6}_verify.sql`];
  const before = files.map(read);
  for (const g of ['20261207130000_anchor_series.mjs', '20261208120000_fix1.mjs'])
    execFileSync(process.execPath, [path.join(root, 'supabase/generators', g)], { cwd: root, stdio: 'pipe' });
  assert.deepEqual(files.map(read), before);
});
