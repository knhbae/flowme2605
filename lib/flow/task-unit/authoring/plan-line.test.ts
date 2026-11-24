/**
 * 줄 쓰기 v2.1 in 계획 만들기 (LINE-INPUT-v2-NOTES §8.7, mockup line-input-v2.html f-empty … f-stage): the line being
 * written goes into the plan text, changes kind in place, and the board offers what the mockup's flow screen offers.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorLineFor, splitLines } from './plan-doc';
import {
  afterTask, bodyEnd, changeKind, enterLine, lineAbove, lineAt, newLine, planBoardKeys, planEmptyEnter, planPlaceholder, planSlot, putLine,
  quickRepeat, repeatShort, setLineRepeat, setLineToken, stageAfter, stageEnd, type PlanLine,
} from './plan-line';
import { buildPlanView } from './plan-view';
import { planToFlowDraft } from './to-flow-draft';

const TODAY = '2026-11-24';
const viewOf = (text: string, anchorDate: string | null = null) => buildPlanView(text, { today: TODAY, anchorDate, on: [], picks: {} });
const BLANK = '\n' + anchorLineFor('none');

/** Types the words of each step into the line, as the screen does on every input. */
function write(text: string, line: PlanLine, value: string) { return putLine(text, line, value); }

test('a blank plan: the first line goes in under the 기준 line, Enter gives the next task, 하위로 · 메모 change the line in place', () => {
  let line = newLine(bodyEnd(BLANK));
  let { text, line: l } = write(BLANK, line, '학용품 사기');
  assert.equal(text, '\n기준 없음\n\n  학용품 사기');
  assert.ok(l.inText);
  line = enterLine(text, l);
  ({ text, line: l } = write(text, line, '실'));
  ({ text, line: l } = write(text, l, '실내화'));
  assert.equal(text, '\n기준 없음\n\n  학용품 사기\n  실내화');
  // → 하위로: the line becomes the task above's 하위 할 일 ("- ", a sub-check when it goes in).
  ({ text, line: l } = changeKind(text, l, '실내화', 'sub'));
  assert.equal(splitLines(text)[4], '    - 실내화');
  // Enter: the next 하위 할 일; 메모 changes it to a memo line.
  line = enterLine(text, l);
  assert.equal(line.kind, 'sub');
  ({ text, line: l } = write(text, line, '이름표 붙이기'));
  ({ text, line: l } = changeKind(text, l, '이름표 붙이기', 'memo'));
  assert.equal(splitLines(text)[5], '    이름표 붙이기');
  const view = viewOf(text);
  assert.deepEqual(view.loose.map((t) => [t.name, t.details.map((d) => [d.kind, d.value])]), [['학용품 사기', [['check', '실내화'], ['memo', '이름표 붙이기']]]]);
  // What goes in: the 하위 할 일 as a sub-check, the memo in the description.
  const step = planToFlowDraft(view).draft.steps[0];
  assert.deepEqual(step.subchecks.map((c) => c.title), ['실내화']);
  assert.match(step.description, /이름표 붙이기/);
  // Empty Enter: 하위 · 메모 → 할 일, a task or a stage ends the writing.
  assert.deepEqual(['sub', 'memo', 'task', 'stage'].map((k) => planEmptyEnter(k as PlanLine['kind'])), ['to-task', 'to-task', 'finish', 'finish']);
});

test('+ 단계: an empty line becomes the stage name; Enter gives the stage\'s first task; the stage reads as a stage throughout', () => {
  const DATE = '입학 준비\n기준 날: 입학식';
  let { text, line: l } = write(DATE, newLine(bodyEnd(DATE)), '취학통지서 확인하기');
  // + 단계 on a written task: a stage line after its details.
  let line = stageAfter(text, l);
  assert.equal(line.kind, 'stage');
  ({ text, line: l } = write(text, line, '3개월 전 · 서류'));
  // No task under it yet: it goes in with the phase mark so it is a stage, not a task.
  let view = viewOf(text, '2027-03-02');
  assert.deepEqual(view.phases.map((p) => [p.lineIndex, p.title]), [[l.at, '서류']]);
  assert.deepEqual(view.loose.map((t) => t.name), ['취학통지서 확인하기']);
  line = enterLine(text, l);
  ({ text, line: l } = write(text, line, '예방접종 확인하기'));
  view = viewOf(text, '2027-03-02');
  assert.deepEqual(view.phases.map((p) => [p.title, p.tasks.map((t) => t.name)]), [['서류', ['예방접종 확인하기']]]);
  // Once a task is under it, the mark goes again (the line reads the same without it).
  assert.equal(text, '입학 준비\n기준 날: 입학식\n\n  취학통지서 확인하기\n\n3개월 전 · 서류\n  예방접종 확인하기');
  // + 단계 on an empty line: that line is the stage name.
  line = enterLine(text, l);
  ({ text, line: l } = changeKind(text, line, '', 'stage'));
  assert.equal(l.kind, 'stage');
  assert.equal(l.inText, false);
  ({ text, line: l } = write(text, l, '1개월 전 · 생활 리듬'));
  view = viewOf(text, '2027-03-02');
  assert.deepEqual(view.phases.map((p) => p.title), ['서류', '생활 리듬']);
});

