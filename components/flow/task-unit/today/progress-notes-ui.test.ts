import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {withHeldNoteLock} from './held-note-edit-access';
import type { RecordView } from '../../../../lib/flow/task-unit/compute/record-kind';
import { newOpId, newRepeatId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { PROGRESS_NOTES_WRITE } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { decideRecordSheetSave, RecordSheet } = req('./record/RecordParts') as typeof import('./record/RecordParts');
const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { FolderJourneyDetail } = req('../folders/FolderJourneyDetail') as typeof import('../folders/FolderJourneyDetail');
const { drainStagedDetailOps, readStagedDetailOps, stageDetailOp, subscribePageHideFlush } = req('./detail-autosave') as typeof import('./detail-autosave');

const TODAY = '2026-11-26';
const CLOCK = Date.parse('2026-11-26T10:00:00Z');
const FOLDER_ID = 'folder-00000000-0000-4000-8000-000000000077';

const mkFolder = (): TuFolder => ({
  id: FOLDER_ID, parent_id: null, title: '프로젝트 A', sort_key: 'J', color: null, icon: null,
  end_date: null, pinned: false, closed_on: null, source: null, seq: 1,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null, delete_batch: null, ext: {}, groups: {},
});

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: FOLDER_ID, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 60,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: { goal: { target: 100, unit: '%' } }, seq: 3,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-26T00:00:00Z', deleted_at: null,
  ...over,
});

const mkRec = (task_id: string, day: string, percent: number, note?: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({
  task_id, day, percent, amount: null, started_at: null, done_kind: null, moved_to: null,
  moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: null, source: 'user',
  ext: note ? { rec_values: { note } } : {}, at_ms: CLOCK, device_id: 'dev-ui-1', deleted_at: null, seq: 2,
  created_at: day + 'T00:00:00Z', updated_at: day + 'T00:00:00Z',
  ...over,
});

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: newRepeatId(), title: '영어 회화', memo: '반복 템플릿 안내 메모', folder_id: FOLDER_ID,
  time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: { target: 30, unit: '분' },
  seq: 5, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-26T00:00:00Z',
  deleted_at: null, delete_batch: null, origin: null, ext: {}, groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, day: string, amount: number, note?: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id, day, status: amount >= 30 ? 'done' : 'open',
  percent: Math.min(100, Math.floor((amount * 100) / 30)), amount, time: null,
  done_on: amount >= 30 ? day : null, title_snapshot: repeat.title, done_item_ids: [],
  detached_task_id: null, memo: repeat.memo, ext: note ? { rec_values: { note } } : {},
  at_ms: CLOCK, device_id: 'dev-ui-1', seq: 6,
  created_at: day + 'T09:00:00Z', updated_at: day + 'T09:00:00Z', deleted_at: null,
  ...over,
});

function makeMockStore(params: {
  tasks?: TuTask[];
  records?: TuDayRecord[];
  folders?: TuFolder[];
  repeats?: TuRepeat[];
  occurrences?: TuOccurrence[];
  onCommit?: (ops: TuOp[]) => void;
  onLegacy?: (op: TuOp) => void;
}): TuStore {
  const tasks = params.tasks ?? [];
  const records = params.records ?? [];
  const folders = params.folders ?? [mkFolder()];
  const repeats = params.repeats ?? [];
  const occurrences = params.occurrences ?? [];
  return {
    async keepLegacyNote(op: TuOp) { params.onLegacy?.(op); },
    owner:'owner-ui',
    deviceId: 'dev-ui-1',
    readOnly: false,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getTasks: () => tasks,
    getFolders: () => folders,
    getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getConflicts: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getRecordNotes: () => [],
    getDayMemos: () => [],
    getSettings: () => ({}),
    subscribe: () => () => {},
    subscribeTask: () => () => {},
    commitOps: async (ops: readonly TuOp[]) => { params.onCommit?.([...ops]); },
  } as unknown as TuStore;
}

