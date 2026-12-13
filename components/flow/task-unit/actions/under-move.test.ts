// 묶음 5 (DETAIL-MOVE-v1 6번, 결정 #7): '다른 할 일 아래로' — the pick sheet's order and exclusions, the block for a task with
// subtasks, the preview of what changes, the command it sends (organize v1's nestUnderOps through subChosenOps, the same one
// as the [고르기] bar) and its 5-second 되돌리기.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { subChosenOps } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { newFolderId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) }); };
Object.assign(globalThis, { React });
const { underCandidates, underCommand, underPreview, underQuestion } = req('./under-pick') as typeof import('./under-pick');
const { UNDER_BLOCK, UNDER_REPEAT_WHY, underBlocked } = req('./under-words') as typeof import('./under-words');
const { UnderSheet } = req('./UnderSheet') as typeof import('./UnderSheet');

const DAY = '2026-12-01'; // a Tuesday
const mk = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f-move', title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: DAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const folder = (id: string, title: string) => ({ id, title, sort_key: id, parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder);
const repeat = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id, title, folder_id: null, memo: null, time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, deleted_at: null, seq: 1, ...over,
} as unknown as TuRepeat);
function data(tasks: TuTask[], repeats: TuRepeat[] = []) {
  return {
    deviceId: 'device-1', readOnly: false, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getFolders: () => [folder('f-move', '이사 준비'), folder('f-life', '생활')], getRepeats: () => repeats,
    subscribe: () => () => {},
  } as unknown as TuStore;
}
const world = () => [
  mk('quote', '업체 견적 받기', { do_time: '10:00:00' }),
  mk('prep', '이사 준비하기'),
  mk('prep-1', '짐 목록 쓰기', { parent_id: 'prep', folder_id: null, do_unit: 'none', do_date: null }),
  mk('prep-2', '보관 상자 주문', { parent_id: 'prep', folder_id: null, do_unit: 'none', do_date: null }),
  mk('wash', '운동복 세탁', { folder_id: 'f-life' }),
  mk('pack', '짐 정리', { do_date: '2026-12-02' }),
  mk('far', '전입 신고', { folder_id: 'f-life', do_date: '2026-12-20' }),
  mk('nodate', '언젠가 할 일', { folder_id: 'f-life', do_unit: 'none', do_date: null }),
  mk('done', '끝낸 일', { status: 'done' }),
  mk('gone', '지운 일', { deleted_at: '2026-11-30T00:00:00Z' }),
];
const repeats = () => [repeat('water', '물 마시기'), repeat('shop', '주간 장보기', { folder_id: 'f-move', rule: { freq: 'weekly', weekdays: [6] } }),
  repeat('other', '다른 반복', { folder_id: 'f-life', rule: { freq: 'weekly', weekdays: [6] } })];

test('pick sheet order: same day + same folder, same day, same folder, then the rest (nearest first); repeats last, disabled with the reason', () => {
  const list = underCandidates(data(world(), repeats()), ['quote']);
  const tasks = list.filter(c => c.kind === 'task');
  assert.deepEqual(tasks.map(c => c.id), ['prep', 'wash', 'pack', 'far', 'nodate']);
  assert.deepEqual(tasks.map(c => c.kind === 'task' ? c.rank : -1), [0, 1, 2, 3, 3]);
  assert.equal(tasks[0].meta, '12월 1일 화 · 이사 준비 · 하위 2', 'date · folder · its subtasks');
  // Repeats: one on that day (물 마시기, daily) and one in that folder (주간 장보기); 다른 반복 is neither.
  const reps = list.filter(c => c.kind === 'repeat');
  assert.deepEqual(reps.map(c => c.id), ['water', 'shop']);
  assert.ok(reps.every(c => c.kind === 'repeat' && c.why === UNDER_REPEAT_WHY));
  assert.equal(list.findIndex(c => c.kind === 'repeat'), tasks.length, 'after every task');
  // A search narrows by title.
  assert.deepEqual(underCandidates(data(world()), ['quote'], '짐').map(c => c.id), ['pack']);
});

