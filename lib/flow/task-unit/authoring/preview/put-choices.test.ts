/**
 * 계획 만들기 v7.8 "넣기 전 확인" (put-choices.ts) and the "N개월 전부터 M주" parser rule:
 * - flow-text reads "3개월 전부터 2주", "석 달 전부터 1주", "2개월 뒤부터 3주간"; a plain "3개월 전" stays the whole month;
 * - for every catalog example, both ways for 주 N회 (아무 때나 / 요일) × both phase lengths (그 달 / 그날부터 2주) × the four
 *   past choices (계획 시작을 이번 주로 · 오늘로 · 했어요로 · 빼고 넣기), the sheet's "할 일 N개 · 달력에 M번" equals what
 *   FlowAccess.putPlan stores (planPutOps, every repeat expanded by the product's repeat engine), the stored rules are the
 *   ones chosen, and with nothing over every stored day is a preview day;
 * - 계획 시작을 이번 주로 on a Tuesday or a Sunday starts the plan on that week's Monday;
 * - a 주 안에 아무 때나 task exports no time and no alarm (.ics), and 요일 정하기 brings them back.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { planPutOps } from '../../flow/plan-ops';
import { newBatchId, newCmdId, newDeviceId } from '../../model/ids';
import type { TuOp } from '../../model/ops';
import type { TuRepeatDraft } from '../../model/stage3';
import { occurrencesBetween } from '../../repeat/engine';
import { TuMemoryBackend } from '../../server/memory-backend';
import catalog from '../catalog-v62.json';
import { parseFlowText, resolveDates } from '../flow-text';
import { parsePlan } from '../plan-doc';
import { addDays, daysBetween, isoWeekday } from '../plan-dates';
import { buildPlanView } from '../plan-view';
import {
  applyPutChoices, exampleWeekdays, monthPicks, needsPutSheet, putPreview, setPhaseSpan, setWeekMode, startOfWeek, weeklyPicks,
  type PastMode, type PutChoices, type WeekMode,
} from '../put-choices';
import { buildIcs } from './export';
import { buildPreviewModel } from './model';

const TODAY = '2026-11-24';
const owner = '00000000-0000-4000-8000-000000000001';
const items = catalog as unknown as { id: string; text: string }[];
const byId = (id: string) => items.find((x) => x.id === id)!.text;
const EMPTY = { tasks: [], folders: [], repeats: [] };

function expand(row: TuRepeatDraft) {
  const until = row.ends.kind === 'until' ? row.ends.date : addDays(row.start_date, 800);
  return occurrencesBetween({ rule: row.rule, start_date: row.start_date, ends: row.ends, stopped_on: null, deleted_at: null }, row.start_date, until);
}

function apply(ops: TuOp[]) {
  const db = new TuMemoryBackend([owner], () => Date.parse(TODAY + 'T03:00:00Z'));
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
  assert.ok(reply.ok && reply.value && 'results' in reply.value);
  const results = reply.value.results as { result: string }[];
  assert.ok(results.every((r) => r.result === 'applied'), JSON.stringify(results.filter((r) => r.result !== 'applied')));
}

type Combo = { week: WeekMode | null; span: number | null; past: PastMode | null };

function choicesFor(text: string, anchorDate: string | null, today: string, combo: Combo): PutChoices {
  const view = buildPlanView(text, { today, anchorDate, on: [], picks: {} });
  const week: Record<number, { mode: WeekMode; days: number[] }> = {};
  const span: Record<number, number> = {};
  if (combo.week) for (const w of weeklyPicks(view)) week[w.task.lineIndex] = { mode: combo.week, days: combo.week === 'days' ? exampleWeekdays(w.count, w.task.title, w.days) : [] };
  if (combo.span !== null) for (const m of monthPicks(view)) span[m.phase.lineIndex] = combo.span;
  return { week, span, past: combo.past, pastEach: {} };
}

/** Puts the plan with these choices and checks the sheet's numbers against what is stored. Returns what was found. */
function check(label: string, text: string, anchorDate: string | null, today: string, combo: Combo) {
  const plan = { text, anchorDate, on: [] as string[], picks: {} };
  const choices = choicesFor(text, anchorDate, today, combo);
  const pv = putPreview(plan, choices, today);
  if (!pv.request.draft.steps.length) return null;
  if (pv.tasks === 0) {
    // Everything was over and 빼고 넣기 left nothing: the button says so and stays off (planPutOps would refuse).
    assert.equal(pv.pastMode, 'skip', label);
    assert.equal(pv.past.length, pv.request.draft.steps.length, label);
    return null;
  }
  const res = planPutOps(EMPTY, { ...pv.request, today });
  assert.equal(res.placed, pv.tasks, label + ': "할 일 N개" = placed');
  let stored = 0;
  const repeats: TuRepeatDraft[] = [];
  const roots: { title: string; do_date: string | null }[] = [];
  for (const o of res.ops) {
    if (o.kind === 'repeat.put') {
      const dates = expand(o.row);
      assert.ok(dates.length >= 1, label + ': every stored repeat has a day');
      stored += dates.length;
      repeats.push(o.row);
    } else if (o.kind === 'task.put' && !o.row.parent_id) {
      if (o.row.do_date) stored += 1; // a task with no day is not a calendar entry (순서만, 날짜 없음)
      roots.push({ title: o.row.title, do_date: o.row.do_date ?? null });
    }
  }
  assert.equal(stored, pv.calendar, label + ': "달력에 M번" = stored entries');
  assert.equal(res.doneSkipped, 0, label + ': 했어요 leaves a done record on every step it marks');

  // The chosen way for 주 N회 is the stored rule.
  if (combo.week) {
    for (const w of weeklyPicks(pv.view)) {
      const row = repeats.find((r) => r.title === (w.task.title || w.task.name));
      if (!row) continue; // left out (빼고 넣기)
      if (combo.week === 'any') assert.equal(row.rule.period_only, true, label + ' ' + row.title + ': 아무 때나 → 매주 안에');
      else assert.deepEqual(row.rule.weekdays, [...w.days].sort((a, b) => a - b), label + ' ' + row.title + ': 요일 정하기 → those days');
    }
  }
  // The chosen phase length is the phase's range.
  if (combo.span !== null) {
    for (const m of monthPicks(pv.view)) {
      const r = m.phase.range!;
      if (combo.span) assert.deepEqual([r.start, daysBetween(r.start, r.end) + 1], [m.day, combo.span * 7], label + ': 그날부터 M주');
      else assert.deepEqual(r, m.month, label + ': 그 달 안에');
    }
  }
  // Nothing over: every stored day is a preview day (as put-parity.test.ts, with the choices applied).
  if (!pv.past.length) {
    const model = buildPreviewModel(pv.view, today);
    let ri = 0, ti = 0;
    for (const it of model.items) {
      const step = pv.request.draft.steps.find((s) => s.title === it.title)!;
      if (step.repeat) assert.deepEqual(expand(repeats[ri++]), it.dates, label + ' ' + it.title);
      else assert.deepEqual(roots[ti++].do_date, it.dates[0] ?? null, label + ' ' + it.title);
    }
  }
  if (pv.pastMode === 'restart' && pv.pastBefore.length) {
    assert.equal(pv.anchorAfter, startOfWeek(today), label + ': 계획 시작을 이번 주로 → this week\'s Monday');
  }
  return { pv, res };
}