test('1. RecordSheet: one-line note input hidden when PROGRESS_NOTES_WRITE is false, shown for ALL record kinds when true', () => {
  assert.equal(PROGRESS_NOTES_WRITE, true);
  const views: [string, RecordView][] = [
    ['progress %', { mode: 'pct', goal: null, amount: 40, period: 'task', done: false }],
    ['time goal', { mode: 'goal', goal: { target: 60, unit: '분' }, amount: 20, period: 'task', done: false }],
    ['count goal', { mode: 'goal', goal: { target: 8, unit: '잔' }, amount: 3, period: 'day', done: false }],
    ['amount goal', { mode: 'goal', goal: { target: 100, unit: '쪽' }, amount: 35, period: 'task', done: false }],
  ];

  for (const [label, view] of views) {
    const htmlOff = renderToStaticMarkup(React.createElement(RecordSheet, {
      view, title: label, onSave: () => {}, onClose: () => {}, writeNotes: false,
    }));
    assert.doesNotMatch(htmlOff, /data-record-note-field/, `${label}: gate OFF hides note field`);
    assert.doesNotMatch(htmlOff, /오늘 한 것/, `${label}: gate OFF hides label`);

    const htmlOn = renderToStaticMarkup(React.createElement(RecordSheet, {
      view, title: label, onSave: () => {}, onClose: () => {}, writeNotes: true, initialNote: '초안 완료',
    }));
    assert.match(htmlOn, /data-record-note-field/, `${label}: gate ON shows note field`);
    assert.match(htmlOn, /data-record-note-input/, `${label}: gate ON shows one-line input`);
    assert.match(htmlOn, /오늘 한 것/, `${label}: gate ON shows Korean label`);
    assert.match(htmlOn, /\(선택\)/, `${label}: gate ON shows optional tag`);
    assert.match(htmlOn, /5\/300자/, `${label}: gate ON shows code-point counter`);
    assert.match(htmlOn, /value="초안 완료"/, `${label}: gate ON hydrates initialNote`);
  }
});

test('2. TaskDetail (normal & repeat): timeline directly under 오늘 진행 기록, 3 on phone / 5 on PC, works read-only even with gate off', () => {
  const tid = newTaskId();
  const task = mkTask(tid, '논문 쓰기');
  const recs = [
    mkRec(tid, '2026-11-26', 80, '결론 초안 작성'),
    mkRec(tid, '2026-11-25', 65, '실험 표 정리'),
    mkRec(tid, '2026-11-24', 50, '본론 2절 완료'),
    mkRec(tid, '2026-11-23', 35, '본론 1절 완료'),
    mkRec(tid, '2026-11-22', 20, '서론 작성'),
    mkRec(tid, '2026-11-21', 10, '개요 잡기'),
  ];
  const store = makeMockStore({ tasks: [task], records: recs });

  // Phone (!pane): shows 3 entries + "이전 기록 3건 더 보기 ▾"
  const phoneHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    store, id: tid, today: TODAY, backLabel: '오늘', pane: false,
  }));
  assert.match(phoneHtml, /data-v4-progress-timeline/);
  assert.equal((phoneHtml.match(/data-v4-timeline-day=/g) ?? []).length, 3, 'phone shows last 3 entries');
  assert.match(phoneHtml, /결론 초안 작성/);
  assert.match(phoneHtml, /본론 2절 완료/);
  assert.doesNotMatch(phoneHtml, /본론 1절 완료/);
  assert.match(phoneHtml, /이전 기록 3건 더 보기 ▾/);
  // 자세히 정리 (11/27): 체크 + 제목 first, then 오늘 진행 기록, then the timeline, then 날짜·시간
  assert.ok(phoneHtml.indexOf('data-v4-detail-row="title"') < phoneHtml.indexOf('data-v4-detail-row="record"'));
  assert.ok(phoneHtml.indexOf('data-v4-detail-row="record"') < phoneHtml.indexOf('data-v4-progress-timeline'));
  assert.ok(phoneHtml.indexOf('data-v4-progress-timeline') < phoneHtml.indexOf('data-v4-detail-row="when"'));

  // PC (pane=true): shows 5 entries + "이전 기록 1건 더 보기 ▾"
  const pcHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    store, id: tid, today: TODAY, backLabel: '오늘', pane: true,
  }));
  assert.equal((pcHtml.match(/data-v4-timeline-day=/g) ?? []).length, 5, 'PC shows last 5 entries');
  assert.match(pcHtml, /서론 작성/);
  assert.doesNotMatch(pcHtml, /개요 잡기/);
  assert.match(pcHtml, /이전 기록 1건 더 보기 ▾/);

  // Plain check task with 0 progress records: NO timeline rendered
  const checkId = newTaskId();
  const checkTask = mkTask(checkId, '장보기', { own_values: null, percent: 0, status: 'open' });
  const checkStore = makeMockStore({ tasks: [checkTask] });
  const checkHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    store: checkStore, id: checkId, today: TODAY, backLabel: '오늘',
  }));
  assert.doesNotMatch(checkHtml, /data-v4-progress-timeline/, 'plain check hides timeline');

  // Repeat detail: shows timeline, 3 phone / 5 PC, and NEVER uses repeat.memo as progress note
  const rep = mkRepeat();
  const occs = [
    mkOcc(rep, '2026-11-26', 30, '쉐도잉 30분'),
    mkOcc(rep, '2026-11-25', 20), // has repeat.memo but NO ext.rec_values.note
    mkOcc(rep, '2026-11-24', 15, '단어 복습'),
    mkOcc(rep, '2026-11-23', 10, '듣기 연습'),
  ];
  const repStore = makeMockStore({ repeats: [rep], occurrences: occs });
  const repPhoneHtml = renderToStaticMarkup(React.createElement(TaskDetail, {
    kind: 'repeat', store: repStore, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {}, pane: false,
  }));
  assert.match(repPhoneHtml, /data-v4-progress-timeline/);
  assert.equal((repPhoneHtml.match(/data-v4-timeline-day=/g) ?? []).length, 3, 'repeat phone shows 3 entries');
  assert.match(repPhoneHtml, /쉐도잉 30분/);
  assert.match(repPhoneHtml, /이전 기록 1건 더 보기 ▾/);
  // Timeline section itself must NOT contain the repeat template memo
  const tlSlice = repPhoneHtml.slice(repPhoneHtml.indexOf('data-v4-progress-timeline'), repPhoneHtml.indexOf('data-v4-dsec="when"'));
  assert.doesNotMatch(tlSlice, /반복 템플릿 안내 메모/, 'repeat guidance memo never leaks into progress timeline');
});

