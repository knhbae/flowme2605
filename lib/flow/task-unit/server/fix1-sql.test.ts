// 20261208120000 (fix1 P0-2, P1-1): pinned SQL text. No database here: the two replaced bodies differ from the applied ones
// only by the intended lines, the guard pins base and result, the rollback restores the applied statements byte for byte,
// the verify file is read-only, and the generator reproduces the three files.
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
const PIN = {
  tu_time_block_op_v1: { base: '187d1769e40eb8b2d82b1b60342dbe05', after: '0b63df1f43d6e8e0f8fbc67cdd440fda', from: 'migrations/20261202110000_flowme_tu_time_blocks_v1.sql' },
  tu_apply_v1: { base: 'cb2fe1b028064d343dfa982f2040fd77', after: '0c4c509d832a90e1a5d1a45e20d64fbf', from: 'migrations/20261204100000_flowme_tu_batch_v14.sql' },
} as const;
const fns = (sql: string) => new Map([...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+flowme_private\.([a-z0-9_]+)\s*\([^)]*\)\s*returns[\s\S]*?\bas\s+(\$[a-z_]*\$)([\s\S]*?)\2\s*;/gi)]
  .map(m => [m[1], { stmt: m[0], body: m[3] }] as const));

test('20261208120000: only the intended lines change; guard, after-check, exact rollback, read-only verify', () => {
  const up = read(`migrations/${NAME}.sql`), down = read(`rollback/${NAME}.sql`), verify = read(`operator/${NAME}_verify.sql`);
  const mine = fns(up), back = fns(down);
  assert.deepEqual([...mine.keys()], ['tu_time_block_op_v1', 'tu_apply_v1']);
  assert.deepEqual([...back.keys()], ['tu_time_block_op_v1', 'tu_apply_v1']);
  for (const [fn, pin] of Object.entries(PIN)) {
    const prior = fns(read(pin.from)).get(fn)!;
    assert.equal(md5(prior.body), pin.base, fn + ': base is the applied body');
    assert.equal(md5(mine.get(fn)!.body), pin.after, fn + ': the new body');
    assert.equal(back.get(fn)!.stmt, prior.stmt, fn + ': rollback restores the applied statement byte for byte');
    assert.ok(up.includes(`('${fn}(${fn === 'tu_apply_v1' ? 'text,text' : 'jsonb,jsonb'})','${pin.base}','${pin.after}')`), fn + ': guard pins base and result');
    assert.ok(down.includes(`'${pin.after}','${pin.base}')`), fn + ': rollback guard');
    assert.match(up, new RegExp(`if got is distinct from '${pin.after}' then raise exception 'BODY_DRIFT ${fn}`));
    assert.match(down, new RegExp(`if got is distinct from '${pin.base}' then raise exception 'BODY_DRIFT ${fn}`));
    assert.ok(verify.includes(`'${pin.after}')`), fn + ': verify pins the result');
  }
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
  // tu_apply_v1: one more term in phase3_compound; fix4: a block op's kept-other does not refuse the command.
  const apply = mine.get('tu_apply_v1')!.body, applyPrior = fns(read(PIN.tu_apply_v1.from)).get('tu_apply_v1')!.body;
  const blockKept = `        -- 20261208120000 (fix4): a block op's kept-other is no failure (the block stays, quietly), so it never refuses the rest.
        if phase3_compound and (result_name='conflict' or result_name='kept-other' and op->>'kind' not like 'block.%') then
          raise exception using errcode='TU001',message='exists';
        end if;
`;
  assert.ok(apply.includes(blockKept), 'apply: kept-other of a block op passes');
  assert.equal(apply.replace(`)
      -- 20261208120000 (fix1 P1-1): one 되돌리기 of several changes (store undoGroup) lands whole or not at all.
      or exists(select 1 from jsonb_array_elements(command->'ops') q where q ? 'undoOf' and q->>'kind'<>'task.move'));
`, `));
`).replace(blockKept, `        if phase3_compound and result_name in ('kept-other','conflict') then raise exception using errcode='TU001',message='exists'; end if;
`), applyPrior, 'apply: the undoOf term and the block kept-other check are the only changes');
  for (const sql of [up, down]) {
    assert.match(sql, /revoke all on function flowme_private\.tu_time_block_op_v1\(jsonb,jsonb\) from public,anon,authenticated,service_role;/);
    const outside = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
    assert.equal(outside.match(/\bbegin;/g)?.length, 1);
    assert.ok(outside.trimEnd().endsWith('commit;'));
    assert.doesNotMatch(outside, /\bgrant\b|\bdrop\b|\btruncate\b|\bdelete from\b|\balter table\b/i);
  }
  assert.match(verify, /^[\s\S]*begin read only;/);
  assert.doesNotMatch(verify.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
  assert.match(verify, /rollback;\s*$/);
});

test('20261208120000: the generator reproduces the committed files', () => {
  const before = [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`].map(read);
  execFileSync(process.execPath, [path.join(root, 'supabase/generators/20261208120000_fix1.mjs')], { cwd: root, stdio: 'pipe' });
  const after = [`migrations/${NAME}.sql`, `rollback/${NAME}.sql`, `operator/${NAME}_verify.sql`].map(read);
  assert.deepEqual(after, before);
});
