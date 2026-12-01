// 모바일 시간표 (mockup v8): the view as rendered (blocks, strip, the three sheets), the actions committed on a real store
// with 되돌리기, the Korean typing guard, and the first-load split (TuApp never reaches the timetable).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTimetableWrite, writeTitle } from '../../../../lib/flow/task-unit/actions/mobile-timetable-commands';
import { blockKeyOpens, timetableDay, undoneWriteText, writeMemoFor } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { newFolderId, newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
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
const { MobileTimetable, revealDoneRow } = req('./MobileTimetable') as typeof import('./MobileTimetable');
const actions = req('./timetable-actions') as typeof import('./timetable-actions');

const DAY = '2026-11-30', NEXT = '2026-12-01';
const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
} as TuTask);
const mkRepeat = (id: string, title: string, time: string | null, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id, title, memo: null, folder_id: null, time, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01',
  ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1,
  created_at: '', updated_at: '', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {}, ...over,
} as TuRepeat);
const work = { id: 'f-work', title: '벤처 투자', sort_key: 'B', color: 'indigo', deleted_at: null } as unknown as TuFolder;
const fit = { id: 'f-fit', title: '운동', sort_key: 'A', color: 'green', deleted_at: null } as unknown as TuFolder;
function fakeStore(tasks: TuTask[], repeats: TuRepeat[] = [], folders: TuFolder[] = [work, fit], readOnly = false, owner = 'owner-a'): TuStore {
  return { owner, deviceId: 'device-1', readOnly, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => folders, getRepeats: () => repeats, getOccurrences: () => [], getDayRecords: () => [],
    subscribe: () => () => {}, subscribeStatus: () => () => {} } as unknown as TuStore;
}
function render(tasks: TuTask[], repeats: TuRepeat[] = [], over: Partial<import('./MobileTimetable').MobileTimetableProps> = {}, owner = 'owner-a') {
  const store = fakeStore(tasks, repeats, [work, fit], false, owner);
  return renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks, repeats, occurrences: [], paused: new Set<string>(), today: DAY, day: DAY, setDay: () => {}, showLine: () => {},
    nowMinutes: 13 * 60 + 20, ...over,
  }));
}
/** HH:MM of a stored time (the store keeps seconds). */
const hm = (time: string | null | undefined) => { const m = parseTimeMinutes(time); return m === null ? null : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const tag = (html: string, attr: string) => html.match(new RegExp('<[^>]*' + attr + '[^>]*>'))?.[0] ?? '';
const sampleTasks = () => [
  mkTask('t1', '투자 검토 메모 정리', { folder_id: 'f-work', do_time: '09:00', own_values: { duration: '1시간 30분' }, status: 'done' }),
  mkTask('t2', '추가 작업 확인하기', { folder_id: 'f-work', do_time: '14:00' }),
  mkTask('t3', '점심 산책', { do_time: '12:30' }),
  mkTask('t4', '세탁기 돌리기', { folder_id: 'f-fit' }),
];

test('grid: day nav, strip numbers, folder name before short titles and under long ones, 폴더 없음 never written, faint check', () => {
  const html = render(sampleTasks(), [mkRepeat('r1', '영양제 먹기', null)]).replace(/<!-- -->/g, '');
  assert.ok(html.includes('aria-label="이전 날"') && html.includes('11.30 (월)') && html.includes('aria-label="다음 날"'));
  assert.ok(html.includes('배치 <b>3개</b> · 2.5시간') && html.includes('미배치 <b>2개</b> ▾'));
  assert.ok(html.includes('<span class="fn">벤처 투자</span>추가 작업 확인하기'), '30-minute block: folder · title on one line');
  assert.ok(/투자 검토 메모 정리<\/div><div class="t2">벤처 투자<\/div>/.test(html), '1h30 block: folder on a second line');
  assert.ok(/<div class="t">점심 산책<\/div>/.test(html), 'no folder: title only');
  assert.ok(!html.includes('폴더 없음'));
  assert.ok(tag(html, 'data-v4-tt-check="t2"').includes('aria-label="추가 작업 확인하기 14:00–14:30 완료"'));
  assert.ok(tag(html, 'data-v4-tt-check="t1"').includes('완료 취소'));
  assert.ok(tag(html, 'data-v4-tt-block="t1"').includes('block done'));
  assert.ok(html.includes('data-v4-tt-slot="06:00"') && html.includes('data-v4-tt-slot="23:30"') && !html.includes('data-v4-tt-slot="05:30"'));
  assert.ok(html.includes('aria-label="14:00 빈칸"'));
  assert.ok(html.includes('data-v4-tt-now=""'), 'now line on today');
  assert.ok(!/\d\d:\d\d–\d\d:\d\d<\/div>/.test(html), 'no time line inside blocks (v5)');
  assert.ok(!render(sampleTasks(), [], { day: NEXT }).includes('data-v4-tt-now'), 'no now line on another day');
});

test('empty-slot sheet: + 새 할 일 쓰기 · time first, then waiting tasks and today’s repeats (↻ 반복 · 이번만), slot dashed', () => {
  const html = render(sampleTasks(), [mkRepeat('r1', '영양제 먹기', null)], { initialSheet: { kind: 'pick', at: 16 * 60 } });
  assert.ok(html.includes('<h3>16:00에 놓을 할 일</h3>') && html.includes('고르면 30분으로 들어갑니다'));
  const write = html.indexOf('+ 새 할 일 쓰기 · 16:00'), first = html.indexOf('세탁기 돌리기');
  assert.ok(write > 0 && first > write, 'the write row comes first');
  assert.ok(/영양제 먹기 ↻<\/span><span class="f">반복 · 이번만<\/span>/.test(html));
  assert.ok(/세탁기 돌리기<\/span><span class="f">운동<\/span>/.test(html));
  assert.ok(tag(html, 'data-v4-tt-slot="16:00"').includes('target'), 'the slot is marked while the sheet is open');
  const strip = render([mkTask('a', '다 놓인 일', { do_time: '10:00' })], [], { initialSheet: { kind: 'pick', at: null } });
  assert.ok(strip.includes('<h3>아직 시간이 없는 할 일</h3>') && strip.includes('고르면 지금 다음 빈칸에 30분으로 들어갑니다'));
  assert.ok(strip.includes('>+ 새 할 일 쓰기</button>') && strip.includes('오늘 할 일이 모두 시간표에 있습니다.'));
});

test('write sheet: ‹ back, time range, input + [넣기], the shared 칩 줄 — 폴더 없음 (default, pressed) · 최근 · 찾기…', () => {
  // 폴더 고르기 v1: 기본값 → 최근 3 → 폴더 없음 → 찾기… (the default here is 폴더 없음, so it comes first).
  const used = sampleTasks().map(t => ({ ...t, updated_at: t.id === 't4' ? '2026-11-30T10:00:00Z' : t.folder_id ? '2026-11-30T09:00:00Z' : '' }));
  const html = render(used, [], { initialSheet: { kind: 'write', at: 16 * 60, back: true } });
  assert.ok(html.includes('aria-label="할 일 고르기로 돌아가기"') && html.includes('16:00에 새 할 일') && html.includes('16:00–16:30 · 30분'));
  assert.ok(tag(html, 'data-v4-tt-input').includes('placeholder="할 일 쓰기"') && tag(html, 'data-v4-tt-input').includes('enterKeyHint="done"'));
  assert.ok(html.includes('>넣기</button>'));
  assert.ok(tag(html, 'class="chips ttChips"').includes('role="group" aria-label="폴더"'));
  const chips = [...html.matchAll(/data-folder-chip="([^"]*)"/g)].map(m => m[1]);
  assert.deepEqual(chips, ['', 'f-fit', 'f-work'], '폴더 없음 (the default), then the folders written last');
  assert.ok(tag(html, 'data-folder-chip=""').includes('aria-pressed="true"'));
  assert.ok(/data-folder-find=""[^>]*>찾기…<\/button>/.test(html), '찾기… ends the row');
  const fresh = render(sampleTasks(), [], { initialSheet: { kind: 'write', at: 16 * 60, back: true } }, 'owner-fresh');
  assert.deepEqual([...fresh.matchAll(/data-folder-chip="([^"]*)"/g)].map(m => m[1]), [''], 'nothing written yet: 폴더 없음 and 찾기… only');
  assert.ok(tag(html, 'data-v4-tt-wrow').includes('--fc:var(--fc-slate, #5f6470)'), 'the input bar shows the chosen folder’s colour');
});

test('block sheet: time and folder, ±30 chips, 완료 · 시간 해제 · 목록에서 보기 (no 내일로); a future repeat offers 반복 자세히', () => {
  const html = render(sampleTasks(), [], { initialSheet: { kind: 'block', key: 't2' } });
  assert.ok(html.includes('<h3>추가 작업 확인하기</h3>') && html.includes('14:00–14:30 · 벤처 투자'));
  for (const label of ['시작 −30분', '시작 +30분', '길이 +30분', '완료', '목록에서 보기', '기록·진행률·폴더는 여기서', '오늘 목록에는 남아요'])
    assert.ok(html.includes(label), label);
  assert.ok(tag(html, 'data-v4-tt-adj="len:-30"').includes('disabled'), 'a 30-minute block cannot be shorter');
  assert.ok(!html.includes('내일로'));
  const done = render(sampleTasks(), [], { initialSheet: { kind: 'block', key: 't1' } });
  assert.ok(done.includes('>완료 취소<') && !done.includes('시작 −30분') && !done.includes('시간 해제'), 'a done block only reopens');
  const future = render([], [mkRepeat('r2', '스트레칭', '07:00')], { day: NEXT, initialSheet: { kind: 'block', key: 'rep|r2|' + NEXT } });
  assert.ok(future.includes('스트레칭 ↻') && future.includes('>반복 자세히</button>') && !future.includes('목록에서 보기'));
  assert.ok(future.includes('그날 목록에는 남아요'));
});

test('Korean typing: Enter saves only when no syllable is being composed; the guard is the shared isImeComposing', () => {
  assert.equal(isImeComposing({ key: 'Enter', isComposing: true }), true);
  assert.equal(isImeComposing({ key: 'Enter', keyCode: 229 }), true);
  assert.equal(isImeComposing({ key: 'Enter' }, true), true, 'tracked compositionstart');
  assert.equal(isImeComposing({ key: 'Enter' }), false);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes("if (isImeComposing(e, composing.current)) return;\n          e.preventDefault();\n          void saveWrite();")
    || src.includes("if (isImeComposing(e, composing.current)) return;\r\n          e.preventDefault();\r\n          void saveWrite();"));
  assert.ok(src.includes('onCompositionStart={() => { composing.current = true; }}') && src.includes('onCompositionEnd={() => { composing.current = false; }}'));
  // The chips keep the keyboard (and the syllable) where it is; focus goes in inside the tap so a phone opens its keyboard.
  assert.ok(src.includes('<FolderChipRow folders={folders} order={wOrder} value={wFold} keepFocus'), 'the shared 칩 줄 with keepFocus');
  assert.ok(src.includes("inputRef.current?.focus({ preventScroll: true });"));
  assert.equal(writeTitle('  장보기\n우유  '), '장보기 우유');
});

test('write builder: a folder gone meanwhile (a new folder’s 되돌리기) is never written; the sheet goes to 폴더 없음 with the text (Codex 12/1 FIX 2)', () => {
  const gone = { ...work, deleted_at: '2026-11-30T12:00:00Z' } as unknown as TuFolder;
  const s1 = fakeStore([], [], [gone, fit]);
  assert.deepEqual(buildTimetableWrite(s1, { text: '미팅 준비', folderId: 'f-work', day: DAY, time: '16:00' }), { ok: false, reason: 'folder' });
  assert.deepEqual(buildTimetableWrite(fakeStore([], [], [fit]), { text: '미팅 준비', folderId: 'f-x', day: DAY, time: '16:00' }), { ok: false, reason: 'folder' });
  assert.equal(buildTimetableWrite(s1, { text: '미팅 준비', folderId: 'f-fit', day: DAY, time: '16:00' }).ok, true);
  const r = actions.ttWrite(s1, { text: '미팅 준비', folderId: 'f-work', folderName: null, day: DAY, minute: 16 * 60 });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.message, actions.TT_FOLDER_GONE);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes('if (res.message === TT_FOLDER_GONE) { setWFold(null);'), 'the sheet stays, on 폴더 없음');
  assert.ok(src.includes('undoMade={made => { setWFold(f => (f === made ? null : f));'), '되돌리기 of a folder made here resets the choice');
  const css = fs.readFileSync(path.join(__dirname, 'TodayD4.module.css'), 'utf8');
  assert.ok(css.includes(':global(body:has([data-v4-tt-wrow])) .snack { z-index: 32; top:'), 'the notice sits above the sheet (a local class, so CSS Modules builds)');
});