test('pick sheet exclusions: the task itself, its own subtasks, the task it is already under, subtasks, done and deleted tasks', () => {
  const d = data(world(), repeats());
  const ids = (list: ReturnType<typeof underCandidates>) => list.filter(c => c.kind === 'task').map(c => c.id);
  const fromQuote = ids(underCandidates(d, ['quote']));
  for (const out of ['quote', 'prep-1', 'prep-2', 'done', 'gone']) assert.ok(!fromQuote.includes(out), out);
  // A 하위 할 일 of 이사 준비하기: not back under its own task; its sibling and itself never.
  const fromSub = ids(underCandidates(d, ['prep-1']));
  assert.ok(!fromSub.includes('prep') && !fromSub.includes('prep-1') && !fromSub.includes('prep-2'));
  assert.equal(fromSub[0], 'quote', 'the sub takes its task’s day and folder for the order');
  // Several chosen: none of them, nor anything under one of them.
  const many = ids(underCandidates(d, ['quote', 'wash']));
  assert.ok(!many.includes('quote') && !many.includes('wash'));
  assert.equal(underQuestion(d, ['quote']), '‘업체 견적 받기’를 어느 할 일 아래에 둘까요?');
  assert.equal(underQuestion(d, ['quote', 'wash']), '고른 2개를 어느 할 일 아래에 둘까요?');
});

test('결정 #7: a task that has subtasks is blocked with the notice (menu, sheet and command)', () => {
  const d = data(world());
  assert.equal(underBlocked(world(), ['prep']), true);
  assert.equal(underBlocked(world(), ['quote']), false);
  assert.equal(underBlocked(world(), ['prep-1']), false, 'a 하위 할 일 itself has none');
  assert.equal(UNDER_BLOCK, '하위 할 일이 있는 할 일은 다른 할 일 아래로 옮길 수 없어요. 하위를 먼저 떼어 내세요.');
  assert.throws(() => underCommand(d, ['prep'], 'quote', DAY), (e: Error) => e instanceof RangeError && e.message === UNDER_BLOCK);
  const html = renderToStaticMarkup(React.createElement(UnderSheet, { store: d, ids: ['prep'], close: () => {} }));
  assert.ok(html.includes('data-v4-under-block=""') && html.includes(UNDER_BLOCK));
  assert.ok(!html.includes('data-v4-under-pick'), 'nothing to pick');
  // The menu row checks first (TaskActions, first load) and shows the same notice as a snack.
  const actions = fs.readFileSync(path.join(__dirname, 'TaskActions.tsx'), 'utf8');
  assert.ok(actions.includes('if(underBlocked(store.getTasks(),[id]))snack({text:UNDER_BLOCK});else setUnder([id]);') && actions.includes('if(task)moveUnder(task.id);'));
});

