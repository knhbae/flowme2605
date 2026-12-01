/**
 * Past steps that are repeats (Codex QA int-20261124b P1). For every repeat kind and every choice in the 지난 할 일 sheet —
 * 오늘로, 날짜 고르기, 했어요, 빼기, 모두 오늘로, 모두 했어요 — on several days of the week, the put's operations
 * (flow/plan-ops) are expanded with the product's repeat engine and applied to the memory backend:
 * - a series put on a day has at least one day on or after it (a "매주 안에" week holding it), keeps its rule and its
 *   length, and is exactly what the sheet's line says (first day, last day, count);
 * - 했어요 leaves one done record, every-N-days included, and the server accepts it;
 * - 빼기 stores nothing; "N개 넣었어요" (placed) equals the sheet's "할 일 N개 넣기".
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { planPutOps } from '../../flow/plan-ops';
import { weekSpan } from '../../flow/projection';
import type { FlowDraft, FlowStep, PastChoice } from '../../flow/types';
import { newBatchId, newCmdId, newDeviceId } from '../../model/ids';
import type { TuOp } from '../../model/ops';
import type { TuRepeatDraft } from '../../model/stage3';
import { occurrencesBetween } from '../../repeat/engine';
import { TuMemoryBackend } from '../../server/memory-backend';
import catalog from '../catalog-v62.json';
import { addDays, daysBetween, isoWeekday, offsetDate } from '../plan-dates';
import { buildPlanView } from '../plan-view';
import { movedRepeat, pastStepLimit, pastSteps, planToFlowDraft, type PlanImport } from '../to-flow-draft';

const owner = '00000000-0000-4000-8000-000000000001';
// Monday through Sunday, and a later Friday.
const TODAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2027-01-15'];
const REPEAT_PLAN = ['달리기 4주', '기준 날: 시작하는 날', '', '1~4주차 · 몸 만들기',
  '  매주 월·수·금 달리기', '  2일마다 근력 운동', '  매일 스트레칭', '  주 3회 걷기', '  물 2리터 마시기 · 1일째'].join('\n');
const DATE_PLAN = ['시험 준비', '기준 날: 시험 날', '', '3주 전 · 문제 풀기',
  '  매일 기출 풀기', '  매주 화·목 오답 정리', '  2일마다 단어 외우기', '  주 2회 모의고사', '', '당일 · 시험', '  시험 보기'].join('\n');
const walk = (catalog as unknown as { id: string; text: string }[]).find((x) => x.id === 'v6-walk3')!.text;

type Repeat = { id: string; row: TuRepeatDraft };
const startOfWeek = (d: string) => addDays(d, 1 - isoWeekday(d));

function expand(row: TuRepeatDraft) {
  const until = row.ends.kind === 'until' ? row.ends.date : addDays(row.start_date, 800);
  return occurrencesBetween({ rule: row.rule, start_date: row.start_date, ends: row.ends, stopped_on: null, deleted_at: null }, row.start_date, until);
}

function apply(ops: TuOp[], stamp: number) {
  const db = new TuMemoryBackend([owner], () => stamp);
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
  assert.ok(reply.ok && reply.value && 'results' in reply.value);
  const results = reply.value.results as { result: string }[];
  assert.ok(results.every((r) => r.result === 'applied'), JSON.stringify(results.filter((r) => r.result !== 'applied')));
  return db.flowSnapshot(owner);
}

type Case = { label: string; request: PlanImport; today: string };
function cases(): Case[] {
  const out: Case[] = [];
  for (const today of TODAYS) {
    const req = (text: string, anchorDate: string) => planToFlowDraft(buildPlanView(text, { today, anchorDate, on: [], picks: {} }));
    out.push({ label: 'repeat plan, all over', request: req(REPEAT_PLAN, addDays(today, -35)), today });
    out.push({ label: 'repeat plan, under way', request: req(REPEAT_PLAN, addDays(today, -10)), today });
    out.push({ label: 'walk example from 5 weeks ago', request: req(walk, addDays(today, -50)), today });
    out.push({ label: 'date plan, steps over, date ahead', request: req(DATE_PLAN, addDays(today, 10)), today });
    out.push({ label: 'date plan, under way', request: req(DATE_PLAN, addDays(today, 18)), today });
  }
  return out;
}

/** The sheet's choices: the two 모두 buttons, each single choice on every row, and a mix where each row gets another one. */
function choices(request: PlanImport, today: string): { label: string; past: Record<string, PastChoice> }[] {
  const steps = pastSteps(request, today);
  const limit = pastStepLimit(request);
  const pick = (k: number): string | null => { const d = addDays(today, k); return limit !== null && d > limit ? (limit >= today ? limit : null) : d; };
  const each = (f: (i: number) => PastChoice) => Object.fromEntries(steps.map((s, i) => [s.id, f(i)]));
  const out = [
    { label: '모두 오늘로', past: each(() => ({ action: 'today' })) },
    { label: '모두 했어요', past: each(() => ({ action: 'done' })) },
    { label: '빼기 (first)', past: each((i) => (i === 0 ? { action: 'omit' } : { action: 'today' })) },
  ];
  for (const k of [1, 2, 3, 9]) {
    const day = pick(k);
    if (day) out.push({ label: '날짜 고르기 +' + k, past: each(() => ({ action: 'date', day })) });
  }
  const mixed: PastChoice[] = [{ action: 'today' }, { action: 'done' }, { action: 'omit' }];
  const later = pick(2);
  if (later) mixed.push({ action: 'date', day: later });
  for (let r = 0; r < mixed.length; r++) out.push({ label: 'mixed ' + r, past: each((i) => mixed[(i + r) % mixed.length]) });
  return out;
}