test('write builder: one task.put line of the folder at the slot time, last among that folder’s lines of the day', () => {
  const tasks = [mkTask('a', '앞 줄', { folder_id: 'f-work', sort_key: 'K5' }), mkTask('b', '다른 폴더', { folder_id: null, sort_key: 'Z' })];
  const res = buildTimetableWrite(fakeStore(tasks), { text: ' 미팅 준비 ', folderId: 'f-work', day: DAY, time: '16:00' });
  assert.ok(res.ok);
  if (!res.ok) return;
  assert.equal(res.ops.length, 1);
  const op = res.ops[0];
  assert.equal(op.kind, 'task.put');
  if (op.kind !== 'task.put') return;
  assert.deepEqual({ ...op.row, sort_key: undefined }, { title: '미팅 준비', folder_id: 'f-work', parent_id: null, do_unit: 'day', do_date: DAY, do_time: '16:00', due_date: null, sort_key: undefined });
  assert.ok(op.row.sort_key > 'K5');
  assert.deepEqual(buildTimetableWrite(fakeStore([]), { text: '   ', folderId: null, day: DAY, time: '16:00' }), { ok: false, reason: 'empty' });
});

// ---- the actions on a real store, with 되돌리기 ----
const owner = 'mobile-tt-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
async function realStore() {
  const database = memoryDatabase({ durable: true }), data = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return createTuStore({ owner, open, storage, database, autoSync: false, now: () => now, online: () => true, transport: async r => server.handle(owner, r) });
}
type Real = Awaited<ReturnType<typeof realStore>>;
async function apply(s: Real, res: import('./timetable-actions').TtResult) {
  assert.ok(res.ok, 'refused: ' + (!res.ok ? res.message : ''));
  if (!res.ok) throw new Error('refused');
  await s.commitOps(res.ops); await s.flush();
  assert.deepEqual(s.getHeld().map(h => h.reason), []);
  return res;
}
async function undo(s: Real, ops: TuOp[]) { await s.undo({ firstOpId: ops[0].opId }); await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); }
const timedOf = (s: Real) => timetableDay({ tasks: s.getTasks(), repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day: DAY, today: DAY });