test('3. FolderJourneyDetail: per-task/repeat grouped progress cards (last 2 + 이전 N건 더 보기), plain check 1-line, NO sparkline bar', () => {
  const folder = mkFolder();
  const progId = newTaskId();
  const checkId = newTaskId();
  const progTask = mkTask(progId, '책 집필', { status: 'open', percent: 60 });
  const checkTask = mkTask(checkId, '인쇄소 전화', { status: 'done', percent: 100, done_on: TODAY, own_values: null });
  const recs = [
    mkRec(progId, '2026-11-26', 60, '3장 초안 완성'),
    mkRec(progId, '2026-11-24', 40, '2장 탈고'),
    mkRec(progId, '2026-11-22', 20, '1장 정리'),
  ];
  const rep = mkRepeat({ title: '매일 운동' });
  const occs = [
    mkOcc(rep, '2026-11-26', 30, '하체 루틴'),
    mkOcc(rep, '2026-11-25', 25, '유산소'),
    mkOcc(rep, '2026-11-24', 20, '상체 루틴'),
  ];
  const store = makeMockStore({ folders: [folder], tasks: [progTask, checkTask], records: recs, repeats: [rep], occurrences: occs });

  const html = renderToStaticMarkup(React.createElement(FolderJourneyDetail, {
    folder, store, tasks: [progTask, checkTask], today: TODAY, flows: null,
    sourceLink: null, authorDeleted: false, openFolder: () => {}, openFullList: () => {},
    flowSheetOpen: false, setFlowSheetOpen: () => {},
  }));

  // Grouped cards for both progTask and rep, each showing 2 entries + "이전 1건 더 보기 ▾"
  assert.match(html, new RegExp(`data-journey-progress="task:${progId}"`));
  assert.match(html, new RegExp(`data-journey-progress="repeat:${rep.id}"`));
  assert.equal((html.match(/data-journey-progress-day=/g) ?? []).length, 4, '2 entries per grouped card (2 cards x 2)');
  assert.equal((html.match(/이전 1건 더 보기 ▾/g) ?? []).length, 2, 'both cards collapse 3rd entry behind 더 보기');
  assert.match(html, /3장 초안 완성/);
  assert.match(html, /2장 탈고/);
  assert.doesNotMatch(html, /1장 정리/);
  assert.match(html, /하체 루틴/);

  // Plain check task remains a 1-line done entry
  assert.match(html, /data-journey-history-done="2026-11-26"/);
  assert.match(html, /인쇄소 전화/);

  // NO sparkline bar per DECISIONS-NOW.md L291 ("추이 막대는 나중에 한다")
  assert.doesNotMatch(html, /sparkline|data-journey-spark/i, 'sparkline bar is intentionally omitted');
});

test('staging adopts the account device’s old key without exposing another account’s text',()=>{
  const map=new Map<string,string>();
  const storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
  const store=makeMockStore({}),prefix='flowme:v4:detail-pending:';
  const op:TuOp={kind:'note.put',opId:newOpId(),id:newTaskId(),target:'task',day:TODAY,at:CLOCK,expected:null,values:{note:'예전 원문'}};
  const edit:TuOp={...op,opId:newOpId(),values:{note:'새 원문'}};
  storage.setItem(prefix+store.deviceId,JSON.stringify([{op}]));
  storage.setItem(prefix+'another:device-B','다른 계정');
  stageDetailOp(store,edit,undefined,storage);
  assert.equal(storage.getItem(prefix+store.deviceId),null);
  assert.deepEqual(JSON.parse(storage.getItem(prefix+store.owner+':'+store.deviceId)!).map((e:{op:TuOp})=>({op:e.op})),[{op},{op:edit}]);
  assert.equal(storage.getItem(prefix+'another:device-B'),'다른 계정');
});

