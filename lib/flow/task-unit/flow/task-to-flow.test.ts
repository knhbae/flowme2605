// F6 할 일에서 Flow 보내기 (12/5; mockup style-mockup/flow-task-send-v2.html, user option A 12/4): taskToFlowV14 and the
// folder send's done rows (FlowSendRow.done).
import assert from 'node:assert/strict';
import test from 'node:test';
import { validDraftV14 } from '../server/flow-wire';
import { folderToFlowV14, planTextCheck, type FlowSendOrigin } from './folder-to-flow';
import { taskSendPreviewWords, taskSendWhenText, taskToFlowV14, type TaskSendResult, type TaskSendTask, type TaskToFlowInput } from './task-to-flow';

const HOME = 'folder-home-5a5a';
type Row = TaskSendTask & Record<string, unknown>;
let order = 0;
function task(id: string, title: string, extra: Partial<Row> = {}): Row {
  order += 1;
  return {
    id, folder_id: HOME, parent_id: null, title, memo: null, sort_key: `k${String(order).padStart(4, '0')}`,
    do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null,
    status: 'open', percent: 0, done_on: null, postpone_count: 1, notify_off: false, ext: { note: 'ext-비밀-값' },
    origin: { flowId: 'flow-origin-secret' }, owner_id: 'owner-u1-secret', seq: 3,
    ...extra,
  };
}
const sub = (id: string, title: string, extra: Partial<Row> = {}) => task(id, title, { parent_id: 'task-move', ...extra });

/** The mockup's synthetic example (오늘 12/4 목): '이사 준비' 이번 주 · 마감 12/20 and its 4 하위 할 일. */
function moveTask(extra: Partial<Row> = {}): TaskToFlowInput {
  const top = task('task-move', '이사 준비', { do_unit: 'week', do_date: '2026-11-30', due_date: '2026-12-20', memo: '보증금 계좌 123-45', ...extra });
  return {
    task: top,
    tasks: [
      top,
      sub('sub-see', '집 보기', { do_unit: 'day', do_date: '2026-11-30', status: 'done', done_on: '2026-11-30' }),
      sub('sub-quote', '견적 받기', { do_unit: 'day', do_date: '2026-12-06', do_time: '10:30:00', memo: '업체 010-1111-2222',
        own_values: { place: '서초구 반포대로 7', cost: '30만원' } }),
      sub('sub-report', '전입 신고', { do_unit: 'day', do_date: '2026-12-12' }),
      sub('sub-list', '짐 목록'),
      task('sub-list-1', '책장 크기 재기', { parent_id: 'sub-list' }),
      sub('sub-gone', '지운 하위 비밀', { deleted_at: '2026-12-01T00:00:00Z' }),
      task('task-milk', '우유 사기', { do_unit: 'day', do_date: '2026-12-04' }),
      task('other-sub', '다른 할 일 하위 비밀', { parent_id: 'task-milk' }),
    ],
  };
}

const sent = (r: TaskSendResult) => JSON.stringify(r.draft) + '\n' + r.planText;
function assertAbsent(text: string, words: readonly string[], where: string) {
  for (const w of words) assert.equal(text.includes(w), false, `${where} holds ${JSON.stringify(w)}`);
}
function keysOf(x: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(x)) for (const v of x) keysOf(v, out);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.add(k); keysOf(v, out); }
  return out;
}
const DRAFT_KEYS = new Set([
  'title', 'summary', 'authorLabel', 'source', 'kind', 'label', 'url', 'anchor', 'steps', 'anchors', 'key',
  'anchorKey', 'id', 'description', 'completion', 'sourceUrl', 'caution', 'when', 'unit', 'offset', 'time', 'dueOffset',
  'subchecks', 'repeat',
]);
function assertRoundTrip(r: TaskSendResult, what: string) {
  assert.ok(validDraftV14(r.draft), `${what}: the draft passes the wire check`);
  assert.deepEqual(planTextCheck(r.draft, r.planText), { same: true, differs: [] }, `${what}: the plan text reads back the same\n${r.planText}`);
}