test('write, place, drag, ±30, 시간 해제 and 완료 on a real store: the mockup notices, and 되돌리기 brings each back', async () => {
  const s = await realStore();
  try {
  const folder = newFolderId();
  await s.putFolder(folder, '벤처 투자', 'A'); await s.flush();
  // + 새 할 일 쓰기 at 16:00 in 벤처 투자.
  const w = await apply(s, actions.ttWrite(s, { text: '추가 작업 확인하기', folderId: folder, folderName: '벤처 투자', day: DAY, minute: 16 * 60 }));
  assert.equal(w.text, '16:00 · 벤처 투자에 넣었어요');
  const id = (w as { id?: string }).id!;
  assert.deepEqual([s.getTask(id)!.folder_id, hm(s.getTask(id)!.do_time)], [folder, '16:00']);
  await undo(s, w.ops);
  assert.ok(!s.getTask(id) || s.getTask(id)!.deleted_at, '되돌리기 takes the new line away');
  // A waiting task placed at 10:00, then dragged to 14:30, then 되돌리기.
  const tid = newTaskId();
  await s.putTask(tid, { title: '세탁기 돌리기', do_unit: 'day', do_date: DAY, sort_key: 'K1' }); await s.flush();
  const placeRes = await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(tid)! }, DAY, 10 * 60, DAY, 'place'));
  assert.equal(placeRes.text, '10:00에 놓았어요');
  const moved = await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(tid)!, baseSeq: s.getTask(tid)!.seq }, DAY, 14 * 60 + 30, DAY, 'move'));
  assert.equal(moved.text, '14:30으로 옮겼어요');
  assert.equal(hm(s.getTask(tid)!.do_time), '14:30');
  await undo(s, moved.ops);
  assert.equal(hm(s.getTask(tid)!.do_time), '10:00');
  // 시작 +30분 and 길이 +30분 (no notice: the sheet shows it).
  const shift = await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(tid)! }, DAY, 10 * 60 + 30, DAY, 'shift'));
  assert.equal(shift.text, '');
  await apply(s, actions.ttLength(s, { kind: 'task', task: s.getTask(tid)! }, 60));
  const block = timedOf(s).timed.find(t => t.key === tid)!;
  assert.deepEqual([block.startMin, block.durationInfo.kind === 'duration' && block.durationInfo.minutes], [10 * 60 + 30, 60]);
  // 시간 해제: still in today's list, waiting for a time.
  const cleared = await apply(s, actions.ttClearTime(s, { kind: 'task', task: s.getTask(tid)! }, DAY, DAY));
  assert.equal(cleared.text, '시간을 뺐어요 · 오늘 목록에 있어요');
  assert.deepEqual([s.getTask(tid)!.do_date, s.getTask(tid)!.do_time, s.getTask(tid)!.deleted_at], [DAY, null, null]);
  assert.ok(timedOf(s).unplaced.some(u => u.key === tid));
  // 완료 then 완료 취소.
  await apply(s, actions.ttSetTime(s, { kind: 'task', task: s.getTask(tid)! }, DAY, 9 * 60, DAY, 'place'));
  const done = await apply(s, actions.ttFinish(s, { kind: 'task', task: s.getTask(tid)! }, DAY));
  assert.equal(done.text, '완료했어요');
  assert.equal(s.getTask(tid)!.status, 'done');
  assert.equal(actions.ttSetTime(s, { kind: 'task', task: s.getTask(tid)! }, DAY, 11 * 60, DAY, 'move').ok, false, 'a done block does not move');
  const reopened = await apply(s, actions.ttUncheck(s, { kind: 'task', task: s.getTask(tid)! }, DAY, DAY));
  assert.equal(reopened.text, '완료를 취소했어요');
  assert.equal(s.getTask(tid)!.status, 'open');
  } finally { s.close(); }
});

