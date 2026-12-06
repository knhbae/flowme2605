/**
 * What the preview (and the .ics) shows is what "할 일 N개 넣기" stores (Codex QA int-20261124a P1). For every catalog
 * example this builds the put's operations the way FlowAccess.putPlan does (planToFlowDraft → planPutOps), expands each
 * stored repeat with the product's repeat engine, and compares every day with the preview's.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { planPutOps } from '../../flow/plan-ops';
import { resolveFlowSelection } from '../../flow/projection';
import { occurrencesBetween } from '../../repeat/engine';
import catalog from '../catalog-v62.json';
import { buildPlanView } from '../plan-view';
import { pastStepLimit, pastSteps, planToFlowDraft } from '../to-flow-draft';
import { buildIcs } from './export';
import { buildPreviewModel, type PreviewModel } from './model';
import { addDays } from '../plan-dates';

const TODAY = '2026-11-24';
const items = catalog as unknown as { id: string; text: string }[];

/** yearly: a 매년 달력 task, stored as a yearly repeat (flow-a1 #2): its first day is the preview's day, or a day of its span. */
type Stored = { title: string; dates: string[]; spanEnd: string | null; due: string | null; yearly?: boolean };

function stored(text: string, anchorDate: string | null, today = TODAY, past: Record<string, { action: 'today' | 'date' | 'done' | 'omit'; day?: string }> = {}) {
  const view = buildPlanView(text, { today, anchorDate, on: [], picks: {} });
  const model = buildPreviewModel(view, today);
  const request = planToFlowDraft(view);
  const { ops } = planPutOps({ tasks: [], folders: [], repeats: [] }, { ...request, choice: { ...request.choice, past }, today });
  const out: Stored[] = [];
  for (const o of ops) {
    if (o.kind === 'repeat.put') {
      const r = o.row;
      const until = r.ends.kind === 'until' ? r.ends.date : addDays(r.start_date, 800);
      const dates = occurrencesBetween({ rule: r.rule, start_date: r.start_date, ends: r.ends, stopped_on: null, deleted_at: null }, r.start_date, until);
      out.push({ title: r.title, dates, spanEnd: r.rule.period_only && dates.length ? addDays(dates[dates.length - 1], 6) : null, due: null,
        ...(r.rule.freq === 'yearly' ? { yearly: true } : {}) });
    } else if (o.kind === 'task.put' && !o.row.parent_id) {
      const t = o.row;
      const spanEnd = t.do_date && t.do_unit === 'week' ? addDays(t.do_date, 6)
        : t.do_date && t.do_unit === 'month' ? addDays(addDays(t.do_date.slice(0, 7) + '-28', 4).slice(0, 7) + '-01', -1) : null;
      out.push({ title: t.title, dates: t.do_date ? [t.do_date] : [], spanEnd, due: t.due_date ?? null });
    }
  }
  return { view, model, request, out };
}

function differences(model: PreviewModel, out: Stored[]) {
  assert.equal(out.length, model.items.length, 'one stored row per preview item');
  const diffs: string[] = [];
  model.items.forEach((it, i) => {
    const s = out[i];
    assert.equal(s.title, it.title);
    if (s.yearly) {
      const first = s.dates[0], again = s.dates[1];
      const fits = it.period ? !!first && first >= it.period.start && first <= it.period.end : it.dates.length === 1 && it.dates[0] === first;
      if (!fits || !again || again !== String(Number(first.slice(0, 4)) + 1) + first.slice(4)) diffs.push(it.title + ': preview ' + it.dates.join(',') + ' / stored yearly ' + s.dates.join(','));
      return;
    }
    if (JSON.stringify(it.dates) !== JSON.stringify(s.dates)) diffs.push(it.title + ': preview ' + it.dates.join(',') + ' / stored ' + s.dates.join(','));
    const spans = model.occurrences.filter((o) => o.item === it && o.period);
    if (s.spanEnd && (!spans.length || spans[spans.length - 1].end !== s.spanEnd)) diffs.push(it.title + ': span end ' + spans.at(-1)?.end + ' / stored ' + s.spanEnd);
    if (it.dueDate && it.dueDate !== s.due) diffs.push(it.title + ': due ' + it.dueDate + ' / stored ' + s.due);
  });
  return diffs;
}