test('4. Staged note op durability & send-time gate on drainStagedDetailOps + IME/pagehide static source guard + non-preview untouched', async () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
  const committed: TuOp[][] = [];
  const task = mkTask(newTaskId(), '보고서', { own_values: { goal: { target: 100, unit: '%' } }, percent: 50 });
  const store = makeMockStore({ tasks: [task], onCommit: ops => committed.push(ops) });

  const stagedRec: TuOp = {
    id: task.id, opId: newOpId(), at: CLOCK, kind: 'note.put', target: 'task',
    expected: null, day: TODAY, values: { note: 'pagehide 저장' },
  };
  const stagedOcc: TuOp = {
    id: newRepeatId(), opId: newOpId(), at: CLOCK, kind: 'note.put', target: 'repeat',
    expected: null, day: TODAY, values: { note: '반복 pagehide 저장' },
  };

  // A reload while writes are disabled must leave the original for the next enabled session.
  stageDetailOp(store, stagedRec, undefined, storage);
  stageDetailOp(store, stagedOcc, undefined, storage);
  assert.equal(readStagedDetailOps(store.deviceId, storage, store.owner).length, 2);
  const reloadedOff = makeMockStore({ tasks: [task], onCommit: ops => committed.push(ops) });
  const replayedOff = await drainStagedDetailOps(reloadedOff, storage, false, false);
  assert.equal(replayedOff, 0);
  assert.equal(committed.length, 0);
  assert.deepEqual(readStagedDetailOps(reloadedOff.deviceId, storage, reloadedOff.owner).map(entry => entry.op), [stagedRec, stagedOcc]);

  // Gate ON: draining on reload replays both staged ops cleanly
  const reloadedOn = makeMockStore({ tasks: [task], onCommit: ops => committed.push(ops) });
  const replayedOn = await drainStagedDetailOps(reloadedOn, storage, false, true);
  assert.equal(replayedOn, 2);
  assert.equal(committed.length, 2);
  assert.equal(JSON.stringify(committed[0][0]).includes('pagehide 저장'), true);
  assert.equal(JSON.stringify(committed[1][0]).includes('반복 pagehide 저장'), true);

  // Verify IME composition guards & pagehide subscription exist in RecordParts.tsx & RecordSlots.tsx
  const partsSrc = fs.readFileSync(path.resolve(__dirname, './record/RecordParts.tsx'), 'utf8');
  assert.match(partsSrc, /onCompositionStart/);
  assert.match(partsSrc, /onCompositionEnd/);
  assert.match(partsSrc, /isComposing/);
  assert.match(partsSrc, /keyCode === 229/);
  assert.match(partsSrc, /subscribePageHideFlush/);

  // 다음 묶음 C: the sheet's note staging lives in RecordShell.tsx (shared by RecordSlots and the record window).
  const slotsSrc = ['RecordSlots.tsx', 'RecordShell.tsx'].map(f => fs.readFileSync(path.resolve(__dirname, './record', f), 'utf8')).join('\n');
  assert.match(slotsSrc, /stageDetailOp/);
  assert.match(slotsSrc, /clearStagedDetailOp/);
  assert.equal(typeof subscribePageHideFlush, 'function');
});