test('a repeat: choosing or dragging sets this occurrence’s time only (occ.put); tomorrow keeps the series time; 되돌리기', async () => {
  const s = await realStore();
  try {
  const rid = newRepeatId();
  await s.commitOps([{ id: rid, opId: newOpId(), at: now, kind: 'repeat.put', row: { title: '영양제 먹기', folder_id: null, rule: { freq: 'daily' }, start_date: DAY, ends: { kind: 'none' } } } as TuOp]);
  await s.flush();
  const waiting = timedOf(s).unplaced.find(u => u.kind === 'repeat')!;
  assert.ok(waiting, 'today’s untimed repeat waits in the sheet');
  const repeat = s.getRepeats().find(r => r.id === rid)!;
  const placed = await apply(s, actions.ttSetTime(s, { kind: 'repeat', repeat, day: DAY }, DAY, 8 * 60, DAY, 'place'));
  assert.equal(placed.text, '이번 회차만 08:00에 놓았어요');
  assert.equal(placed.ops[0].kind, 'occ.put');
  const occ = () => s.getOccurrences().find(o => o.repeat_id === rid && o.day === DAY)!;
  assert.equal(hm(occ().time), '08:00');
  assert.equal(s.getRepeats().find(r => r.id === rid)!.time, null, 'the series keeps no time');
  const next = timetableDay({ tasks: [], repeats: s.getRepeats(), occurrences: s.getOccurrences(), paused: new Set(), day: NEXT, today: DAY });
  assert.ok(next.unplaced.some(u => u.kind === 'repeat') && !next.timed.length, 'tomorrow still has no time');
  const moved = await apply(s, actions.ttSetTime(s, { kind: 'repeat', repeat, day: DAY, baseSeq: occ().seq }, DAY, 7 * 60 + 30, DAY, 'move'));
  assert.equal(moved.text, '이번 회차만 07:30으로 옮겼어요');
  assert.equal(hm(occ().time), '07:30');
  await undo(s, moved.ops);
  assert.equal(hm(occ().time), '08:00');
  // Another device changed the occurrence after the press began: refused, not overwritten.
  const stale = actions.ttSetTime(s, { kind: 'repeat', repeat, day: DAY, baseSeq: occ().seq - 1 }, DAY, 9 * 60, DAY, 'move');
  assert.equal(stale.ok, false);
  // 길이 +30분 for this occurrence only.
  await apply(s, actions.ttLength(s, { kind: 'repeat', repeat, day: DAY }, 60));
  const block = timedOf(s).timed.find(t => t.kind === 'repeat')!;
  assert.ok(block.durationInfo.kind === 'duration' && block.durationInfo.minutes === 60);
  const done = await apply(s, actions.ttFinish(s, { kind: 'repeat', repeat, day: DAY }, DAY));
  assert.equal(occ().status, 'done');
  await undo(s, done.ops);
  assert.equal(occ().status, 'open');
  } finally { s.close(); }
});

