// Three misreads found against the paste corpus (planning paste-rules PASTE-RULES-v1 §6·§8, R4 위험, R5 '분수와 날짜'; 12/11).
// Lines come from the corpus (corpus/11, 17, 18) and the Gemini review (✅ as bullets).
import test from 'node:test';
import assert from 'node:assert/strict';
import { validDraftV14 } from '../../server/flow-wire';
import { readPlanText } from './plan';
import { pastedV14Draft } from '../paste-v14';
import { planToFlowDraftV14 } from './to-draft';
import type { ReadStep } from './types';

const lines = (...l: string[]) => l.join('\n');
const fixedOf = (s: ReadStep) => (s.when.kind === 'fixed' ? `${s.when.day.month}/${s.when.day.day}` : s.when.kind);
const one = (text: string) => {
  const p = readPlanText(text);
  assert.equal(p.steps.length, 1, text);
  return p.steps[0];
};

test('fractions: N/M right before a unit (or one space before it) is an amount, not a date; the title keeps it', () => {
  const kimchi = one('신김치 1/4포기');
  assert.deepEqual([kimchi.when.kind, kimchi.title], ['none', '신김치 1/4포기']);
  assert.equal(fixedOf(one('3/4컵 설탕')), 'none');
  assert.equal(fixedOf(one('우유 1/4 컵')), 'none');
  assert.equal(fixedOf(one('간장 1/2큰술')), 'none');
  assert.equal(fixedOf(one('양파 1/2개')), 'none');
  // corpus 11 as pasted: no line of the recipe gets a date
  const recipe = readPlanText(lines(
    '우리 집 김치찌개', '', '재료 (2인분)', '- 신김치 1/4포기', '- 돼지 앞다리살 200g', '- 두부 반 모', '- 대파 1대',
    '- 고춧가루 1큰술', '- 국간장 1큰술',
  ));
  assert.deepEqual(recipe.steps.filter(s => s.when.kind !== 'none').map(s => s.text), []);
});

test("fractions: N/M before 분기·완료·가격·할인·지점·확률·점·인분·크기 is not a date", () => {
  for (const t of ['1/4분기 실적 정리', '3/5 완료', '1/2 가격 세일', '2/3 지점 통과', '7/10점', '1/2인분 포장', '1/2 크기로 자르기', '1/3 할인 쿠폰', '1/2 확률'])
    assert.equal(fixedOf(one(t)), 'none', t);
});

test('fractions: real dates still read (unit-like syllables inside a word are not units)', () => {
  for (const [t, d] of [['3/4 병원', '3/4'], ['12/25 크리스마스', '12/25'], ['12/24 장보기', '12/24'], ['12/24 장 보기', '12/24'],
    ['1/4 모임', '1/4'], ['3/4 대청소', '3/4'], ['12/3 점심 약속', '12/3'], ['12/20까지 서류 내기', 'today'], ['1/4일 출근', '1/4'],
    ['1/4 포기하지 않기', '1/4'], ['12/3 개 산책', '12/3']] as const)
    assert.equal(fixedOf(one(t)), d, t);
});

test('section numbers: 1.1 · 1.2 · 2.1 in order at the line start are not dates; a lone 12.24 still is', () => {
  const p = readPlanText(lines('1.1 개요 쓰기', '1.2 자료 모으기', '2.1 초안 쓰기', '2.2 검토 받기'));
  assert.deepEqual(p.steps.map(s => [s.when.kind, s.title]), [['none', '개요 쓰기'], ['none', '자료 모으기'], ['none', '초안 쓰기'], ['none', '검토 받기']]);
  assert.equal(fixedOf(one('12.24 장식')), '12/24');
  assert.equal(fixedOf(one('12. 31 마감')), '12/31');
  // dates written with dots that are not a 1.1 → 1.2 run stay dates
  const days = readPlanText(lines('12.24 장식', '12.25 파티'));
  assert.deepEqual(days.steps.map(fixedOf), ['12/24', '12/25']);
});

test('✅ / ✔️ / ☑️ as bullets: when every line of a list has the same mark it is a bullet, not done', () => {
  const p = readPlanText(lines('✅ 여권', '✅ 충전기', '✅ 상비약'));
  assert.deepEqual(p.steps.map(s => [s.title, s.done, s.checks.includes('checkmark')]), [['여권', false, false], ['충전기', false, false], ['상비약', false, false]]);
  // ✔️ with or without the variation selector is the same mark; a list title right above does not break the list
  const titled = readPlanText(lines('챙길 것', '✔️ 수영복', '✔ 선크림'));
  assert.deepEqual(titled.steps.map(s => s.done), [false, false, false]);
  const boxes = readPlanText(lines('☑️ 비자 확인', '☑️ 환전'));
  assert.deepEqual(boxes.steps.map(s => s.done), [false, false]);
  // two lists: each is judged on its own
  const two = readPlanText(lines('✅ 여권', '✅ 충전기', '', '✅ 숙소 예약', '호텔 체크인'));
  assert.deepEqual(two.steps.map(s => s.done), [false, false, true, false]);
});

