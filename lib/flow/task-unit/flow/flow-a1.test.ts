// flow-a1 (12/7): rules people already write travel inside a Flow link, with no DB or server change. Each test runs the
// evaluation seed as the author wrote it (Codex eval-r3 fixture-F*.json) through the whole path: plan text → draft →
// 내 달력에 넣기 → Flow 보내기 (link draft) → 가져오기 → the stored rule and dates.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlanView } from '../authoring/plan-view';
import { buildPreviewModel } from '../authoring/preview/model';
import { isPlanSource, originSteps, planSendOrigin, type PlanSource } from '../authoring/plan-source';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import { newBatchId, newCmdId, newDeviceId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { occurrencesBetween } from '../repeat/engine';
import { addDays, startOfWeek } from '../compute/dates';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { validDraftV14 } from '../server/flow-wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { folderToFlowV14, type FolderToFlowOptions } from './folder-to-flow';
import { pastedV14Draft } from './paste-v14';
import type { FolderOrigin } from './tasks';
import { planPutOps } from './plan-ops';
import type { FlowDraftV14, FlowPublic, FlowPublicV14, TakeChoiceV14 } from './types';

const OWNER = '00000000-0000-4000-8000-0000000000a2';
const READER = '00000000-0000-4000-8000-0000000000b2';
const STAMP = Date.UTC(2026, 11, 1, 3);
const TODAY = '2026-12-01';

const F3 = '헬스 3분할 / 어학 매일\n기준 날: 시작하는 날\n헬스\n  주 4회 헬스 3분할\n    메모: 가슴·삼두 → 등·이두 → 하체·어깨 순환. 끝나는 날 없음.\n    메모: 매 회 무게·횟수 기록. 3회 연속 성공하면 무게 올리기.\n어학\n  매일 단어 20개\n    메모: 틀린 단어는 1일·3일·7일 뒤 다시.';

function backend(owner = OWNER) {
  const db = new TuMemoryBackend([owner], () => STAMP);
  const apply = (ops: TuOp[]) => {
    const reply = db.handle(owner, {
      kind: 'apply',
      batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] },
    });
    assert.ok(reply.ok && reply.value && 'results' in reply.value);
    assert.ok(reply.value.results.every((x) => x.result === 'applied'), JSON.stringify(reply.value.results));
  };
  return { db, apply };
}

/** The author: plan text → draft → put into a new folder, and the plan source this device keeps (PlanAuthoring put). */
function author(text: string, anchorDate: string | null, today = TODAY, on: string[] = []) {
  const view = buildPlanView(text, { today, anchorDate, on, picks: {} });
  const imp = planToFlowDraft(view);
  const { db, apply } = backend();
  const put = planPutOps({ folders: [], tasks: [], repeats: [] }, { ...imp, today }, STAMP);
  apply(put.ops);
  const source: PlanSource = {
    v: 1, folderId: put.folderId, text, anchorDate: imp.choice.anchor, on, picks: {}, from: null, cat: null, left: '',
    titles: imp.draft.steps.map((s) => s.title), at: STAMP, anchor: imp.draft.anchor,
    steps: originSteps(imp.draft.steps, imp.shared),
  };
  assert.ok(isPlanSource(JSON.parse(JSON.stringify(source))), 'the source as this device keeps it reads back');
  const snap = db.flowSnapshot(OWNER);
  const folder = snap.folders.find((f) => f.id === put.folderId)!;
  return { view, imp, put, snap, folder, source };
}

/** Flow 보내기 of the author's folder (FlowSendSheet: the plan source of this device, when it has one). */
function send(a: ReturnType<typeof author>, origin: FolderOrigin | null, options: FolderToFlowOptions = {}) {
  const sent = folderToFlowV14({ folder: a.folder, tasks: a.snap.tasks, repeats: a.snap.repeats, origin }, options);
  assert.ok(validDraftV14(sent.draft), JSON.stringify(sent.draft));
  return sent;
}