test('every repeat kind × every sheet choice, on each day of the week: what is put has days, as the sheet says', () => {
  let checked = 0, moved = 0, done = 0, interval = 0;
  const kinds = new Set<string>();
  for (const { label, request, today } of cases()) {
    const past = pastSteps(request, today);
    assert.ok(past.some((p) => p.repeat), label + ': has a past repeat');
    for (const choice of choices(request, today)) {
      const where = `${label} · ${today} · ${choice.label}`;
      const put = { ...request, choice: { ...request.choice, past: choice.past }, today };
      const result = planPutOps({ tasks: [], folders: [], repeats: [] }, put, Date.UTC(2026, 10, 24));
      const repeats: Repeat[] = result.ops.filter((o) => o.kind === 'repeat.put').map((o) => ({ id: o.id, row: (o as Extract<TuOp, { kind: 'repeat.put' }>).row }));
      const roots = result.ops.filter((o) => o.kind === 'task.put' && !o.row.parent_id) as Extract<TuOp, { kind: 'task.put' }>[];
      // The sheet's button: the picked steps less the ones left out. The done bar: what went in.
      const omitted = past.filter((p) => choice.past[p.id]?.action === 'omit').length;
      assert.equal(result.placed, request.choice.selected.length - omitted, where + ': N개 넣었어요 = 할 일 N개 넣기');
      assert.equal(result.placed, roots.length + repeats.length, where);
      for (const r of repeats) assert.ok(expand(r.row).length >= 1, where + ': ' + r.row.title + ' has a day');
      for (const step of request.draft.steps) {
        const p = past.find((x) => x.id === step.id);
        const stored = repeats.find((r) => r.row.title === step.title);
        const task = roots.find((t) => t.row.title === step.title);
        const c = p ? choice.past[p.id] : undefined;
        if (c?.action === 'omit') { assert.ok(!stored && !task, where + ': ' + step.title + ' left out'); continue; }
        if (!step.repeat) {
          if (p && (c?.action === 'today' || c?.action === 'date')) assert.equal(task?.row.do_date, c.action === 'date' ? c.day : today, where);
          continue;
        }
        assert.ok(stored, where + ': ' + step.title + ' stored');
        const days = expand(stored.row);
        const rule = step.repeat.rule;
        kinds.add(rule.period_only ? 'week' : rule.interval ? 'interval' : rule.freq === 'daily' ? 'daily' : 'weekdays');
        const marks = result.ops.filter((o) => o.kind === 'occ.put' && o.id === stored.id) as Extract<TuOp, { kind: 'occ.put' }>[];
        if (p && (c?.action === 'today' || c?.action === 'date')) {
          const day = c.action === 'date' ? c.day! : today;
          // On or after the picked day (a 매주 안에 week holding it), with the rule and length it had.
          const reach = (d: string) => (rule.period_only ? addDays(d, 6) : d);
          assert.ok(days.some((d) => reach(d) >= day), where + ': ' + step.title + ' has a day on or after ' + day);
          assert.ok(reach(days[0]) >= day && days[0] <= addDays(day, 6), where + ': ' + step.title + ' starts at ' + day + ' not ' + days[0]);
          assert.deepEqual(stored.row.rule, rule);
          // 12/1 flow-dates: a 매주 안에 series is N weeks (its span's weeks, r5), and stays N weeks wherever it moves.
          const weeks = step.repeat.count ?? weekSpan(step, request.choice.anchor)?.length ?? null;
          if (weeks !== null) {
            assert.deepEqual(stored.row.ends, { kind: 'count', count: weeks }, where + ': ' + step.title + ' keeps its weeks');
            assert.equal(days.length, weeks, where + ': ' + step.title + ' keeps its weeks');
          } else {
          const origin = p.date, until = offsetDate(request.choice.anchor!, step.repeat.untilOffset!);
          const end = (stored.row.ends as { date: string }).date;
          const keep = addDays(stored.row.start_date, daysBetween(origin, until));
          if (request.draft.anchor === 'first') assert.ok(end === keep || (end > keep && end === days[0]), where + ': ' + step.title + ' keeps its length');
          else assert.ok(end <= keep || end === days[0], where + ': ' + step.title + ' no longer than before');
          }
          // The sheet's line is the stored series.
          assert.deepEqual(movedRepeat(put, step.id, day), { first: days[0], last: days.at(-1), count: days.length, period: !!rule.period_only }, where + ': sheet line for ' + step.title);
          assert.equal(marks.length, 0);
          moved++;
        } else if (p && c?.action === 'done') {
          assert.equal(marks.length, 1, where + ': 했어요 on ' + step.title + ' leaves one done record');
          assert.equal(marks[0].day, days[0]);
          assert.equal(marks[0].value.status, 'done');
          done++;
          if (rule.interval) interval++;
        } else assert.equal(marks.length, 0, where);
      }
      assert.equal(result.doneSkipped, 0, where);
      // The server takes the whole put; each 했어요 is a done record.
      if (checked % 7 === 0 || Object.values(choice.past).some((c) => c.action === 'done')) {
        const snap = apply(result.ops, Date.UTC(2026, 10, 24));
        const doneRows = snap.occurrences.filter((o) => o.status === 'done' && !o.deleted_at);
        assert.equal(doneRows.length, result.ops.filter((o) => o.kind === 'occ.put').length, where + ': done records stored');
      }
      checked++;
    }
  }
  assert.deepEqual([...kinds].sort(), ['daily', 'interval', 'week', 'weekdays']);
  assert.ok(checked > 300 && moved > 500 && done > 200 && interval > 50, JSON.stringify({ checked, moved, done, interval }));
});

