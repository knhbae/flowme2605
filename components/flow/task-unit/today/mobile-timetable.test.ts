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

test('grid (v5 r2): day nav, the 시간 없음 row, blocks = folder bar · title · time with no circle, a done block dimmed with ✓', () => {
  const html = render(sampleTasks(), [mkRepeat('r1', '영양제 먹기', null)]).replace(/<!-- -->/g, '');
  assert.ok(html.includes('aria-label="이전 날"') && html.includes('11월 30일 (월)') && html.includes('aria-label="다음 날"'));
  assert.ok(!html.includes('data-v4-tt-strip') && !html.includes('미배치'), 'the old strip is gone');
  assert.ok(html.includes('<b>시간 없음 2 · 이번 주 안에 0</b><span class="adrT">세탁기 돌리기 · 영양제 먹기</span>'));
  // The axis supplies the start time and the accessible name retains the interval.
  assert.ok(html.includes('<b class="t">추가 작업 확인하기</b>') && !html.includes('data-v4-tt-time'));
  assert.ok(tag(html, 'data-v4-tt-block="t2"').includes('14:00–14:30'));
  assert.ok(tag(html, 'data-v4-tt-block="t2"').includes('block short'), 'under 45 min: title and time on one line');
  assert.ok(tag(html, 'data-v4-tt-block="t2"').includes('--fc:#') || tag(html, 'data-v4-tt-block="t2"').includes('--fc:var(--fc-indigo'), 'folder colour bar');
  assert.ok(tag(html, 'data-v4-tt-block="t3"').includes('--fc:var(--fc-slate, #5f6470)'), 'no folder: the grey bar');
  assert.ok(html.includes('<b class="t tClamp">투자 검토 메모 정리</b><span class="metaRow"><span class="fld" data-v4-tt-folder="">벤처 투자</span></span>'), 'a tall card allows two title lines and keeps the folder');
  assert.ok(!html.includes('data-v4-tt-check') && !html.includes('폴더 없음'));
  assert.ok(tag(html, 'data-v4-tt-block="t1"').includes('class="block done"'));
  assert.ok(tag(html, 'data-v4-tt-block="t1"').includes('aria-label="투자 검토 메모 정리 09:00–10:30 · 벤처 투자 끝냄"'));
  assert.ok(/data-v4-tt-block="t1"[^>]*><span class="dck" data-v4-tt-done="" aria-hidden="true">✓<\/span><b class="t tClamp">투자 검토 메모 정리/.test(html), 'a small ✓ first, at the top right');
  assert.ok(!html.includes('data-v4-tt-done="" aria-hidden="true">✓</span><b class="t">추가'), 'an open block has no ✓');
  assert.ok(html.includes('data-v4-tt-slot="06:00"') && html.includes('data-v4-tt-slot="23:30"') && !html.includes('data-v4-tt-slot="05:30"'));
  assert.ok(html.includes('aria-label="14:00 빈칸"'));
  assert.ok(html.includes('data-v4-tt-now=""'), 'now line on today');
  const css = fs.readFileSync(path.join(__dirname, 'MobileTimetable.module.css'), 'utf8');
  assert.ok(css.includes('.now { position: absolute; left: 0; right: 0; height: 1.5px; background: color-mix(in srgb, var(--tt-now) 55%, transparent); transform: translateY(-0.75px); z-index: 4; pointer-events: none; }'), 'r2: the now line sits above blocks (z-index 4, below lifted 6), 1.5px translucent over text');
  assert.ok(css.includes('padding: 4px 8px 4px 10px') && css.includes('box-shadow: inset 3px 0 0 var(--fc)'), '10px in from the left, the folder bar');
  assert.ok(!render(sampleTasks(), [], { day: NEXT }).includes('data-v4-tt-now'), 'no now line on another day');
});