test('first load: TuApp reaches only the tiny [목록 | 시간표] choice; the timetable, its rules and actions are in the lazy chunk', () => {
  const root = path.resolve(__dirname, '../../../..');
  const seen = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = path.resolve(path.dirname(from), spec);
    for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  };
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/.css$/.test(m[1])) continue;
      const next = resolve(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.ok(files.includes('components/flow/task-unit/today/TuToday.tsx') && files.includes('lib/flow/task-unit/compute/phone-today-view.ts'), 'walk reached TuToday');
  for (const lazy of ['components/flow/task-unit/today/MobileTimetable.tsx', 'components/flow/task-unit/today/timetable-actions.ts',
    'lib/flow/task-unit/compute/mobile-timetable.ts', 'lib/flow/task-unit/actions/mobile-timetable-commands.ts'])
    assert.equal(files.includes(lazy), false, lazy);
  assert.equal(/^import\s/m.test(fs.readFileSync(path.join(root, 'lib/flow/task-unit/compute/phone-today-view.ts'), 'utf8')), false, 'phone-today-view.ts imports nothing');
  const today = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(today.includes("const MobileTimetable = v4Part('MobileTimetable');"));
  assert.ok(fs.readFileSync(path.join(__dirname, 'v4-parts.ts'), 'utf8').includes("export { MobileTimetable } from './MobileTimetable';"));
  // Phone preview only: the PC/tablet side panel is untouched.
  assert.ok(today.includes("const ttOn=preview && !wide && tab==='today' && !past && phoneView==='grid';"));
});

