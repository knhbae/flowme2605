// 자세히·옮기기 v1 (묶음 5, 12/1 밤) items 2 · 3 · 5 + 결정 #8: one 자세히 skeleton for ordinary / 하는 중 / repeat / 하위, the
// '+' chips that leave once a value exists, the 하는 중 head, the subtask date rule (위를 따라요 / 따로 정하기 / 위를 따르기, and
// '위 제목 › 하위 제목' on its own day), the 사진·파일 toast, and a repeat's two memos (모든 회차 / 이번만) with the first-save choice.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import {
  followParentOp, followsParent, ownDated, ownDatedOn, ownDatedTimedOn, ownDateOp, subtaskTitle,
} from '../../../../lib/flow/task-unit/compute/subtask-date';
import { decide } from '../../../../lib/flow/task-unit/model/conflict';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { TaskDetail } = req('./TaskDetail') as typeof import('./TaskDetail');
const { SubDayRows } = req('./SubDayRows') as typeof import('./SubDayRows');
const { detailChips, DETAIL_SECTIONS, ongoingSinceText, PHOTO_FILE_NOTICE } = req('./detail-layout') as typeof import('./detail-layout');
const { SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
const { daysBetween } = req('../../../../lib/flow/task-unit/compute/dates') as typeof import('../../../../lib/flow/task-unit/compute/dates');

const TODAY = '2026-12-01';
const DAY3 = '2026-12-03';
const T = (n: number) => 'task-00000000-0000-4000-8000-' + String(n).padStart(12, '0');

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: 'M', groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});
const sub = (id: string, title: string, parent: string, over: Partial<TuTask> = {}) =>
  mkTask(id, title, { parent_id: parent, do_unit: 'none', do_date: null, do_time: null, ...over });

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000010', title: '주간 장보기', memo: null,
  folder_id: null, time: '10:00', checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01',
  ends: { kind: 'none' }, notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null,
  seq: 5, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  delete_batch: null, origin: null, ext: {}, groups: {}, ...over,
});
const mkOcc = (repeat: TuRepeat, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id, day: TODAY, status: 'open', percent: 0, amount: null, time: repeat.time, done_on: null,
  title_snapshot: repeat.title, done_item_ids: [], detached_task_id: null, memo: null, ext: {}, at_ms: 1,
  device_id: 'device-1', seq: 7, created_at: TODAY + 'T09:00:00Z', updated_at: TODAY + 'T09:00:00Z', deleted_at: null,
  ...over,
});

function makeStore(params: { tasks?: TuTask[]; records?: TuDayRecord[]; repeats?: TuRepeat[]; occurrences?: TuOccurrence[] }) {
  const committed: TuOp[] = [];
  const tasks = params.tasks ?? [], records = params.records ?? [], repeats = params.repeats ?? [], occurrences = params.occurrences ?? [];
  const store = {
    deviceId: 'device-1', readOnly: false,
    getFolders: () => [], getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
    getRecordNotes: () => [], getDayRecords: (id: string) => records.filter(r => r.task_id === id),
    getRepeats: () => repeats, getOccurrences: () => occurrences, getDayMemos: () => [], getConflicts: () => [], getHeld: () => [],
    subscribe: () => () => {}, subscribeTask: () => () => {}, subscribeStatus: () => () => {},
    commitOps: async (ops: readonly TuOp[]) => { committed.push(...ops); },
  } as unknown as TuStore;
  return { store, committed };
}