test('empty-slot sheet: + 새 할 일 쓰기 · time first, then waiting tasks and today’s repeats (↻ 반복 · 이번만), slot dashed', () => {
  const html = render(sampleTasks(), [mkRepeat('r1', '영양제 먹기', null)], { initialSheet: { kind: 'pick', at: 16 * 60 } });
  assert.ok(html.includes('<h3>16:00에 놓을 할 일</h3>') && html.includes('고르면 30분으로 들어갑니다'));
  const write = html.indexOf('+ 새 할 일 쓰기 · 16:00'), first = html.indexOf('세탁기 돌리기', write);
  assert.ok(write > 0 && first > write, 'the write row comes first');
  assert.ok(/영양제 먹기 ↻<\/span><span class="f">반복 · 이번만<\/span>/.test(html));
  assert.ok(/세탁기 돌리기<\/span><span class="f">운동<\/span>/.test(html));
  assert.ok(tag(html, 'data-v4-tt-slot="16:00"').includes('target'), 'the slot is marked while the sheet is open');
  const strip = render([mkTask('a', '다 놓인 일', { do_time: '10:00' })], [], { initialSheet: { kind: 'pick', at: null } });
  assert.ok(strip.includes('<h3>시간 없는 할 일</h3>') && strip.includes('고르면 할 일 메뉴에서 빈 시간에 놓을 수 있어요'));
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

test('block menu keeps the action row and 시간 해제. The ±30 controls live in 언제', () => {
  const html = render(sampleTasks(), [], { initialSheet: { kind: 'block', key: 't2' } });
  assert.ok(html.includes('<h3>추가 작업 확인하기</h3>') && html.includes('<p class="sub">14:00–14:30</p>'), 'the folder is the link above, not repeated under the title');
  assert.ok(html.includes('data-v4-tt-sheet-folder'), 'the folder link');
  assert.ok(!html.includes('목록에서 보기') && !html.includes('기록·진행률·폴더는 여기서'), '자세히 and the folder link cover it (v1.2)');
  assert.ok(html.includes('오늘 목록에는 남아요'));
  assert.doesNotMatch(html, /data-v4-tt-adjust/);
  const { BlockWhenSheet } = req('./BlockWhenSheet') as typeof import('./BlockWhenSheet');
  const when = renderToStaticMarkup(React.createElement(BlockWhenSheet, {
    store: fakeStore(sampleTasks(), [], [{ ...work, ext: {} }]), target: { key: 't2', day: DAY }, today: '2026-11-29', close: () => {},
  }));
  assert.match(when, /class="chips adjust" data-v4-tt-adjust=""/);
  for (const label of ['시작 −30분', '시작 +30분', '길이 +30분', '시간 세부 조절', '직접']) assert.ok(when.includes(label), label);
  assert.ok(when.indexOf('data-when-chip="15:00"') > 0 && when.indexOf('data-when-chip="15:00"') < when.indexOf('시간 세부 조절'));
  assert.doesNotMatch(when, /data-when-chip="(14:00|no-time|tomorrow)"/);
  const tiles = [...html.matchAll(/class="tile" data-v4-tt-act="([^"]+)"[^>]*><i aria-hidden="true">[^<]*<\/i>([^<]+)</g)].map(m => [m[1], m[2]]);
  // No TaskActions here, so no 자세히 (timetable-date-move.test.ts renders all four).
  assert.deepEqual(tiles, [['done', '끝내기'], ['date', '다른 날로'], ['record', '기록하기']], 'the 동작 줄 as planned (다른 날로 v1.2)');
  assert.ok(tag(when, 'data-v4-tt-adj="len:-30"').includes('disabled'), 'a 30-minute block cannot be shorter');
  assert.ok(!html.includes('내일로'));
  const done = render(sampleTasks(), [], { initialSheet: { kind: 'block', key: 't1' } });
  assert.ok(done.includes('>끝냄 취소<') && !done.includes('시작 −30분') && !done.includes('시간 해제'), 'a done block only reopens');
  const ongoing = render([mkTask('o1', '책 읽기', { do_time: '20:00', ext: { ongoing: { mode: 'active', started_on: '2026-11-20', active_since: '2026-11-20' } } } as Partial<TuTask>)], [],
    { initialSheet: { kind: 'block', key: 'o1' } });
  assert.ok(/data-v4-tt-act="record"[^>]*><i aria-hidden="true">✎<\/i>기록하기</.test(ongoing) && !ongoing.includes('data-v4-tt-act="done"'), '하는 중: 기록하기, it does not end');
  assert.ok(ongoing.includes('>하는 중</small>'), 'the block keeps 하는 중 without the repeated start time');
  const future = render([], [mkRepeat('r2', '스트레칭', '07:00')], { day: NEXT, initialSheet: { kind: 'block', key: 'rep|r2|' + NEXT } });
  assert.ok(future.includes('스트레칭 ↻') && /data-v4-tt-act="detail"[^>]*><i aria-hidden="true">≡<\/i>자세히<\/button>/.test(future) && !future.includes('목록에서 보기'));
  assert.match(future, /data-v4-tt-act="date" data-v4-tt-move="once"/, 'a future occurrence moves this time only');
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
  assert.equal(done.text, '끝냈어요');
  assert.deepEqual(done.finish, { taskId: tid, day: DAY }, 'the block’s 끝내기 may bring the 끝낸 일 바');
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
  // 다른 날로 v1.2: the phone block sheet no longer has 목록에서 보기 (자세히 and the folder link); the PC done menu still uses this.
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(!src.includes('data-v4-tt-act="line"'));
});

test('Codex fix 3 (v5 r2: no circle): Enter / Space on the block opens its sheet, whose first row is 끝내기', () => {
  const block = {}, circle = {};
  assert.equal(blockKeyOpens({ key: 'Enter', target: block, currentTarget: block }), true);
  assert.equal(blockKeyOpens({ key: ' ', target: block, currentTarget: block }), true);
  assert.equal(blockKeyOpens({ key: 'Enter', target: circle, currentTarget: block }), false, 'a key from the circle inside');
  assert.equal(blockKeyOpens({ key: 'Enter', target: block, currentTarget: block, isComposing: true }), false);
  assert.equal(blockKeyOpens({ key: 'a', target: block, currentTarget: block }), false);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(!src.includes('data-v4-tt-check'), 'no circle on the block');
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

// ---- 시간표 v5 (today-v5 item 5, 12/1) ----
const v5 = req('./timetable-v5') as typeof import('./timetable-v5');
const { LineMenuV4, setMenuTop } = req('./LineMenu') as typeof import('./LineMenu');
const { placeMenuTop, TimetablePlaceRow } = req('./TimetablePlaceRow') as typeof import('./TimetablePlaceRow');
const ONGOING = (started = '2026-11-20', mode: 'active' | 'paused' = 'active') => ({ ongoing: { mode, started_on: started, active_since: started } });
/** Renders a function component once with a minimal hook stub and returns its element tree. */
function callOnce<P>(fn: (p: P) => React.ReactNode, props: P): React.ReactNode {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
  const prev = internals.H;
  internals.H = { useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}] };
  try { return fn(props); } finally { internals.H = prev; }
}
function findAll(node: React.ReactNode, pred: (el: React.ReactElement<Record<string, unknown>>) => boolean, out: React.ReactElement<Record<string, unknown>>[] = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) findAll(c, pred, out); return out; }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findAll(el.props.children as React.ReactNode, pred, out);
  return out;
}

