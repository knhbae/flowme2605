// 묶음 v1.4 ON (12/3): the DB rollback of 20261204100000 puts back the six bodies that migration replaced, byte for byte,
// stops while rows written under FLOWME_TU_DATES_WRITE hold a new key, and changes no rows.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL('../../../../supabase/' + p, import.meta.url), 'utf8').replace(/\r/g, '');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
/** Every function body in `sql` by name: the text between its dollar quotes (prosrc). The last definition wins. */
function bodies(sql: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of sql.matchAll(/create (?:or replace )?function flowme_private\.(\w+)\s*\(/gi)) {
    const rest = sql.slice(m.index! + m[0].length);
    const as = /\bas\s+(\$\w*\$)/i.exec(rest)!;
    const start = as.index + as[0].length;
    out.set(m[1], rest.slice(start, rest.indexOf(as[1], start)));
  }
  return out;
}
const SIX: [name: string, signature: string, prior: string][] = [
  ['tu_own_values_valid_v1', 'tu_own_values_valid_v1(jsonb,boolean)', '20261202100000_flowme_tu_links_v1.sql'],
  ['tu_repeat_valid_stage3', 'tu_repeat_valid_stage3(jsonb)', '20261202100000_flowme_tu_links_v1.sql'],
  ['tu_flow_project_v1', 'tu_flow_project_v1(text,text)', '20261124140000_flowme_tu_progress_v1.sql'],
  ['tu_morning_rows_internal_v1', 'tu_morning_rows_internal_v1(uuid,date)', '20261123090000_flowme_tu_morning_push_v1.sql'],
  ['tu_folder_stage2', 'tu_folder_stage2(jsonb,jsonb)', '20261118132420_flowme_tu_stage2.sql'],
  ['tu_apply_v1', 'tu_apply_v1(text,text)', '20261118142210_flowme_tu_send_stop_v1.sql'],
];

test('rollback 20261204100000: each of the six bodies is the one the migration replaced, guarded and checked again after', () => {
  const mig = read('migrations/20261204100000_flowme_tu_batch_v14.sql'), rb = read('rollback/20261204100000_flowme_tu_batch_v14.sql');
  const applied = bodies(mig), back = bodies(rb);
  assert.deepEqual([...back.keys()].sort(), SIX.map(s => s[0]).sort());
  for (const [name, signature, prior] of SIX) {
    const base = md5(bodies(read('migrations/' + prior)).get(name)!), now = md5(applied.get(name)!);
    assert.notEqual(base, now, name);
    assert.equal(md5(back.get(name)!), base, name + ': rollback body = ' + prior);
    // The migration's guard named the same base, so production held it before 12/3 (precheck PASS_BASE).
    assert.ok(mig.includes(`'${base}'`), name);
    // The morning function may also hold 20261204110000's body (own_values NULL fix); it goes back to its base the same way.
    const accepted = name === 'tu_morning_rows_internal_v1'
      ? [now, md5(bodies(read('migrations/20261204110000_flowme_tu_morning_null_fix.sql')).get(name)!), base] : [now, base];
    const at = rb.indexOf(`to_regprocedure('flowme_private.${signature}')`), check = rb.slice(at, rb.indexOf('raise exception', at));
    assert.deepEqual([...check.matchAll(/got is distinct from '([0-9a-f]{32})'/g)].map(m => m[1]), accepted, name + ': guard takes these bodies only');
    assert.match(rb, new RegExp(`AFTER_MISMATCH ${signature.replace(/[()]/g, '\\$&')} expected ${base}`), name);
  }
});

test('rollback 20261204100000: stops on every new key, one transaction, no row or table change, same ACL', () => {
  const rb = read('rollback/20261204100000_flowme_tu_batch_v14.sql');
  const guard = rb.slice(rb.indexOf('do $guard$'), rb.indexOf('$guard$;'));
  for (const key of ['base', 'due_base', 'milestone', 'checks', 'section', 'months', 'from', 'calendar', 'leap', 'anchors', 'sections',
    'anchorKey', 'sectionKey', 'dueDate', 'fixed']) assert.ok(guard.includes(`'${key}'`), key);
  assert.ok(guard.indexOf('NEW_DATE_ROWS_EXIST') > 0 && guard.indexOf('NEW_DATE_ROWS_EXIST') < guard.indexOf('CLOSED_FOLDERS'));
  assert.match(guard, /raise notice 'CLOSED_FOLDERS %'/, 'closed_on rows are counted, not a stop');
  // Outside the function bodies: begin … commit once, the locks, no DML or DDL beyond the six replacements and revokes.
  const outside = rb.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '').replace(/--[^\n]*/g, '');
  assert.equal(outside.match(/\bbegin;/g)?.length, 1);
  assert.equal(outside.match(/\bcommit;/g)?.length, 1);
  assert.ok(outside.trimEnd().endsWith('commit;'));
  assert.doesNotMatch(outside, /\b(?:insert|update|delete|truncate|alter|drop|grant|rollback)\b/i);
  assert.equal(outside.match(/create or replace function/g)?.length, 6);
  assert.match(outside, /lock table flowme_private\.tu_accounts_v1 in exclusive mode;/);
  assert.match(outside, /flowme_private\.tu_flow_versions_v1\s+in share row exclusive mode;/);
  for (const [name] of SIX.filter(s => s[0] !== 'tu_apply_v1')) assert.match(outside, new RegExp(`revoke all on function flowme_private\\.${name}\\(`), name);
  assert.doesNotMatch(outside, /revoke all on function flowme_private\.tu_apply_v1/, 'tu_apply_v1 keeps execute to authenticated');
});