/** The receiver takes the link (createImport, as import.create does) into a fresh account. */
function receive(draft: FlowDraftV14, anchor: string | null, today = TODAY, past: TakeChoiceV14['past'] = {}) {
  const { db } = backend(READER);
  const pub = { ...draft, flowId: 'flow-00000000-0000-4000-8000-0000000000a2', versionId: 'fver-00000000-0000-4000-8000-0000000000a2',
    number: 1, publishedAt: '2026-12-01T00:00:00Z' } as FlowPublicV14;
  const keys = (draft.anchors ?? []).map((x) => x.key);
  const choice = { anchor, ...(keys.length ? { anchors: Object.fromEntries(keys.map((k) => [k, anchor])) } : {}), selected: draft.steps.map((s) => s.id), past };
  const s = db.flowSnapshot(READER);
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  // r5 rule 7: a Flow whose repeats count from an 이정표 is taken only with series writes open (the state after the deploy).
  createImport(s, p, pub as unknown as FlowPublic, { choice, folderName: '받은 Flow', today } as Parameters<typeof createImport>[3], new Date(STAMP).toISOString(), undefined, true);
  return p.rows;
}

const runsThrough = (r: { rule: Parameters<typeof occurrencesBetween>[0]['rule']; start_date: string; ends: Parameters<typeof occurrencesBetween>[0]['ends'] }, from: string, to: string) =>
  occurrencesBetween({ rule: r.rule, start_date: r.start_date, ends: r.ends, stopped_on: null, deleted_at: null }, from, to);

// ───────── 1. 기한 없이 계속하는 반복 (F3-1, F3-2) ─────────
test('flow-a1 #1 F3: a series with no length written goes in, out and back with no end (no silent 4 weeks)', () => {
  const a = author(F3, '2026-12-01');
  const steps = a.imp.draft.steps;
  assert.deepEqual(steps.map((s) => [s.title, s.repeat]), [
    ['헬스 3분할', { rule: { freq: 'weekly', period_only: true }, untilOffset: null, count: null }],
    ['단어 20개', { rule: { freq: 'daily' }, untilOffset: null, count: null }],
  ]);
  assert.deepEqual(steps[0].goal, { target: 4, unit: '회' });
  // The preview says it goes on; its dates are only the first 4 weeks it shows.
  assert.ok(a.view.phases.every((p) => p.tasks.every((t) => (t.when.kind === 'repeat' || t.when.kind === 'weekly') && t.when.open)));
  // 내 달력에 넣기: both series with no end.
  assert.deepEqual(a.snap.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', '2026-12-01', { kind: 'none' }],
    ['헬스 3분할', '2026-11-30', { kind: 'none' }],
  ]);

  // Flow 보내기 from this device (plan source: 시작하는 날) and from another device (no source: 날짜 없이).
  const here = send(a, planSendOrigin(a.source));
  assert.deepEqual(here.draft.anchors, [{ key: 'm1', label: '시작하는 날' }]);
  for (const st of here.draft.steps) {
    const unit = st.repeat?.rule.period_only ? 'week' : 'day';
    assert.deepEqual([st.when, st.repeat?.untilOffset, st.repeat?.count], [{ unit, offset: 0 }, null, null], st.title);
  }
  const elsewhere = send(a, null);
  assert.equal(elsewhere.basis, 'none');
  for (const st of elsewhere.draft.steps) assert.deepEqual([st.when.unit, st.repeat?.untilOffset, st.repeat?.count], ['none', null, null], st.title);

  // 가져오기: from the receiver's start day (or the import day), still going a year later.
  const got = receive(here.draft, '2026-12-14');
  assert.deepEqual(got.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', '2026-12-14', { kind: 'none' }],
    ['헬스 3분할', '2026-12-14', { kind: 'none' }],
  ]);
  for (const r of got.repeats) assert.ok(runsThrough(r, '2027-12-01', '2027-12-31').length > 0, r.title + ' still runs in a year');
  const undated = receive(elsewhere.draft, null);
  assert.deepEqual(undated.repeats.map((r) => [r.title, r.start_date, r.ends]).sort(), [
    ['단어 20개', TODAY, { kind: 'none' }],
    ['헬스 3분할', TODAY, { kind: 'none' }],
  ]);
});