test('v5 row: 시간 없음 N · 이번 주 안에 N (· 11월 안에 N · 하는 중 N) with the first titles; the candidates sheet groups them', () => {
  const tasks = [
    mkTask('d1', '물건 반납'),
    mkTask('d2', '장보기', { do_time: '10:00' }),
    mkTask('w1', '블로그 연재', { do_unit: 'week', do_date: DAY, folder_id: 'f-work' }),
    mkTask('w2', '지난주 일', { do_unit: 'week', do_date: '2026-11-23' }),
    mkTask('w3', '끝낸 주간 일', { do_unit: 'week', do_date: DAY, status: 'done' }),
    mkTask('w4', '주간 하위', { do_unit: 'week', do_date: DAY, parent_id: 'w1' }),
    mkTask('m1', '대청소', { do_unit: 'month', do_date: '2026-11-01' }),
    mkTask('o1', '온라인 강의', { do_unit: 'none', do_date: null, ext: ONGOING() } as Partial<TuTask>),
  ];
  const p = v5.periodCandidates(tasks, DAY);
  assert.deepEqual([p.week.map(t => t.id), p.month.map(t => t.id)], [['w1'], ['m1']], 'this week and month only; done, other weeks and subtasks out');
  const html = render(tasks).replace(/<!-- -->/g, '');
  assert.ok(html.includes('<b>시간 없음 1 · 이번 주 안에 1 · 11월 안에 1 · 하는 중 1</b><span class="adrT">물건 반납 · 온라인 강의 · 블로그 연재</span>'));
  assert.ok(tag(html, 'data-v4-tt-adr').includes('type="button"'));
  const sheet = render(tasks, [], { initialSheet: { kind: 'pick', at: null } });
  const groups = [...sheet.matchAll(/data-v4-tt-group="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(groups, ['none', 'ongoing', 'week', 'month']);
  assert.deepEqual([...sheet.matchAll(/data-v4-tt-candidate="([^"]+)"/g)].map(m => m[1]), ['d1', 'o1', 'w1', 'm1'], 'each candidate opens the 할 일 메뉴');
  assert.ok(sheet.includes('>오늘 · 시간 없음<') && sheet.includes('>이번 주 안에<') && sheet.includes('>11월 안에<') && sheet.includes('>하는 중<'));
  assert.match(sheet, /‘목록’에서 할 일 제목을 길게 누르세요/);
  assert.doesNotMatch(render(tasks, [], { initialSheet: { kind: 'pick', at: 900 } }), /길게 누르세요/);
  const empty = render([mkTask('a', '다 놓인 일', { do_time: '10:00' })]).replace(/<!-- -->/g, '');
  assert.ok(empty.includes('<b>시간 없음 0 · 이번 주 안에 0</b>'));
  // The candidate opens the shared menu with the row on top (TaskActions' openMenu), not a sheet of its own.
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes('setMenuTop(placeMenuTop({ task, store, day, today, nowMin, startHour, timed: model.timed, commit }));') && src.includes('actions.openMenu(task.id);'));
});

test('v5 menu row: 오늘 빈 시간에 놓기 · 15:00 · 16:00 · 고르기 on top of the same LineMenuV4; other menus render exactly as before', () => {
  const week = mkTask('w1', '블로그 연재', { do_unit: 'week', do_date: DAY });
  const props = { task: week, choose: () => {}, when: () => {}, close: () => {}, today: DAY, nextWeek: '2026-12-07', dayLabel: '이번 주' };
  const before = renderToStaticMarkup(React.createElement(LineMenuV4, props));
  setMenuTop({ id: 'someone-else', render: () => React.createElement('i', { 'data-x': '' }) });
  try {
    assert.equal(renderToStaticMarkup(React.createElement(LineMenuV4, props)), before, 'a row for another task changes nothing');
    const timed = [{ startMin: 14 * 60, durationInfo: { kind: 'duration' as const, minutes: 60, raw: '1시간' } }];
    setMenuTop(placeMenuTop({ task: week, store: fakeStore([week]), day: DAY, today: DAY, nowMin: 13 * 60 + 20, startHour: 6, timed, commit: () => {} }));
    const html = renderToStaticMarkup(React.createElement(LineMenuV4, props));
    assert.ok(html.includes('오늘 빈 시간에 놓기:'));
    assert.deepEqual([...html.matchAll(/data-v4-tt-place-at="([^"]+)"/g)].map(m => m[1]), ['15:00', '16:00'], 'the next free whole hours (14:00 is taken)');
    assert.ok(html.includes('data-v4-tt-place-pick="" aria-expanded="false"') && html.includes('>고르기<'));
    // 묶음 5: right under the head (title, date line and 자세히 ›), above the tiles.
    const row = html.indexOf('data-v4-tt-place-row'), tiles = html.indexOf('data-v4-menu-group="tiles"');
    assert.ok(row > html.indexOf('data-v4-detail=""') && row < tiles, 'the first row under the head, above the tiles');
  } finally { setMenuTop(null); }
  assert.equal(renderToStaticMarkup(React.createElement(LineMenuV4, props)), before);
  // Another day: 'M월 D일 빈 시간에 놓기:' from 09:00.
  const other = placeMenuTop({ task: week, store: fakeStore([week]), day: NEXT, today: DAY, nowMin: 0, startHour: 6, timed: [], commit: () => {} });
  const otherHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, other.render(() => {})));
  assert.ok(otherHtml.includes('12월 1일 빈 시간에 놓기:') && otherHtml.includes('data-v4-tt-place-at="09:00"'));
  assert.deepEqual(v5.freeHourSlots([], true, 23 * 60 + 10, 30), [], 'nothing left today after 23:00');
  assert.deepEqual(v5.freeHalfHours([{ startMin: 22 * 60, durationInfo: { kind: 'unknown', raw: null } as never }], true, 21 * 60 + 40, 30, 6), [22 * 60 + 30, 23 * 60, 23 * 60 + 30]);
});

test('v5 menu row + T3 time blocks on a real store: a chip places a week task as a time block (keeping do_unit=week) and 되돌리기 removes it', async () => {
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '블로그 연재', do_unit: 'week', do_date: DAY, sort_key: 'K1' }); await s.flush();
    const results: import('./timetable-actions').TtResult[] = [];
    let closed = 0;
    const top = placeMenuTop({ task: s.getTask(id)!, store: s, day: DAY, today: DAY, nowMin: 13 * 60 + 20, startHour: 6, timed: [], commit: r => { results.push(r); } });
    // Closing the menu without a chip: nothing is committed, the task keeps its week and no time.
    assert.equal(results.length, 0);
    assert.deepEqual([s.getTask(id)!.do_unit, s.getTask(id)!.do_time], ['week', null]);
    const tree = callOnce(TimetablePlaceRow as (p: unknown) => React.ReactNode, (top.render(() => { closed++; }) as React.ReactElement).props);
    const chip = findAll(tree, el => el.type === 'button' && el.props['data-v4-tt-place-at'] === '15:00')[0];
    (chip.props.onClick as () => void)();
    assert.equal(closed, 1, 'the menu closes');
    const placed = await apply(s, results[0]);
    assert.equal((placed as { text: string }).text, '15:00에 놓았어요');
    assert.deepEqual([s.getTask(id)!.do_unit, s.getTask(id)!.do_date, s.getTask(id)!.do_time], ['week', DAY, null], '이번 주 안에 keeps its 하는 날');
    const timedNow = timetableDay({ tasks: s.getTasks(), repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY, timeBlocks: s.getTimeBlocks?.() }).timed;
    assert.ok(timedNow.some(t => t.kind === 'task' && t.task.id === id && t.slotKind === 'block'), 'placed as a time block');
    await undo(s, (placed as { ops: TuOp[] }).ops);
    assert.deepEqual([s.getTask(id)!.do_unit, s.getTask(id)!.do_time], ['week', null]);
    const timedAfter = timetableDay({ tasks: s.getTasks(), repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY, timeBlocks: s.getTimeBlocks?.() }).timed;
    assert.equal(timedAfter.some(t => t.kind === 'task' && t.task.id === id), false, 'undo removes the block');
  } finally { s.close(); }
});