test('flow-text: N개월 전부터 M주 is that day for M weeks; a plain N개월 전 is the whole month', () => {
  const text = ['입학 준비', '기준 날: 입학식', '', '3개월 전부터 2주 · 서류', '  서류 떼기', '석 달 전부터 1주 · 가방', '  가방 사기',
    '2개월 뒤부터 3주간 · 적응', '  적응', '한 달 전부터 4주 동안 · 연습', '  연습', '3개월 전 · 그 달', '  그 달 할 일',
    '1개월 전부터 13주 · 너무 긺', '  긴 일', '  3개월 전부터 1주 신청하기'].join('\n');
  const r = resolveDates(parseFlowText(text), '2027-03-02');
  const range = (title: string) => r.phases.find((p) => p.phase.title === title)?.range;
  assert.deepEqual(range('서류'), { start: '2026-12-02', end: '2026-12-15' });
  assert.deepEqual(range('가방'), { start: '2026-12-02', end: '2026-12-08' });
  assert.deepEqual(range('적응'), { start: '2027-05-02', end: '2027-05-22' });
  assert.deepEqual(range('연습'), { start: '2027-02-02', end: '2027-03-01' });
  assert.deepEqual(range('그 달'), { start: '2026-12-01', end: '2026-12-31' });
  // M beyond 12 is not this rule: the words read as "1개월 전" (the whole month) with the rest in the name.
  assert.deepEqual(r.phases.find((p) => p.phase.title.includes('너무 긺'))?.range, { start: '2027-02-01', end: '2027-02-28' });
  // On a task line the rule is a range too.
  assert.deepEqual(r.tasks.find((t) => t.task.title === '신청하기')?.schedule, { kind: 'range', start: '2026-12-02', end: '2026-12-08', inherited: false });
  // A clamped day: 3개월 전 from 5/31 is 2/28.
  const leap = resolveDates(parseFlowText('x\n기준 날: x\n\n3개월 전부터 1주 · a\n  a'), '2027-05-31');
  assert.deepEqual(leap.phases[0].range, { start: '2027-02-28', end: '2027-03-06' });
});

