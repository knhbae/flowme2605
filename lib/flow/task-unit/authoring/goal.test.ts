/**
 * 기록 종류 v3 (PROGRESS-TYPES-v1-NOTES-20261124.md "개발 브리프용 변경 목록" 6): the "목표:" line of a plan text, the
 * goal chip beside a task, the export lines, and the today screen's suggestion rule (the mockup's suggestOf and its 12
 * cases, progress-types-v3.html).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFlowText } from './flow-text';
import { GOAL_TARGET_MAX, GOAL_UNIT_MAX, goalKind, isGoal } from '../model/goal';
import { TARGET_MAX, UNIT_MAX, goalLabel, parseGoal } from './goal';
import { suggestGoal } from './goal-suggest';
import { buildPlanView } from './plan-view';
import { buildCsv, buildIcs, buildNotionMarkdown, detailLines, visibleTableCols } from './preview/export';
import { buildPreviewModel, taskGoalLabel } from './preview/model';
import { planToFlowDraft } from './to-flow-draft';
import { planPutOps, stepDuration } from '../flow/plan-ops';
import { newBatchId, newCmdId, newDeviceId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { readExtra, readGoal } from '../model/task-extra';
import { isTuOp } from '../model/wire';
import { TuMemoryBackend } from '../server/memory-backend';
import { validDraft } from '../server/flow-wire';

const TODAY = '2026-11-24';

test('suggestion: the mockup\'s 12 lines — five read as goals, seven do not', () => {
  const yes: [string, number, string][] = [['물 8잔', 8, '잔'], ['걷기 30분', 30, '분'], ['책 20쪽', 20, '쪽'], ['팔굽혀펴기 30개', 30, '개'], ['수학 20문제', 20, '문제']];
  for (const [title, target, unit] of yes) {
    const s = suggestGoal(title);
    assert.deepEqual(s && { target: s.target, unit: s.unit }, { target, unit }, title);
    assert.ok(isGoal({ target: s!.target, unit: s!.unit }), title);
  }
  for (const title of ['회의 30분 전', '우유 2팩', '견적 3곳', '이력서 2부', '3일째', '2가지', '5명']) assert.equal(suggestGoal(title), null, title);
  // And the words the brief lists: 후 · 뒤 · 안에 · 사기 · 주문.
  for (const title of ['운동 10분 후 스트레칭', '30분 뒤 다시 보기', '1시간 안에 끝내기', '물 2개 사기', '커피 3잔 주문']) assert.equal(suggestGoal(title), null, title);
});

test('"목표:" values: a number and a unit; period words of older texts are read and dropped', () => {
  const cases: [string, { target: number; unit: string } | null][] = [
    ['8잔', { target: 8, unit: '잔' }], ['하루 8잔', { target: 8, unit: '잔' }], ['하루에 8잔', { target: 8, unit: '잔' }],
    ['한 주에 90분', { target: 90, unit: '분' }], ['한 번에 30분', { target: 30, unit: '분' }], ['300 쪽', { target: 300, unit: '쪽' }],
    ['1.5시간', { target: 1.5, unit: '시간' }], ['100%', { target: 100, unit: '%' }], ['20문제', { target: 20, unit: '문제' }],
    ['주 3회', { target: 3, unit: '회' }], ['5km 이상', { target: 5, unit: 'km' }], ['1회', { target: 1, unit: '회' }],
    ['많이', null], ['0잔', null], ['8', null], ['열 잔', null], ['8 아주아주아주긴단위이름', null], ['8잔 9잔', null],
  ];
  for (const [value, want] of cases) assert.deepEqual(parseGoal(value), want, value);
  // Every goal read passes 개발-A's check (model/goal isGoal), and the limits agree.
  for (const [value, want] of cases) if (want) assert.ok(isGoal(parseGoal(value)), value);
  assert.deepEqual([UNIT_MAX, TARGET_MAX], [GOAL_UNIT_MAX, GOAL_TARGET_MAX]);
  assert.equal(parseGoal('80%'), null, '진행률 is 100% only');
  assert.deepEqual(['8잔', '30분', '1.5시간', '100%', '300쪽'].map((v) => goalKind(parseGoal(v))), ['count', 'time', 'time', 'percent', 'amount']);
  assert.equal(goalLabel({ target: 1.5, unit: '시간' }, 'day', true), '하루 1.5시간');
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
    ['물 마시기', { target: 8, unit: '잔' }, '하루 8잔'], ['걷기', { target: 30, unit: '분' }, '30분'], ['달리기', { target: 90, unit: '분' }, '한 주에 90분'],
    ['책 읽기', { target: 300, unit: '쪽' }, '300쪽'], ['스트레칭', null, '많이'],
  ]);
  const view = buildPlanView(PLAN, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const tasks = view.phases[0].tasks;
  assert.deepEqual(tasks.map((t) => taskGoalLabel(t)), ['하루 8잔', '한 번 30분', '한 주에 90분', '목표 300쪽', null]);
  // 순서만: no repeat to count by; the goal alone.
  const plain = buildPlanView('목록\n기준 없음\n\n  책 읽기\n    목표: 300쪽', { today: TODAY, anchorDate: null, on: [], picks: {} });
  assert.deepEqual(plain.loose[0].goal, { target: 300, unit: '쪽' });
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

test('put: the goal travels as FlowStep.goal; a repeat stores it on its row, a task in own_values (task.set extra)', () => {
  const view = buildPlanView(PLAN, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const request = planToFlowDraft(view);
  assert.deepEqual(request.draft.steps.map((s) => s.goal ?? null), [
    { target: 8, unit: '잔' }, { target: 30, unit: '분' }, { target: 90, unit: '분' }, { target: 300, unit: '쪽' }, null,
  ]);
  assert.ok(request.draft.steps.slice(0, 4).every((s) => !/목표/.test(s.description)), 'not also in the description');
  assert.match(request.draft.steps[4].description, /^목표: 많이$/m, 'a 목표 line that is not a goal stays a note');
  assert.ok(validDraft(request.draft), 'the server accepts the draft (flow-wire)');
  const { ops } = planPutOps({ tasks: [], folders: [], repeats: [] }, { ...request, today: TODAY });
  const repeats = ops.filter((o) => o.kind === 'repeat.put') as Extract<TuOp, { kind: 'repeat.put' }>[];
  assert.deepEqual(repeats.map((o) => [o.row.title, o.row.goal ?? null]), [
    ['물 마시기', { target: 8, unit: '잔' }], ['걷기', { target: 30, unit: '분' }], ['달리기', { target: 90, unit: '분' }],
  ]);
  const book = ops.find((o) => o.kind === 'task.put' && o.row.title === '책 읽기')!;
  const sets = ops.filter((o) => o.kind === 'task.set' && o.id === book.id && o.group === 'extra') as Extract<TuOp, { kind: 'task.set' }>[];
  assert.equal(sets.length, 1);
  assert.deepEqual(readGoal((sets[0].value as { own_values: unknown }).own_values), { target: 300, unit: '쪽' });
  const stretch = ops.find((o) => o.kind === 'task.put' && o.row.title === '스트레칭')!;
  assert.ok(!ops.some((o) => o.kind === 'task.set' && o.id === stretch.id), 'no goal, no extra');
  assert.ok(ops.every((o) => isTuOp(o)), 'every op is one the store and server accept');
  // The local server takes them as they are.
  const owner = '00000000-0000-4000-8000-000000000001';
  const db = new TuMemoryBackend([owner], () => Date.parse(TODAY + 'T03:00:00Z'));
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
  assert.ok(reply.ok && reply.value && 'results' in reply.value);
  const results = (reply.value as { results: { result: string }[] }).results;
  assert.ok(results.every((r) => r.result === 'applied'), JSON.stringify(results.filter((r) => r.result !== 'applied')));
});

test('Codex 24g P2: 요일 없는 주 N회 counts the week (goal N회) and 걸리는 시간 travels; days or a "목표:" line keep their own', () => {
  const plan = ['걷기 계획', '기준 날: 시작하는 날', '', '1~6주차 · 걷기',
    '  주 3회 걷기', '    걸리는 시간: 30분',
    '  스트레칭', '    반복: 주 3회 (월·수·금) · 6주',
    '  주 2회 달리기', '    목표: 한 주에 90분',
    '  운동화 사기', '    걸리는 시간: 1시간', '    목표: 3회'].join('\n');
  const view = buildPlanView(plan, { today: TODAY, anchorDate: '2026-11-30', on: [], picks: {} });
  const tasks = view.phases[0].tasks;
  // The chip: 이번 주 0/3회 (한 주에 3회); with days each day is a check; a "목표:" line wins; the text is untouched.
  assert.deepEqual(tasks.map((t) => [t.title, t.goal, taskGoalLabel(t)]), [
    ['걷기', { target: 3, unit: '회' }, '한 주에 3회'], ['스트레칭', null, null], ['달리기', { target: 90, unit: '분' }, '한 주에 90분'],
    ['운동화 사기', { target: 3, unit: '회' }, '목표 3회'],
  ]);
  assert.ok(!plan.includes('목표: 3회\n') && plan.split('목표:').length === 3, 'no "목표:" line written for the count');
  const request = planToFlowDraft(view);
  const steps = request.draft.steps;
  assert.deepEqual(steps.map((s) => s.goal ?? null), [{ target: 3, unit: '회' }, null, { target: 90, unit: '분' }, { target: 3, unit: '회' }]);
  assert.equal(stepDuration(steps[0].description), '30분');
  assert.ok(validDraft(request.draft), 'the server accepts the draft (no new step field)');
  const { ops } = planPutOps({ tasks: [], folders: [], repeats: [] }, { ...request, today: TODAY });
  // The repeat: goal 3회 on its row; its memo keeps "걸리는 시간: 30분" (a repeat has no 걸리는 시간 field) for the record sheet.
  const walk = ops.find((o) => o.kind === 'repeat.put' && o.row.title === '걷기') as Extract<TuOp, { kind: 'repeat.put' }>;
  assert.deepEqual([walk.row.goal, stepDuration(walk.row.memo)], [{ target: 3, unit: '회' }, '30분']);
  assert.deepEqual(walk.row.rule, { freq: 'weekly', period_only: true });
  const stretch = ops.find((o) => o.kind === 'repeat.put' && o.row.title === '스트레칭') as Extract<TuOp, { kind: 'repeat.put' }>;
  assert.equal(stretch.row.goal ?? null, null);
  // A task: goal and 걸리는 시간 in own_values (one task.set extra), and the line leaves its memo.
  const shoes = ops.find((o) => o.kind === 'task.put' && o.row.title === '운동화 사기') as Extract<TuOp, { kind: 'task.put' }>;
  const extra = ops.filter((o) => o.kind === 'task.set' && o.id === shoes.id) as Extract<TuOp, { kind: 'task.set' }>[];
  assert.equal(extra.length, 1);
  assert.deepEqual(readExtra((extra[0].value as { own_values: unknown }).own_values), { duration: '1시간', goal: { target: 3, unit: '회' } });
  assert.equal(stepDuration(shoes.row.memo), null);
  // The local server takes every op.
  const owner = '00000000-0000-4000-8000-000000000001';
  const db = new TuMemoryBackend([owner], () => Date.parse(TODAY + 'T03:00:00Z'));
  const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
  assert.ok(reply.ok && reply.value && 'results' in reply.value);
  const results = (reply.value as { results: { result: string }[] }).results;
  assert.ok(results.every((r) => r.result === 'applied'), JSON.stringify(results.filter((r) => r.result !== 'applied')));
  assert.deepEqual([stepDuration('메모\n걸리는 시간:  45 \n끝'), stepDuration('걸리는 시간:'), stepDuration(null)], ['45', null, null]);
});