test('v5 bottom space: the bar’s height (+8) goes under the grid while the 끝낸 일 바 or the notice is up', () => {
  assert.equal(v5.bottomSpace([]), 0);
  assert.equal(v5.bottomSpace([0]), 0);
  assert.equal(v5.bottomSpace([72, 48.4]), 80);
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.ok(src.includes('style={barCut ? { marginBottom: barCut } : undefined}'));
  const hook = fs.readFileSync(path.join(__dirname, 'bottom-space.ts'), 'utf8');
  assert.ok(hook.includes("'[data-v4-finish-bar], [data-v4-snack]'"));
  // The block's 끝내기 notice carries finish, so the 끝낸 일 바 may replace it.
  assert.ok(src.includes('...(res.finish ? { finish: res.finish } : {})'));
});

test('next14 #7: a sliding finish bar reserves its final position on the first frame', () => {
  const { readBottomBarMetrics } = req('./bottom-space') as typeof import('./bottom-space');
  const style = { position: 'fixed', top: 'auto', bottom: '68px', display: 'block', visibility: 'visible' };
  let animatedTop = 860;
  const bar = {
    ownerDocument: { defaultView: { getComputedStyle: () => style } },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ top: animatedTop, height: 152 }),
  };
  const doc = { querySelectorAll: () => [bar] } as unknown as Pick<Document, 'querySelectorAll'>;
  const expected = { space: 160, barTop: 624, topFromBottom: 220 };
  assert.deepEqual(readBottomBarMetrics(doc, 844), expected);
  animatedTop = 624;
  assert.deepEqual(readBottomBarMetrics(doc, 844), expected);
});

