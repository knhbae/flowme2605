// 20261205090000: the morning push counts and names a subtask with a date of its own (rule A), as ownDatedSubtasks does.
// No database here: the SQL text is pinned, and a line-for-line JS reading of its cand/up/live CTEs is checked against
// compute/subtask-own.ts on fixtures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { morningText, type MorningDay } from '../../../../supabase/functions/_shared/morning/summary';
import { ownDatedSubtasks } from '../compute/subtask-own';
import type { TuTask } from '../model/types';

const read = (p: string) => readFileSync(new URL('../../../../supabase/' + p, import.meta.url), 'utf8').replace(/\r/g, '');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const BASE = '21445e5c7b3ab430f443de525b897cc9', APPLIED = '48e3db00a94964f570523d5678f063cc';
const HEAD = "create or replace function flowme_private.tu_morning_rows_internal_v1(actor uuid, today date)\nreturns jsonb language sql stable security definer set search_path = ''\nas $rows$";
function morning(sql: string) {
  const at = sql.lastIndexOf('create or replace function flowme_private.tu_morning_rows_internal_v1(');
  const stmt = sql.slice(at, sql.indexOf('$rows$;', at) + '$rows$;'.length);
  const open = stmt.indexOf('$rows$') + '$rows$'.length;
  return { stmt, body: stmt.slice(open, stmt.indexOf('$rows$', open)) };
}

test('20261205090000: guard on the 20261204110000 body, after-check, same head and ACL, exact rollback, verify', () => {
  const prev = morning(read('migrations/20261204110000_flowme_tu_morning_null_fix.sql'));
  const mig = read('migrations/20261205090000_flowme_tu_morning_subtasks.sql'), next = morning(mig);
  const rb = read('rollback/20261205090000_flowme_tu_morning_subtasks.sql'), back = morning(rb);
  const ver = read('operator/20261205090000_flowme_tu_morning_subtasks_verify.sql');
  assert.equal(md5(prev.body), BASE);
  assert.equal(md5(next.body), APPLIED);
  assert.ok(next.stmt.startsWith(HEAD) && prev.stmt.startsWith(HEAD), 'same signature, return type jsonb and attributes');
  assert.equal(back.stmt, prev.stmt, 'rollback restores the 20261204110000 statement byte for byte');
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
    assert.equal(outside.match(/create or replace function/g)?.length, 1, 'only this function');
  }
  assert.ok(ver.includes(`when '${BASE}' then 'PASS_BASE|'`) && ver.includes(`when '${APPLIED}' then 'PASS_APPLIED|'`));
  assert.match(ver, /^begin read only;$/m);
  assert.ok(ver.trimEnd().endsWith('rollback;'));
  assert.doesNotMatch(ver.replace(/--[^\n]*/g, ''), /\b(?:insert|update|delete|truncate|alter|drop|grant|create)\b/i);
});

test('20261205090000: the selection is ownDatedSubtasks; every old key and the overdue rule are kept', () => {
  const { body } = morning(read('migrations/20261205090000_flowme_tu_morning_subtasks.sql'));
  const prev = morning(read('migrations/20261204110000_flowme_tu_morning_null_fix.sql')).body;
  assert.ok(!body.includes('t.parent_id is null and'), 'the root-only filter is gone');
  assert.ok(body.includes("where t.owner_id = actor and t.deleted_at is null and t.status = 'open'\n       and (t.parent_id is null or (t.do_unit <> 'none' and t.do_date is not null))"));
  assert.ok(body.includes('from up join flowme_private.tu_tasks_v1 a on a.owner_id = actor and a.id = up.cur\n     where a.deleted_at is null and a.id <> all (up.seen)'));
  assert.ok(body.includes('where c.parent_id is null or c.id in (select up.id from up where up.cur is null)'));
  assert.ok(body.includes('left join flowme_private.tu_tasks_v1 p on p.owner_id = actor and p.id = c.parent_id'));
  const overdue = (b: string) => b.slice(b.indexOf("'overdue'"), b.indexOf("'firstDue'"));
  assert.equal(overdue(body), overdue(prev), 'the overdue test is unchanged');
  for (const key of ['owner', 'total', 'due', 'overdue', 'firstDue', 'firstTimed', 'titles', 'firstDueParent', 'titleParents'])
    assert.ok(body.includes(`'${key}', `), key);
  assert.ok(body.includes("'title', title, 'parent', parent_title"));
});

// ---- A JS reading of the SQL's cand / up / live, for one owner, against compute/subtask-own.ts ----
type Row = Pick<TuTask, 'id' | 'parent_id' | 'title' | 'status' | 'do_unit' | 'do_date' | 'do_time' | 'due_date' | 'deleted_at' | 'sort_key'> & { owner_id: string };
const ACTOR = 'me', TODAY = '2026-12-05';
function sqlLive(rows: Row[], actor: string) {
  const mine = rows.filter(r => r.owner_id === actor);
  const cand = mine.filter(t => t.deleted_at === null && t.status === 'open' && (t.parent_id === null || (t.do_unit !== 'none' && t.do_date !== null)));
  const reached = new Set<string>();
  for (const c of cand) {
    if (c.parent_id === null) continue;
    let cur: string | null = c.parent_id, seen = [c.id];
    while (cur !== null) {
      const a = mine.find(r => r.id === cur);
      if (!a || a.deleted_at !== null || seen.includes(a.id)) break;
      seen = [...seen, a.id]; cur = a.parent_id;
      if (cur === null) reached.add(c.id);
    }
  }
  return cand.filter(c => c.parent_id === null || reached.has(c.id))
    .map(c => ({ ...c, parent_title: c.parent_id === null ? null : mine.find(p => p.id === c.parent_id)!.title }));
}
const row = (id: string, o: Partial<Row> = {}): Row => ({ id, owner_id: ACTOR, parent_id: null, title: id, status: 'open', do_unit: 'none', do_date: null,
  do_time: null, due_date: null, deleted_at: null, sort_key: id, ...o });