type El = React.ReactElement<Record<string, unknown>>;
function find(node: React.ReactNode, pred: (el: El) => boolean, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) find(c, pred, out); return out; }
  const el = node as El;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) find(el.props.children as React.ReactNode, pred, out);
  return out;
}
/** A tiny stateful renderer (state and refs kept between renders), as in detail-unify.test.ts. */
function stateful<P>(Comp: (props: P) => React.ReactNode, props: P) {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [], refs: Array<{ current: unknown }> = [];
  return () => {
    let si = 0, ri = 0;
    const prev = internals?.H;
    if (internals) internals.H = {
      useState: (init: unknown) => {
        const i = si++;
        if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (v: unknown) => { states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v; }];
      },
      useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
      useRef: (init: unknown) => { const i = ri++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: () => {}, useLayoutEffect: () => {},
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    };
    try { return Comp(props); } finally { if (internals) internals.H = prev; }
  };
}
/** Captures snack() calls (window events) while work runs. */
async function withSnacks(work: (snacks: { text: string }[]) => Promise<void> | void) {
  const g = globalThis as { window?: unknown; CustomEvent?: unknown };
  const prevWin = g.window, prevCE = g.CustomEvent;
  const snacks: { text: string }[] = [];
  g.CustomEvent = class { constructor(public type: string, public init?: { detail?: unknown }) {} };
  g.window = { dispatchEvent: (e: { type: string; init?: { detail?: { text: string } } }) => { if (e.type === SNACK_EVENT && e.init?.detail) snacks.push(e.init.detail); return true; },
    addEventListener: () => {}, removeEventListener: () => {} };
  try { await work(snacks); } finally { g.window = prevWin; g.CustomEvent = prevCE; }
}
const sections = (html: string) => [...html.matchAll(/data-v4-dsec="([^"]+)"/g)].map(m => m[1]);
const chipsOf = (html: string) => [...html.matchAll(/data-v4-add="([^"]+)"/g)].map(m => m[1]);
const detail = (store: TuStore, id: string) => renderToStaticMarkup(React.createElement(TaskDetail, { store, id, today: TODAY, backLabel: '오늘' }));

test('one skeleton: the section order per kind (ordinary · 하는 중 · repeat · 하위) follows DETAIL_SECTIONS', () => {
  const parent = mkTask(T(1), '보고서 초안', { own_values: { place: '도서관' } });
  const kid = sub(T(2), '1단계 범위 적기', T(1), { own_values: { cost: '0원' } });
  const og = mkTask(T(3), '책 읽기', { ext: { ongoing: { mode: 'active', started_on: '2026-11-28', active_since: '2026-11-28' } }, own_values: { place: '집' } });
  const rep = mkRepeat({ checklist: [{ id: T(9), title: '에코백' }], memo: '큰 것 두 개', own_values: { place: '마트' } });
  const { store } = makeStore({ tasks: [parent, kid, og], repeats: [rep], occurrences: [mkOcc(rep)] });
  const repHtml = renderToStaticMarkup(React.createElement(TaskDetail, { kind: 'repeat', store, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {} }));
  const cases: [string, string, readonly string[]][] = [
    ['task', detail(store, parent.id), ['title', 'when', 'subtasks', 'where', 'notes', 'extra']],
    ['ongoing', detail(store, og.id), ['title', 'record', 'when', 'where', 'notes', 'extra']],
    ['repeat', repHtml, ['title', 'when', 'subtasks', 'where', 'notes', 'extra']],
    ['sub', detail(store, kid.id), ['title', 'when', 'record', 'where', 'notes', 'extra']],
  ];
  for (const [kind, html, expected] of cases) {
    assert.deepEqual(sections(html), expected, kind);
    // Every shown section keeps the shared order.
    const order = DETAIL_SECTIONS[kind as keyof typeof DETAIL_SECTIONS];
    const seen = sections(html);
    assert.deepEqual(seen, order.filter(sct => seen.includes(sct)), kind + ' follows the shared order');
    assert.match(html, new RegExp(`data-v4-detail-kind="${kind}"`));
    // No ⋯ at the top right; 복사 · 지우기 (or 반복 그만두기 · 반복 지우기) under a line at the end.
    assert.ok(!html.includes('aria-label="복사·지우기"'), kind);
    assert.ok(html.includes('data-v4-detail-end=""'), kind);
    // Group heads are text; rows carry a grey icon at the left.
    assert.ok(html.includes('data-v4-detail-group="when">언제<'), kind);
    assert.ok(html.includes('data-v4-dicon="cal"'), kind);
  }
  // G4: the inherited folder stays visible and a copy goes under the same parent.
  const subHtml = cases[3][1];
  assert.match(subHtml, /data-v4-detail-crumb="">보고서 초안 ›</);
  assert.ok(subHtml.includes('data-v4-sub-badge=""') && subHtml.includes('data-v4-detail-copy'));
  assert.match(subHtml, /data-v4-detail-row="folder"[^>]*disabled=""[^]*?위 할 일과 같은 폴더를 써요/);
  for (const key of ['ongoing','folder','flow-send','after','repeat'])
    assert.match(subHtml, new RegExp('<button[^>]*disabled=""[^>]*data-v4-detail-' + key + '="">[^<]+<small>[^<]+</small>'));
  assert.match(subHtml, /data-v4-detail-row="notify" aria-disabled="true"[^]*?하위 할 일에 시간을 정하면 알려 드려요/);
});