test('open 주 4회 starts in the anchor week across weekdays; a written four-week span keeps its original weeks', () => {
  for (const anchor of ['2026-12-01', '2026-12-04', '2026-12-06']) {
    const a = author(F3, anchor, anchor);
    const gym = a.snap.repeats.find((r) => r.title === '헬스 3분할')!;
    const item = buildPreviewModel(a.view, anchor).items.find((t) => t.title === gym.title)!;
    assert.equal(item.dates[0], '2026-11-30');
    assert.deepEqual(runsThrough(gym, '2026-11-30', '2026-12-13'), ['2026-11-30', '2026-12-07']);
    const sent = send(a, planSendOrigin(a.source));
    for (const [start, today, monday] of [
      ['2026-12-15', '2026-12-18', '2026-12-14'], ['2026-12-20', '2026-12-15', '2026-12-14'],
      ['2026-12-15', '2026-12-27', '2026-12-21'],
    ]) {
      const got = receive(sent.draft, start, today).repeats.find((r) => r.title === gym.title)!;
      assert.deepEqual([got.start_date, got.ends], [monday, { kind: 'none' }]);
      assert.deepEqual(runsThrough(got, monday, addDays(monday, 13)), [monday, addDays(monday, 7)]);
    }
  }
  const finite = author('헬스 4주\n기준 날: 시작하는 날\n헬스\n  주 4회 운동', '2026-12-04', '2026-12-04');
  const sent = send(finite, planSendOrigin(finite.source));
  const [step] = sent.draft.steps;
  assert.deepEqual([step.when, step.repeat?.untilOffset], [{ unit: 'day', offset: 0 }, { months: 0, days: 27 }]);
  const [taken] = receive(sent.draft, '2026-12-18', '2026-12-18').repeats;
  assert.deepEqual([taken.start_date, taken.ends], ['2026-12-21', { kind: 'count', count: 4 }]);
});

// ───────── 2. 해마다 한 번 / 한 번뿐인 입학 (F5) ─────────
const F5 = '계절별 집 관리 / 초등 입학 준비\n매년 달력\n5월 · 냉방 준비\n  에어컨 점검\n7~8월 · 냉방 중\n  필터 청소\n    반복: 14일마다\n10월 · 난방 준비\n  보일러 시험 가동\n12월 · 겨울과 입학 준비\n  동파 대비\n  취학통지서 확인\n1월 · 입학 준비\n  예비소집\n2월 · 입학 준비\n  준비물·예방접종 확인\n3월 · 입학\n  [선택] 입학식 뒤 돌봄 신청';

test('flow-a1 #2 F5: unmarked months in the mixed home and school plan go as one-off windows, including selected care', () => {
  const a = author(F5, null);
  assert.deepEqual(a.snap.repeats.map((r) => r.title), ['필터 청소']);
  const care = a.view.phases.flatMap((phase) => phase.tasks).find((t) => t.optional)!;
  assert.equal(a.snap.tasks.some((t) => t.title === care.title), false);
  const selected = author(F5, null, TODAY, [care.optionKey]);
  const sent = send(selected, planSendOrigin(selected.source));
  const got = receive(sent.draft, null, '2026-12-07');
  assert.deepEqual(got.repeats.map((r) => r.title), ['필터 청소']);
  const tasks = new Map(got.tasks.map((t) => [t.title, [t.do_date, t.due_date]]));
  assert.deepEqual(tasks.get('취학통지서 확인'), ['2026-12-07', '2026-12-31']);
  assert.deepEqual(tasks.get('예비소집'), ['2027-01-01', '2027-01-31']);
  assert.deepEqual(tasks.get('준비물·예방접종 확인'), ['2027-02-01', '2027-02-28']);
  assert.deepEqual(tasks.get(care.title), ['2027-03-01', '2027-03-31']);
});

