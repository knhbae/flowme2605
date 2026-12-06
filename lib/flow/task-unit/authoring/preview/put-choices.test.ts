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
import { stepPlacement } from '../../flow/projection';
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
  NO_CHOICES, applyPutChoices, exampleWeekdays, monthPicks, needsPutSheet, putBad, putPreview, setPhaseSpan, setWeekMode, startOfWeek, weeklyPicks,
  type PastMode, type PutChoices, type WeekMode,
} from '../put-choices';
import { movedRepeat } from '../to-flow-draft';
import { buildIcs } from './export';
import { shownDetails } from './model';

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
      // flow-a1 #2: a 매년 달력 task is a yearly repeat with no end; the sheet counts this year's entry.
      stored += o.row.rule.freq === 'yearly' ? 1 : dates.length;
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
  // Every step, past or not, against what is stored (Codex 24e P2: the combinations with steps over are compared too).
  // Not over, or kept by 계획 시작을 이번 주로 → the preview's days; 오늘로 → today (a series from today, as the sheet's
  // moved line says); 했어요 → its own days; 빼고 넣기 → not stored. Each step's count is the sheet's (pv.entries).
  const steps = pv.request.draft.steps;
  const pastIds = new Set(pv.past.map((st) => st.id));
  const keep = new Set(pv.request.keep ?? []);
  let ri = 0, ti = 0;
  steps.forEach((step, i) => {
    const it = pv.model.items[i];
    const c = pv.request.choice.past[step.id];
    if (c?.action === 'omit') return;
    const name = label + ' ' + step.title;
    if (step.repeat?.rule.freq === 'yearly') {
      const first = expand(repeats[ri++])[0];
      const fits = it.period ? first >= it.period.start && first <= it.period.end : it.dates[0] === first;
      assert.ok(fits, name + ': the yearly series starts on the preview day ' + first);
      assert.equal(1, pv.entries.get(it.lineIndex) ?? -1, name + ': the sheet counts this year\'s entry');
      return;
    }
    const got = step.repeat ? expand(repeats[ri++]) : [roots[ti++].do_date].filter((d): d is string => d !== null);
    const moved = pastIds.has(step.id) && !keep.has(step.id) && c?.action !== 'done' &&
      (c !== undefined || stepPlacement(step, pv.request.choice.anchor, today).past);
    if (!moved) assert.deepEqual(got, step.repeat ? it.dates : it.dates.slice(0, 1), name + ': stored days = preview days');
    else if (!step.repeat) assert.deepEqual(got, [c?.action === 'date' && c.day ? c.day : today], name + ': moved to the picked day');
    else {
      const m = movedRepeat(pv.request, step.id, c?.action === 'date' && c.day ? c.day : today)!;
      assert.deepEqual([got[0], got[got.length - 1], got.length], [m.first, m.last, m.count], name + ': moved series = the sheet\'s line');
    }
    assert.equal(step.repeat ? got.length : got.length ? 1 : 0, pv.entries.get(it.lineIndex) ?? -1, name + ': the sheet counts it as stored');
  });
  if (pv.pastMode === 'restart' && pv.pastAsked.length) {
    assert.equal(pv.anchorAfter, startOfWeek(today), label + ': 계획 시작을 이번 주로 → this week\'s Monday');
    assert.equal(pv.past.length, (pv.request.keep ?? []).length, label + ': what is still over keeps its day');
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

test('all 99 examples × (아무 때나 | 요일) × (그 달 | 그날부터 2주) × default and 4 past choices: the sheet\'s numbers are what is stored', (t) => {
  const combos: Combo[] = [];
  for (const week of ['any', 'days'] as const) for (const span of [0, 2]) for (const past of [null, 'restart', 'today', 'done', 'skip'] as const) combos.push({ week, span, past });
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
        if (out.pv.pastAsked.length) withPast++;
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
  assert.deepEqual([restart.pastMode, restart.pastAsked.length, restart.anchorBefore, restart.anchorAfter, restart.tasks, restart.calendar],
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

test('Codex 24e P1: a shorter phase that puts a step in the past is asked about, and the put uses that same answer', () => {
  const text = ['입학 준비', '기준 날: 입학식 날', '', '3개월 전 · 서류', '  서류 떼기'].join('\n');
  const plan = { text, anchorDate: '2027-03-02', on: [] as string[], picks: {} };
  const today = '2026-12-16';
  const whole = putPreview(plan, NO_CHOICES, today);
  assert.equal(whole.pastAsked.length, 0, 'December as a whole is not over on 12/16');
  const line = monthPicks(whole.base)[0].phase.lineIndex;
  const twoWeeks: PutChoices = { ...NO_CHOICES, span: { [line]: 2 } };
  const pv = putPreview(plan, twoWeeks, today);
  assert.deepEqual(pv.pastAsked.map((st) => st.title), ['서류 떼기'], 'the sheet now lists it');
  assert.deepEqual(pv.past.map((st) => st.id), pv.pastAsked.map((st) => st.id), 'and the put asks about the same steps');
  const skip = putPreview(plan, { ...twoWeeks, past: 'skip' }, today);
  assert.equal(skip.tasks, 0, '빼고 넣기 leaves it out');
  const { ops } = planPutOps(EMPTY, { ...pv.request, today });
  const row = ops.find((o) => o.kind === 'task.put') as Extract<TuOp, { kind: 'task.put' }>;
  assert.equal(row.row.do_date, today);
  assert.ok(!row.row.due_date || row.row.due_date >= row.row.do_date!, 'no due date before the day it moved to: ' + row.row.due_date);
});

test('Codex 24e P2: 계획 시작을 이번 주로 on Tuesday keeps this Monday\'s 월·수·금 day, and the sheet counts what is stored', () => {
  const walk = byId('v6-walk3');
  const plan = { text: walk, anchorDate: '2026-10-05', on: [] as string[], picks: {} };
  const today = '2026-11-24';
  const view = buildPlanView(walk, { today, anchorDate: '2026-10-05', on: [], picks: {} });
  const week = Object.fromEntries(weeklyPicks(view).map((w) => [w.task.lineIndex, { mode: 'days' as const, days: [1, 3, 5] }]));
  const pv = putPreview(plan, { ...NO_CHOICES, week }, today);
  assert.equal(pv.pastMode, 'restart');
  assert.equal(pv.anchorAfter, '2026-11-23');
  const { ops } = planPutOps(EMPTY, { ...pv.request, today });
  const series = ops.filter((o) => o.kind === 'repeat.put').map((o) => expand((o as Extract<TuOp, { kind: 'repeat.put' }>).row));
  assert.equal(series[0][0], '2026-11-23', 'the first day stays this Monday, as the preview shows');
  assert.deepEqual(series[0], pv.model.items[0].dates);
  const sheetCount = weeklyPicks(pv.view).reduce((n, w) => n + (pv.entries.get(w.task.lineIndex) ?? 0), 0);
  assert.equal(sheetCount, series.reduce((n, d) => n + d.length, 0));
  apply(ops);
});

test('Codex 24e P2: 요일 정하기 with every day off cannot be put; a 주 안에 아무 때나 task shows no time or alarm when opened', () => {
  const walk = byId('v6-walk3');
  const plan = { text: walk, anchorDate: '2026-11-30', on: [] as string[], picks: {} };
  const view = buildPlanView(walk, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const line = weeklyPicks(view)[0].task.lineIndex;
  const none: PutChoices = { ...NO_CHOICES, week: { [line]: { mode: 'days', days: [] } } };
  assert.equal(putBad(putPreview(plan, none, TODAY), none, TODAY), true);
  const one: PutChoices = { ...NO_CHOICES, week: { [line]: { mode: 'days', days: [2] } } };
  assert.equal(putBad(putPreview(plan, one, TODAY), one, TODAY), false);
  const text = ['저녁 걷기', '기준 날: 시작하는 날', '', '  주 3회 걷기', '    반복: 주 3회 · 2주', '    시각: 19:30', '    알림: 10분 전', '    장소: 공원'].join('\n');
  const any = buildPlanView(text, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} }).loose[0];
  assert.deepEqual(shownDetails(any).map((d) => d.label), ['반복', '장소']);
  const days = buildPlanView(text.replace('주 3회 · 2주', '주 3회 (월·수·금) · 2주'), { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} }).loose[0];
  assert.deepEqual(shownDetails(days).map((d) => d.label), ['반복', '시각', '알림', '장소']);
});

test('next14 r2: A-18 with 2주 span honors explicit 오늘로/했어요/빼기 choices, and unpicked open-due step keeps original date & open', () => {
  const a18 = byId('A-18');
  const plan = { text: a18, anchorDate: null, on: [] as string[], picks: {} };
  const targetTitle = '예산 상한선과 월 저축액 정하기';
  const runChoice = (past: PastMode | null) => {
    const pv = putPreview(plan, choicesFor(a18, null, TODAY, { week: 'any', span: 2, past }), TODAY);
    const res = planPutOps(EMPTY, { ...pv.request, today: TODAY });
    const put = res.ops.find((o): o is Extract<TuOp, { kind: 'task.put' }> => o.kind === 'task.put' && !o.row.parent_id && o.row.title === targetTitle);
    const done = put ? res.ops.find((o): o is Extract<TuOp, { kind: 'task.set'; group: 'done' }> => o.kind === 'task.set' && o.group === 'done' && o.id === put.id) : undefined;
    return { pv, res, put, done };
  };

  // 1) 오늘로 -> today (2026-11-24), open
  const rToday = runChoice('today');
  assert.equal(rToday.put?.row.do_date, '2026-11-24');
  assert.equal(rToday.done, undefined);

  // 2) 했어요 -> original date (2026-11-23), done
  const rDone = runChoice('done');
  assert.equal(rDone.put?.row.do_date, '2026-11-23');
  assert.equal(rDone.done?.value.status, 'done');
  assert.equal(rDone.done?.value.done_on, '2026-11-23');

  // 3) 빼고 넣기 -> omitted (0 rows)
  const rSkip = runChoice('skip');
  assert.equal(rSkip.put, undefined);
  assert.equal(rSkip.res.placed, rSkip.pv.tasks);

  // 4) No explicit choice for the step -> new default: original date (2026-11-23), open, due kept
  const unpicked = runChoice(null);
  assert.deepEqual(unpicked.pv.request.choice.past, {});
  assert.equal(unpicked.put?.row.do_date, '2026-11-23');
  assert.equal(unpicked.put?.row.due_date, '2026-12-06');
  assert.equal(unpicked.done, undefined);
});