test('text edits: 요일 정하기 writes the 반복 line only; 그날부터 M주 changes the phase word only', () => {
  const text = ['걷기', '기준 날: 시작하는 날', '', '1~2주차 · 시작', '  주 3회 걷기', '    시각: 19:30', '  달리기', '    반복: 주 2회 · 2주', '    장소: 공원'].join('\n');
  const doc = parsePlan(text);
  const walk = doc.tasks.find((t) => t.title === '걷기')!;
  const run = doc.tasks.find((t) => t.title === '달리기')!;
  const a = setWeekMode(text, walk.lineIndex, 'days', [1, 3, 5], 3);
  assert.deepEqual(a.split('\n'), [...text.split('\n').slice(0, 6), '    반복: 주 3회 (월·수·금)', ...text.split('\n').slice(6)]);
  const b = setWeekMode(text, run.lineIndex, 'days', [6, 7], 2);
  assert.equal(b.split('\n')[7], '    반복: 주 2회 (토·일) · 2주');
  assert.equal(setWeekMode(b, run.lineIndex, 'any', [], 2), text);
  assert.equal(setWeekMode(text, walk.lineIndex, 'any', [], 3), text);
  const school = ['입학 준비', '기준 날: 입학식', '', '● 3개월 전 · 서류 준비', '  서류 떼기'].join('\n');
  const c = setPhaseSpan(school, 3, 2);
  assert.equal(c, school.replace('3개월 전 · 서류', '3개월 전부터 2주 · 서류'));
  assert.equal(setPhaseSpan(c, 3, 0), school);
});