test('flow-a1 #2: explicit annual dates repeat; an annual month stays open for recipients on different days', () => {
  const text = ['점검', '매년 달력', '매년 11월 · 겨울', '  겨울 준비', '  매년 11월 24일 외부 점검',
    '  11월 28일 첫 방문', '  11월 29일 계약 갱신', '    반복: 매년', '매년 2월 15일 · 소집', '  연락처 확인'].join('\n');
  const a = author(text, null, '2026-11-24');
  const sent = send(a, planSendOrigin(a.source));
  const window = sent.draft.steps.find((s) => s.title === '겨울 준비')!;
  assert.deepEqual([window.when, window.dueDate, window.repeat], [{ unit: 'fixed', offset: 0, date: '2026-11-01' }, '2026-11-30', null]);
  assert.match(window.description, /^매년 11월 중$/m);
  for (const today of ['2026-11-24', '2026-11-25']) {
    const got = receive(sent.draft, null, today);
    const tasks = new Map(got.tasks.map((t) => [t.title, [t.do_date, t.due_date]]));
    assert.deepEqual(tasks.get('겨울 준비'), [today, '2026-11-30']);
    assert.deepEqual(tasks.get('첫 방문'), ['2026-11-28', null]);
    const repeats = new Map(got.repeats.map((r) => [r.title, r]));
    const days = runsThrough(repeats.get('외부 점검')!, today, '2027-12-31');
    assert.deepEqual(days, today === '2026-11-24' ? [today, '2027-11-24'] : ['2027-11-24']);
    assert.deepEqual(runsThrough(repeats.get('계약 갱신')!, today, '2027-12-31'), ['2026-11-29', '2027-11-29']);
    assert.deepEqual(runsThrough(repeats.get('연락처 확인')!, today, '2028-03-01'), ['2027-02-15', '2028-02-15']);
  }
  const edited = receive(sent.draft, null, '2026-11-25', { [window.id]: { action: 'date', day: '2026-11-27' } });
  const picked = edited.tasks.find((t) => t.title === '겨울 준비')!;
  assert.deepEqual([picked.do_date, picked.due_date], ['2026-11-27', '2026-11-30']);
});

// ───────── 3. N주마다 · 격주 · N개월마다 · N년마다 (F6-1, F6-2, F6-4; F5 7~8월 14일마다) ─────────
const F6 = '에어컨 필터·차 소모품\n기준 없음\n필터\n  에어컨 필터 청소\n    메모: 마지막 청소한 날부터 2주마다.\n  정수기 필터 교체\n    메모: 마지막 교체부터 6개월마다.\n차\n  엔진오일 교환\n    메모: 1만 km 또는 12개월 중 먼저 오는 때.\n  와이퍼 교체\n    메모: 1년마다.';

test('flow-a1 #3 F6: a 순서만 plan\'s "마지막 …부터 2주마다" · "6개월마다" · "1년마다" go in, out and back as repeats from the day done', () => {
  const a = author(F6, null);
  const rule = (title: string) => a.imp.draft.steps.find((s) => s.title === title)!.repeat;
  assert.deepEqual(rule('에어컨 필터 청소'), { rule: { freq: 'daily', interval: 14 }, untilOffset: null, count: null });
  assert.deepEqual(rule('정수기 필터 교체')?.rule, { freq: 'monthly', interval: 6, month_day: 1 });
  assert.deepEqual(rule('와이퍼 교체')?.rule, { freq: 'monthly', interval: 12, month_day: 1 });
  // "1만 km 또는 12개월 중 먼저 오는 때": not only a repeat, so it stays a task with its words (F6-3: usage, not here).
  assert.equal(rule('엔진오일 교환'), null);
  assert.ok(a.imp.draft.steps.every((s) => s.when.unit === 'none' && s.time === null));
  // 내 달력에 넣기 on 12/1: each from that day, no end; the month rule holds the day it starts on.
  const put = new Map(a.snap.repeats.map((r) => [r.title, r]));
  assert.deepEqual([put.get('정수기 필터 교체')!.rule, put.get('정수기 필터 교체')!.start_date, put.get('정수기 필터 교체')!.ends],
    [{ freq: 'monthly', interval: 6, month_day: 1 }, TODAY, { kind: 'none' }]);
  assert.deepEqual(runsThrough(put.get('에어컨 필터 청소')!, TODAY, '2026-12-31'), ['2026-12-01', '2026-12-15', '2026-12-29']);
  assert.deepEqual(runsThrough(put.get('와이퍼 교체')!, TODAY, '2028-12-31'), ['2026-12-01', '2027-12-01', '2028-12-01']);
  assert.deepEqual(a.snap.tasks.filter((t) => !t.parent_id).map((t) => [t.title, t.do_unit]), [['엔진오일 교환', 'none']]);

  // Flow 보내기 (no date to count from) → 가져오기 on 12/20: each from that day, every 14 days / 6 · 12 months, no end.
  const sent = send(a, planSendOrigin(a.source));
  assert.equal(sent.basis, 'none');
  const got = new Map(receive(sent.draft, null, '2026-12-20').repeats.map((r) => [r.title, r]));
  assert.deepEqual([...got.keys()].sort(), ['에어컨 필터 청소', '와이퍼 교체', '정수기 필터 교체']);
  for (const r of got.values()) assert.deepEqual([r.start_date, r.ends], ['2026-12-20', { kind: 'none' }], r.title);
  assert.deepEqual(got.get('에어컨 필터 청소')!.rule, { freq: 'daily', interval: 14 });
  assert.equal(got.get('정수기 필터 교체')!.rule.interval, 6);
  assert.deepEqual(runsThrough(got.get('정수기 필터 교체')!, '2026-12-20', '2027-12-31'), ['2026-12-20', '2027-06-20', '2027-12-20']);
});

