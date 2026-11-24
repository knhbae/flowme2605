/**
 * 기록 종류 v3 (PROGRESS-TYPES-v1-NOTES-20261124.md "개발 브리프용 변경 목록" 6): the "목표:" line of a plan text, the
 * goal chip beside a task, the export lines, and the today screen's suggestion rule (the mockup's suggestOf and its 12
 * cases, progress-types-v3.html).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFlowText } from './flow-text';
import { COUNT_UNITS, goalKind, goalLabel, parseGoal, suggestGoal } from './goal';
import { buildPlanView } from './plan-view';
import { buildCsv, buildIcs, buildNotionMarkdown, detailLines, visibleTableCols } from './preview/export';
import { buildPreviewModel, taskGoalLabel } from './preview/model';
import { planToFlowDraft } from './to-flow-draft';

const TODAY = '2026-11-24';

test('suggestion: the mockup\'s 12 lines — five read as goals, seven do not', () => {
  const yes: [string, number, string][] = [['물 8잔', 8, '잔'], ['걷기 30분', 30, '분'], ['책 20쪽', 20, '쪽'], ['팔굽혀펴기 30개', 30, '개'], ['수학 20문제', 20, '문제']];
  for (const [title, amount, unit] of yes) assert.deepEqual(suggestGoal(title), { amount, unit }, title);
  for (const title of ['회의 30분 전', '우유 2팩', '견적 3곳', '이력서 2부', '3일째', '2가지', '5명']) assert.equal(suggestGoal(title), null, title);
  // And the words the brief lists: 후 · 뒤 · 안에 · 사기 · 주문.
  for (const title of ['운동 10분 후 스트레칭', '30분 뒤 다시 보기', '1시간 안에 끝내기', '물 2개 사기', '커피 3잔 주문']) assert.equal(suggestGoal(title), null, title);
});

test('"목표:" values: a number and a unit; period words of older texts are read and dropped', () => {
  const cases: [string, { amount: number; unit: string } | null][] = [
    ['8잔', { amount: 8, unit: '잔' }], ['하루 8잔', { amount: 8, unit: '잔' }], ['하루에 8잔', { amount: 8, unit: '잔' }],
    ['한 주에 90분', { amount: 90, unit: '분' }], ['한 번에 30분', { amount: 30, unit: '분' }], ['300 쪽', { amount: 300, unit: '쪽' }],
    ['1.5시간', { amount: 1.5, unit: '시간' }], ['100%', { amount: 100, unit: '%' }], ['20문제', { amount: 20, unit: '문제' }],
    ['주 3회', { amount: 3, unit: '회' }], ['5km 이상', { amount: 5, unit: 'km' }], ['1회', { amount: 1, unit: '회' }],
    ['많이', null], ['0잔', null], ['8', null], ['열 잔', null], ['8 아주아주아주긴단위이름', null], ['8잔 9잔', null],
  ];
  for (const [value, want] of cases) assert.deepEqual(parseGoal(value), want, value);
  assert.deepEqual(COUNT_UNITS, ['번', '회', '잔', '개', '세트', '알', '장']);
  assert.deepEqual(['잔', '분', '시간', '%', '쪽', '문제'].map(goalKind), ['count', 'minutes', 'hours', 'percent', 'amount', 'amount']);
  assert.equal(goalLabel({ amount: 1.5, unit: '시간' }, 'day', true), '하루 1.5시간');
});

const PLAN = ['습관 만들기', '기준 날: 시작하는 날', '', '1~4주차 · 몸 만들기',
  '  매일 물 마시기', '    목표: 하루 8잔',
  '  매주 월·수·금 걷기', '    목표: 30분', '    시각: 07:00',
  '  주 3회 달리기', '    목표: 한 주에 90분',
  '  책 읽기', '    목표: 300쪽',
  '  스트레칭', '    목표: 많이'].join('\n');

test('the parser reads "목표:" as a detail; the chip says when it counts from zero (each day, each week, until done)', () => {
  const doc = parseFlowText(PLAN);
  const goals = doc.tasks.map((t) => [t.title, t.goal ?? null, t.notes.find((n) => n.field?.key === 'goal')?.field?.value ?? null]);
  assert.deepEqual(goals, [
    ['물 마시기', { amount: 8, unit: '잔' }, '하루 8잔'], ['걷기', { amount: 30, unit: '분' }, '30분'], ['달리기', { amount: 90, unit: '분' }, '한 주에 90분'],
    ['책 읽기', { amount: 300, unit: '쪽' }, '300쪽'], ['스트레칭', null, '많이'],
  ]);
  const view = buildPlanView(PLAN, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const tasks = view.phases[0].tasks;
  assert.deepEqual(tasks.map((t) => taskGoalLabel(t)), ['하루 8잔', '한 번 30분', '한 주에 90분', '목표 300쪽', null]);
  // 순서만: no repeat to count by; the goal alone.
  const plain = buildPlanView('목록\n기준 없음\n\n  책 읽기\n    목표: 300쪽', { today: TODAY, anchorDate: null, on: [], picks: {} });
  assert.deepEqual(plain.loose[0].goal, { amount: 300, unit: '쪽' });
});

test('preview and exports: the chip, a "목표" table column, "목표: 8잔" in the calendar note and the detail lines; nothing recorded', () => {
  const view = buildPlanView(PLAN, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const model = buildPreviewModel(view, TODAY);
  assert.deepEqual(model.items.map((it) => [it.goal, it.goalText]), [
    ['하루 8잔', '8잔'], ['한 번 30분', '30분'], ['한 주에 90분', '90분'], ['목표 300쪽', '300쪽'], [null, null],
  ]);
  assert.ok(visibleTableCols(model).some((c) => c.key === 'goal' && c.label === '목표'));
  const csv = buildCsv(model);
  assert.match(csv.split(/\r?\n/)[0], /목표/);
  assert.match(csv, /,8잔,/);
  assert.match(buildNotionMarkdown(model), /목표: 8잔/);
  assert.deepEqual(detailLines(model.items[0]).filter((d) => d.label === '목표').map((d) => d.text), ['8잔']);
  const ics = buildIcs(model, '20261124T000000Z').replace(/\r\n /g, '');
  assert.match(ics, /DESCRIPTION:목표: 8잔/);
  assert.match(ics, /DESCRIPTION:목표: 30분/);
  assert.doesNotMatch(ics, /0\/8잔/, 'recorded numbers never go out');
  // The memo column leads with the goal; "목표: 많이" (not a goal) stays a plain detail.
  assert.match(model.items[0].memo, /^목표: 8잔/);
  assert.deepEqual(detailLines(model.items[4]).map((d) => d.label), []);
});

test('put (until 개발-A\'s FlowStep goal field): the goal rides in the step\'s description as "목표: 8잔"', () => {
  const view = buildPlanView(PLAN, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const { draft } = planToFlowDraft(view);
  assert.match(draft.steps[0].description, /^목표: 하루 8잔$/m);
  assert.match(draft.steps[2].description, /^목표: 한 주에 90분$/m);
});
