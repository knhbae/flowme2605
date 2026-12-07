// next12 D (12/5 피드백 "모바일에서 시간표에서 할일은 날짜 옮기기 어렵네"): the phone block sheet's '다른 날로 옮기기' opens
// the list ⋯'s date sheet (the same move, notice and 되돌리기); a repeat block offers '이번만 다른 날로' (the repeat row's
// 이번만 옮기기). The moves themselves run on a real store: one slot, several slots, a followed task, a repeat, 되돌리기.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { followOffer, linkDays, movedLinks } from '../../../../lib/flow/task-unit/actions/after-move';
import { taskAfterOp } from '../../../../lib/flow/task-unit/actions/after-commands';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { timetableDay, type TtTimed } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { MobileTimetable } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const { TaskActionsProvider } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
const actions = req('./timetable-actions') as typeof import('./timetable-actions');

const DAY = '2026-12-05', LATER = '2026-12-07';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null,
  first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
const mkRepeat = (id: string, title: string, time: string | null): TuRepeat => ({
  id, title, memo: null, folder_id: null, time, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ext: {},
  delete_batch: null, origin: null, groups: {},
} as TuRepeat);
const hm = (time: string | null | undefined) => { const m = parseTimeMinutes(time); return m === null ? null : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

test('다른 날로 옮기기: offered for an open task block (its own time, or several slots), 이번만 다른 날로 for a repeat today or later', () => {
  const t = mkTask('t', '세탁기', { do_time: '10:00:00' });
  const item = (over: Partial<Extract<TtTimed, { kind: 'task' }>>, task: TuTask = t): TtTimed =>
    ({ kind: 'task', key: task.id, task, title: task.title, folderId: null, startMin: 600, durationInfo: { kind: 'none' }, done: false, slotKind: 'main', ...over }) as TtTimed;
  const kind = (it: TtTimed, day = DAY) => actions.ttDateMoveKind(it, day, DAY);
  assert.equal(kind(item({})), 'task', 'its own time: the block goes along');
  assert.equal(kind(item({ slotKind: 'block', slotTotal: 2, key: 'blk|b1' })), 'task', 'several slots: as the list moves it');
  assert.equal(kind(item({ slotKind: 'block', slotTotal: 1, key: 'blk|b1' })), null, 'a lone time block is not carried by the move');
  assert.equal(kind(item({ done: true })), null, 'done');
  assert.equal(kind(item({}, { ...t, status: 'done' })), null);
  assert.equal(kind(item({}, mkTask('w', '이번 주', { do_unit: 'week' }))), null, 'a week task');
  assert.equal(kind(item({}, { ...t, ext: { ongoing: { mode: 'active', started_on: DAY, active_since: DAY } } })), null, '하는 중: its blocks may sit on any day');
  const rep = (done = false): TtTimed => ({ kind: 'repeat', key: 'rep|r|' + DAY, repeat: mkRepeat('r', '영양제', '07:00'), day: DAY, title: '영양제', folderId: null,
    startMin: 420, durationInfo: { kind: 'none' }, done }) as unknown as TtTimed;
  assert.equal(kind(rep()), 'once');
  assert.equal(kind(rep(), '2026-12-04'), null, 'a past day: 밀린 일 moves it');
  assert.equal(kind(rep(true)), null);
});

const work = { id: 'f-work', title: '벤처 투자', sort_key: 'B', color: 'indigo', deleted_at: null } as unknown as TuFolder;
function fakeStore(tasks: TuTask[], repeats: TuRepeat[] = []): TuStore {
  return { owner: 'o', deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [work], getRepeats: () => repeats, getOccurrences: () => [], getDayRecords: () => [], getRecordNotes: () => [], getHeld: () => [],
    subscribe: () => () => {}, subscribeStatus: () => () => {}, peekUndo: () => null } as unknown as TuStore;
}
function sheet(tasks: TuTask[], repeats: TuRepeat[], key: string, provider = true) {
  const store = fakeStore(tasks, repeats);
  const tt = React.createElement(MobileTimetable, { store, tasks, repeats, occurrences: [], paused: new Set<string>(), today: DAY, day: DAY,
    setDay: () => {}, showLine: () => {}, nowMinutes: 9 * 60, initialSheet: { kind: 'block', key } });
  return renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    provider ? React.createElement(TaskActionsProvider, { store, children: tt }) : tt)).replace(/<!-- -->/g, '');
}