test('Codex fix 1: the kept draft and last folder belong to one owner; another account on the same page starts empty', () => {
  const a = writeMemoFor('owner-a');
  a.draft = 'A의 비공개 메모'; a.last = { folderId: 'f-work', at: Date.now() };
  const mine = render([], [], { initialSheet: { kind: 'write', at: 10 * 60 + 30, back: false } }, 'owner-a');
  assert.ok(tag(mine, 'data-v4-tt-input').includes('value="A의 비공개 메모"'), 'the same owner gets the text back');
  assert.ok(tag(mine, 'data-folder-chip="f-work"').includes('aria-pressed="true"'));
  const other = render([], [], { initialSheet: { kind: 'write', at: 10 * 60 + 30, back: false } }, 'owner-b');
  assert.ok(!other.includes('A의 비공개 메모'), 'no draft from the other account');
  assert.ok(tag(other, 'data-folder-chip=""').includes('aria-pressed="true"'), 'no previous folder: 폴더 없음');
  assert.deepEqual(writeMemoFor('owner-a'), { draft: '', last: null, written: null }, 'switching back does not bring A’s text either');
  const today = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(today.includes('<MobileTimetable key={store.owner}'), 'a new owner mounts a fresh timetable');
});

test('Codex fix 2: 목록에서 보기 on a done block opens today’s 끝낸 일 fold with its own toggle, then shows that row', () => {
  const frames: (() => void)[] = [];
  const visible = { getClientRects: () => [1] };
  let open = false; const added: string[] = []; let scrolled = false;
  const row = { ...visible, scrollIntoView: () => { scrolled = true; }, classList: { add: (c: string) => added.push(c), remove: () => {} } };
  const toggle = { ...visible, click: () => { open = true; } };
  const root = { querySelector: (sel: string) => {
    if (sel.startsWith('[data-tu-line=')) return null;
    if (sel === '[data-v4-done-item="task-1"]') return open ? row : null;
    if (sel.startsWith('[data-v4-today-done-toggle]')) return open ? null : toggle;
    return null;
  } };
  const doc = { querySelector: (sel: string) => (sel === '[data-tu-workspace]' ? root : null) } as unknown as Document;
  revealDoneRow('task-1', true, doc, cb => frames.push(cb), 'hl');
  for (let i = 0; i < 5 && frames.length; i++) frames.shift()!();
  assert.equal(open, true, 'the fold was opened by its toggle');
  assert.equal(scrolled, true);
  assert.deepEqual(added, ['hl']);
  // Another day has no fold to open: nothing is clicked.
  open = false;
  revealDoneRow('task-1', false, doc, cb => frames.push(cb), 'hl');
  for (let i = 0; i < 70 && frames.length; i++) frames.shift()!();
  assert.equal(open, false);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes('if (item.done) revealDoneRow(item.key, day === today);'));
});