test('next14 #7: bottom-bar layout shrinks visible scroll area (0px overlap), scrolls clipped next block, and excludes top-docked / hidden bars', () => {
  // 390x844 phone, 150% font: FinishBar top = 626, height = 150 -> topFromBottom = 218
  const m150 = v5.measureBottomBarLayout([{ top: 626, height: 150 }], 844);
  assert.deepEqual(m150, { space: 158, barTop: 626, topFromBottom: 218 });
  // Top-docked write-sheet snackbar (top: 12, bottomAuto: true) and hidden save-sheet bar are excluded
  const topOnly = v5.measureBottomBarLayout([
    { top: 12, height: 52, bottomAuto: true },
    { top: 680, height: 90, hidden: true },
  ], 844);
  assert.deepEqual(topOnly, { space: 0, barTop: null, topFromBottom: 0 });
  // Upper-half bar without bottomAuto is also excluded
  const upperHalf = v5.measureBottomBarLayout([{ top: 20, height: 50 }], 844);
  assert.deepEqual(upperHalf, { space: 0, barTop: null, topFromBottom: 0 });

  // Phone timetable rootBottom = 788, FinishBar top = 670 -> cut = 788 - 670 + 8 = 126 -> visible body bottom = 662 (0px overlap with bar at 670)
  const cut = v5.timetableBarCut(788, 670, m150.space);
  assert.equal(cut, 126);
  const newBodyBottom = 788 - cut;
  assert.ok(newBodyBottom <= 670, 'visible scroll viewport ends above FinishBar');

  // 16:00 done (top 620..660), 16:30 next open block (top 660..706 -> overlapped bar by 36px before scroll)
  const shift = v5.timetableScrollForClipped({
    bodyTop: 140,
    oldBottom: 788,
    newBottom: newBodyBottom,
    scrollTop: 400,
    scrollHeight: 1520,
    oldClientHeight: 648,
    blocks: [
      { top: 620, bottom: 660, done: true },
      { top: 660, bottom: 706, done: false },
    ],
  });
  assert.equal(shift, 44, 'scrolls just enough so 16:30 block bottom (706 - 44 = 662) sits above bar top (670) with 0px overlap');
  assert.ok(706 - shift <= 670, 'after scroll, next block bottom <= bar top (0px overlap)');

  // 23:30 last block when already scrolled to the bottom: scrolls by full delta
  const bottomShift = v5.timetableScrollForClipped({
    bodyTop: 140,
    oldBottom: 788,
    newBottom: 662,
    scrollTop: 872,
    scrollHeight: 1520,
    oldClientHeight: 648,
    blocks: [{ top: 740, bottom: 780, done: false }],
  });
  assert.equal(bottomShift, 126);

  // No clipped block in the bottom band: does not jump scroll position
  const noShift = v5.timetableScrollForClipped({
    bodyTop: 140,
    oldBottom: 788,
    newBottom: 662,
    scrollTop: 200,
    scrollHeight: 1520,
    oldClientHeight: 648,
    blocks: [{ top: 200, bottom: 240, done: false }],
  });
  assert.equal(noShift, 0);
});