test('all 99 examples × (아무 때나 | 요일) × (그 달 | 그날부터 2주) × 4 past choices: the sheet\'s numbers are what is stored', (t) => {
  const combos: Combo[] = [];
  for (const week of ['any', 'days'] as const) for (const span of [0, 2]) for (const past of ['restart', 'today', 'done', 'skip'] as const) combos.push({ week, span, past });
  let runs = 0, withWeekly = 0, withMonths = 0, withPast = 0, restarted = 0;
  for (const x of items) {
    const first = buildPlanView(x.text, { today: TODAY, anchorDate: null, on: [], picks: {} });
    // As it opens, and with a date that puts steps in the past (a 정해진 날 plan 10 days out, a 반복 plan started 17 days ago).
    const anchors: (string | null)[] = [null];
    if (first.kind === 'date') anchors.push(addDays(TODAY, 10));
    if (first.kind === 'repeat') anchors.push(addDays(TODAY, -17));
    if (weeklyPicks(first).length) withWeekly++;
    if (monthPicks(first).length) withMonths++;
    for (const anchor of anchors) {
      for (const combo of combos) {
        const out = check(x.id + ' ' + anchor + ' ' + JSON.stringify(combo), x.text, anchor, TODAY, combo);
        if (!out) continue;
        runs++;
        if (out.pv.pastBefore.length) withPast++;
        if (out.pv.pastMode === 'restart' && out.pv.anchorAfter !== out.pv.anchorBefore) restarted++;
      }
    }
  }
  t.diagnostic(JSON.stringify({ runs, withWeekly, withMonths, withPast, restarted }));
  assert.ok(runs > 99 * 16, 'runs ' + runs);
  assert.ok(withWeekly >= 10 && withMonths >= 3 && withPast > 0 && restarted > 0, JSON.stringify({ withWeekly, withMonths, withPast, restarted }));
});

test('걷기: 아무 때나 6번, 요일 정하기 18번 (주 3번 × 6주); started 11/2 → 계획 시작을 이번 주로 by default, 빼고 넣기 1개 · 2번', () => {
  const walk = byId('v6-walk3');
  const plan = { text: walk, anchorDate: null, on: [] as string[], picks: {} };
  assert.equal(needsPutSheet(plan, TODAY), true);
  const any = putPreview(plan, choicesFor(walk, null, TODAY, { week: 'any', span: null, past: null }), TODAY);
  const days = putPreview(plan, choicesFor(walk, null, TODAY, { week: 'days', span: null, past: null }), TODAY);
  assert.deepEqual([any.tasks, any.calendar, days.tasks, days.calendar], [3, 6, 3, 18]);
  const started = { ...plan, anchorDate: '2026-11-02' };
  const restart = putPreview(started, choicesFor(walk, '2026-11-02', TODAY, { week: null, span: null, past: null }), TODAY);
  assert.deepEqual([restart.pastMode, restart.pastBefore.length, restart.anchorBefore, restart.anchorAfter, restart.tasks, restart.calendar],
    ['restart', 2, '2026-11-02', '2026-11-23', 3, 6]);
  assert.equal(restart.past.length, 0, 'nothing is over once the plan starts this week');
  const skip = putPreview(started, choicesFor(walk, '2026-11-02', TODAY, { week: null, span: null, past: 'skip' }), TODAY);
  // flow/projection counts a step as over once its first week is (1~2주차 and 3~4주차 on 11/24), so two go out.
  assert.deepEqual([skip.tasks, skip.calendar], [1, 2]);
  // The copy that goes in keeps the creator's lines; only the 반복 lines get weekdays.
  const applied = applyPutChoices(plan, choicesFor(walk, null, TODAY, { week: 'days', span: null, past: null }), TODAY);
  const added = applied.text.split('\n').filter((l) => !walk.split('\n').includes(l));
  assert.ok(added.length === 3 && added.every((l) => /^\s+반복: 주 3회 \(월·수·금\)/.test(l)), added.join(' | '));
  apply(planPutOps(EMPTY, { ...days.request, today: TODAY }).ops);
});

test('계획 시작을 이번 주로 on a Tuesday or a Sunday starts on that week\'s Monday, and 매주 안에 weeks begin on Monday', () => {
  const walk = byId('v6-walk3');
  for (const [today, monday] of [['2026-11-24', '2026-11-23'], ['2026-11-29', '2026-11-23'], ['2026-11-30', '2026-11-30']]) {
    const plan = { text: walk, anchorDate: '2026-10-05', on: [] as string[], picks: {} };
    const pv = putPreview(plan, { week: {}, span: {}, past: null, pastEach: {} }, today);
    assert.equal(pv.anchorAfter, monday, today);
    assert.equal(isoWeekday(pv.anchorAfter!), 1);
    const { ops } = planPutOps(EMPTY, { ...pv.request, today });
    const starts = ops.filter((o) => o.kind === 'repeat.put').map((o) => (o as Extract<TuOp, { kind: 'repeat.put' }>).row.start_date);
    assert.ok(starts.length === 3 && starts.every((d) => isoWeekday(d) === 1) && starts[0] === monday, today + ' ' + starts.join(','));
    apply(ops);
  }
});