test('G3/G4 the own-day row uses the writing line and its record button for goal and percent', () => {
  const { PreviewContext } = req('./preview-context') as typeof import('./preview-context');
  const p = mkTask(T(1), '보고서');
  for (const goal of [{target: 5, unit: '장'}, {target: 100, unit: '%'}, null]) {
    const t = sub(T(2), '첫 장', p.id, { do_unit: 'day', do_date: DAY3, own_values: goal ? {goal} : null });
    const { store } = makeStore({ tasks: [p, t] });
    const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(SubDayRows, { store, unit: 'day', date: DAY3, today: TODAY })));
    assert.ok(html.includes('data-tu-title="' + t.id + '"') && html.includes('data-v4-subday-parent="' + p.id + '"'));
    assert.equal(html.includes('data-record-wait="t' + t.id + '"'), !!goal);
  }
});

test('chips: an item with a value leaves the chips and shows as its row (pure rule and render)', () => {
  const base = { readOnly: false, subtasksShown: false, dueShown: false, repeatFrom: false, kindChip: false,
    emptyExtras: ['place', 'cost', 'supplies'], extrasLocked: false, hasLink: false } as const;
  assert.deepEqual(detailChips({ ...base, kind: 'task' }).map(c => c.key), ['sub', 'due', 'repeat', 'place', 'cost', 'supplies', 'link', 'photo']);
  assert.deepEqual(detailChips({ ...base, kind: 'task', subtasksShown: true, dueShown: true, emptyExtras: ['cost'], hasLink: true }).map(c => c.key),
    ['repeat', 'cost', 'photo']);
  assert.deepEqual(detailChips({ ...base, kind: 'ongoing' }).map(c => c.key), ['sub', 'due', 'place', 'cost', 'supplies', 'link', 'photo'], '하는 중 has no + 반복');
  assert.deepEqual(detailChips({ ...base, kind: 'sub' }).map(c => c.key), ['due', 'place', 'cost', 'supplies', 'link', 'photo']);
  assert.deepEqual(detailChips({ ...base, kind: 'repeat', extrasLocked: true }).map(c => c.key), ['sub', 'link', 'photo']);
  assert.deepEqual(detailChips({ ...base, kind: 'task', readOnly: true }), []);

  const plain = mkTask(T(11), '업체 견적 받기');
  const full = mkTask(T(12), '업체 견적 받기', { due_date: DAY3, memo: '견적 https://example.com/a 참고', own_values: { place: '사무실', cost: '3만원' } });
  const kidOf = sub(T(13), '세 곳 고르기', T(12));
  const { store } = makeStore({ tasks: [plain, full, kidOf] });
  assert.deepEqual(chipsOf(detail(store, plain.id)), ['sub', 'due', 'repeat', 'kind', 'place', 'cost', 'supplies', 'after', 'link', 'photo']);
  const html = detail(store, full.id);
  assert.deepEqual(chipsOf(html), ['repeat', 'kind', 'supplies', 'after', 'link', 'photo']);
  for (const row of ['due', 'place', 'cost', 'duration']) assert.ok(html.includes(`data-v4-detail-row="${row}"`), row);
  assert.ok(html.includes('data-v4-detail-group="subtasks"'), 'a task with subtasks shows its 하위 할 일 section');

  // '+ 하위 할 일' opens the section (with a blank line to write in).
  const render = stateful(TaskDetail, { store, id: plain.id, today: TODAY, backLabel: '오늘' } as const);
  let tree = render();
  (find(tree, el => el.props?.['data-v4-add'] === 'sub')[0].props.onClick as () => void)();
  tree = render();
  assert.equal(find(tree, el => el.props?.['data-v4-dsec'] === 'subtasks').length, 1);
  assert.equal(find(tree, el => el.props?.['data-v4-add'] === 'sub').length, 0);
});