test('all 99 examples: every preview day is a stored day (0 differences)', () => {
  const diffs: string[] = [];
  for (const x of items) {
    const { model, out } = stored(x.text, null);
    for (const d of differences(model, out)) diffs.push(x.id + ' ' + d);
  }
  assert.deepEqual(diffs, []);
});

test('the same with other dates and a later today (each example moved 3 weeks, today 2027-01-15)', () => {
  const diffs: string[] = [];
  for (const x of items) {
    const first = buildPlanView(x.text, { today: TODAY, anchorDate: null, on: [], picks: {} });
    const moved = first.anchorDate ? addDays(first.anchorDate, 21) : null;
    const { model, out } = stored(x.text, moved, '2027-01-15');
    if (pastSteps(planToFlowDraft(buildPlanView(x.text, { today: '2027-01-15', anchorDate: moved, on: [], picks: {} })), '2027-01-15').length) continue;
    for (const d of differences(model, out)) diffs.push(x.id + ' ' + d);
  }
  assert.deepEqual(diffs, []);
});

test('걷기 주 3회 (no days): the preview and the .ics show one 매주 안에 entry a week, 6 in all, as stored', () => {
  const x = items.find((e) => e.id === 'v6-walk3')!;
  const { model, out } = stored(x.text, '2026-12-07');
  assert.deepEqual(differences(model, out), []);
  assert.equal(model.calendarCount, 6);
  const ics = buildIcs(model, '20261124T000000Z');
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  assert.equal((ics.match(/RRULE:FREQ=WEEKLY;COUNT=2/g) ?? []).length, 3);
  assert.doesNotMatch(ics, /BYDAY/);
});

test('past steps: the sheet lists exactly the steps the put would move, and what is picked is what is stored', () => {
  const school = items.find((e) => e.id === 'C-01')!;
  const view = buildPlanView(school.text, { today: TODAY, anchorDate: '2026-11-25', on: [], picks: {} });
  const request = planToFlowDraft(view);
  const past = pastSteps(request, TODAY);
  assert.deepEqual(past.map((p) => p.id), resolveFlowSelection(request.draft, request.choice, TODAY).pastIds);
  assert.ok(past.length > 0);
  assert.equal(pastStepLimit(request), '2026-11-25');
  // 날짜 고르기 → that day; 빼기 → left out; 했어요 → stored done.
  const [a, b, c] = past;
  const choice = { [a.id]: { action: 'date' as const, day: '2026-11-25' }, [b.id]: { action: 'omit' as const }, ...(c ? { [c.id]: { action: 'done' as const } } : {}) };
  const { ops } = planPutOps({ tasks: [], folders: [], repeats: [] }, { ...request, choice: { ...request.choice, past: choice }, today: TODAY });
  const roots = ops.filter((o) => o.kind === 'task.put' && !o.row.parent_id) as Extract<(typeof ops)[number], { kind: 'task.put' }>[];
  const titleOf = (id: string) => request.draft.steps.find((st) => st.id === id)!.title;
  assert.equal(roots.find((o) => o.row.title === titleOf(a.id))?.row.do_date, '2026-11-25');
  assert.equal(roots.some((o) => o.row.title === titleOf(b.id)), false);
  // Across the catalog with plan dates a week out, the helper agrees with flow/projection.
  for (const x of items) {
    const v = buildPlanView(x.text, { today: TODAY, anchorDate: '2026-12-01', on: [], picks: {} });
    const r = planToFlowDraft(v);
    if (!r.draft.steps.length) continue;
    assert.deepEqual(pastSteps(r, TODAY).map((p) => p.id), resolveFlowSelection(r.draft, r.choice, TODAY).pastIds, x.id);
  }
});

test('a time past midnight ends the next day in the .ics (23:30~01:00)', () => {
  const text = ['교대 계획', '기준 날: 근무 날', '', '근무 · 12월 14일', '  교대하기', '    시각: 23:30~01:00'].join('\n');
  const view = buildPlanView(text, { today: TODAY, anchorDate: '2026-12-14', on: [], picks: {} });
  const ics = buildIcs(buildPreviewModel(view, TODAY), '20261124T000000Z');
  assert.match(ics, /DTSTART;TZID=Asia\/Seoul:20261214T233000/);
  assert.match(ics, /DTEND;TZID=Asia\/Seoul:20261215T010000/);
});
