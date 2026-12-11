// 고리 A 데이터 바닥 (FABLE-REVIEW-LOOPA-20261211 4절 '먼저 해도 되는 것' 2·3번).
// 2번 단계 열쇠: a step id is 'step-N' by the order of the lines that go. Sending the same folder twice gives the same ids;
//   putting a line in before it, moving it or turning an earlier line off moves its id. Keeping an id with its line needs a
//   'row -> step number' map stored with the Flow (a storage change), so those cases are todo here, not fixed.
// 3번 page.warn: allowlistedDraftV14 keeps the creator's '주의할 점 한 줄' (page.warn) and nothing else of the old page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { keyBetween } from '../model/sort-key';
import { folderToFlowV14, type FlowSendTask, type FolderToFlowOptions } from './folder-to-flow';
import { publicFlowOg } from './public-og';
import { allowlistedDraftV14, buildPublicV14Calendar, buildPublicV14PlanText, buildPublicV14View } from './public-v14';
import type { FlowPublicV14 } from './types';

const FOLDER = 'folder-loopa-floor';
const TODAY = '2026-12-11';

function rows(titles: readonly string[], ids?: readonly string[]): FlowSendTask[] {
  let key: string | null = null;
  return titles.map((title, i) => {
    key = keyBetween(key, null, 'Ab')!;
    return {
      id: ids?.[i] ?? `t-${String(i + 1).padStart(2, '0')}`, folder_id: FOLDER, parent_id: null, title, memo: null, sort_key: key,
      do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null, status: 'open',
    };
  });
}
const send = (tasks: FlowSendTask[], options: FolderToFlowOptions = {}) =>
  folderToFlowV14({ folder: { id: FOLDER, title: '단계 열쇠' }, tasks }, options);
/** title -> step id, as the link's draft carries it. */
const idsByTitle = (tasks: FlowSendTask[], options: FolderToFlowOptions = {}) =>
  Object.fromEntries(send(tasks, options).draft.steps.map(s => [s.title, s.id]));

const TITLES = ['기출 1회 풀기', '오답 정리', '기출 2회 풀기', '모의고사 보기'];

test('2번 단계 열쇠: the same folder sent twice gives the same step ids (and subcheck ids)', () => {
  const a = send(rows(TITLES));
  const b = send(rows(TITLES));
  assert.deepEqual(a.draft.steps.map(s => s.id), ['step-1', 'step-2', 'step-3', 'step-4']);
  assert.deepEqual(b.draft.steps.map(s => [s.id, s.title]), a.draft.steps.map(s => [s.id, s.title]));
  assert.deepEqual(b.draft, a.draft, 'the whole draft is the same value');
});

test('2번 단계 열쇠: step ids never carry the task id', () => {
  const sent = send(rows(TITLES, ['task-secret-a', 'task-secret-b', 'task-secret-c', 'task-secret-d']));
  assert.equal(JSON.stringify(sent.draft).includes('task-secret'), false);
});

// The cases below are what a revised version (같은 주소에 고친 판) would need. Today each re-send is a new Flow with a new
// flow_id, so nothing keyed by (flow_id, step_id) crosses them yet; these stay todo until the map is stored (DB bundle 3).
test('2번 단계 열쇠: a line put in before keeps the old lines\' ids', { todo: 'needs a stored row -> step map (storage change)' }, () => {
  const before = rows(TITLES);
  const first = idsByTitle(before);
  // '개념 정리' goes in between line 1 and line 2 (a new task, new sort key between theirs).
  const inserted: FlowSendTask = { ...before[0], id: 't-new', title: '개념 정리', sort_key: keyBetween(before[0].sort_key, before[1].sort_key, 'Ab')! };
  const second = idsByTitle([...before.slice(0, 1), inserted, ...before.slice(1)]);
  for (const t of TITLES) assert.equal(second[t], first[t], `${t} keeps ${first[t]}`);
});

test('2번 단계 열쇠: moving a line keeps every line\'s id', { todo: 'needs a stored row -> step map (storage change)' }, () => {
  const before = rows(TITLES);
  const first = idsByTitle(before);
  const moved = before.map(t => (t.title === '모의고사 보기' ? { ...t, sort_key: keyBetween(null, before[0].sort_key, 'Ab')! } : t));
  const second = idsByTitle(moved);
  for (const t of TITLES) assert.equal(second[t], first[t], `${t} keeps ${first[t]}`);
});