test('블록 시트: 다른 날로 옮기기 · 시각은 그대로, below 시간 더 잡기 (B 1단계 순서); a repeat block reads 이번만 다른 날로', () => {
  const t = mkTask('t', '세탁기 돌리기', { do_time: '10:00:00', folder_id: 'f-work' });
  const html = sheet([t], [], 't');
  assert.match(html, /data-v4-tt-act="date"[^>]*>다른 날로 옮기기<small>시각은 그대로<\/small><\/button>/);
  const at = html.indexOf('data-v4-tt-act="date"'), extra = html.indexOf('data-v4-tt-act="extra"');
  assert.ok(at > 0 && extra > 0 && extra < at, 'B 1단계 (mockup B ①): 시간 더 잡기 comes first');
  assert.ok(html.indexOf('data-v4-tt-act="done"') < extra, '끝내기 stays first');
  assert.doesNotMatch(sheet([{ ...t, status: 'done', done_on: DAY }], [], 't'), /data-v4-tt-act="date/, 'a done block: no move');
  assert.doesNotMatch(sheet([t], [], 't', false), /data-v4-tt-act="date"/, 'no task actions (no list sheet to open): not offered');
  const r = mkRepeat('r', '영양제 먹기', '07:00');
  const rh = sheet([], [r], 'rep|r|' + DAY);
  assert.match(rh, /data-v4-tt-act="date-once"[^>]*>이번만 다른 날로<small>이번만 일반 할 일이 돼요 · 시각은 그대로<\/small><\/button>/);
  assert.doesNotMatch(rh, /data-v4-tt-act="date"/);
  // The row opens the list ⋯'s 날짜 고르기 sheet (MoveSheet with its calendar) through the same path, so the notice and 되돌리기
  // are the list's; the repeat row opens the repeat row's 이번만 옮기기 sheet (D4Sheet + QuickDayList) and its notice.
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes("onClick={() => { close(); actions.moveWhen(item.task.id, 'pick'); }}"));
  const ta = fs.readFileSync(path.join(__dirname, '../actions/TaskActions.tsx'), 'utf8');
  assert.ok(ta.includes("if(quick==='pick'){start([task.id],'move');if(preview)setTransfer(old=>old?{...old,calendar:true}:old);return;}"));
  assert.match(src, /<D4Sheet title="옮기기" label="이번만 옮기기" close=\{\(\) => setOnce\(null\)\}>\s*<p className=\{s\.sub\}>이번 회차만 일반 할 일로 떼어 옮깁니다\.<\/p>\s*<QuickDayList/);
  assert.match(src, /snack\(\{ text: res\.text, duration: 7000, undo: \{ firstOpId: res\.ops\[0\]\.opId \},\s*subLink: canDetail \? \{ prefix: DETACH_SUB_PREFIX, label: DETACH_SUB_LINK/);
});

// ---- the moves on a real store ----
const owner = 'tt-date-move-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function realStore() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
}
type Real = Awaited<ReturnType<typeof realStore>>;
const timed = (s: Real, day: string) => timetableDay({ tasks: s.getTasks(), repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day, today: DAY,
  timeBlocks: s.getTimeBlocks?.() }).timed;
/** What the list's 날짜 고르기 commits for one task (TaskActions deliver → transferTasks), the time left as it is. */
async function moveDay(s: Real, id: string, day: string) {
  const ops = transferTasks(s, [id], { when: { do_unit: 'day', do_date: day } }, 'move', DAY);
  await s.commitOps(ops); await s.flush();
  return ops;
}
async function undo(s: Real, ops: TuOp[]) { await s.undo({ firstOpId: ops[0].opId }); await s.flush(); }

test('한 칸 할 일: the date changes and its block is at the same time on the new day; 되돌리기 brings it back', async () => {
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '세탁기 돌리기', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' }); await s.flush();
    assert.ok(timed(s, DAY).some(t => t.key === id && t.startMin === 600));
    const ops = await moveDay(s, id, LATER);
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [LATER, '10:00']);
    assert.ok(!timed(s, DAY).some(t => t.key === id), 'gone from the old day');
    assert.ok(timed(s, LATER).some(t => t.key === id && t.startMin === 600), 'the same time on the new day');
    await undo(s, ops);
    assert.deepEqual([s.getTask(id)!.do_date, hm(s.getTask(id)!.do_time)], [DAY, '10:00']);
  } finally { s.close(); }
});