test('하는 중: badge + 시작 11/28 · 4일째, the 기록 card first with 기록하기, subtasks allowed, no + 반복', () => {
  assert.equal(ongoingSinceText('2026-11-28', TODAY, daysBetween), '시작 11/28 · 4일째');
  assert.equal(ongoingSinceText('2026-12-05', TODAY, daysBetween), '시작 12/1 · 1일째', 'a start after today reads today');
  const og = mkTask(T(21), '책 읽기', { do_date: '2026-11-29', do_time: '20:00',
    ext: { ongoing: { mode: 'active', started_on: '2026-11-28', active_since: '2026-11-28' } } });
  const kid = sub(T(22), '3장 요약 쓰기', T(21));
  const { store } = makeStore({ tasks: [og, kid] });
  const html = detail(store, og.id);
  assert.match(html, /data-v4-ongoing-badge="">하는 중</);
  assert.match(html, /data-v4-ongoing-since="">시작 11\/28 · 4일째</);
  const secs = sections(html);
  assert.deepEqual(secs.slice(0, 3), ['title', 'record', 'when'], 'the record card comes right after the head');
  assert.match(html, /data-record-open="">기록하기</);
  assert.match(html, /data-v4-ongoing-when="past">지난 계획 11\/29</);
  assert.ok(!html.includes('data-v4-when-locked'), 'a 하는 중 date is changed right here');
  assert.ok(secs.includes('subtasks'), 'a 하는 중 may have subtasks');
  assert.ok(!chipsOf(html).includes('repeat'), 'no + 반복');
  const paused = mkTask(T(23), '블로그', { ext: { ongoing: { mode: 'paused', started_on: '2026-11-20', active_since: '2026-11-20', paused_on: '2026-11-25' } } });
  assert.match(detail(makeStore({ tasks: [paused] }).store, paused.id), /data-v4-ongoing-badge="">잠시 멈춤</);
});