test('flow-a1 #3: on a dated plan 2주마다 · 격주 · 6개월마다 · 1년마다 · 정해진 날부터 3주마다 are interval rules on the first day', () => {
  const text = ['집 관리 1년', '기준 날: 시작하는 날', '1~52주차 · 한 해', '  필터 청소', '    반복: 2주마다', '  격주 분리수거 정리', '  6개월마다 정수기 필터 교체',
    '  1년마다 와이퍼 교체', '  정해진 날부터 3주마다 화분 물 주기', '  두 달마다 환기구 닦기'].join('\n');
  const a = author(text, '2026-12-01');
  const step = (title: string) => a.imp.draft.steps.find((s) => s.title === title)!;
  assert.deepEqual(step('필터 청소').repeat?.rule, { freq: 'weekly', interval: 2, weekdays: [2] });
  assert.deepEqual(step('분리수거 정리').repeat?.rule, { freq: 'weekly', interval: 2, weekdays: [2] });
  assert.deepEqual(step('정수기 필터 교체').repeat?.rule, { freq: 'monthly', interval: 6, month_day: 1 });
  assert.deepEqual(step('와이퍼 교체').repeat?.rule, { freq: 'monthly', interval: 12, month_day: 1 });
  assert.deepEqual(step('화분 물 주기').repeat?.rule, { freq: 'weekly', interval: 3, weekdays: [2], from: 'plan' });
  assert.deepEqual(step('환기구 닦기').repeat?.rule, { freq: 'monthly', interval: 2, month_day: 1 });
  // The preview shows the same days the store holds.
  const shown = new Map(a.view.phases[0].tasks.map((t) => [t.title, t.when]));
  const put = new Map(a.snap.repeats.map((r) => [r.title, r]));
  for (const [title, w] of shown) {
    assert.equal(w.kind, 'repeat', title);
    if (w.kind !== 'repeat') continue;
    const r = put.get(title)!;
    assert.deepEqual(runsThrough(r, r.start_date, w.end), w.dates, title);
  }
  assert.deepEqual((shown.get('정수기 필터 교체') as { dates: string[] }).dates, ['2026-12-01', '2027-06-01']);
  assert.equal(put.get('화분 물 주기')!.rule.from, 'plan');
  // Taken with another start (a Monday): the series start there; the weekday the rule holds is only a label.
  const sent = send(a, planSendOrigin(a.source));
  const got = new Map(receive(sent.draft, '2026-12-14').repeats.map((r) => [r.title, r]));
  assert.deepEqual(runsThrough(got.get('필터 청소')!, '2026-12-14', '2027-01-11'), ['2026-12-14', '2026-12-28', '2027-01-11']);
  assert.deepEqual(runsThrough(got.get('정수기 필터 교체')!, '2026-12-14', '2027-12-13'), ['2026-12-14', '2027-06-14']);
  assert.equal(got.get('화분 물 주기')!.rule.from, 'plan');
});