test('next14 #7: revealDoneRow waits out 3s settling, normalizes task/repeat targets (no blk|...), opens fold once without double-toggle, and cancels on undo', () => {
  const { doneRevealKey, openDoneFoldOnce, cancelDoneReveal } = req('./done-reveal') as typeof import('./done-reveal');
  assert.equal(doneRevealKey({ kind: 'task', id: 'task-42' }), 'task-42');
  assert.equal(doneRevealKey({ kind: 'repeat', id: 'rep-9', day: DAY }), `rep|rep-9|${DAY}`);

  // Same-frame double-click guard: two calls on the same collapsed button click only once
  let clicks = 0;
  const attrs = new Map<string, string>([['aria-expanded', 'false']]);
  const btn = {
    getAttribute: (k: string) => attrs.get(k) ?? null,
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
    click: () => { clicks++; },
  };
  assert.equal(openDoneFoldOnce(btn), true);
  assert.equal(openDoneFoldOnce(btn), false, 'second caller in same frame does not close the fold');
  assert.equal(clicks, 1);

  // 3-second settling flow: live row visible for 3 frames -> moves into collapsed done fold -> opens fold once -> highlights done row
  const frames: (() => void)[] = [];
  const visible = { getClientRects: () => [1] };
  let phase: 'settling' | 'folded' | 'open' = 'settling';
  let foldClicks = 0;
  const liveHits: string[] = [];
  const doneHits: string[] = [];
  const liveRow = { ...visible, scrollIntoView: () => liveHits.push('scroll'), classList: { add: (c: string) => liveHits.push(c), remove: () => {} } };
  const doneRow = { ...visible, scrollIntoView: () => doneHits.push('scroll'), classList: { add: (c: string) => doneHits.push(c), remove: () => {} } };
  const toggleAttrs = new Map<string, string>([['aria-expanded', 'false']]);
  const toggle = {
    ...visible,
    getAttribute: (k: string) => toggleAttrs.get(k) ?? null,
    setAttribute: (k: string, v: string) => { toggleAttrs.set(k, v); },
    removeAttribute: (k: string) => { toggleAttrs.delete(k); },
    click: () => { foldClicks++; toggleAttrs.set('aria-expanded', 'true'); phase = 'open'; },
  };
  const root = {
    querySelector: (sel: string) => {
      if (sel === '[data-tu-line="task-1"]') return phase === 'settling' ? liveRow : null;
      if (sel === '[data-v4-done-item="task-1"]') return phase === 'open' ? doneRow : null;
      if (sel.startsWith('[data-v4-today-done-toggle]')) return phase === 'folded' ? toggle : null;
      return null;
    },
  };
  const doc = { querySelector: (sel: string) => (sel === '[data-tu-workspace]' ? root : null) } as unknown as Document;
  let taskStatus: 'done' | 'open' = 'done';
  const listeners = new Set<() => void>();
  const mockStore = {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    getTask: (id: string) => (id === 'task-1' ? ({ id: 'task-1', status: taskStatus, deleted_at: null } as TuTask) : undefined),
    getOccurrences: () => [],
  };
  revealDoneRow({ kind: 'task', id: 'task-1' }, true, doc, cb => frames.push(cb), 'hl', { store: mockStore });
  // Frame 1 & 2: still settling -> live row highlighted, watcher stays alive
  frames.shift()!();
  assert.deepEqual(liveHits, ['scroll', 'hl']);
  assert.equal(foldClicks, 0);
  assert.equal(frames.length, 1, 'watcher keeps running while settling');
  // Now row settles into collapsed fold
  phase = 'folded';
  frames.shift()!();
  assert.equal(foldClicks, 1, 'fold opened once after settling');
  // Next frame: done row is visible -> scrolled and highlighted
  frames.shift()!();
  assert.deepEqual(doneHits, ['scroll', 'hl']);
  assert.equal(frames.length, 0, 'watcher finishes after revealing done row');

  // Undo while waiting cancels the reveal without opening the fold
  phase = 'settling';
  foldClicks = 0;
  toggleAttrs.set('aria-expanded', 'false');
  toggleAttrs.delete('data-v4-done-opening');
  revealDoneRow({ kind: 'task', id: 'task-1' }, true, doc, cb => frames.push(cb), 'hl', { store: mockStore });
  frames.shift()!();
  taskStatus = 'open';
  listeners.forEach(fn => fn());
  phase = 'folded';
  while (frames.length) frames.shift()!();
  assert.equal(foldClicks, 0, 'undo cancelled pending reveal before fold opened');
  cancelDoneReveal();
});