test('subtask date: follows the task above by default; 따로 정하기 / 위를 따르기 only in 자세히; own date shows as 위 › 하위', async () => {
  const parent = mkTask(T(31), '보고서 초안', { do_date: TODAY, folder_id: null });
  const follow = sub(T(32), '1단계 범위 적기', T(31));
  const own = sub(T(33), '2단계 표 만들기', T(31), { do_unit: 'day', do_date: DAY3, do_time: '14:00' });
  assert.equal(followsParent(follow), true);
  assert.equal(ownDated(follow), false);
  assert.equal(ownDated(own), true);
  assert.equal(followsParent(parent), false, 'a top-level task is not a subtask');
  assert.equal(subtaskTitle('보고서 초안', '1단계 범위 적기'), '보고서 초안 › 1단계 범위 적기');

  // The two commands: a task.move on the subtask, keeping its order under the task above.
  const set = ownDateOp(follow, { do_unit: 'day', do_date: DAY3, do_time: '14:00' }, TODAY);
  assert.deepEqual([set.kind, set.base, set.sort_key, set.to], ['task.move', follow.seq, follow.sort_key, { do_unit: 'day', do_date: DAY3, do_time: '14:00' }]);
  const back = followParentOp(own, TODAY);
  assert.deepEqual(back.to, { do_unit: 'none', do_date: null, do_time: null });
  assert.throws(() => ownDateOp(follow, { do_unit: 'none', do_date: null, do_time: null }, TODAY));
  // The model takes it (no new field): the subtask gets its own date, and back.
  const now = Date.parse(TODAY + 'T10:00:00Z');
  const applied = decide(follow, set, 'device-1', now, null);
  assert.equal(applied.result, 'applied');
  assert.deepEqual([applied.row?.do_unit, applied.row?.do_date, applied.row?.parent_id], ['day', DAY3, T(31)]);
  assert.equal(decide(own, back, 'device-1', now, null).row?.do_unit, 'none');

  const { store, committed } = makeStore({ tasks: [parent, follow, own] });
  // Moving the task above never moves its subtasks: an own date stays put, a following one goes along by itself.
  const moved = transferTasks(store, [parent.id], { when: { do_unit: 'day', do_date: '2026-12-02' } }, 'move', TODAY);
  assert.deepEqual(moved.map(o => o.id), [parent.id]);

  // 자세히 of a following subtask: '위를 따라요' with the parent's date, '따로 정하기' opens the date picker.
  const followHtml = detail(store, follow.id);
  assert.match(followHtml, /data-v4-sub-date="follow"/);
  assert.ok(followHtml.includes('위를 따라요') && followHtml.includes('12월 1일 · 위 할 일과 같이 움직여요'));
  assert.match(followHtml, /data-v4-sub-own="[^"]*"[^>]*>따로 정하기</);
  // 자세히 of an own-dated subtask: its date, '따로 정한 날짜', '위를 따르기'; its time brings the 알림 row.
  const ownHtml = detail(store, own.id);
  assert.ok(ownHtml.includes('data-v4-sub-date="own"') && ownHtml.includes('따로 정한 날짜') && ownHtml.includes('12월 3일 14:00'));
  assert.ok(ownHtml.includes('data-v4-detail-row="notify"'));
  assert.doesNotMatch(ownHtml, /저녁 알림|저녁 요약/);
  await withSnacks(async snacks => {
    const render = stateful(TaskDetail, { store, id: own.id, today: TODAY, backLabel: '보고서 초안' } as const);
    const tree = render();
    (find(tree, el => el.props?.['data-v4-sub-follow'] === '')[0].props.onClick as () => void)();
    await new Promise(r => setTimeout(r, 0));
    const op = committed.at(-1)!;
    assert.equal(op.kind, 'task.move');
    assert.deepEqual(op.kind === 'task.move' && op.to, { do_unit: 'none', do_date: null, do_time: null });
    assert.equal(snacks.at(-1)?.text, '위 할 일의 날짜를 따라요');
    // '따로 정하기' → the picker's choice sets the date.
    const r2 = stateful(TaskDetail, { store, id: follow.id, today: TODAY, backLabel: '보고서 초안' } as const);
    let t2 = r2();
    (find(t2, el => el.props?.['data-v4-sub-own'] === '')[0].props.onClick as () => void)();
    t2 = r2();
    const sheet = find(t2, el => typeof el.type === 'function' && 'chooseWhen' in el.props)[0];
    assert.ok(sheet, 'the date picker opens');
    (sheet.props.chooseWhen as (w: unknown, t: boolean) => void)({ do_unit: 'day', do_date: DAY3, do_time: null }, false);
    await new Promise(r => setTimeout(r, 0));
    const op2 = committed.at(-1)!;
    assert.deepEqual([op2.kind, op2.id, op2.kind === 'task.move' && op2.to.do_date], ['task.move', follow.id, DAY3]);
    assert.equal(snacks.at(-1)?.text, '날짜를 따로 정했어요');
  });

  // Other actions with no subtask command carry their own disabled explanation.
  {
    const render = stateful(TaskDetail, { store, id: follow.id, today: TODAY, backLabel: '보고서 초안' } as const);
    const end = find(render(), el => el.props?.['data-v4-detail-end'] === '')[0];
    const buttons = find(end, el => el.type === 'button');
    assert.deepEqual(buttons.filter(b => typeof b.props.children === 'string').map(b => b.props.children), ['다른 할 일 아래로', '복사', '따로 떼어 내기', '지우기']);
    await withSnacks(async snacks => {
      (buttons.find(b => b.props['data-v4-detail-detach'] === '')!.props.onClick as () => void)();
      await new Promise(r => setTimeout(r, 0));
      const op = committed.find(o => o.kind === 'task.set' && o.id === follow.id && o.group === 'parent');
      assert.ok(op && op.kind === 'task.set' && op.group === 'parent' && op.value.parent_id === null, '따로 떼어 내기 detaches it');
      assert.equal(snacks.at(-1)?.text, '하위 할 일을 따로 떼어 냈어요');
    });
  }

  // On its own day: its own name with '14:00 · ↳ 보고서 초안' (list) and a timed block (timetable); not on the parent's own day.
  // 오늘 화면 정리 2 — D3 changed the words on purpose (was '보고서 초안 › 2단계 표 만들기', mockup today2-v3 s3tt/s3move).
  assert.deepEqual(ownDatedOn(store.getTasks(), 'day', DAY3).map(s => s.task.id), [own.id]);
  assert.deepEqual(ownDatedOn(store.getTasks(), 'day', TODAY), []);
  assert.deepEqual(ownDatedTimedOn(store.getTasks(), DAY3).map(b => [b.title, b.subLabel]), [['2단계 표 만들기', '↳ 보고서 초안']]);
  const dayHtml = renderToStaticMarkup(React.createElement(SubDayRows, { store, unit: 'day', date: DAY3, today: TODAY, openDetail: () => {} }));
  assert.match(dayHtml, />2단계 표 만들기<\/span>/);
  assert.match(dayHtml.replace(/<[^>]+>/g, ''), /↳ 보고서 초안 ›14:00/);
  assert.doesNotMatch(dayHtml, /보고서 초안 › 2단계/);
  assert.equal(renderToStaticMarkup(React.createElement(SubDayRows, { store, unit: 'day', date: TODAY, today: TODAY })), '');
  // A subtask of a deleted task, or a skipped one, does not show.
  const gone = makeStore({ tasks: [{ ...parent, deleted_at: '2026-12-01T00:00:00Z' }, own] }).store;
  assert.deepEqual(ownDatedOn(gone.getTasks(), 'day', DAY3), []);
});