test('5. r2 P1: gate-off localStorage draft recovery drops memo-only record.put/occ.put on 40% 여기까지 partial without undoing partial', async () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
  const committed: TuOp[][] = [];
  const held: TuOp[] = [];
  const partialTask = mkTask(newTaskId(), '부분 완료 보고서', {
    status: 'done',
    percent: 100,
    done_on: TODAY,
    own_values: { goal: { target: 100, unit: '%' } },
  });
  const partialRec = mkRec(partialTask.id, TODAY, 100, '기존 메모', { amount: 40, done_kind: 'partial' });
  const partialRep = mkRepeat({ title: '부분 완료 반복', goal: { target: 100, unit: '%' } });
  const partialOcc = mkOcc(partialRep, TODAY, 40, '기존 반복 메모', {
    status: 'done',
    percent: 100,
    done_on: TODAY,
    done_kind: 'partial',
  });

  const store = makeMockStore({
    tasks: [partialTask],
    records: [partialRec],
    repeats: [partialRep],
    occurrences: [partialOcc],
    onCommit: ops => committed.push(ops),
  });

  // Memo-only record.put carrying screen value percent=40 (task.percent=100, done_kind='partial')
  const memoOnlyRec40 = {
    id: partialTask.id, opId: newOpId(), at: CLOCK, kind: 'record.put',
    base: partialTask.seq, day: TODAY, percent: 40, rec_values: { note: '게이트 오프 메모 수정' },
  } as unknown as TuOp;
  // Memo-only record.put carrying unchanged amount=40 + percent=40
  const memoOnlyRecAmount40 = {
    id: partialTask.id, opId: newOpId(), at: CLOCK + 1, kind: 'record.put',
    base: partialTask.seq, day: TODAY, percent: 40, amount: 40, rec_values: { note: '게이트 오프 메모 수정 2' },
  } as unknown as TuOp;
  // Memo-only occ.put carrying unchanged amount=40 + percent=40 on partial repeat
  const memoOnlyOcc40 = {
    id: partialRep.id, opId: newOpId(), at: CLOCK + 2, kind: 'occ.put',
    base: partialOcc.seq, day: TODAY, value: { amount: 40, percent: 40, rec_values: { note: '반복 메모 수정' } },
  } as unknown as TuOp;

  stageDetailOp(store, memoOnlyRec40, undefined, storage);
  stageDetailOp(store, memoOnlyRecAmount40, undefined, storage);
  stageDetailOp(store, memoOnlyOcc40, undefined, storage);
  assert.equal(readStagedDetailOps(store.deviceId, storage, store.owner).length, 3);

  const reloaded = makeMockStore({
    onLegacy: op => held.push(op),
    tasks: [partialTask],
    records: [partialRec],
    repeats: [partialRep],
    occurrences: [partialOcc],
    onCommit: ops => committed.push(ops),
  });
  const replayed = await drainStagedDetailOps(reloaded, storage, false, false);
  assert.equal(replayed, 0, 'all memo-only drafts on partial items dropped without replay');
  assert.equal(committed.length, 0, 'no value-only record.put or occ.put committed');
  assert.equal(readStagedDetailOps(reloaded.deviceId, storage, reloaded.owner).length, 0, 'dropped drafts cleared from localStorage');

  assert.deepEqual(held, [memoOnlyRec40, memoOnlyRecAmount40, memoOnlyOcc40]);

  // A separate value command is still replayed when the note gate is off.
  const reopenWithNote: TuOp = {
    id: partialTask.id, opId: newOpId(), at: CLOCK + 3, kind: 'record.put',
    base: partialTask.seq, day: TODAY, percent: 60, end: 'open',
  };
  stageDetailOp(store, reopenWithNote, undefined, storage);
  const replayedReal = await drainStagedDetailOps(reloaded, storage, false, false);
  assert.equal(replayedReal, 1);
  assert.equal(committed.length, 1);
  assert.equal(JSON.stringify(committed[0][0]).includes('rec_values'), false);
  assert.equal((committed[0][0] as { end?: string }).end, 'open');
  assert.equal((committed[0][0] as { percent?: number }).percent, 60);
});

test('6. r4 P1-2: decideRecordSheetSave keeps partial % and synced 20/20 goal completed on note-only save, while value/part edits keep exact step B flow', () => {
  // 40% 여기까지 partial % view: saving with unchanged draft=40 returns noteOnly=true without un-completing
  const partialPctView: RecordView = { mode: 'pct', goal: null, amount: 40, period: 'task', done: true, part: true };
  assert.deepEqual(
    decideRecordSheetSave({
      view: partialPctView, openedAmount: 40, draft: 40, part: false, sure: false,
      newer: false, stale: null, writeNotes: true, noteText: '메모만 수정',
    }),
    { action: 'save', result: { amount: 40, done: true }, noteText: '메모만 수정', noteOnly: true },
  );

  // Goal 20 opened at 3, peer synced 20/20 done: saving with unchanged draft=3 returns noteOnly=true without un-completing
  const syncedGoalView: RecordView = { mode: 'goal', goal: { target: 20, unit: '회' }, amount: 20, period: 'task', done: true, part: false };
  assert.deepEqual(
    decideRecordSheetSave({
      view: syncedGoalView, openedAmount: 3, draft: 3, part: false, sure: false,
      newer: false, stale: null, writeNotes: true, noteText: 'A 메모만',
    }),
    { action: 'save', result: { amount: 20, done: true }, noteText: 'A 메모만', noteOnly: true },
  );

  // Stale % opened at 20, peer synced 40: note-only save skips overwrite prompt
  const syncedPctView: RecordView = { mode: 'pct', goal: null, amount: 40, period: 'task', done: false };
  assert.deepEqual(
    decideRecordSheetSave({
      view: syncedPctView, openedAmount: 20, draft: 20, part: false, sure: false,
      newer: true, stale: 40, writeNotes: true, noteText: '메모만',
    }),
    { action: 'save', result: { amount: 40, done: false }, noteText: '메모만', noteOnly: true },
  );

  // Changing draft (20 -> 50) when peer synced 40 still triggers overwrite prompt as today
  assert.deepEqual(
    decideRecordSheetSave({
      view: syncedPctView, openedAmount: 20, draft: 50, part: false, sure: false,
      newer: true, stale: 40, writeNotes: true, noteText: '값도 바꿈',
    }),
    { action: 'ask-overwrite', part: false },
  );

  // Tapping 여기까지 끝내기 (part=true) with unchanged draft=40 still runs value/completion save (noteOnly=false)
  const openPctView: RecordView = { mode: 'pct', goal: null, amount: 40, period: 'task', done: false };
  const partOutcome = decideRecordSheetSave({
    view: openPctView, openedAmount: 40, draft: 40, part: true, sure: false,
    newer: false, stale: null, writeNotes: true, noteText: '여기까지 메모',
  });
  assert.equal(partOutcome.action, 'save');
  if (partOutcome.action === 'save') {
    assert.equal(partOutcome.noteOnly, false);
    assert.equal(partOutcome.result.done, true);
    assert.equal(partOutcome.noteText, '여기까지 메모');
  }

  // Gate OFF never emits noteText and keeps exact step B flow
  const gateOffOutcome = decideRecordSheetSave({
    view: openPctView, openedAmount: 40, draft: 60, part: false, sure: false,
    newer: false, stale: null, writeNotes: false, noteText: '무시됨',
  });
  assert.deepEqual(gateOffOutcome, { action: 'save', result: { amount: 60, done: false }, noteText: undefined, noteOnly: false });
});