test('next14 #8: phone + FAB lifts above bottom snackbar via --v4-fab-bar-top and D4Snackbar drives it lazily', () => {
  // 1-line and 2-line bottom snackbars produce lift > 72px; top-docked snackbar produces 0
  const oneLine = v5.measureBottomBarLayout([{ top: 720, height: 56 }], 844);
  assert.equal(oneLine.topFromBottom, 124);
  const twoLine = v5.measureBottomBarLayout([{ top: 684, height: 92 }], 844);
  assert.equal(twoLine.topFromBottom, 160);
  const snackSrc = fs.readFileSync(path.join(__dirname, 'D4Snackbar.tsx'), 'utf8');
  assert.ok(snackSrc.includes('useFabBarLift(Boolean(shown || bar))'));
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  assert.ok(css.includes('bottom: max(calc(72px + env(safe-area-inset-bottom)), var(--v4-fab-bar-top, 0px))'));
  assert.ok(css.includes('.root:has(:global([data-v4-tt-body])):has(:global([data-v4-finish-bar])):not(:has(:global([data-v4-snack]))) .fab5 { display: none; }'),
    'the timetable finish bar leaves the next block clear, while a save snackbar keeps the add button available');
  assert.ok(css.includes('.root:has(textarea:focus, input:focus:not([data-plus-entry] input)) .fab5 { display: none; }'), 'keyboard still hides + FAB');
});