test('사진·파일 chip: only the toast "사진·파일은 아직 지원하지 않아요. 지금은 링크로 붙여 두세요."', async () => {
  assert.equal(PHOTO_FILE_NOTICE, '사진·파일은 아직 지원하지 않아요. 지금은 링크로 붙여 두세요.');
  const task = mkTask(T(41), '기말 과제 제출');
  const rep = mkRepeat();
  const { store, committed } = makeStore({ tasks: [task], repeats: [rep], occurrences: [mkOcc(rep)] });
  await withSnacks(async snacks => {
    for (const props of [{ store, id: task.id, today: TODAY, backLabel: '오늘' }, { kind: 'repeat', store, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {} }] as const) {
      const render = stateful(TaskDetail, props as Parameters<typeof TaskDetail>[0]);
      const tree = render();
      const chip = find(tree, el => el.props?.['data-v4-add'] === 'photo')[0];
      assert.ok(chip);
      (chip.props.onClick as () => void)();
    }
    assert.deepEqual(snacks.map(s => s.text), [PHOTO_FILE_NOTICE, PHOTO_FILE_NOTICE]);
  });
  assert.equal(committed.length, 0, 'nothing is saved');
});

test('결정 #8 repeat memos: 모든 회차 + 이번만 · 12/1 rows; with neither, one + 메모 asks once where its first save goes', async () => {
  const both = mkRepeat({ memo: '큰 것 두 개' });
  const occBoth = mkOcc(both, { memo: '쿠폰 챙기기' });
  const html = renderToStaticMarkup(React.createElement(TaskDetail, { kind: 'repeat', store: makeStore({ repeats: [both], occurrences: [occBoth] }).store,
    repeatId: both.id, day: TODAY, today: TODAY, close: () => {} }));
  assert.ok(html.includes('data-v4-detail-label="모든 회차"') && html.includes('큰 것 두 개'));
  assert.ok(html.includes('data-v4-detail-label="이번만"') && html.includes('이번만 · 12/1') && html.includes('쿠폰 챙기기'));
  assert.ok(html.indexOf('모든 회차') < html.indexOf('이번만 · 12/1'));
  assert.ok(!html.includes('data-v4-memo-first'));

  // Only the series memo: its row plus '+ 이번만 메모'.
  const onlyAll = mkRepeat({ memo: '큰 것 두 개' });
  const allHtml = renderToStaticMarkup(React.createElement(TaskDetail, { kind: 'repeat', store: makeStore({ repeats: [onlyAll], occurrences: [] }).store,
    repeatId: onlyAll.id, day: TODAY, today: TODAY, close: () => {} }));
  assert.ok(allHtml.includes('data-v4-memo-add="once"') && !allHtml.includes('data-v4-detail-label="이번만"'));

  for (const to of ['once', 'all'] as const) {
    const rep = mkRepeat();
    const { store, committed } = makeStore({ repeats: [rep], occurrences: [] });
    await withSnacks(async () => {
      const render = stateful(TaskDetail, { kind: 'repeat', store, repeatId: rep.id, day: TODAY, today: TODAY, close: () => {} } as const);
      let tree = render();
      const first = find(tree, el => el.type === 'textarea' && 'data-v4-memo-first' in el.props)[0];
      assert.ok(first, 'one + 메모 box');
      assert.equal(first.props.placeholder, '+ 메모');
      // Typing with the IME: nothing is asked or saved while composing.
      (first.props.onCompositionStart as () => void)();
      (first.props.onChange as (e: unknown) => void)({ target: { value: '쿠폰' }, nativeEvent: { isComposing: true } });
      await new Promise(r => setTimeout(r, 0));
      tree = render();
      assert.equal(find(tree, el => el.props?.['data-v4-memo-ask'] === '').length, 0, 'no question mid-composition');
      (first.props.onCompositionEnd as (e: unknown) => void)({ currentTarget: { value: '쿠폰 챙기기' } });
      await new Promise(r => setTimeout(r, 0));
      tree = render();
      const ask = find(tree, el => el.props?.['data-v4-memo-ask'] === '')[0];
      assert.ok(ask, 'the first save asks once');
      const buttons = find(ask, el => el.type === 'button');
      assert.deepEqual(buttons.map(b => b.props.children), ['모든 회차에', ['이번만(', '12/1', ')']]);
      assert.equal(committed.length, 0, 'nothing is saved before the answer');
      (find(ask, el => el.props?.['data-v4-memo-to'] === to)[0].props.onClick as () => void)();
      await new Promise(r => setTimeout(r, 10));
      const op = committed.at(-1)!;
      if (to === 'once') {
        assert.equal(op.kind, 'occ.put');
        assert.equal(op.kind === 'occ.put' && op.value.memo, '쿠폰 챙기기');
        assert.equal(op.kind === 'occ.put' && op.day, TODAY);
      } else {
        assert.equal(op.kind, 'repeat.split');
        assert.equal(op.kind === 'repeat.split' && op.row.memo, '쿠폰 챙기기');
      }
      tree = render();
      assert.equal(find(tree, el => el.props?.['data-v4-memo-ask'] === '').length, 0, 'asked once');
      const label = to === 'once' ? '이번만' : '모든 회차';
      assert.equal(find(tree, el => el.props?.['data-v4-detail-label'] === label).length, 1, label + ' row shows');
    });
  }
});