const FIXTURE: Row[] = [
  row('move', { do_unit: 'day', do_date: TODAY }),
  row('own-today', { parent_id: 'move', do_unit: 'day', do_date: TODAY, do_time: '09:00:00', title: '견적 받기' }),
  row('undated', { parent_id: 'move' }),
  row('undated-due', { parent_id: 'move', due_date: TODAY }),
  row('own-skipped', { parent_id: 'move', do_unit: 'day', do_date: TODAY, status: 'skipped' }),
  row('own-deleted', { parent_id: 'move', do_unit: 'day', do_date: TODAY, deleted_at: '2026-12-04T00:00:00Z' }),
  row('gone', { do_unit: 'day', do_date: TODAY, deleted_at: '2026-12-04T00:00:00Z' }),
  row('own-under-gone', { parent_id: 'gone', do_unit: 'day', do_date: TODAY }),
  row('mid', { parent_id: 'gone' }),
  row('own-under-gone-root', { parent_id: 'mid', do_unit: 'day', do_date: TODAY }),
  row('done-parent', { status: 'done' }),
  row('own-under-done', { parent_id: 'done-parent', do_unit: 'week', do_date: '2026-11-30' }),
  row('own-orphan', { parent_id: 'nowhere', do_unit: 'day', do_date: TODAY }),
  row('loop-a', { parent_id: 'loop-b', do_unit: 'day', do_date: TODAY }),
  row('loop-b', { parent_id: 'loop-a' }),
  row('own-other-owner', { parent_id: 'theirs', do_unit: 'day', do_date: TODAY }),
  row('theirs', { owner_id: 'them' }),
];

test('own-dated subtask in, undated subtask out, deleted parent or root out, skipped out: SQL reading = ownDatedSubtasks', () => {
  const live = sqlLive(FIXTURE, ACTOR);
  const subs = live.filter(r => r.parent_id !== null).map(r => r.id).sort();
  assert.deepEqual(subs, ['own-today', 'own-under-done']);
  const mine = FIXTURE.filter(r => r.owner_id === ACTOR) as unknown as TuTask[];
  assert.deepEqual(ownDatedSubtasks(mine).filter(s => s.task.status === 'open').map(s => s.task.id).sort(), subs, 'the app picks the same subtasks');
  assert.equal(live.find(r => r.id === 'own-today')!.parent_title, 'move');
  assert.equal(live.find(r => r.id === 'move')!.parent_title, null);
  for (const out of ['undated', 'undated-due', 'own-skipped', 'own-deleted', 'own-under-gone', 'own-under-gone-root', 'own-orphan', 'loop-a', 'own-other-owner'])
    assert.ok(!live.some(r => r.id === out), out);
});

test('the morning text names the task above a subtask, and an old payload reads as before', () => {
  const live = sqlLive(FIXTURE, ACTOR);
  const today = live.filter(r => (r.do_unit === 'day' && r.do_date === TODAY) || r.due_date === TODAY)
    .sort((a, b) => Number(a.do_time === null) - Number(b.do_time === null) || (a.do_time ?? '').localeCompare(b.do_time ?? '')
      || a.sort_key.localeCompare(b.sort_key) || a.id.localeCompare(b.id)); // order by do_time nulls last, sort_key, id
  assert.deepEqual(today.map(r => r.id), ['own-today', 'move']);
  const timed = today.find(r => r.do_time)!;
  const day: MorningDay = { total: today.length, due: 0, overdue: 0, firstDue: null, firstDueParent: null,
    firstTimed: { time: timed.do_time!.slice(0, 5), title: timed.title, parent: timed.parent_title },
    titles: today.slice(0, 2).map(r => r.title), titleParents: today.slice(0, 2).map(r => r.parent_title) };
  assert.deepEqual(morningText(day), { title: '오늘 할 일 2개', body: '09:00 견적 받기 · ↳ move\n그 밖에 1개' });
  assert.deepEqual(morningText({ ...day, firstTimed: null }), { title: '오늘 할 일 2개', body: '오늘: 견적 받기 · ↳ move, move' });
  assert.deepEqual(morningText({ total: 2, due: 1, overdue: 0, firstDue: '서류 내기', firstDueParent: '이사 준비', firstTimed: null, titles: [] }),
    { title: '오늘 할 일 2개 · 마감 1개', body: '마감: 서류 내기 · ↳ 이사 준비\n그 밖에 1개' });
  assert.equal(morningText({ total: 1, due: 1, overdue: 0, firstDue: 'a', firstDueParent: '   ', firstTimed: null, titles: [] })!.body, '마감: a · ↳ 제목 없음');
  // Same title above and below: the second line still shows when the parents differ.
  assert.equal(morningText({ total: 2, due: 1, overdue: 0, firstDue: '자료', firstDueParent: null, firstTimed: { time: '10:00', title: '자료', parent: '발표' }, titles: [] })!.body,
    '마감: 자료\n10:00 자료 · ↳ 발표');
  // The 20261204110000 payload has no parent keys: the text is what it was.
  assert.deepEqual(morningText({ total: 2, due: 0, overdue: 0, firstDue: null, firstTimed: { time: '09:00', title: '견적 받기' }, titles: ['견적 받기', 'move'] }),
    { title: '오늘 할 일 2개', body: '09:00 견적 받기\n그 밖에 1개' });
});
