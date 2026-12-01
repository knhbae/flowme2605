// Codex detail-move 62e8afbd FIX (12/2): no date, time or memo is lost when a 하위 할 일 moves or a round is detached.
// 1. A 하위 할 일 with its own date keeps its date and time when it goes under another task; the preview says so.
// 2. 따로 떼어 내기 / 위로 빼기 / 다른 폴더로 keep a 하위 할 일's own date and time.
// 3. 정리's 다른 할 일 아래로 holds 결정 #7 (no task with 하위 할 일) — the rule the sheet checks (underBlocked).
// 4. A detached round keeps its '이번만' memo whole when both memos pass the limit.
// 6. The 다른 할 일 아래로 notice waits for the server (track), it never says 옮겼어요 before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { detachTask } from '../../../../lib/flow/task-unit/actions/commands';
import { liftOps, moveToFolderOps, nestSummary, nestUnderOps } from '../../../../lib/flow/task-unit/actions/organize';
import { TU_MEMO_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { DETACH_MEMO_TOO_LONG, detachedMemo } from '../../../../lib/flow/task-unit/repeat/memo';
import { underCandidates, underCommand, underPreview } from './under-pick';
import { underBlocked } from './under-words';

const DAY = '2026-12-02';
const mk = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f-a', title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: '10:00:00', memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const folder = (id: string, title: string) => ({ id, title, sort_key: id, parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder);
function data(tasks: TuTask[]) {
  return {
    deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [folder('f-a', '집'), folder('f-b', '회사')], getRepeats: () => [], subscribe: () => () => {},
  } as unknown as TuStore;
}
// 보고서 (12/2 10:00) with 범위 적기 (follows) and 자료 찾기 (its own 12/4 14:30); 발표 (12/3) to go under.
const world = () => [
  mk('report', '보고서'),
  mk('follow', '범위 적기', { parent_id: 'report', folder_id: null, do_unit: 'none', do_date: null, do_time: null }),
  mk('own', '자료 찾기', { parent_id: 'report', folder_id: null, do_date: '2026-12-04', do_time: '14:30:00' }),
  mk('talk', '발표', { do_date: '2026-12-03', do_time: null }),
  mk('other', '다른 일', { do_date: '2026-12-04', do_time: null, folder_id: 'f-b' }),
];
const moves = (ops: TuOp[], id: string) => ops.filter(op => op.kind === 'task.move' && op.id === id);

test('P1 1: a 하위 할 일 with its own date keeps date and time under another task; the preview and ranking read its own day', () => {
  const d = data(world());
  const ops = nestUnderOps(d, ['own'], 'talk', DAY);
  assert.equal(moves(ops, 'own').length, 0, 'no task.move: 12/4 14:30 stays');
  assert.ok(ops.some(op => op.kind === 'task.set' && op.group === 'parent' && op.id === 'own' && op.value.parent_id === 'talk'));
  const p = underPreview(d, ['own'], 'talk');
  assert.equal(p.rows.find(r => r.key === 'when')!.value, '따로 정한 12/4 14:30 그대로');
  assert.equal(p.rows.find(r => r.key === 'timetable')!.value, '바뀌는 것 없어요');
  // A follower still follows its new task, and the preview says that.
  assert.equal(moves(nestUnderOps(d, ['follow'], 'talk', DAY), 'follow').length, 0, 'already dateless');
  assert.match(underPreview(d, ['follow'], 'talk').rows[0].value, /^위를 따라 12\/2 → 위를 따라 12\/3/);
  // Mixed: say both.
  assert.equal(underPreview(d, ['own', 'follow'], 'talk').rows[0].value, '1개는 위를 따라 12/3, 1개는 따로 정한 날짜 그대로');
  // Ranking: same day as its own 12/4 first (다른 일), not its task's 12/2.
  assert.equal(underCandidates(d, ['own'])[0].id, 'other');
  // 정리's confirmation counts it as kept.
  assert.deepEqual(nestSummary(d, ['own'], 'talk').ownKept, 1);
  assert.deepEqual(nestSummary(d, ['own'], 'talk').dated, []);
});

test('P1 2: 따로 떼어 내기 · 위로 빼기 · 다른 폴더로 keep a 하위 할 일\'s own date and time; a follower takes its task\'s', () => {
  const d = data(world());
  for (const ops of [detachTask(d, d.getTask('own')!, DAY), liftOps(d, 'own', DAY)]) {
    assert.equal(moves(ops, 'own').length, 0, 'own 12/4 14:30 stays');
    const parent = ops.find(op => op.kind === 'task.set' && op.group === 'parent' && op.id === 'own');
    assert.ok(parent && parent.kind === 'task.set' && parent.value.parent_id === null);
    assert.ok(ops.some(op => op.kind === 'task.set' && op.group === 'folder' && op.id === 'own' && op.value.folder_id === 'f-a'), 'its task\'s folder');
  }
  const toFolder = moveToFolderOps(d, ['own'], 'f-b', DAY);
  assert.equal(moves(toFolder, 'own').length, 0);
  assert.ok(toFolder.some(op => op.kind === 'task.set' && op.group === 'folder' && op.id === 'own' && op.value.folder_id === 'f-b'));
  // A follower lands on its task's date and time, as before.
  const f = moves(detachTask(d, d.getTask('follow')!, DAY), 'follow')[0];
  assert.ok(f && f.kind === 'task.move');
  assert.deepEqual(f.kind === 'task.move' && f.to, { do_unit: 'day', do_date: DAY, do_time: '10:00:00' });
});

test('P1 3: 정리\'s 다른 할 일 아래로 checks 결정 #7 (a task with 하위 할 일 is blocked)', () => {
  const d = data(world());
  assert.equal(underBlocked(d.getTasks(), ['report']), true);
  assert.equal(underBlocked(d.getTasks(), ['talk']), false);
  const src = fs.readFileSync(path.join(__dirname, '../folders/OrganizeMode.tsx'), 'utf8');
  assert.match(src, /underBlocked\(store\.getTasks\(\), bar\.ids\)\) say\(UNDER_BLOCK/, 'the 고르기 bar button');
  assert.match(src, /!underBlocked\(store\.getTasks\(\), target\.ids\) && canNestUnder/, 'the place list');
  assert.match(src, /sheet\?\.type === 'under' && underBlocked\(store\.getTasks\(\), sheet\.ids\)/, 'the confirmation');
});

test('P1 4 (a2a38062 FIX 3): a detached round keeps both memos whole; past the limit together it is refused, nothing dropped', () => {
  const all = '가'.repeat(15000), once = '나'.repeat(15000);
  assert.throws(() => detachedMemo({ memo: all }, { memo: once }), (e: unknown) => e instanceof RangeError && e.message === DETACH_MEMO_TOO_LONG);
  const fits = detachedMemo({ memo: '가'.repeat(10000) }, { memo: '나'.repeat(9999) })!;
  assert.equal([...fits].length, TU_MEMO_LIMIT, 'exactly the limit: both whole');
  assert.equal(detachedMemo({ memo: '큰 것' }, { memo: '쿠폰' }), '큰 것\n쿠폰', 'short: both, series first');
  assert.equal(detachedMemo({ memo: '같음' }, { memo: '같음' }), '같음');
  assert.equal(detachedMemo({ memo: null }, { memo: once }), once);
  assert.equal(detachedMemo({ memo: null }, { memo: null }), null);
});

test('P2 6: the 다른 할 일 아래로 notice waits on every row it touches (저장 믿음)', () => {
  const d = data(world());
  const made = underCommand(d, ['talk'], 'other', DAY)!;
  assert.deepEqual(made.snack.track, [...new Set(made.ops.map(op => op.id))]);
  assert.equal(made.snack.pending, '옮기는 중이에요');
});