test('emptying a line takes it out of the text; Backspace reads the line above back as it was written', () => {
  const start = '계획\n기준 날: 입학식\n\n3개월 전 · 서류\n  D-7 예방접종 확인하기\n    - 접종 증명서\n    병원에 전화\n  [선택] 시험 전날 암기 복습';
  let { text, line: l } = write(start, newLine(splitLines(start).length), '새 할 일');
  ({ text, line: l } = write(text, l, ''));
  assert.equal(text, start, 'the words come out again; nothing else moved');
  assert.equal(l.inText, false);
  assert.deepEqual(lineAt(start, 6), { line: { at: 6, inText: true, kind: 'memo', token: null, last: false, repeat: null, lead: '    ' }, value: '병원에 전화' });
  assert.equal(lineAt(start, 5)?.line.kind, 'sub');
  assert.equal(lineAt(start, 5)?.value, '접종 증명서');
  const task = lineAt(start, 4)!;
  assert.deepEqual([task.line.kind, task.line.token, task.value], ['task', 'D-7', '예방접종 확인하기']);
  const stage = lineAt(start, 3)!;
  assert.deepEqual([stage.line.kind, stage.line.token, stage.value], ['stage', '3개월 전', '서류']);
  // Written back unchanged, each line is byte for byte as before (a mid-sentence date word and [선택] stay).
  for (const i of [3, 4, 5, 6, 7]) {
    const back = lineAt(start, i)!;
    assert.equal(putLine(start, back.line, back.value).text, start, 'line ' + i);
  }
  // A task with lines of its own keeps its words in the text while its field is empty (its details stay its own).
  assert.equal(putLine(start, task.line, '').text, start);
  // Byte for byte also on a phase with a date after its name.
  const own = '계획\n기준 날: 시험\n\n운영체제 · 12월 14일\n  강의노트 정리';
  const back = lineAt(own, 3)!;
  assert.deepEqual([back.line.token, back.line.last, back.value], ['12월 14일', true, '운영체제']);
  assert.equal(putLine(own, back.line, back.value).text, own);
});

test('the board: what each line offers (mockup f-empty · f-after · f-sub · f-memo · f-stage) and its hint', () => {
  const plan = '입학 준비\n기준 날: 입학식\n\n3개월 전 · 서류 챙기기\n  취학통지서 확인하기\n    - 사진\n    메모 글';
  const slot = (line: PlanLine, kind: 'date' | 'none' = 'date', span = false) => planSlot(plan, line, kind, span);
  // f-empty: + 단계 · 언제 · 반복 (one row with 완료); a 순서만 plan has no 반복.
  const empty = slot(newLine(bodyEnd('입학 준비\n기준 날: 입학식')));
  assert.deepEqual([planBoardKeys(planSlot('입학 준비\n기준 날: 입학식', newLine(2), 'date')), planPlaceholder(planSlot('입학 준비\n기준 날: 입학식', newLine(2), 'date'))],
    [['stage', 'when', 'repeat'], '할 일 쓰기']);
  assert.deepEqual(planBoardKeys(planSlot(BLANK, newLine(2), 'none')), ['stage', 'when']);
  void empty;
  // f-after (a task above, in a stage): → 하위로 · 메모 · + 단계 · 언제 · 반복.
  const after = newLine(7);
  assert.deepEqual([planBoardKeys(slot(after)), planPlaceholder(slot(after))], [['sub', 'memo', 'stage', 'when', 'repeat'], '다음 할 일']);
  // Right under the stage line: no task above to attach to.
  const first = newLine(4);
  assert.deepEqual([planBoardKeys(slot(first)), planPlaceholder(slot(first))], [['stage', 'when', 'repeat'], '이 단계의 첫 할 일']);
  // f-sub: ← 위로 · 메모 · 언제; f-memo: 할 일로; f-stage: 할 일로 · 언제 · 기간 (기간 only for an "N개월 전" stage).
  assert.deepEqual([planBoardKeys(slot({ ...after, kind: 'sub' })), planPlaceholder(slot({ ...after, kind: 'sub' }))], [['up', 'memo', 'when'], '하위 할 일']);
  assert.deepEqual([planBoardKeys(slot({ ...after, kind: 'memo' })), planPlaceholder(slot({ ...after, kind: 'memo' }))], [['task'], '메모']);
  assert.deepEqual(planBoardKeys(slot({ ...after, kind: 'stage' }, 'date', true)), ['task', 'when', 'span']);
  assert.deepEqual(planBoardKeys(slot({ ...after, kind: 'stage' })), ['task', 'when']);
  assert.equal(planPlaceholder(slot({ ...after, kind: 'stage' })), '단계 이름 (예: 1개월 전 · 생활 리듬)');
  // A written task with details of its own does not turn into a 하위 할 일 or a memo.
  const own = lineAt(plan, 4)!.line;
  assert.deepEqual(planBoardKeys(planSlot(plan, { ...own, at: 4 }, 'date')).slice(0, 2), ['stage', 'when']);
});

