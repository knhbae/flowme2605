import test from 'node:test';
import assert from 'node:assert/strict';
import catalogJson from './catalog-v62.json';
import type { CatalogItem } from './catalog';
import { buildPlanView, type PlanSettings } from './plan-view';
import { planToFlowDraft } from './to-flow-draft';
import { resolveFlowSelection } from '../flow/projection';
import type { FlowPublic } from '../flow/types';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan, type Snapshot } from '../server/flow-state';
import { validDraft } from '../server/flow-wire';

const catalog = catalogJson as CatalogItem[];
const TODAY = '2026-11-23';
const base: PlanSettings = { today: TODAY, anchorDate: null, on: [], picks: {} };
const byId = (id: string) => catalog.find((x) => x.id === id)!;

/** Runs the server's own import on the converted draft, as the merged "import from draft" write would. */
function importRows(text: string, settings: PlanSettings = base) {
  const view = buildPlanView(text, settings);
  const out = planToFlowDraft(view);
  const flow: FlowPublic = { ...out.draft, flowId: 'flow-00000000-0000-4000-8000-000000000001', versionId: 'fver-00000000-0000-4000-8000-000000000001',
    number: 1, publishedAt: '2026-11-23T00:00:00.000Z' };
  const s = { state: 'moved', epoch: 1, cursor: 0, heads: [], versions: [], imports: [], repeatableFlows: [], dayMemos: [], dayRecords: [],
    tasks: [], folders: [], repeats: [], occurrences: [] } as unknown as Snapshot;
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: 0, to: 0, epoch: 1, outcome: {}, publication: null };
  createImport(s, p, flow, { choice: out.choice, folderName: out.folderName, today: TODAY }, '2026-11-23T00:00:00.000Z');
  return { view, out, rows: p.rows };
}

test('every example converts to a draft the server accepts and imports into one folder', () => {
  for (const item of catalog) {
    const { view, out, rows } = importRows(item.text);
    assert.ok(validDraft(out.draft), item.id + ' draft is valid on the wire');
    assert.equal(rows.folders.length, 1, item.id);
    assert.equal(rows.folders[0].title, out.folderName);
    const topTasks = rows.tasks.filter((t) => !t.parent_id).length;
    assert.equal(topTasks + rows.repeats.length, view.includedCount, item.id + ' one task or repeat per included task');
    if (view.kind === 'none') assert.ok(rows.tasks.every((t) => t.do_unit === 'none'), item.id);
  }
});

test('dates survive the trip: each step lands on the day, week, month or start the plan shows', () => {
  for (const item of catalog) {
    const view = buildPlanView(item.text, base);
    if (view.kind === 'none') continue;
    const { draft, choice } = planToFlowDraft(view);
    const placed = resolveFlowSelection(draft, choice, TODAY).steps;
    const shown = [...view.loose, ...view.phases.filter((p) => p.included).flatMap((p) => p.tasks)].filter((t) => t.included);
    assert.equal(placed.length, shown.length, item.id);
    shown.forEach((t, i) => {
      const { step, date } = placed[i];
      const w = t.when;
      if (w.kind === 'day') assert.equal(date, w.date, item.id + ' ' + t.title);
      // flow-a1 #2: a 매년 달력 span repeats every year from its first day, or from today when it is already under way.
      else if (w.kind === 'range' && step.repeat?.rule.freq === 'yearly') assert.equal(date, w.start < TODAY && TODAY <= w.end ? TODAY : w.start, item.id + ' ' + t.title);
      else if (w.kind === 'range' && step.when.unit === 'day') assert.equal(date, w.start, item.id + ' ' + t.title);
      else if (w.kind === 'range' && step.when.unit === 'month') assert.equal(date, w.start, item.id + ' ' + t.title);
      else if (w.kind === 'range' && step.when.unit === 'monthday') assert.equal(date, w.start, item.id + ' ' + t.title);
      else if (w.kind === 'repeat') assert.equal(date, w.dates[0], item.id + ' ' + t.title);
      else if (w.kind === 'none') assert.equal(date, null, item.id + ' ' + t.title);
    });
  }
});

test('walk: a 반복 plan from its start day; 주 3회 without days becomes 매주 안에 for its weeks', () => {
  const { view, out, rows } = importRows(byId('v6-walk3').text);
  assert.equal(out.draft.anchor, 'first');
  assert.equal(out.choice.anchor, '2026-11-30');
  assert.equal(out.draft.steps.length, 3);
  const first = out.draft.steps[0];
  // 12/1 flow-dates r5: its span, 11/30 ~ 12/13 (days, as said); from wherever it is taken it runs in the weeks that span holds.
  assert.deepEqual(first.when, { unit: 'day', offset: 0 });
  assert.deepEqual(first.repeat, { rule: { freq: 'weekly', period_only: true }, untilOffset: { months: 0, days: 13 }, count: null });
  assert.match(first.description, /^주 3회\n단계 · 가볍게 걷기 습관 들이기/);
  assert.match(first.description, /준비물: 편한 운동화, 가벼운 겉옷/);
  // v7.8: 주 안에 아무 때나 has no day, so no time of day (and no alarm) goes in, not even in the note.
  assert.doesNotMatch(first.description, /시각|알림/);
  assert.equal(first.time, null);
  assert.equal(rows.repeats.length, 3);
  assert.deepEqual(rows.repeats.map((r) => [r.start_date, r.ends]), [
    ['2026-11-30', { kind: 'count', count: 2 }], ['2026-12-14', { kind: 'count', count: 2 }], ['2026-12-28', { kind: 'count', count: 2 }],
  ]);
  assert.ok(out.lossy.some((l) => /매주 안에/.test(l)));
  assert.equal(view.entryCount, 18);
});