test('여러 칸 할 일: the list move carries its own time; the other slot on the old day is taken off, and one 되돌리기 restores both', async () => {
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '보고서 쓰기', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' }); await s.flush();
    const extra = actions.ttSetTime(s, { kind: 'task', task: s.getTask(id)! }, DAY, 15 * 60, DAY, 'place', { forceBlock: true });
    assert.ok(extra.ok);
    if (!extra.ok) return;
    await s.commitOps(extra.ops); await s.flush();
    const slots = timed(s, DAY).filter(t => t.kind === 'task' && t.task.id === id);
    assert.deepEqual(slots.map(t => [t.startMin, t.kind === 'task' && t.slotTotal]), [[600, 2], [900, 2]]);
    assert.equal(actions.ttDateMoveKind(slots[1], DAY, DAY), 'task', 'the extra block offers it too');
    const ops = await moveDay(s, id, LATER);
    assert.equal(ops.filter(op => op.kind === 'block.delete').length, 1, "'나눠 둔 시간 1개는 뺐어요' in the list's notice");
    assert.deepEqual(timed(s, LATER).filter(t => t.kind === 'task' && t.task.id === id).map(t => t.startMin), [600]);
    assert.deepEqual(timed(s, DAY).filter(t => t.kind === 'task' && t.task.id === id), []);
    await undo(s, ops);
    assert.deepEqual(timed(s, DAY).filter(t => t.kind === 'task' && t.task.id === id).map(t => t.startMin), [600, 900], 'both slots back');
  } finally { s.close(); }
});

test('이어진 일: moving the previous task from the timetable asks 뒤 일 …도 옮길까요? as from the list (followOffer)', async () => {
  const s = await realStore();
  try {
    const a = newTaskId(), b = newTaskId();
    await s.putTask(a, { title: '데려다주기', do_unit: 'day', do_date: DAY, do_time: '08:00', sort_key: 'A' });
    await s.putTask(b, { title: '데리고 오기', do_unit: 'day', do_date: DAY, do_time: '12:00', sort_key: 'B' });
    await s.commitOps([taskAfterOp(s.getTask(b), a, true)!]); await s.flush();
    const before = linkDays(s.getTasks()), seenBefore = new Set([s.peekUndo?.()?.firstOpId ?? '']);
    const ops = await moveDay(s, a, LATER);
    const offer = followOffer(s, { ...movedLinks(before, id => s.getTask(id)), seenBefore, at: 0 });
    assert.ok(offer, 'asked');
    assert.deepEqual([offer.ids, offer.ask, offer.firstOpId], [[b], '뒤 일 ‘데리고 오기’도 옮길까요?', ops[0].opId]);
    assert.equal(s.getTask(b)!.do_date, DAY, 'nothing moved by itself');
  } finally { s.close(); }
});

test('이번만 다른 날로: this occurrence becomes a task on that day at the block time; 되돌리기 puts the occurrence back', async () => {
  const s = await realStore();
  try {
    const rid = newRepeatId();
    await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, time: '07:00',
      rule: { freq: 'daily' }, start_date: DAY, ends: { kind: 'none' } } } as TuOp]);
    await s.flush();
    const block = timed(s, DAY).find(t => t.kind === 'repeat')!;
    assert.ok(block && block.startMin === 420);
    assert.equal(actions.ttDateMoveKind(block, DAY, DAY), 'once');
    if (block.kind !== 'repeat') return;
    const res = actions.ttDetachOnce(s, { kind: 'repeat', repeat: block.repeat, day: DAY, occurrence: block.occurrence }, LATER, block.startMin);
    assert.ok(res.ok);
    if (!res.ok) return;
    assert.equal(res.text, '반복에서 떼어 일반 할 일이 되었어요');
    await s.commitOps(res.ops); await s.flush();
    const made = s.getTasks().find(t => !t.deleted_at && t.title === '영양제 먹기');
    assert.deepEqual([made?.do_date, hm(made?.do_time)], [LATER, '07:00'], 'a task on that day, the time kept');
    assert.ok(timed(s, LATER).some(t => t.kind === 'task' && t.task.id === made!.id && t.startMin === 420));
    assert.ok(!timed(s, DAY).some(t => t.kind === 'repeat' && t.repeat.id === rid), "today's occurrence left the timetable");
    await undo(s, res.ops);
    assert.ok(!s.getTasks().some(t => !t.deleted_at && t.title === '영양제 먹기'), 'the task is gone again');
    assert.ok(timed(s, DAY).some(t => t.kind === 'repeat' && t.repeat.id === rid && t.startMin === 420), 'the occurrence is back');
    assert.equal(actions.ttDetachOnce(s, { kind: 'repeat', repeat: block.repeat, day: DAY }, DAY, 420).ok, false, 'the same day: nothing');
  } finally { s.close(); }
});