test('preview (12/4 rule A, mockup s8): a task keeps its day and time under another, with the hint; same day: it follows', () => {
  const d = data(world());
  const one = underPreview(d, ['quote'], 'prep');
  assert.deepEqual(one.rows.map(r => [r.label, r.value]), [
    ['날짜·시간', '12/1 화 10:00 그대로'],
    ['폴더', '이사 준비 그대로'],
    ['시간표', '바뀌는 것 없어요'],
  ]);
  assert.equal(one.rows[0].note, '날짜를 빼면 위 할 일 날짜를 따라가요');
  assert.equal(one.rows[1].note, undefined, 'the folder line as it was');
  assert.equal(one.button, '이사 준비하기 아래로 옮기기');
  assert.equal(one.done, '‘이사 준비하기’ 아래로 옮겼어요');
  const other = underPreview(d, ['wash'], 'pack');
  assert.deepEqual(other.rows.map(r => r.value), ['12/1 화 그대로', '생활 → 이사 준비', '바뀌는 것 없어요']);
  const undated = underPreview(d, ['wash'], 'nodate');
  assert.equal(undated.rows[0].value, '12/1 화 그대로');
  // On the new task's own day with no other time: it follows (nothing to keep), no hint.
  const same = underPreview(d, ['wash'], 'prep');
  assert.equal(same.rows[0].value, '12/1 → 위를 따라 12/1'); assert.equal(same.rows[0].note, undefined);
  assert.equal(underPreview(d, ['nodate'], 'prep').rows[0].value, '날짜 없음 → 위를 따라 12/1', 'a task with no date follows');
  const many = underPreview(d, ['quote', 'wash'], 'pack');
  assert.deepEqual(many.rows.map(r => r.value), ['2개 모두 따로 정한 날짜 그대로', '모두 이사 준비', '바뀌는 것 없어요']);
  // The sheet: the question, the search field, the list in that order; the preview waits for a pick.
  const html = renderToStaticMarkup(React.createElement(UnderSheet, { store: d, ids: ['quote'], close: () => {} }));
  assert.ok(html.includes('같은 날 · 같은 폴더 먼저') && html.includes('placeholder="할 일 찾기"'));
  const picks = [...html.matchAll(/data-v4-under-pick="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(picks, ['prep', 'wash', 'pack', 'far', 'nodate']);
  assert.ok(!html.includes('data-v4-under-preview'), 'the preview waits for a pick');
  const picked = renderToStaticMarkup(React.createElement(UnderSheet, { store: d, ids: ['quote'], close: () => {}, initialTarget: 'prep' }));
  assert.match(picked, /data-v4-under-pick="prep" aria-pressed="true"/);
  assert.ok(picked.includes('<dt>날짜·시간</dt><dd>12/1 화 10:00 그대로<small data-v4-under-note="">날짜를 빼면 위 할 일 날짜를 따라가요</small></dd>') && picked.includes('<dt>시간표</dt><dd>바뀌는 것 없어요</dd>'));
  assert.equal((picked.match(/data-v4-under-go=""/g) ?? []).length, 1, 'one primary button');
  assert.ok(picked.includes('data-v4-under-go="">이사 준비하기 아래로 옮기기</button>'));
});

test('the command is the [고르기] bar’s own (subChosenOps → organize nestUnderOps); 되돌리기 undoes exactly it', async () => {
  const d = data(world());
  const made = underCommand(d, ['quote'], 'prep', DAY)!;
  assert.deepEqual(made.ops.map(op => [op.kind, op.id]), subChosenOps(d, ['quote'], 'prep', DAY)!.map(op => [op.kind, op.id]), 'same command');
  assert.deepEqual(made.snack, { text: '‘이사 준비하기’ 아래로 옮겼어요', sub: '“업체 견적 받기”', undo: { firstOpId: made.ops[0].opId },
    track: [...new Set(made.ops.map(op => op.id))], pending: '옮기는 중이에요' }, '저장 믿음: waits on the rows it touches (Codex P2 6)');
  assert.equal(underCommand(d, ['quote'], 'quote', DAY), null, 'not under itself');
  const src = fs.readFileSync(path.join(__dirname, 'under-pick.ts'), 'utf8');
  assert.ok(src.includes('const ops = subChosenOps(data, ids, targetId, today);'), 'no new op');
  const bar = fs.readFileSync(path.join(__dirname, 'SelectBarV2.tsx'), 'utf8');
  assert.ok(bar.includes("{step === 'sub' && <UnderSheet store={store} ids={ids} currentIds={atTap} close={() => setStep('bar')} done={cancel} />}"), 'the bar’s 하위로 goes through the same sheet');

  // On a real store: the task goes under, keeps its date and time (rule A), leaves its folder, and 되돌리기 puts all of it back.
  const owner = 'under-synthetic', now = Date.parse(DAY + 'T03:00:00Z');
  const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
  const kv = new Map<string, string>(), server = new TuMemoryBackend([owner], () => now);
  const s = await createTuStore({ owner, open, database: memoryDatabase({ durable: true }), autoSync: false, now: () => now, online: () => true,
    storage: { getItem: k => kv.get(k) ?? null, setItem: (k, v) => { kv.set(k, v); }, removeItem: k => { kv.delete(k); } },
    transport: async r => server.handle(owner, r) });
  try {
    const f = newFolderId(); await s.putFolder(f, '이사 준비', 'K');
    const top = newTaskId(), a = newTaskId();
    await s.putTask(top, { title: '이사 준비하기', do_unit: 'day', do_date: DAY, sort_key: 'K', folder_id: f });
    await s.putTask(a, { title: '업체 견적 받기', do_unit: 'day', do_date: DAY, do_time: '10:00', sort_key: 'L', folder_id: f });
    await s.flush();
    const cmd = underCommand(s, [a], top, DAY)!;
    await s.commitOps(cmd.ops); await s.flush();
    const row = s.getTask(a)!;
    assert.deepEqual([row.parent_id, row.do_date, row.do_time?.slice(0, 5), row.folder_id], [top, DAY, '10:00', null]);
    await s.undo(cmd.snack.undo); await s.flush();
    const back = s.getTask(a)!;
    assert.deepEqual([back.parent_id, back.do_date, back.do_time?.slice(0, 5), back.folder_id], [null, DAY, '10:00', f]);
  } finally { s.close(); }
});

test('first load: the sheet and its rules stay in the preview chunk (kit / SelectBarV2); TaskActions reaches them lazily', () => {
  const actions = fs.readFileSync(path.join(__dirname, 'TaskActions.tsx'), 'utf8');
  assert.ok(actions.includes('const UnderSheet=lazy(()=>loadV4Parts().then(m=>({default:m.moveV2Kit.UnderSheet})));'));
  assert.ok(!/^import .*(UnderSheet|under-pick)/m.test(actions));
  const words = fs.readFileSync(path.join(__dirname, 'under-words.ts'), 'utf8');
  assert.equal(/^import\s/m.test(words), false, 'the words module the first load reads imports nothing');
});