// 오늘 화면 정리 2 — D3 changed the title on purpose: the subtask's own name, with '하위 · 위' as a small second line.
test('timetable: a subtask with its own date and time is a block on that day, titled by its own name with 하위 · 위', async () => {
  const { timetableDay } = await import('../../../../lib/flow/task-unit/compute/mobile-timetable');
  const base = { groups: {}, ext: {}, delete_batch: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null,
    first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1,
    created_at: '', updated_at: '', deleted_at: null, sort_key: 'a', do_time: null } as const;
  const parent = { ...base, id: 'p', parent_id: null, folder_id: 'f', title: '보고서 초안', do_unit: 'day', do_date: '2026-12-02' } as unknown as TuTask;
  const own = { ...base, id: 's', parent_id: 'p', folder_id: null, title: '1단계 범위 적기', do_unit: 'day', do_date: '2026-12-03', do_time: '14:00' } as unknown as TuTask;
  const follows = { ...base, id: 's2', parent_id: 'p', folder_id: null, title: '자료 모으기', do_unit: 'none', do_date: null } as unknown as TuTask;
  const day = timetableDay({ tasks: [parent, own, follows], repeats: [], occurrences: [], paused: new Set<string>(), day: '2026-12-03', today: '2026-12-02' });
  const block = day.timed.find(t => t.key === 's');
  assert.ok(block, 'the own-dated subtask is a block');
  assert.equal(block!.title, '1단계 범위 적기');
  assert.equal(block!.kind === 'task' && block!.subLabel, '↳ 보고서 초안');
  assert.equal(block!.folderId, 'f', "in its root's folder");
  assert.ok(!day.timed.some(t => t.key === 's2'), 'a following subtask is not a block');
});
