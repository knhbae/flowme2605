import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from '../catalog-v62.json';
import { buildPlanView } from '../plan-view';
import { buildPreviewModel, calendarCountLine, cardLine, daySnapshot, dueDateOf, morningNotice, planChips, planDuration, sampleDays } from './model';

const TODAY = '2026-11-24';
const items = catalog as unknown as { id: string; text: string }[];
const example = (id: string) => items.find((x) => x.id === id)!.text;
const preview = (text: string, anchorDate: string | null = null) => {
  const view = buildPlanView(text, { today: TODAY, anchorDate, on: [], picks: {} });
  return { view, model: buildPreviewModel(view, TODAY) };
};

test('입학 준비 opens on 3월 2일 and reads 3개월 · 할 일 9개 · 입학식 기준, with the 29 calendar entries explained', () => {
  const { view, model } = preview(example('C-01'));
  assert.equal(view.anchorDate, '2027-03-02');
  assert.deepEqual(planChips(view, model).map((c) => c.text), ['3개월', '할 일 9개', '입학식 기준']);
  assert.equal(model.taskCount, 9);
  assert.equal(calendarCountLine(model), '반복 포함, 달력에는 29번 들어가요');
  assert.equal(cardLine(view, model), '3개월 · 할 일 9개');
});

test('걷기 (주 3회, no days): 매주 3번 · 6주 chip; stored as one 매주 안에 week a week, so 6 calendar entries', () => {
  const { view, model } = preview(example('v6-walk3'));
  assert.deepEqual(planChips(view, model).map((c) => c.text), ['할 일 3개', '매주 3번 · 6주']);
  assert.equal(model.occurrences.length, 6);
  assert.equal(calendarCountLine(model), '반복 포함, 달력에는 6번 들어가요');
  const days = sampleDays(model);
  assert.deepEqual(days.map((d) => d.date), ['2026-11-30', '2026-12-21', '2027-01-09']);
  assert.equal(days[2].label, '마지막 전날');
});

test('순서만 and 매년 chips', () => {
  const move = preview(example('v6-move'));
  assert.deepEqual(planChips(move.view, move.model).map((c) => c.text), ['단계 3개', '할 일 7개', '순서대로']);
  assert.equal(calendarCountLine(move.model), null);
  const car = preview(example('C-21'));
  assert.deepEqual(planChips(car.view, car.model).map((c) => c.text), ['1년', '할 일 8개', '매년 1월']);
});

test('the length counts the real schedule: phase dates 11/30 · 12/7 · 12/14 with a first task 6 days before → 3주', () => {
  const text = [
    '기말고사 준비', '기준 날: 시험 날', '',
    '한국사 · 11월 30일', '  6일 전 · 교과서 1~3단원 읽기', '  전날 · 기출 풀기',
    '수학 · 12월 7일', '  3일 전 · 오답 노트 보기',
    '영어 · 12월 14일', '  전날 · 단어 외우기',
  ].join('\n');
  const { view, model } = preview(text, '2026-12-21');
  assert.equal(planDuration(view, model), '3주');
});

test('마감: the morning notice counts only tasks whose own 마감 is that day', () => {
  const { model } = preview(example('v6-talk'));
  const first = sampleDays(model)[0];
  const snap = daySnapshot(model, first.date, 0);
  assert.equal(snap.deadlineCount, 1);
  assert.match(morningNotice(snap).title, /마감 1개/);

  const trip = preview(['출장 준비', '기준 날: 출발 날', '', '2주 전 · 비자 서류 확인', '전날 · 짐 싸기'].join('\n'), '2026-12-28');
  for (const [i, d] of sampleDays(trip.model).entries()) {
    const s = daySnapshot(trip.model, d.date, i);
    assert.equal(s.deadlineCount, 0);
    assert.doesNotMatch(morningNotice(s).title, /마감/);
  }
});

test('due words', () => {
  assert.equal(dueDateOf('D-30 18:00', '2026-12-24', null), '2026-11-24');
  assert.equal(dueDateOf('전날', '2026-12-24', null), '2026-12-23');
  assert.equal(dueDateOf('3일 전', '2026-12-24', null), '2026-12-21');
  assert.equal(dueDateOf('12월 14일', '2026-12-28', '2026-12-10'), '2026-12-14');
  assert.equal(dueDateOf('1월 5일', null, '2026-12-20'), '2027-01-05');
  assert.equal(dueDateOf('되는 대로', '2026-12-24', '2026-12-20'), '2026-12-20');
});

test('every example builds a preview without throwing and its numbers agree', () => {
  for (const x of items) {
    const { view, model } = preview(x.text);
    assert.equal(model.taskCount, view.includedCount, x.id);
    assert.ok(planChips(view, model).length >= 2, x.id);
    assert.ok(sampleDays(model).length >= 1, x.id);
  }
});