test('Codex fix 3: Enter / Space on the check circle is the circle’s (완료), not the block sheet’s', () => {
  const block = {}, circle = {};
  assert.equal(blockKeyOpens({ key: 'Enter', target: block, currentTarget: block }), true);
  assert.equal(blockKeyOpens({ key: ' ', target: block, currentTarget: block }), true);
  assert.equal(blockKeyOpens({ key: 'Enter', target: circle, currentTarget: block }), false, 'a key from the circle inside');
  assert.equal(blockKeyOpens({ key: 'Enter', target: block, currentTarget: block, isComposing: true }), false);
  assert.equal(blockKeyOpens({ key: 'a', target: block, currentTarget: block }), false);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes("onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}"), 'the circle keeps its keys');
  assert.ok(src.includes('if (!blockKeyOpens({ key: e.key, target: e.target, currentTarget: e.currentTarget'));
});

test('Codex fix 4: a written line undone within a minute gives its text back to the write sheet (v8)', async () => {
  const at = 1_000_000;
  const written = { id: 'task-x', text: '미팅 준비', at };
  assert.equal(undoneWriteText(written, undefined, at + 5000), '미팅 준비');
  assert.equal(undoneWriteText(written, { deleted_at: 'x' }, at + 5000), '미팅 준비');
  assert.equal(undoneWriteText(written, { deleted_at: null }, at + 5000), null, 'still there: nothing comes back');
  assert.equal(undoneWriteText(written, undefined, at + 61_000), null, 'long after: not refilled');
  assert.equal(undoneWriteText(null, undefined, at), null);
  const s = await realStore();
  try {
    const w = actions.ttWrite(s, { text: '미팅 준비', folderId: null, folderName: null, day: DAY, minute: 16 * 60 });
    await apply(s, w);
    const id = (w as { id?: string }).id!;
    assert.equal(undoneWriteText({ id, text: '미팅 준비', at: Date.now() }, s.getTask(id), Date.now()), null);
    await undo(s, (w as { ops: TuOp[] }).ops);
    assert.equal(undoneWriteText({ id, text: '미팅 준비', at: Date.now() }, s.getTask(id), Date.now()), '미팅 준비');
  } finally { s.close(); }
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes('wm.written = res.id ? { id: res.id, text: text.trim(), at: Date.now() } : null;'));
});