test('next14 #7 r2: short (<45m, e.g. 23:30 30m) phone time block omits bottom resize handle so center tap opens block sheet; >=45m handle lets stationary taps bubble', () => {
  const tLate = mkTask('t-2330', '밤 정리', { do_time: null });
  const blk30 = {
    id: 'blk-30', target_type: 'task' as const, target_id: 't-2330', day: DAY, start_min: 23 * 60 + 30, minutes: 30,
    at_ms: 0, device_id: 'device-1', seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const blk45 = {
    id: 'blk-45', target_type: 'task' as const, target_id: 't-2330', day: DAY, start_min: 20 * 60, minutes: 45,
    at_ms: 0, device_id: 'device-1', seq: 1, created_at: '', updated_at: '', deleted_at: null,
  };
  const store = {
    ...fakeStore([tLate]),
    getTimeBlocks: () => [blk30, blk45],
  } as unknown as TuStore;
  const html = renderToStaticMarkup(React.createElement(MobileTimetable, {
    store, tasks: [tLate], repeats: [], occurrences: [], paused: new Set<string>(), today: DAY, day: DAY, setDay: () => {}, showLine: () => {}, nowMinutes: 13 * 60,
  })).replace(/<!-- -->/g, '');
  assert.ok(html.includes('data-v4-tt-block="blk|blk-30"'), '30m 23:30 time block renders');
  assert.equal(html.includes('data-v4-tt-resize="blk|blk-30"'), false, 'short 30m time block omits resize handle so center tap hits the block');
  assert.ok(html.includes('data-v4-tt-resize="blk|blk-45"'), '45m time block keeps resize handle');
  const src = fs.readFileSync(path.join(__dirname, 'MobileTimetable.tsx'), 'utf8');
  assert.equal(src.includes('data-v4-tt-resize={item.key} aria-hidden="true"\n              onClick={e => e.stopPropagation()}'), false);
  assert.ok(src.includes('if (!rz.moved) { setResizing(null); return; }'), 'stationary tap on resize handle does not suppress block click');
});

// The user (12/1): tasks with a progress record, tasks continued from another day and 하는 중 tasks sometimes missed the timetable.
test('who is on the timetable: a percent/record task, a continued task, 하는 중 with and without a date or time (phone)', async () => {
  const pct = { goal: { target: 100, unit: '%' } };
  const tasks = [
    mkTask('p-time', '보고서 50%', { do_time: '11:00', percent: 50, own_values: pct }),
    mkTask('p-none', '자료 정리 50%', { percent: 50, own_values: pct }),
    mkTask('p-part', '여기까지 한 일', { do_time: '15:00', status: 'done', percent: 40, own_values: pct }),
    mkTask('o-today-time', '책 읽기', { do_time: '20:00', ext: ONGOING() } as Partial<TuTask>),
    mkTask('o-today', '영어 듣기', { ext: ONGOING() } as Partial<TuTask>),
    mkTask('o-past-time', '운동 일지', { do_date: '2026-11-27', do_time: '07:00', ext: ONGOING('2026-11-27') } as Partial<TuTask>),
    mkTask('o-none', '온라인 강의', { do_unit: 'none', do_date: null, ext: ONGOING() } as Partial<TuTask>),
    mkTask('o-week', '그림 연습', { do_unit: 'week', do_date: DAY, ext: ONGOING() } as Partial<TuTask>),
    mkTask('o-paused', '멈춘 일', { do_unit: 'none', do_date: null, ext: ONGOING('2026-11-20', 'paused') } as Partial<TuTask>),
  ];
  const day = timetableDay({ tasks, repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY });
  assert.deepEqual(day.timed.map(t => t.key).sort(), ['o-today-time', 'p-part', 'p-time'], 'every timed task of the day is a block (progress, partly done, 하는 중)');
  assert.deepEqual(day.unplaced.map(t => t.key).sort(), ['o-today', 'p-none'], 'untimed ones of the day wait in 시간 없음');
  assert.deepEqual(v5.ongoingCandidates(tasks, DAY, DAY).map(t => t.id).sort(), ['o-none', 'o-past-time', 'o-week'],
    '하는 중 without a block today (no date, another day, a week) waits in the row; paused and today’s own are not repeated');
  assert.deepEqual(v5.ongoingCandidates(tasks, NEXT, DAY).map(t => t.id).sort(), ['o-none', 'o-past-time', 'o-today', 'o-today-time', 'o-week'],
    'T3 + Item #6: active 하는 중 tasks can be placed on any day, not only today');
  const past = timetableDay({ tasks, repeats: [], occurrences: [], paused: new Set(), day: '2026-11-27', today: DAY });
  assert.deepEqual(past.timed.map(t => t.key), ['o-past-time'], 'a dated 하는 중 keeps its block on its own day (모델 v2)');
  const html = render(tasks).replace(/<!-- -->/g, '');
  assert.ok(html.includes('data-v4-tt-block="p-time"') && html.includes('data-v4-tt-block="o-today-time"'));
  assert.ok(html.includes('>하는 중</small>'));
  assert.ok(html.includes('<b>시간 없음 2 · 이번 주 안에 0 · 하는 중 3</b>'));

  // 다른 날 이어 하기 on a real store: the record stays on the old day, the task moves to the new day without a time.
  const { continueOps } = req('../../../../lib/flow/task-unit/compute/continue-day') as typeof import('../../../../lib/flow/task-unit/compute/continue-day');
  const s = await realStore();
  try {
    const id = newTaskId();
    await s.putTask(id, { title: '보고서', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'K1' }); await s.flush();
    await s.commitOps([{ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: now, base: s.getTask(id)!.seq, value: { own_values: pct } } as TuOp]);
    await s.flush();
    await s.commitOps([{ kind: 'record.put', id, opId: newOpId(), at: now, base: s.getTask(id)!.seq, day: DAY, percent: 50 } as TuOp]);
    await s.flush();
    const row = s.getTask(id)!;
    assert.equal(row.status, 'open');
    assert.ok(timetableDay({ tasks: s.getTasks(), repeats: [], occurrences: [], paused: new Set(), day: DAY, today: DAY }).timed.some(t => t.key === id), '50% today: a block');
    await s.commitOps(continueOps(row, { do_unit: 'day', do_date: NEXT, do_time: null }, DAY, null, now)); await s.flush();
    assert.deepEqual(s.getHeld().map(h => h.reason), []);
    const next = timetableDay({ tasks: s.getTasks(), repeats: [], occurrences: [], paused: new Set(), day: NEXT, today: DAY });
    assert.ok(next.unplaced.some(u => u.key === id), 'continued: on the new day, waiting for a time');
    assert.equal(s.getTask(id)!.status, 'open');
  } finally { s.close(); }
});