test('the non-preview today entry loads the undo notification only via v4-parts', () => {
  const today = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.doesNotMatch(today, /import\s*\{[^}]*D4Snackbar[^}]*\}\s*from\s*['"]\.\/D4/);
  assert.match(today, /v4Part\('D4Snackbar'\)/);
});

test('the record notice names each confirmed half and waits while either receipt is pending', () => {
  const { recordReceiptText } = req('./D4Snackbar') as typeof import('./D4Snackbar');
  const parts = [{note:true, firstOpId:'note'}, {note:false, firstOpId:'value'}];
  assert.match(recordReceiptText(parts,['applied','pending'],true),/기다리고/);
  assert.equal(recordReceiptText(parts,['applied','applied'],true),'되돌렸어요');
  assert.equal(recordReceiptText(parts,['kept-other','applied'],true),'메모를 되돌리지 못했어요. 수치를 되돌렸어요');
  assert.equal(recordReceiptText(parts,['applied','rejected'],true),'메모를 되돌렸어요. 수치를 되돌리지 못했어요');
  assert.equal(recordReceiptText(parts,['kept-other','applied'],false),'메모를 저장하지 못했어요. 수치를 저장했어요');
});

test('another card editor owns the lock: re-enable after release without replaying edit or discard', async () => {
  const control = new AbortController();
  const busy: boolean[] = [];
  let ran = 0;
  let release!: () => void;
  const closed = new Promise<void>(resolve => { release = resolve; });
  const locks = {async request(name: string, options: LockOptions, work: LockGrantedCallback) {
    assert.equal(name, 'flowme-tu-held-note-one');
    if (options.ifAvailable) return work(null);
    assert.equal(options.mode, 'shared');
    assert.equal(options.signal, control.signal);
    await closed;
    return work({name, mode: 'shared'});
  }} as LockManager;
  const attempt = withHeldNoteLock(locks, 'one', control.signal, value => busy.push(value), async () => { ran++; });
  assert.deepEqual(busy, [true]);
  release();
  await attempt;
  assert.deepEqual(busy, [true, false]);
  assert.equal(ran, 0);
});