test('Codex repro: 걷기 from 10/5, 모두 오늘로 on Tuesday 11/24 → three 매주 안에 series of 6 weeks from this week', () => {
  const request = planToFlowDraft(buildPlanView(walk, { today: '2026-11-24', anchorDate: '2026-10-05', on: [], picks: {} }));
  const past = pastSteps(request, '2026-11-24');
  assert.equal(past.filter((p) => p.repeat).length, 3);
  const put = { ...request, choice: { ...request.choice, past: Object.fromEntries(past.map((p) => [p.id, { action: 'today' as const }])) }, today: '2026-11-24' };
  const result = planPutOps({ tasks: [], folders: [], repeats: [] }, put);
  const rows = result.ops.filter((o) => o.kind === 'repeat.put').map((o) => (o as Extract<TuOp, { kind: 'repeat.put' }>).row);
  assert.deepEqual(rows.map((r) => [r.start_date, expand(r)]), [
    ['2026-11-23', ['2026-11-23', '2026-11-30']],
    ['2026-11-23', ['2026-11-23', '2026-11-30']],
    ['2026-11-23', ['2026-11-23', '2026-11-30']],
  ]);
  assert.equal(result.placed, request.choice.selected.length);
  // 직접 만든 월·수·금 on a Tuesday: the next day is Wednesday, and the sheet says so.
  const run = planToFlowDraft(buildPlanView(REPEAT_PLAN, { today: '2026-11-24', anchorDate: '2026-10-05', on: [], picks: {} }));
  const id = run.draft.steps.find((s) => s.title === '달리기')!.id;
  assert.deepEqual(movedRepeat(run, id, '2026-11-24'), { first: '2026-11-25', last: '2026-12-21', count: 12, period: false });
});

