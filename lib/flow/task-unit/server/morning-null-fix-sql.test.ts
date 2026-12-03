// Codex int-v14 r6 FIX 1: 20261204110000 counts a task with own_values NULL as overdue again in the morning push. The
// 20261204100000 body read `not (own_values ? 'milestone')`, which is NULL (so WHERE drops the row) when own_values is NULL.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { overdueList } from '../compute/overdue';
import { isMilestone } from '../model/task-base';
import type { TuTask } from '../model/types';

const read = (p: string) => readFileSync(new URL('../../../../supabase/' + p, import.meta.url), 'utf8').replace(/\r/g, '');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const SIG = 'tu_morning_rows_internal_v1(uuid,date)';
const BASE = '89b07f59c3fdc28af52d04d4b3409d66', APPLIED = '21445e5c7b3ab430f443de525b897cc9';
/** The morning function's statement (create … $rows$;) and its body (prosrc) in `sql`; the last definition wins. */
function morning(sql: string) {
  const at = sql.lastIndexOf('create or replace function flowme_private.tu_morning_rows_internal_v1(');
  const stmt = sql.slice(at, sql.indexOf('$rows$;', at) + '$rows$;'.length);
  const open = stmt.indexOf('$rows$') + '$rows$'.length;
  return { stmt, body: stmt.slice(open, stmt.indexOf('$rows$', open)) };
}
const OLD = "not (own_values ? 'milestone')", NEW = "not (coalesce(own_values, '{}'::jsonb) ? 'milestone')";

test('20261204110000: only the milestone test changes, md5 pinned in the guard, after-check, verify and rollback', () => {
  const v14 = morning(read('migrations/20261204100000_flowme_tu_batch_v14.sql'));
  const mig = read('migrations/20261204110000_flowme_tu_morning_null_fix.sql'), fix = morning(mig);
  const rb = read('rollback/20261204110000_flowme_tu_morning_null_fix.sql'), back = morning(rb);
  const ver = read('operator/20261204110000_flowme_tu_morning_null_fix_verify.sql');
  assert.equal(md5(v14.body), BASE);
  assert.equal(fix.stmt, v14.stmt.replace(OLD, NEW), 'the same statement but for the one expression');
  assert.equal(md5(fix.body), APPLIED);
  assert.equal(back.stmt, v14.stmt);
  assert.equal(md5(back.body), BASE);
  assert.ok(!fix.body.includes('own_values ?'), 'no bare own_values ? left');
  assert.match(mig, new RegExp(`got is distinct from '${BASE}' and got is distinct from '${APPLIED}' then\\n    raise exception 'BASE_CHANGED`));
  assert.match(mig, new RegExp(`AFTER_MISMATCH tu_morning_rows_internal_v1\\(uuid,date\\) expected ${APPLIED}`));
  assert.match(rb, new RegExp(`got is distinct from '${APPLIED}' and got is distinct from '${BASE}' then`));
  assert.match(rb, new RegExp(`AFTER_MISMATCH tu_morning_rows_internal_v1\\(uuid,date\\) expected ${BASE}`));
  for (const sql of [mig, rb]) {
    assert.match(sql, /revoke all on function flowme_private\.tu_morning_rows_internal_v1\(uuid, date\) from public, anon, authenticated, service_role;/);
    const outside = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
    assert.equal(outside.match(/\bbegin;/g)?.length, 1);
    assert.ok(outside.trimEnd().endsWith('commit;'));
    assert.doesNotMatch(outside, /\b(?:insert|update|delete|truncate|alter|drop|grant)\b/i);
  }
  assert.ok(ver.includes(`when '${BASE}' then 'PASS_BASE|'`) && ver.includes(`when '${APPLIED}' then 'PASS_APPLIED|'`));
  assert.match(ver, /^begin read only;$/m);
  assert.ok(ver.trimEnd().endsWith('rollback;'));
  assert.doesNotMatch(ver.replace(/--[^\n]*/g, ''), /\b(?:insert|update|delete|truncate|alter|drop|grant|create)\b/i);
  assert.ok(ver.includes(SIG));
});

// SQL's three-valued logic for the one WHERE term that changed: `?` on a NULL left side is NULL, NOT NULL is NULL, and
// WHERE keeps a row only when the whole condition is true.
type Sql3 = boolean | null;
const has = (own: Record<string, unknown> | null, key: string): Sql3 => own === null ? null : key in own;
const not = (x: Sql3): Sql3 => x === null ? null : !x;
const and = (a: Sql3, b: Sql3): Sql3 => a === false || b === false ? false : a === null || b === null ? null : true;
const coalesce = (own: Record<string, unknown> | null) => own ?? {};

test('a row with own_values NULL: dropped by the 20261204100000 term, counted by 20261204110000 as by the app', () => {
  const TODAY = '2026-12-03';
  const row = (id: string, own: Record<string, unknown> | null): TuTask => ({ id, title: id, status: 'open', parent_id: null, deleted_at: null,
    do_unit: 'day', do_date: '2026-11-30', do_time: null, due_date: null, own_values: own, postpone_count: 0, sort_key: id } as unknown as TuTask);
  const rows = [row('null-own', null), row('empty-own', {}), row('place-own', { place: '집' }), row('milestone', { milestone: true })];
  const late = true; // each row's day ended 11/30, before today, with no due date
  const before = rows.filter(r => and(not(has(r.own_values as never, 'milestone')), late) === true).map(r => r.id);
  const after = rows.filter(r => and(not(has(coalesce(r.own_values as never), 'milestone')), late) === true).map(r => r.id);
  assert.deepEqual(before, ['empty-own', 'place-own'], 'the bug: NULL own_values is not counted');
  assert.deepEqual(after, ['null-own', 'empty-own', 'place-own']);
  assert.equal(isMilestone(null), false);
  assert.deepEqual(overdueList(rows, TODAY).items.map(i => i.id).sort(), [...after].sort(), 'the app counts the same rows');
});