test('school entry: a 정해진 날 plan counts back from the 입학식; bullets become sub-checks, 주의 the caution', () => {
  const { out, rows } = importRows(byId('C-01').text, { ...base, anchorDate: '2027-03-03' });
  assert.equal(out.draft.anchor, 'last');
  assert.equal(out.choice.anchor, '2027-03-03');
  const last = out.draft.steps.at(-1)!;
  assert.deepEqual(last.when, { unit: 'day', offset: 0 });
  assert.ok(out.draft.steps.some((s) => s.when.unit === 'month' && s.when.offset < 0));
  assert.ok(out.draft.steps.some((s) => s.subchecks.length > 0));
  assert.ok(rows.tasks.some((t) => t.parent_id), 'sub-checks become child tasks');
  assert.ok(out.draft.steps.some((s) => s.caution.length > 0));
});

test('a written plan: phase date, repeat with days, details, due and time', () => {
  const text = ['기말고사', '기준 날', '', '운영체제 · 12월 14일', '  강의노트 정리', '  전날 기출 풀기', '    시각: 19:00~21:00', '    마감: 전날 23:00',
    '  요약 노트 보기', '    반복: 주 3회 (수·금·토) · 2주', '    장소: 도서관', '    - 요약 한 장 쓰기'].join('\n');
  const { out, rows } = importRows(text, { ...base, anchorDate: '2026-12-21' });
  const [notes, drill, summary] = out.draft.steps;
  assert.deepEqual(notes.when, { unit: 'day', offset: -7 });
  assert.deepEqual(drill.when, { unit: 'day', offset: -8 });
  assert.equal(drill.time, '19:00');
  assert.equal(drill.dueOffset, -8);
  assert.match(drill.description, /시각: 19:00~21:00/);
  assert.match(drill.description, /마감 시각: 23:00/);
  // 12/1 r5: the span's first day, 11/30 (a Monday); the rule finds its first 수·금·토, Wednesday 12/2, where it is put.
  assert.deepEqual(summary.repeat, { rule: { freq: 'weekly', weekdays: [3, 5, 6] }, untilOffset: { months: 0, days: -8 }, count: null });
  assert.deepEqual(summary.when, { unit: 'day', offset: -21 });
  assert.match(summary.description, /장소: 도서관/);
  assert.deepEqual(summary.subchecks.map((c) => c.title), ['요약 한 장 쓰기']);
  assert.equal(rows.repeats[0].start_date, '2026-12-02');
  assert.deepEqual(rows.repeats[0].ends, { kind: 'until', date: '2026-12-13' });
});

test('순서만 and 매년: no date, or a yearly repeat on each task\'s day of the year', () => {
  const move = importRows(byId('v6-move').text);
  assert.equal(move.out.choice.anchor, null);
  assert.ok(move.out.draft.steps.every((s) => s.when.unit === 'none' && s.time === null));
  assert.equal(move.rows.tasks.filter((t) => !t.parent_id).length, 7);
  // flow-a1 #2: 매년 달력 tasks repeat every year (no "올해 한 번만", no "다시 가져오기"); the month goes in the description.
  const car = importRows(byId('C-21').text);
  assert.equal(car.out.draft.anchor, 'first');
  assert.equal(car.out.choice.anchor, '2026-11-01');
  assert.equal(car.rows.tasks.filter((t) => !t.parent_id).length, 0);
  assert.equal(car.rows.repeats.length, 8);
  assert.ok(car.rows.repeats.every((r) => r.rule.freq === 'yearly' && r.ends.kind === 'none' && r.start_date >= TODAY));
  const battery = car.rows.repeats.find((r) => r.title === '배터리·부동액·워셔액 점검하기')!;
  // 11월 is under way on 11/23: it starts today and comes back every 11월 23일.
  assert.equal(battery.start_date, TODAY);
  assert.deepEqual([battery.rule.month, battery.rule.month_day], [11, 23]);
  const wiper = car.rows.repeats.find((r) => r.title === '와이퍼 상태 확인하고 교체하기')!;
  assert.equal(wiper.start_date, '2027-06-01');
  assert.ok(car.out.draft.steps.every((s) => /(^|\n)\d+월 중$/.test(s.description)));
  assert.ok(!car.out.lossy.some((l) => /다시 가져오기|올해 한 번만/.test(l)));
});

test('optional items left off stay out of the import; turned on they come in', () => {
  const walk = byId('v6-walk3').text;
  const view = buildPlanView(walk, base);
  const opt = view.phases.flatMap((p) => p.tasks).find((t) => t.optional)!;
  assert.equal(planToFlowDraft(view).draft.steps.length, 3);
  assert.equal(planToFlowDraft(buildPlanView(walk, { ...base, on: [opt.optionKey] })).draft.steps.length, 4);
});