test('마감 기준 (mockup ②): 하위 4개가 단계, D-20 · D-14 · D-8, 날짜 없는 짐 목록은 맨 아래, 끝낸 집 보기도 들어감', () => {
  const r = taskToFlowV14(moveTask());
  assert.equal(r.shape, 'dates');
  assert.deepEqual(r.first, { basis: 'due', date: '2026-12-20' });
  assert.equal(r.basis, 'due');
  assert.deepEqual(r.rows.map(x => [x.title, x.whenText, x.done, x.on]), [
    ['집 보기', 'D-20', true, true], ['견적 받기', 'D-14', false, true], ['전입 신고', 'D-8', false, true], ['짐 목록', '', false, true],
  ]);
  assert.deepEqual(r.draft.anchors, [{ key: 'm1', label: '마감' }]);
  assert.deepEqual(r.draft.steps.map(s => [s.id, s.title, s.when, s.anchorKey ?? null, s.time]), [
    ['step-1', '집 보기', { unit: 'day', offset: -20 }, 'm1', null],
    ['step-2', '견적 받기', { unit: 'day', offset: -14 }, 'm1', null],
    ['step-3', '전입 신고', { unit: 'day', offset: -8 }, 'm1', null],
    ['step-4', '짐 목록', { unit: 'none', offset: 0 }, null, null],
  ]);
  assert.deepEqual(r.draft.steps[3].subchecks, [{ id: 'check-4-1', title: '책장 크기 재기' }], 'a 하위 할 일 under a step is its 하위 항목');
  assert.deepEqual(r.counts, { steps: 4, dated: 3, undated: 1, off: 0, done: { all: 1, on: 1 }, times: 1 });
  assert.equal(r.rows[1].time, '10:30');
  assert.ok(r.planText.includes('마감 20일 전 집 보기') && r.planText.includes('마감 2주 전 견적 받기'), r.planText);
  assert.deepEqual([...taskSendPreviewWords(r).values()], ['마감 20일 전', '마감 2주 전', '마감 8일 전', '']);
  assertRoundTrip(r, 'due');
});

test('날짜 없이 (mockup ③-나): 1·2·3·4 순서만, 기준 날 없음', () => {
  const r = taskToFlowV14(moveTask(), { basis: 'none' });
  assert.equal(r.basis, 'none');
  assert.deepEqual(r.first, { basis: 'due', date: '2026-12-20' }, 'the first chip stays offered');
  assert.deepEqual(r.rows.map(x => x.whenText), ['순서 1', '순서 2', '순서 3', '순서 4']);
  assert.equal(r.draft.anchors, undefined);
  assert.ok(r.draft.steps.every(s => s.when.unit === 'none' && s.anchorKey === undefined && s.dueOffset === null));
  assertRoundTrip(r, 'none');
});

test('마감·날짜 없는 할 일 (mockup ③-가): 시작 날 11/30 기준 당일 · 6일 뒤 · 12일 뒤', () => {
  const r = taskToFlowV14(moveTask({ due_date: null, do_unit: 'none', do_date: null }));
  assert.deepEqual(r.first, { basis: 'start', date: '2026-11-30' });
  assert.deepEqual(r.rows.map(x => x.whenText), ['당일', '6일 뒤', '12일 뒤', '']);
  assert.deepEqual(r.draft.anchors, [{ key: 'm1', label: '시작 날' }]);
  assertRoundTrip(r, 'start');
  // An unknown basis falls back to the default; 'due' without a 마감 too.
  assert.equal(taskToFlowV14(moveTask({ due_date: null }), { basis: 'due' }).basis, 'start');
});

test('끝낸 하위 줄 끄기 (mockup ④, option A): 끈 줄은 안 나가고 단계 번호가 다시 매겨짐', () => {
  const r = taskToFlowV14(moveTask(), { rowsOff: ['sub-see'] });
  const see = r.rows.find(x => x.key === 'sub-see')!;
  assert.deepEqual([see.on, see.stepId, see.order, see.whenText], [false, null, null, 'D-20'], 'an off row keeps its chip, dimmed');
  assert.deepEqual(r.draft.steps.map(s => [s.id, s.title]), [['step-1', '견적 받기'], ['step-2', '전입 신고'], ['step-3', '짐 목록']]);
  assert.deepEqual(r.counts.done, { all: 1, on: 0 });
  assert.equal(r.counts.off, 1);
  assertRoundTrip(r, 'off');
  const none = taskToFlowV14(moveTask(), { basis: 'none', rowsOff: ['sub-see'] });
  assert.deepEqual(none.rows.map(x => x.whenText), ['', '순서 1', '순서 2', '순서 3']);
});