test('next14 r2: HeldNoteRecovery locks compare-saved cards while pending (online vs offline/stopped) and hides edit/discard/overwrite buttons', () => {
  const HeldNoteRecovery = (req('./HeldNoteRecovery') as typeof import('./HeldNoteRecovery')).default;
  const tid = newTaskId();
  const noteOp: Extract<TuOp, { kind: 'note.put' }> = {
    kind: 'note.put', id: tid, opId: newOpId(), at: CLOCK, target: 'task', day: TODAY, expected: null,
    values: { note: '완료 뒤 남긴 한 줄', feel: 'easy' },
  };
  const baseStore = {
    ...makeMockStore({}),
    subscribeStatus: () => () => {},
    getStatus: () => ({ state: 'failed' as const, count: 1 }),
    getSavedNote: () => ({ expected: null, text: '' }),
    getHeld: () => [],
    resolveHeldNote: async () => {},
    discardHeld: async () => {},
  };
  const cmd = { cmdId: 'cmd-held-1', ops: [noteOp], reason: 'shape', heldAt: CLOCK };

  // Unlocked card: compare-edit and discard buttons visible, no pending status text.
  const unlockedHtml = renderToStaticMarkup(React.createElement(HeldNoteRecovery, {
    store: { ...baseStore, heldNoteState: () => null } as unknown as TuStore,
    command: cmd, text: '완료 뒤 남긴 한 줄', copy: async () => true, oldest: false,
  }));
  assert.doesNotMatch(unlockedHtml, /data-tu-resend-note/);
  assert.doesNotMatch(unlockedHtml, /이 기록 다시 보내기/);
  assert.doesNotMatch(unlockedHtml, /data-tu-held-pending/);
  assert.doesNotMatch(unlockedHtml, /보내는 중이에요|연결되면 보내요/);
  assert.match(unlockedHtml, /완료 뒤 남긴 한 줄/);
  assert.match(unlockedHtml, /비교하고 수정/);
  assert.match(unlockedHtml, /이 변경 버리기/);

  // Locked (online / sending): only 보내는 중이에요 + copy; no compare-edit, discard, overwrite, or textarea.
  const sendingHtml = renderToStaticMarkup(React.createElement(HeldNoteRecovery, {
    store: { ...baseStore, heldNoteState: (id: string) => id === cmd.cmdId ? 'sending' : null } as unknown as TuStore,
    command: cmd, text: '완료 뒤 남긴 한 줄', copy: async () => true, oldest: false,
  }));
  assert.match(sendingHtml, /data-tu-held-pending="sending"/);
  assert.match(sendingHtml, /보내는 중이에요/);
  assert.doesNotMatch(sendingHtml, /연결되면 보내요/);
  assert.doesNotMatch(sendingHtml, /비교하고 수정/);
  assert.doesNotMatch(sendingHtml, /이 변경 버리기/);
  assert.doesNotMatch(sendingHtml, /이 글로 덮어쓰기/);
  assert.doesNotMatch(sendingHtml, /<textarea/);
  assert.match(sendingHtml, /글로 복사/);

  // Locked (offline / send-stopped): only 연결되면 보내요 + copy; no compare-edit, discard, overwrite, or textarea.
  const waitingHtml = renderToStaticMarkup(React.createElement(HeldNoteRecovery, {
    store: { ...baseStore, heldNoteState: (id: string) => id === cmd.cmdId ? 'waiting' : null } as unknown as TuStore,
    command: cmd, text: '완료 뒤 남긴 한 줄', copy: async () => true, oldest: false,
  }));
  assert.match(waitingHtml, /data-tu-held-pending="waiting"/);
  assert.match(waitingHtml, /연결되면 보내요/);
  assert.doesNotMatch(waitingHtml, /보내는 중이에요/);
  assert.doesNotMatch(waitingHtml, /비교하고 수정/);
  assert.doesNotMatch(waitingHtml, /이 변경 버리기/);
  assert.doesNotMatch(waitingHtml, /이 글로 덮어쓰기/);
  assert.doesNotMatch(waitingHtml, /<textarea/);
  assert.match(waitingHtml, /글로 복사/);

  const src = fs.readFileSync(path.join(__dirname, 'HeldNoteRecovery.tsx'), 'utf8');
  assert.doesNotMatch(src, /resendHeldNote/);
  assert.match(src, /heldNoteState/);
  assert.match(src, /setSaving\(true\);setEdit\(null\);setMessage\(''\);/);
  assert.match(src, /useEffect\(\(\)=>\{if\(locked\)\{setEdit\(null\);setMessage\(''\);\}\},\[locked\]\);/);
});