test('2번 단계 열쇠: turning an earlier line off keeps the later lines\' ids', { todo: 'needs a stored row -> step map (storage change)' }, () => {
  const tasks = rows(TITLES);
  const first = idsByTitle(tasks);
  const second = idsByTitle(tasks, { rowsOff: ['t-01'] });
  for (const t of TITLES.slice(1)) assert.equal(second[t], first[t], `${t} keeps ${first[t]}`);
});

test('2번 단계 열쇠 (today): an inserted line moves every later id — the reason the todo cases above need a map', () => {
  const before = rows(TITLES);
  const inserted: FlowSendTask = { ...before[0], id: 't-new', title: '개념 정리', sort_key: keyBetween(before[0].sort_key, before[1].sort_key, 'Ab')! };
  const second = idsByTitle([...before.slice(0, 1), inserted, ...before.slice(1)]);
  assert.deepEqual(second, { '기출 1회 풀기': 'step-1', '개념 정리': 'step-2', '오답 정리': 'step-3', '기출 2회 풀기': 'step-4', '모의고사 보기': 'step-5' });
});

// ───────── 3번 page.warn ─────────
function published(extra: Record<string, unknown> = {}): FlowPublicV14 {
  const sent = send(rows(TITLES));
  return {
    ...sent.draft,
    flowId: 'flow-00000000-0000-4000-8000-00000000f100',
    versionId: 'fver-00000000-0000-4000-8000-00000000f100',
    number: 1,
    publishedAt: '2026-12-11T00:00:00Z',
    ...extra,
  } as FlowPublicV14;
}

const WARN = '몸 상태에 맞게 줄여도 돼요. 아프면 쉬세요.';

test('3번 page.warn: allowlistedDraftV14 keeps page.warn', () => {
  const clean = allowlistedDraftV14(published({ page: { check: '', warn: WARN, where: '', left: '', checkedOn: null, cover: null } }));
  assert.equal(clean.page?.warn, WARN);
});

test('3번 page.warn: only warn goes on; the old page words and any stray key stay out', () => {
  const tainted = published({
    page: {
      check: 'CHECK-SECRET', warn: WARN, where: 'WHERE-SECRET', left: 'LEFT-SECRET', checkedOn: '2026-12-01',
      cover: { kind: 'bag', label: 'COVER-SECRET' }, ownerId: 'user-secret-1', memo: 'MEMO-SECRET',
    },
  });
  const clean = allowlistedDraftV14(tainted);
  assert.deepEqual(clean.page, { check: '', warn: WARN, where: '', left: '', checkedOn: null, cover: null });
  const outputs = [
    JSON.stringify(clean),
    JSON.stringify(buildPublicV14View(tainted, {}, TODAY).draft),
    buildPublicV14PlanText(tainted),
    buildPublicV14Calendar(tainted, {}, TODAY).text,
    JSON.stringify(publicFlowOg(tainted)),
  ];
  for (const text of outputs) {
    for (const secret of ['CHECK-SECRET', 'WHERE-SECRET', 'LEFT-SECRET', '2026-12-01', 'COVER-SECRET', 'user-secret-1', 'MEMO-SECRET', 'ownerId']) {
      assert.equal(text.includes(secret), false, `leaked ${secret}`);
    }
  }
});

test('3번 page.warn: no warn, an empty one or a non-string one adds no page key (copy as before)', () => {
  const base = allowlistedDraftV14(published());
  assert.equal('page' in base, false);
  for (const page of [null, { warn: '' }, { warn: '   ' }, { warn: 7 }, { check: 'x' }, 'warn']) {
    const clean = allowlistedDraftV14(published({ page }));
    assert.equal('page' in clean, false, JSON.stringify(page));
    assert.deepEqual(clean, base);
  }
});

test('3번 page.warn: cut to 1000 code points without NUL, as the public read does', () => {
  const long = '가'.repeat(1200) + '\u0000';
  const clean = allowlistedDraftV14(published({ page: { warn: 'a\u0000b' + long } }));
  assert.equal(clean.page!.warn.startsWith('ab가'), true);
  assert.equal([...clean.page!.warn].length, 1000);
  assert.equal(clean.page!.warn.includes('\u0000'), false);
});

test('3번 page.warn: the plan text and the calendar file stay the same (no screen change yet)', () => {
  const plain = published();
  const withWarn = published({ page: { check: '', warn: WARN, where: '', left: '', checkedOn: null, cover: null } });
  assert.equal(buildPublicV14PlanText(withWarn), buildPublicV14PlanText(plain));
  assert.equal(buildPublicV14Calendar(withWarn, {}, TODAY).text, buildPublicV14Calendar(plain, {}, TODAY).text);
  assert.deepEqual(publicFlowOg(withWarn), publicFlowOg(plain));
});