test('flow-a1 #3 F5: 7~8월 · 반복: 14일마다 in a 매년 달력 plan is every 14 days in the coming 7~8월, the months in its words', () => {
  const a = author(F5, null);
  const filter = a.imp.draft.steps.find((s) => s.title === '필터 청소')!;
  assert.deepEqual(filter.repeat?.rule, { freq: 'daily', interval: 14 });
  assert.match(filter.description, /^7~8월에만$/m);
  assert.equal(a.imp.shared?.[filter.id], '7~8월에만');
  const put = a.snap.repeats.find((r) => r.title === '필터 청소')!;
  assert.deepEqual([put.start_date, put.ends], ['2027-07-01', { kind: 'until', date: '2027-08-31' }]);
  // Sent from the 매년 달력 folder: the coming 7월 1일, the same 5 rounds.
  const sent = send(a, planSendOrigin(a.source));
  const step = sent.draft.steps.find((s) => s.title === '필터 청소')!;
  assert.deepEqual([step.when, step.repeat?.count], [{ unit: 'fixed', offset: 0, date: '07-01' }, 5]);
  const got = receive(sent.draft, null, '2027-03-02').repeats.find((r) => r.title === '필터 청소')!;
  assert.deepEqual(runsThrough(got, '2027-03-02', '2027-12-31'), ['2027-07-01', '2027-07-15', '2027-07-29', '2027-08-12', '2027-08-26']);
});

test('verbatim F5 and F6 retain the original task text and run only whole named cadences', () => {
  const seeds = [
    ['**F5 계절별 집 관리 / 초등 입학 준비 (형태 5, 고정 달력)**',
      '- 집: 매년 5월 에어컨 점검, 7~8월 2주마다 필터 청소, 10월 보일러 시험 가동, 12월 동파 대비.',
      '- 입학: 12월 취학통지서 확인, 1월 예비소집, 2월 준비물·예방접종 확인, 3월 입학식 뒤 돌봄 신청(선택).'],
    ['**F6 에어컨 필터·차 소모품 (형태 6, 경과·사용량 반복)**',
      '- 에어컨 필터: 마지막 청소한 날부터 2주마다.', '- 정수기 필터: 마지막 교체부터 6개월마다.',
      '- 엔진오일: 1만 km 또는 12개월 중 먼저 오는 때.', '- 와이퍼: 1년마다.'],
  ];
  for (const [index, lines] of seeds.entries()) {
    const text = lines.join('\n');
    assert.equal(pastedV14Draft(text), null);
    const a = author(text, null);
    const titles = lines.slice(1).map((line) => line.slice(2));
    assert.deepEqual(buildPreviewModel(a.view, TODAY).items.map((item) => item.title), titles);
    const sent = send(a, planSendOrigin(a.source));
    assert.deepEqual(sent.draft.steps.map((step) => step.title).sort(), [...titles].sort());
    const got = receive(sent.draft, null, '2026-12-20');
    assert.deepEqual([...got.tasks, ...got.repeats].map((row) => row.title).sort(), [...titles].sort());
    if (index === 0) {
      assert.equal(got.repeats.length, 0);
      continue;
    }
    assert.equal(a.view.kind, 'none');
    assert.equal(a.snap.repeats.length, 3);
    assert.equal(sent.basis, 'none');
    assert.deepEqual(got.tasks.map((task) => task.title), [titles[2]]);
    const repeats = new Map(got.repeats.map((r) => [r.title, r]));
    for (const repeat of repeats.values()) {
      assert.deepEqual([repeat.start_date, repeat.ends, repeat.rule.from], ['2026-12-20', { kind: 'none' }, undefined]);
    }
    assert.deepEqual(runsThrough(repeats.get(titles[0])!, '2026-12-20', '2027-01-04'), ['2026-12-20', '2027-01-03']);
    assert.deepEqual(runsThrough(repeats.get(titles[1])!, '2026-12-20', '2027-12-20'), ['2026-12-20', '2027-06-20', '2027-12-20']);
    assert.deepEqual(runsThrough(repeats.get(titles[3])!, '2026-12-20', '2027-12-20'), ['2026-12-20', '2027-12-20']);
  }
});