test('next14c #2: held note card separates head (title+date), 먼저 저장된 기록 / 내 글 blocks, primary save vs secondary copy/discard, and 400 retrySync sends completion note', async () => {
  const HeldNoteRecovery = (req('./HeldNoteRecovery') as typeof import('./HeldNoteRecovery')).default;
  const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
  const { finishNoteOp } = req('../../../../lib/flow/task-unit/compute/finish-prompt') as typeof import('../../../../lib/flow/task-unit/compute/finish-prompt');
  const { TuMemoryBackend } = req('../../../../lib/flow/task-unit/server/memory-backend') as typeof import('../../../../lib/flow/task-unit/server/memory-backend');
  const { createTuStore } = req('../../../../lib/flow/task-unit/store/create-store') as typeof import('../../../../lib/flow/task-unit/store/create-store');
  const { memoryDatabase } = req('../../../../lib/flow/task-unit/store/idb') as typeof import('../../../../lib/flow/task-unit/store/idb');

  const tid = newTaskId();
  const noteOp: Extract<TuOp, { kind: 'note.put' }> = {
    kind: 'note.put', id: tid, opId: newOpId(), at: CLOCK, target: 'task', day: TODAY, expected: null,
    values: { note: '완료 뒤 남긴 한 줄' },
  };
  const cmd = { cmdId: 'cmd-held-2', ops: [noteOp], reason: 'shape', heldAt: CLOCK };
  const storeMock = {
    ...makeMockStore({}),
    subscribeStatus: () => () => {},
    getStatus: () => ({ state: 'failed' as const, count: 1, stopped: 'invalid' as const }),
    getSavedNote: () => ({ expected: 'op-old', text: '기존 저장 글' }),
    getHeld: () => [cmd],
    heldNoteState: () => null,
    resolveHeldNote: async () => {},
    discardHeld: async () => {},
  } as unknown as TuStore;

  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(HeldNoteRecovery, { store: storeMock, command: cmd, text: '완료 뒤 남긴 한 줄', copy: async () => true, oldest: false })));
  assert.match(html, /data-tu-held-head=""><strong>저장 못 한 기록<\/strong><span[^>]*>2026-11-26<\/span><\/div>/);
  assert.match(html, /data-tu-held-block="saved"><strong[^>]*>먼저 저장된 기록<\/strong><p[^>]*>기존 저장 글<\/p><\/div>/);
  assert.match(html, /data-tu-held-block="mine"><strong[^>]*>내 글<\/strong><p[^>]*>완료 뒤 남긴 한 줄<\/p><\/div>/);
  assert.doesNotMatch(html, /data-tu-held-btn="primary"/, 'no filled primary button outside valid compare save');
  assert.match(html, /data-tu-held-btn="secondary"[^>]*>글로 복사<\/button>/);
  assert.match(html, /data-tu-held-btn="secondary"[^>]*>이 변경 버리기<\/button>/);
  const src = fs.readFileSync(path.join(__dirname, 'HeldNoteRecovery.tsx'), 'utf8');
  assert.match(src, /const primarySave=!!next && next!==text && !changed && valid;/);
  assert.match(src, /className=\{primarySave\?styles\.heldBtnPrimary:styles\.heldBtnSecondary\}/);
  const css = fs.readFileSync(path.join(__dirname, 'SaveSheet.module.css'), 'utf8');
  assert.match(css, /\.heldActions button\.heldBtnPrimary \{[^}]*background: var\(--v4-acc/);
  assert.match(css, /\.heldActions button\.heldBtnSecondary \{[^}]*border: 1px solid var\(--flowme-border\)/);
  const firstLoadCss = fs.readFileSync(path.join(__dirname, 'TuToday.module.css'), 'utf8');
  assert.doesNotMatch(firstLoadCss, /\.heldBtnPrimary|\.heldHead|\.heldBlock/, 'held-card CSS moved off first-load TuToday.module.css');

  // End-to-end 400 -> compare/save -> 기다리는 변경 다시 보내기 (retrySync) sends the completion note.
  const owner = 'neon-held-note-400';
  const server = new TuMemoryBackend([owner], () => CLOCK);
  let refuse = false;
  const storageMap = new Map<string, string>();
  const live = await createTuStore({
    owner,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    database: memoryDatabase({ durable: true }),
    storage: { getItem: k => storageMap.get(k) ?? null, setItem: (k, v) => { storageMap.set(k, v); }, removeItem: k => { storageMap.delete(k); } },
    transport: async req => refuse && req.kind === 'apply' ? { ok: false, reason: 'invalid' } : server.handle(owner, req),
    autoSync: false, now: () => CLOCK, online: () => true, wait: async () => {},
  });
  try {
    const taskId = newTaskId();
    await live.putTask(taskId, { do_unit: 'day', do_date: TODAY, do_time: null, folder_id: null, parent_id: null, sort_key: 'K', title: '장보기' });
    await live.setDone(taskId, true, TODAY);
    await live.flush();
    refuse = true;
    const op = finishNoteOp(live.getRecordNotes(), taskId, TODAY, { note: '원래 완료 메모' }, { writeNotes: true })!;
    await live.commitOps([op]);
    await live.flush();
    assert.equal(live.getStatus().stopped, 'invalid');
    assert.equal(live.getHeld().length, 1);
    const heldCmd = live.getHeld()[0];
    // Compare & edit queues the edited completion note while stopped.
    await live.resolveHeldNote(heldCmd.cmdId, { expected: null, text: '수정한 완료 메모', confirmed: false });
    assert.equal(live.heldNoteState?.(heldCmd.cmdId), 'waiting');
    // '기다리는 변경 다시 보내기' -> store.retrySync() clears stop and sends the queued completion note.
    refuse = false;
    await live.retrySync();
    assert.equal(live.getHeld().length, 0);
    assert.equal(live.getSavedNote('task', taskId, TODAY).text, '수정한 완료 메모');
    assert.equal(live.getStatus().state, 'saved');
  } finally {
    live.close();
  }
});