test('monthly and yearly series (a published Flow can carry them): moved ones keep a day on or after the pick; 했어요 is stored', () => {
  const step = (id: string, offset: number, rule: NonNullable<FlowStep['repeat']>['rule'], untilOffset: number): FlowStep => ({
    id, title: '반복 ' + id, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: rule.period_only ? 'month' : 'day', offset },
    time: null, dueOffset: null, subchecks: [], repeat: { rule, untilOffset, count: null } });
  for (const today of TODAYS) {
    const anchor = addDays(today, -200);
    const draft: FlowDraft = { title: '달마다', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', steps: [
      step('m5', 0, { freq: 'monthly', month_day: Number(anchor.slice(8)) }, 90),
      step('mp', 0, { freq: 'monthly', period_only: true }, 60),
      step('y', 0, { freq: 'yearly', month: Number(anchor.slice(5, 7)), month_day: Number(anchor.slice(8)) }, 30),
      step('d', 0, { freq: 'daily' }, 3),
    ] };
    for (const pick of [{ action: 'today' as const }, { action: 'date' as const, day: addDays(today, 5) }, { action: 'done' as const }]) {
      const past = Object.fromEntries(draft.steps.map((s) => [s.id, pick]));
      const result = planPutOps({ tasks: [], folders: [], repeats: [] }, { draft, choice: { anchor, selected: draft.steps.map((s) => s.id), past }, folderName: '달마다', today });
      const rows = result.ops.filter((o) => o.kind === 'repeat.put') as Extract<TuOp, { kind: 'repeat.put' }>[];
      assert.equal(rows.length, 4);
      assert.equal(result.placed, 4);
      for (const { row } of rows) {
        const days = expand(row);
        assert.ok(days.length >= 1, today + ' ' + pick.action + ' ' + row.title);
        if (pick.action !== 'done') {
          const day = pick.action === 'date' ? pick.day : today;
          const reach = (d: string) => (row.rule.period_only ? addDays(addDays(d.slice(0, 8) + '28', 4).slice(0, 8) + '01', -1) : d);
          assert.ok(reach(days[0]) >= day, today + ' ' + pick.action + ' ' + row.title + ' ' + days[0]);
        }
      }
      const marks = result.ops.filter((o) => o.kind === 'occ.put');
      assert.equal(marks.length, pick.action === 'done' ? 4 : 0);
      if (pick.action === 'done') assert.equal(apply(result.ops, Date.UTC(2026, 10, 24)).occurrences.filter((o) => o.status === 'done').length, 4);
    }
  }
  void startOfWeek;
});