test('하위 날짜가 하나도 없으면 날짜 없이만, 하위가 없으면 빈 Flow', () => {
  const top = task('task-books', '읽을 책');
  const undated = taskToFlowV14({ task: top, tasks: [top, task('b1', '코스모스', { parent_id: 'task-books' }), task('b2', '사피엔스', { parent_id: 'task-books', status: 'done' })] });
  assert.deepEqual([undated.shape, undated.basis, undated.first], ['undated', 'none', null]);
  assert.deepEqual(undated.rows.map(x => x.whenText), ['순서 1', '순서 2']);
  assertRoundTrip(undated, 'undated');
  // a task with 마감 but no dated 하위: still no 기준 날 (nothing would count from it)
  const dueOnly = taskToFlowV14({ task: { ...top, due_date: '2026-12-31' }, tasks: [top, task('b1', '코스모스', { parent_id: 'task-books' })] });
  assert.deepEqual([dueOnly.shape, dueOnly.first], ['undated', null]);
  const empty = taskToFlowV14({ task: top, tasks: [top] });
  assert.deepEqual([empty.shape, empty.draft.steps.length, empty.counts.steps], ['empty', 0, 0]);
});

test('개인정보: 실제 날짜 · 시각 · 메모 · 장소 · 비용 · id · 끝냄 표시 · 다른 할 일은 나가지 않음', () => {
  const origin: FlowSendOrigin = {
    folderId: HOME, undone: false, items: [],
    flow: { title: '이사', steps: [] },
  };
  const input = { ...moveTask(), imports: [origin] };
  for (const r of [taskToFlowV14(input), taskToFlowV14(input, { basis: 'none' }), taskToFlowV14(moveTask({ due_date: null }))]) {
    const out = sent(r);
    assertAbsent(out, ['2026', '12-20', '12/20', '11/30', '11-30', '12/6', '12/12', '10:30', '123-45', '010-1111-2222', '반포대로', '30만원',
      '지운 하위 비밀', '우유 사기', '다른 할 일 하위 비밀', '보증금', 'task-', 'sub-', 'folder-', 'owner-', 'flow-origin', 'ext-비밀', '이번 주'], 'sent');
    assert.deepEqual([...keysOf(r.draft)].filter(k => !DRAFT_KEYS.has(k)), [], 'keys outside the allowlist');
    assert.equal(/"done"|"status"|끝냄/.test(JSON.stringify(r.draft)), false, 'no done mark in the draft');
    assert.equal(out.includes("'이사'") || out.includes('이사 Flow'), false, 'the origin Flow name stays on this device');
  }
  assert.equal(taskToFlowV14(input).origin, '이사');
  assert.equal(taskToFlowV14(moveTask()).origin, null);
  assert.equal(taskToFlowV14(input, { title: '  우리 집 이사  ' }).draft.title, '우리 집 이사');
});

test('기준 날 칩 글자', () => {
  assert.deepEqual([taskSendWhenText('due', -3, 1), taskSendWhenText('due', 0, 1), taskSendWhenText('due', 4, 1), taskSendWhenText('due', -2, 1, true)],
    ['D-3', 'D-day', 'D+4', 'D-2까지']);
  assert.deepEqual([taskSendWhenText('start', 0, 1), taskSendWhenText('start', 6, 1), taskSendWhenText('start', null, 1), taskSendWhenText('none', 5, 2)],
    ['당일', '6일 뒤', '', '순서 2']);
});

test('폴더 보내기 (option A): 끝낸 할 일도 기본으로 들어가고 done 표시만 이 기기에, 줄마다 끌 수 있음', () => {
  const F = 'folder-trip-1b1b';
  const tasks = [
    task('t1', '항공권 사기', { folder_id: F, do_unit: 'day', do_date: '2027-03-01', status: 'done', done_on: '2027-02-01' }),
    task('t2', '짐 싸기', { folder_id: F, do_unit: 'day', do_date: '2027-03-02' }),
  ];
  const r = folderToFlowV14({ folder: { id: F, title: '여행' }, tasks });
  assert.deepEqual(r.rows.map(x => [x.key, x.on, x.done]), [['t1', true, true], ['t2', true, false]]);
  assert.equal(r.draft.steps.length, 2);
  assert.equal(/"done"|status|done_on/.test(JSON.stringify(r.draft) + r.planText), false);
  const off = folderToFlowV14({ folder: { id: F, title: '여행' }, tasks }, { rowsOff: ['t1'] });
  assert.deepEqual(off.draft.steps.map(s => s.title), ['짐 싸기']);
});