test('언제 and 반복: a date word on the line, a 순서만 plan turning into a 정해진 날 plan, a "반복:" line, values for a line with no words yet', () => {
  let { text, line: l } = write(BLANK, newLine(bodyEnd(BLANK)), '예방접종 확인하기');
  let value = '예방접종 확인하기';
  ({ text, line: l, value } = setLineToken(text, l, value, '1주 전', 'none'));
  assert.equal(text, '\n기준 날\n\n  1주 전 예방접종 확인하기');
  assert.deepEqual([l.at, l.token, value], [3, '1주 전', '예방접종 확인하기']);
  // Typing on keeps the date word in front.
  ({ text, line: l } = write(text, l, '예방접종 확인하기!'));
  assert.equal(splitLines(text)[3], '  1주 전 예방접종 확인하기!');
  ({ text, line: l, value } = setLineToken(text, l, '예방접종 확인하기!', null, 'date'));
  assert.equal(splitLines(text)[3], '  예방접종 확인하기!');
  // 반복 on a written task: a "반복:" line under it; then the board leaves out 하위로 · 메모 for it.
  ({ text, line: l } = setLineRepeat(text, l, quickRepeat('daily', 6, TODAY)));
  assert.deepEqual(splitLines(text).slice(3), ['  예방접종 확인하기!', '    반복: 매일 · 6주']);
  assert.equal(planSlot(text, l, 'date').hasDetails, true);
  ({ text, line: l } = setLineRepeat(text, l, null));
  assert.deepEqual(splitLines(text).slice(3), ['  예방접종 확인하기!']);
  // A line with no words yet keeps what is chosen and writes it with its first words.
  let fresh = newLine(bodyEnd(text));
  ({ line: fresh } = setLineRepeat(text, fresh, quickRepeat('weekly', 4, '2026-11-25')));
  ({ line: fresh } = setLineToken(text, fresh, '', '당일', 'date'));
  ({ text } = write(text, fresh, '걷기'));
  assert.deepEqual(splitLines(text).slice(4), ['  당일 걷기', '    반복: 매주 수 · 4주']);
  assert.deepEqual([repeatShort('매주 수 · 4주'), repeatShort(null)], ['매주 수', '안 함']);
});

test('Backspace on an empty line: the line shown above, past a "반복:" line and the blank line before a stage; not into the 기준 line', () => {
  const plan = '계획\n기준 날: 입학식\n\n  당일 입학식 가기\n    반복: 매일 · 6주\n\n생활 리듬\n  일찍 자기';
  assert.deepEqual([lineAbove(plan, 6)?.line.kind, lineAbove(plan, 6)?.value], ['task', '입학식 가기']);
  assert.deepEqual([lineAbove(plan, 8)?.line.kind, lineAbove(plan, 8)?.value], ['task', '일찍 자기']);
  assert.deepEqual([lineAbove(plan, 7)?.line.kind, lineAbove(plan, 7)?.value], ['stage', '생활 리듬']);
  assert.equal(lineAbove(plan, 3), null);
});

test('where writing starts: the end of the body, after a task\'s details, at the end of a stage', () => {
  const plan = '계획\n기준 날: 입학식\n\n3개월 전 · 서류\n  A\n    - a1\n  B\n\n1개월 전 · 준비\n  C\n\n';
  assert.equal(bodyEnd(plan), 10);
  assert.equal(afterTask(plan, 4), 6);
  assert.equal(stageEnd(plan, 3), 7);
  const { text } = write(plan, newLine(afterTask(plan, 4)), 'A2');
  assert.deepEqual(viewOf(text, '2027-03-02').phases.map((p) => p.tasks.map((t) => t.name)), [['A', 'A2', 'B'], ['C']]);
});