test('✅ on only some lines (or mixed with ☐) still means done', () => {
  const p = readPlanText(lines('✅ 여권', '충전기', '상비약'));
  assert.deepEqual(p.steps.map(s => s.done), [true, false, false]);
  const mixed = readPlanText(lines('✅ 여권', '✔ 충전기'));
  assert.deepEqual(mixed.steps.map(s => s.done), [true, true]);
  const single = readPlanText('✅ 여권');
  assert.deepEqual(single.steps.map(s => s.done), [true]);
  // corpus 18 (Notion to-do copy): ☐ and ☑ in one list → the ☑ line is done
  const notion = readPlanText(lines('신혼집 입주 체크리스트', '☐ 도배·장판 업체 비교', '☑ 입주 청소 예약', '☐ 가스 개통 신청 (입주 전날)'));
  assert.deepEqual(notion.steps.map(s => s.done), [false, false, true, false]);
});

test('a daily routine with clock times keeps every line as a task with its time (corpus 17)', () => {
  const p = readPlanText(lines(
    '매일 아침 루틴 공유해요', '', '05:30 기상, 물 한 잔', '05:40 스트레칭 10분', '06:00 독서 30분', '06:30 영어 회화 앱 20분', '07:00 샤워하고 출근 준비',
  ));
  assert.deepEqual(p.lines.filter(l => l.kind === 'dropped'), []);
  const steps = p.steps.slice(1);
  assert.deepEqual(steps.map(s => s.time?.hhmm), ['05:30', '05:40', '06:00', '06:30', '07:00']);
  assert.deepEqual(steps.map(s => s.title), ['기상, 물 한 잔', '스트레칭 10분', '독서 30분', '영어 회화 앱 20분', '샤워하고 출근 준비']);
});

test('video chapters are still chapters: a 0:00 start, an h:mm:ss clock, or a 구독·광고 line in the text', () => {
  const camping = readPlanText(lines('초보 캠핑 장비 고르는 법', '', '00:00 인트로', '00:45 텐트 고르기', '03:10 타프는 꼭 필요할까'));
  assert.deepEqual(camping.lines.slice(2).map(l => l.why), ['timestamp', 'timestamp', 'timestamp']);
  const long = readPlanText(lines('12:10 텐트 고르기', '1:03:10 타프'));
  assert.deepEqual(long.lines.map(l => l.why), ['timestamp', 'timestamp']);
  const promo = readPlanText(lines('03:20 신청 방법 설명', '05:10 서류 준비 순서', '구독·좋아요 부탁드려요'));
  assert.deepEqual(promo.lines.map(l => l.why), ['timestamp', 'timestamp', 'promo']);
});

test('to-draft (Codex 2e): an undated routine line keeps its clock — in the title, since a task with no day has no time', () => {
  const plan = readPlanText(lines('05:30 기상, 물 한 잔', '05:40 스트레칭 10분', '3시 상담', '12/24 10:00 장보기', '매일 07:30 물 마시기'));
  const { draft, issues } = planToFlowDraftV14(plan, { title: '아침 루틴' });
  assert.ok(draft && validDraftV14(draft));
  assert.deepEqual(draft.steps.map(s => [s.title, s.time]), [
    ['05:30 기상, 물 한 잔', null], ['05:40 스트레칭 10분', null], ['3시 상담', null],
    // a step with a day (or a repeat) keeps its time (titles as before this fix; paste-v14 takes a leading clock off)
    ['10:00 장보기', '10:00'], ['07:30 물 마시기', '07:30'],
  ]);
  assert.deepEqual(issues.filter(i => i.why === 'time-dropped').map(i => i.lineNo), [1, 2, 3]);
});

test('plan-text paste (Codex 2e path): the routine saved through pastedV14Draft keeps every line and its clock', () => {
  const d = pastedV14Draft(lines('● 붙여넣기 재검증', '05:30 기상, 물 한 잔', '05:40 스트레칭 10분', '06:00 독서 30분'));
  assert.ok(d);
  assert.deepEqual(d.steps.map(s => [s.title, s.time]), [['05:30 기상, 물 한 잔', null], ['05:40 스트레칭 10분', null], ['06:00 독서 30분', null]]);
});