test('flow-a1 #1: a length written anywhere still ends the series there (반복 "· 6주", the plan name, a phase span)', () => {
  const six = author('어학 매일\n기준 날: 시작하는 날\n어학\n  단어 20개\n    반복: 매일 · 6주', '2026-12-01');
  assert.deepEqual(six.imp.draft.steps[0].repeat, { rule: { freq: 'daily' }, untilOffset: { months: 0, days: 41 }, count: null });
  assert.deepEqual(six.snap.repeats[0].ends, { kind: 'until', date: '2027-01-11' });
  const named = author('어학 매일 4주\n기준 날: 시작하는 날\n어학\n  매일 단어 20개', '2026-12-01');
  assert.deepEqual(named.imp.draft.steps[0].repeat?.untilOffset, { months: 0, days: 27 });
  const phased = author('달리기\n기준 날: 시작하는 날\n1~2주차 · 시작\n  매일 걷기', '2026-12-01');
  assert.deepEqual(phased.imp.draft.steps[0].repeat?.untilOffset, { months: 0, days: 13 });
});

// ───────── 5. 함께 가는 말: 준비물 · 주의 go by default, 메모 stays mine (F7-3, F1-6) ─────────
const F7 = '여권 발급 / 출생신고\n기준 없음\n여권\n  사진 준비\n  신분증 준비\n  [선택] 18세 미만이면 부모 동의서\n  구청 신청\n    메모: 처음 발급 / 재발급 / 군 미필자(추가 서류).\n  수령\n    메모: 신청 약 1~2주 뒤.\n출생신고\n  출생신고\n    준비물: 출생증명서, 신고인 신분증\n    주의: 출생 후 1개월 안. 늦으면 과태료.';

test('flow-a1 #5 F7: 준비물 is the task\'s own 준비물 and 주의 goes with the step; a 메모 goes only when asked', () => {
  const a = author(F7, null);
  const birth = a.snap.tasks.find((t) => t.title === '출생신고' && !t.parent_id)!;
  assert.equal((birth.own_values as Record<string, unknown> | null)?.supplies, '출생증명서, 신고인 신분증');
  assert.doesNotMatch(birth.memo ?? '', /준비물/);
  assert.match(a.snap.tasks.find((t) => t.title === '구청 신청')!.memo ?? '', /군 미필자/);

  // This device (its plan source): 준비물 and 주의 go; the 메모 stays.
  const here = send(a, planSendOrigin(a.source));
  const step = (d: FlowDraftV14, title: string) => d.steps.find((s) => s.title === title)!;
  assert.match(step(here.draft, '출생신고').description, /^준비물: 출생증명서, 신고인 신분증$/m);
  assert.equal(step(here.draft, '출생신고').caution, '출생 후 1개월 안. 늦으면 과태료.');
  assert.doesNotMatch(step(here.draft, '구청 신청').description, /군 미필자/);
  assert.doesNotMatch(JSON.stringify(here.draft), /신청 약 1~2주 뒤/);
  // 메모도 같이 보내기: then the memo goes too.
  assert.match(step(send(a, planSendOrigin(a.source), { memo: true }).draft, '구청 신청').description, /군 미필자/);
  // Another device (no plan source): 준비물 still goes (it is the task's own); 주의 lived only in the plan text.
  const elsewhere = send(a, null);
  assert.match(step(elsewhere.draft, '출생신고').description, /준비물: 출생증명서, 신고인 신분증/);
  assert.equal(step(elsewhere.draft, '출생신고').caution, '');
  // 가져오기: the receiver's task holds the 준비물 in its words (주의 stays on the Flow's step its task points to).
  const got = receive(here.draft, null).tasks.find((t) => t.title === '출생신고' && !t.parent_id)!;
  assert.equal(got.memo, '준비물: 출생증명서, 신고인 신분증');
  assert.ok(got.origin);
});

// ───────── 4. 기준일 역산 (F1) · 시작일 주차 (F2) in a new link ─────────
const F1 = '10km 대회 8주 준비\n기준 날: 대회 날\n8~7주 전 · 러닝화와 기본 훈련\n  주 3회 30분 달리기\n  러닝화 점검\n6~4주 전 · 긴 달리기와 접수\n  주 3회 달리기\n    메모: 그중 하루는 60분 달리기\n  대회 참가 신청\n3~2주 전 · 마지막 장거리\n  가장 긴 달리기 8km 한 번\n  대회 코스 확인\n1주 전 · 거리 줄이기\n  거리 절반으로 줄이기\n  배번·기념품 수령\n전날 · 짐과 휴식\n  짐 싸기\n    준비물: 배번, 시계, 젤 2개\n  일찍 자기\n당일 · 대회\n  2시간 전 아침 먹기\n  1시간 전 도착\n다음 날 · 회복\n  가볍게 걷기 20분\n  기록 남기기';
const F2 = '6주 달리기 입문\n기준 날: 시작하는 날\n1~2주차 · 달리기와 걷기\n  주 3회 1분 달리기 + 2분 걷기 × 8\n    메모: 요일 자유. 하루 쉬고 다음 날. 빠지면 그 회차부터 다시 한다.\n3~4주차 · 달리기 늘리기\n  주 3회 3분 달리기 + 1분 걷기 × 6\n5주차 · 10분씩 달리기\n  주 3회 10분 달리기 × 2\n6주차 · 20분 쉬지 않고 달리기\n  주 3회 20분 쉬지 않고 달리기\n    메모: 끝나면 기록.';