test('입학 준비: 그날부터 1주 makes the first phase 12/2~12/8 for a 3/2 입학식; the sheet and the stored days agree', () => {
  const school = byId('C-01');
  const plan = { text: school, anchorDate: '2027-03-02', on: [] as string[], picks: {} };
  const months = monthPicks(buildPlanView(school, { today: TODAY, anchorDate: '2027-03-02', on: [], picks: {} }));
  assert.ok(months.length >= 1);
  const out = check('C-01 1주', school, '2027-03-02', TODAY, { week: null, span: 1, past: null })!;
  const firstPhase = out.pv.view.phases.find((p) => p.lineIndex === months[0].phase.lineIndex)!;
  assert.deepEqual(firstPhase.range, { start: '2026-12-02', end: '2026-12-08' });
  apply(out.res.ops);
});

test('주 안에 아무 때나: no time and no alarm in the .ics or the note; 요일 정하기 brings them back', () => {
  const text = ['저녁 걷기', '기준 날: 시작하는 날', '', '  주 3회 걷기', '    반복: 주 3회 · 2주', '    시각: 19:30~20:00', '    알림: 10분 전'].join('\n');
  const plan = { text, anchorDate: '2026-11-30', on: [] as string[], picks: {} };
  const any = putPreview(plan, { week: {}, span: {}, past: null, pastEach: {} }, TODAY);
  const icsAny = buildIcs(any.model, '20261124T000000Z');
  assert.doesNotMatch(icsAny, /VALARM|T193000|시각|알림/);
  assert.equal(any.model.items[0].time, null);
  assert.equal(any.request.draft.steps[0].time, null);
  assert.doesNotMatch(any.request.draft.steps[0].description, /시각|알림/);
  const line = parsePlan(text).tasks[0].lineIndex;
  const days = putPreview(plan, { week: { [line]: { mode: 'days', days: [1, 3, 5] } }, span: {}, past: null, pastEach: {} }, TODAY);
  const icsDays = buildIcs(days.model, '20261124T000000Z');
  assert.match(icsDays, /DTSTART;TZID=Asia\/Seoul:20261130T193000/);
  assert.match(icsDays, /BEGIN:VALARM/);
  assert.equal(days.request.draft.steps[0].time, '19:30');
});

test('a [선택] "N개월 전" phase that was on stays on when 그날부터 M주 changes its word (its key holds the word)', () => {
  const text = ['이사', '기준 날: 이사 날', '', '[선택] 2개월 전 · 집 보러 다니기', '  부동산 둘러보기', '', '전날 · 짐 싸기', '  짐 싸기'].join('\n');
  const view = buildPlanView(text, { today: TODAY, anchorDate: '2027-03-15', on: ['p:2개월 전 · 집 보러 다니기'], picks: {} });
  const [m] = monthPicks(view);
  assert.ok(m && m.phase.included);
  const plan = { text, anchorDate: '2027-03-15', on: ['p:2개월 전 · 집 보러 다니기'], picks: {} };
  const choices: PutChoices = { week: {}, span: { [m.phase.lineIndex]: 2 }, past: null, pastEach: {} };
  const applied = applyPutChoices(plan, choices, TODAY);
  assert.deepEqual(applied.on, ['p:2개월 전부터 2주 · 집 보러 다니기']);
  const pv = putPreview(plan, choices, TODAY);
  assert.equal(pv.tasks, 2);
  assert.deepEqual(pv.view.phases[0].range, { start: '2027-01-15', end: '2027-01-28' });
});