test('flow-a1 #4 F1: counted back from 대회 날, the link keeps 전날 · 당일 · 다음 날 and the 준비물 wherever the race is', () => {
  const a = author(F1, '2027-01-24');
  assert.equal(a.imp.draft.anchor, 'last');
  const sent = send(a, planSendOrigin(a.source));
  assert.deepEqual(sent.draft.anchors, [{ key: 'm1', label: '대회 날' }]);
  const step = (title: string) => sent.draft.steps.find((s) => s.title === title)!;
  assert.deepEqual(step('짐 싸기').when, { unit: 'day', offset: -1 });
  assert.match(step('짐 싸기').description, /^준비물: 배번, 시계, 젤 2개$/m);
  assert.deepEqual(step('기록 남기기').when, { unit: 'day', offset: 1 });
  assert.doesNotMatch(JSON.stringify(sent.draft), /60분 달리기/, 'a 메모 stays mine');
  for (const race of ['2027-01-24', '2027-02-21']) {
    const rows = receive(sent.draft, race);
    const on = (title: string) => rows.tasks.find((t) => t.title === title && !t.parent_id)?.do_date;
    assert.equal(on('짐 싸기'), addDays(race, -1), race);
    assert.equal(on('2시간 전 아침 먹기'), race, race);
    assert.equal(on('기록 남기기'), addDays(race, 1), race);
    assert.equal(on('배번·기념품 수령'), addDays(race, -7), race);
  }
  // 8~7주 전 (D-56 ~ D-43) is two 매주 안에 weeks wherever the race is: for 1/24 the weeks of 11/30 and 12/7, for 2/21 the
  // weeks of 12/28 and 1/4 (the weeks the span holds, from its first Monday).
  for (const [race, monday] of [['2027-01-24', '2026-11-30'], ['2027-02-21', '2026-12-28']]) {
    const weekly = receive(sent.draft, race).repeats.find((r) => r.title === '30분 달리기')!;
    assert.deepEqual([weekly.rule, weekly.start_date, weekly.ends], [{ freq: 'weekly', period_only: true }, monday, { kind: 'count', count: 2 }], race);
    assert.equal(startOfWeek(monday), monday);
  }
});

test('flow-a1 #4 F2: from 시작하는 날, each phase starts its own week (1·3·5·6주차) in a new link', () => {
  const a = author(F2, '2026-12-01');
  const starts = (rows: { title: string; start_date: string; ends: unknown }[]) => rows.map((r) => [r.start_date, r.ends]);
  const expectFrom = (mon: string) => [[mon, { kind: 'count', count: 2 }], [addDays(mon, 14), { kind: 'count', count: 2 }],
    [addDays(mon, 28), { kind: 'count', count: 1 }], [addDays(mon, 35), { kind: 'count', count: 1 }]];
  assert.deepEqual(starts(a.snap.repeats), expectFrom('2026-11-30'));
  const sent = send(a, planSendOrigin(a.source));
  assert.deepEqual(sent.draft.anchors, [{ key: 'm1', label: '시작하는 날' }]);
  assert.deepEqual(starts(receive(sent.draft, '2026-12-01').repeats), expectFrom('2026-11-30'));
  assert.deepEqual(starts(receive(sent.draft, '2027-01-05', '2027-01-05').repeats), expectFrom('2027-01-04'));
  assert.doesNotMatch(JSON.stringify(sent.draft), /요일 자유/, 'a 메모 stays mine');
});
