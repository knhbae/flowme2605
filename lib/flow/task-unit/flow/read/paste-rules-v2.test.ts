// Paste rules v2 (PASTE-RULES v1 R1·R2·R3·R5 + the R4 shape they stand on, 12/11), behind readPlanText's `rulesV2`.
// Off must read exactly as next25 (5c8644c4) did; on is scored against the 27-text corpus (paste-corpus/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readPlanText } from './plan';
import { buildPreview } from './preview';
import { planToFlowDraftV14 } from './to-draft';
import { readMinutes, readWhen } from './when';
import { toTuRepeatRule } from './repeat-rule';
import { readTables } from './table';
import { NO_SPLIT_REQUEST, noSplitRequestText } from './no-split';
import { offFingerprints } from './paste-corpus/off-fingerprint';
import { readOff, readOn, scoreCorpus } from './paste-corpus/score';
import { capPastedText, cutNotice } from './line-cap';
import type { ReadStep } from './types';
import { pastedV14Draft, pastedV14Read } from '../paste-v14';
import { readIncoming } from '../incoming';
import { fromPastedText } from '../../../../../components/flow/task-unit/import/preview-model';

const on = (text: string) => readPlanText(text, { milestones: [] }, { rulesV2: true });
const ctxV2 = { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null, v2: { startKey: 's', weeks: true } };

test('off: every corpus and read-bank text reads exactly as before the rules (next25 5c8644c4 fingerprints)', () => {
  const before = JSON.parse(fs.readFileSync(path.join(__dirname, 'paste-corpus', 'off-snapshot.json'), 'utf8')) as Record<string, string>;
  const now = offFingerprints();
  assert.equal(Object.keys(before).length, 27 + 52);
  assert.deepEqual(now, before);
});

test('off: explicit { rulesV2: false } is the default reading', () => {
  for (const t of ['1주차 - 몸 깨우기\n- 스쿼트', '출발 2주 전 항공권', '월수금 필라테스', '우리 집 김치찌개\n\n재료\n- 김치']) {
    assert.deepEqual(readPlanText(t, { milestones: [] }, { rulesV2: false }), readPlanText(t));
    assert.equal(readPlanText(t).title, undefined);
  }
});

test('corpus: off 1 text right, on 27 (R6 tables, R7 minutes, R8 chapters, R9 no-split, R10·R11); dated steps 11 → 116 of 116', () => {
  const off = scoreCorpus(readOff), v2 = scoreCorpus(readOn);
  assert.deepEqual([off.allRight, off.datedRight, off.titleRight, off.stepTotal, off.datedTotal], [1, 11, 40, 140, 116]);
  assert.ok(v2.allRight >= 27, `all right ${v2.allRight}`);
  assert.ok(v2.datedRight >= 116, `dated ${v2.datedRight}`);
  assert.ok(v2.titleRight >= 140, `titles ${v2.titleRight}`);
  // the Flow grammar regression text stays right with the rules on
  assert.ok(v2.items.find(i => i.id === '26-flow-grammar-regression')!.allRight);
  const right = v2.items.filter(i => i.allRight).map(i => i.id.slice(0, 2));
  for (const id of ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27']) assert.ok(right.includes(id), id);
});

test('R1: 주차·Day from the 시작 날, never pulled back to Monday; 주차(駐車) and 30 Day are not dates', () => {
  const w = (t: string) => readWhen(t, ctxV2);
  let r = w('3주차 - 하체 집중');
  assert.deepEqual([r.when.kind === 'relative' && r.when.ref.gap, r.due?.kind === 'relative' && r.due.ref.gap, r.title], [{ months: 0, days: 14 }, { months: 0, days: 20 }, '하체 집중']);
  r = w('2주차 수요일 문법 2단원');
  assert.ok(r.when.kind === 'relative' && r.when.ref.weekday === 3 && r.when.ref.gap.days === 7 && !r.due);
  r = w('Week 2 – Closets');
  assert.ok(r.when.kind === 'relative' && r.when.ref.gap.days === 7 && r.title === 'Closets');
  r = w('Day 8-14: 40초씩 3번');
  assert.ok(r.when.kind === 'repeat' && r.when.rule.type === 'daily' && r.when.start?.kind === 'relative' && r.when.start.ref.gap.days === 7);
  r = w('1~2주차 기초 다지기');
  assert.ok(r.when.kind === 'relative' && r.when.ref.gap.days === 0 && r.due?.kind === 'relative' && r.due.ref.gap.days === 13);
  r = w('3일차 휴식');
  assert.ok(r.when.kind === 'relative' && r.when.ref.gap.days === 2);
  for (const t of ['숙소 주차 되는지 확인', '지하 1주차장', '2주차 가능 여부', '1주차 무료', '30 Day 플랭크 챌린지', '1차 면접', '주차장 예약'])
    assert.equal(w(t).when.kind, 'none', t);
  // no 시작 날 known: the 주차 word is a date with no base, kept in the title
  const nb = readWhen('1주차 몸 깨우기', { ...ctxV2, v2: { startKey: null, weeks: true } });
  assert.ok(nb.when.kind === 'none' && nb.when.noBase && nb.title === '1주차 몸 깨우기');
});

test('R2: the 기준 날 name is found in the text; a nameless D-7 takes a title word or D-day', () => {
  let p = on('부산 여행\n\n출발 1주 전 KTX 예매\n출국 3일 전 환전\n최소 2주 전 숙소 예약');
  assert.deepEqual(p.milestones.map(m => [m.name, m.found?.role]), [['출발', 'event']]);
  assert.ok(p.steps.every(s => s.when.kind === 'relative' && s.when.ref.milestoneKey === p.milestones[0].key));
  assert.deepEqual(p.steps.map(s => s.title), ['KTX 예매', '환전', '숙소 예약']);
  p = on('이사 준비\n\nD-30 견적\nD-1 짐 싸기');
  assert.deepEqual(p.milestones.map(m => m.name), ['이삿날']);
  p = on('토익 900\n\nD-30 모의고사\nD-day 시험');
  assert.deepEqual(p.milestones.map(m => m.name), ['D-day']);
  p = on('컴활 필기 (시험일: 2027년 1월 8일)\n\n시험 2주 전 기출\n시험 전날 신분증');
  assert.equal(p.title, '컴활 필기');
  assert.deepEqual(p.milestones.map(m => [m.name, m.found?.example]), [['시험일', { year: 2027, month: 1, day: 8, weekday: null }]]);
  // a past story is not a 기준 날; '2시간 전' is not one either
  p = on('후기\n\n2주 전 영상에서 말씀드린 장비\n공항 2시간 전 도착');
  assert.deepEqual(p.milestones, []);
  // 4박 5일: 귀국 = 출국 + 4일 (chain)
  p = on('출장 (4박 5일)\n\n출국 1주 전 예약\n귀국 다음 날 정산');
  const out = p.milestones.find(m => m.name === '출국')!, back = p.milestones.find(m => m.name === '귀국')!;
  assert.deepEqual(back.chain, { parentKey: out.key, gap: { months: 0, days: 4 } });
  // an '이정표:' line still wins: nothing is guessed
  p = on('이정표: 시험일\nD-7 정리');
  assert.deepEqual(p.milestones.map(m => [m.name, m.found]), [['시험일', undefined]]);
});

test('R3: the head repeat goes on every 주차 step; bare 요일 read, 요일 inside words not', () => {
  const p = on('8주 러닝\n주 3회 (화·목·토), 일요일은 쉬기\n\n1주차: 걷기\n2주차: 달리기');
  assert.deepEqual(p.headRepeat, { type: 'weekly', days: [2, 4, 6] });
  assert.ok(p.steps.every(s => s.headRepeat && s.when.kind === 'repeat' && s.when.end && 'point' in s.when.end));
  const w = (t: string) => readWhen(t, ctxV2);
  let r = w('월수금 필라테스');
  assert.deepEqual(r.when.kind === 'repeat' && r.when.rule, { type: 'weekly', days: [1, 3, 5] });
  r = w('금요일 치팅데이');
  assert.ok(r.when.kind === 'repeat' && r.askRepeat && r.title === '치팅데이');
  r = w('월~금 출근 스트레칭');
  assert.deepEqual(r.when.kind === 'repeat' && r.when.rule, { type: 'weekly', days: [1, 2, 3, 4, 5] });
  r = w('일주일에 3번 산책');
  assert.deepEqual(r.when.kind === 'repeat' && r.when.rule, { type: 'perWeek', count: 3 });
  for (const t of ['수금하기', '월화드라마 보기', '화목한 가족 사진', '수목원 가기', '금요일 치과 예약', '월급 들어오면 적금'])
    assert.notEqual(w(t).when.kind, 'repeat', t);
});

test('R4·R5: heading = step with its list as subtasks; 재료 = one step; numbered under a heading keep it as phase', () => {
  const p = on('우리 집 김치찌개\n\n재료 (2인분)\n- 신김치 1/4포기\n- 두부 반 모\n\n만드는 법\n1. 볶는다.\n2. 끓인다.');
  assert.equal(p.title, '우리 집 김치찌개');
  assert.deepEqual(p.steps.map(s => [s.title, s.subtasks ?? null, s.phase]), [
    ['재료 (2인분)', ['신김치 1/4포기', '두부 반 모'], null], ['볶는다.', null, '만드는 법'], ['끓인다.', null, '만드는 법'],
  ]);
  assert.equal(p.steps[0].when.kind, 'none'); // 1/4포기 is not January 4
  const q = on('장보기\n\n재료: 김치 1/4포기, 돼지고기 200g, 두부 반 모');
  assert.deepEqual(q.steps.map(s => [s.title, s.subtasks]), [['재료', ['김치 1/4포기', '돼지고기 200g', '두부 반 모']]]);
  // the subtasks reach the Flow draft as small checks
  const { draft } = planToFlowDraftV14(p, { title: p.title! });
  assert.deepEqual(draft!.steps[0].subchecks.map(c => c.title), ['신김치 1/4포기', '두부 반 모']);
  // the preview carries them and places 'N주차 X요일' on that 요일
  const w = on('주차 계획\n\n2주차 수요일 문법');
  const pv = buildPreview(w, { today: '2026-12-14', milestoneDates: { [w.milestones[0].key]: '2026-12-16' } });
  assert.equal(pv.steps[0].date, '2026-12-23'); // 12/16 (Wed) + 7 = 12/23, a Wednesday
  const pv2 = buildPreview(w, { today: '2026-12-14', milestoneDates: { [w.milestones[0].key]: '2026-12-17' } });
  assert.equal(pv2.steps[0].date, '2026-12-30'); // 12/17 (Thu) + 7 = 12/24 → next Wednesday 12/30
  assert.deepEqual(buildPreview(p, { today: '2026-12-14', milestoneDates: {} }).steps[0].subtasks, ['신김치 1/4포기', '두부 반 모']);
});

test('R7: one time length per line becomes minutes; distances, offsets, clock times and sentences do not', () => {
  for (const [t, m] of [['30분 걷기', 30], ['1시간 반 공부', 90], ['약 20분 스트레칭', 20], ['1~2시간 독서', 120], ['1시간 30분 수영', 90]] as const)
    assert.equal(readMinutes(t), m, t);
  for (const t of ['도보 10분 거리 마트', '10분 일찍 출발', '30분마다 물 마시기', '오후 3시 30분 회의', '30분 걷기 후 10분 스트레칭', '30분 동안 걷는다.'])
    assert.equal(readMinutes(t), null, t);
  const p = on('운동\n\n- 30분 걷기\n- 1시간 30분 수영\n- 1시간 요가\n- 스쿼트');
  assert.deepEqual(p.steps.map(s => s.minutes ?? null), [30, 90, 60, null]);
  assert.ok(readPlanText('운동\n\n- 30분 걷기').steps.every(s => s.minutes === undefined));
  // no column for it in the Flow: the length is the description's first line
  const { draft } = planToFlowDraftV14(p, { title: '운동' });
  assert.deepEqual(draft!.steps.map(s => s.description), ['약 30분', '약 1시간 30분', '약 1시간', '']);
  assert.deepEqual(buildPreview(p, { today: '2026-12-14', milestoneDates: {} }).steps.map(s => s.minutes ?? null), [30, 90, 60, null]);
});

test('R6: a pasted table is read by its columns; a header is not a task; indents and 2-row tabs are not tables', () => {
  let p = on('주차\t요일\t할 일\t시간\t완료\n1주차\t월\t영단어\t30분\tYes\n1주차\t수\t문법\t40분\tNo\n2주차\t월\t영단어\t30분\tNo');
  assert.deepEqual(p.steps.map(s => [s.title, s.when.kind === 'relative' && [s.when.ref.gap.days, s.when.ref.weekday], s.minutes, s.done]),
    [['영단어', [0, 1], 30, true], ['문법', [0, 3], 40, false], ['영단어', [7, 1], 30, false]]);
  assert.equal(p.lines[0].why, 'table-header');
  // merged cells: a blank date cell takes the row above's; a column with no role goes before the title
  p = on('주차\t과목\t내용\n1주차\t국어\t비문학\n\t수학\t수열\n2주차\t영어\t빈칸');
  assert.deepEqual(p.steps.map(s => [s.title, s.when.kind === 'relative' && s.when.ref.gap.days]), [['국어 비문학', 0], ['수학 수열', 0], ['영어 빈칸', 7]]);
  // Markdown: the separator row is dropped, a number-only column left out
  p = on('| 단계 | 언제 | 할 일 |\n|---|---|---|\n| 1 | 시험 8주 전 | 교재 |\n| 2 | 시험 1주 전 | 오답 |\n| 3 | 시험 전날 | 신분증 |');
  assert.deepEqual(p.steps.map(s => s.title), ['교재', '오답', '신분증']);
  assert.deepEqual([p.lines[0].why, p.lines[1].why], ['table-header', 'table-separator']);
  // not tables: lines indented with tabs, two tab rows, rows of different widths
  for (const t of ['운동\n\t- 스쿼트\n\t- 런지\n\t- 플랭크', '12/21\t대청소\n12/24\t장보기', 'a\tb\nc\td\te\nf\tg'])
    assert.equal(readTables(t.split('\n')).rows.size, 0, t);
  // off: the same table reads as before (one step per line, tabs and all)
  assert.deepEqual(readPlanText('12/21\t대청소\t\n12/24\t장보기\t마트\n12/31\t모임\t').steps.map(s => s.memo), [[], [], []]);
});

test('R8: a video chapter is a step with its clock as a memo; greetings out; a routine keeps its times', () => {
  let p = on('캠핑 장비\n\n00:00 인트로\n00:45 텐트 고르기\n1:02:30 랜턴\n18:05 마무리 & 구독');
  assert.deepEqual(p.steps.map(s => [s.title, s.memo, s.time]), [['텐트 고르기', ['영상 00:45'], null], ['랜턴', ['영상 1:02:30'], null]]);
  assert.deepEqual(p.lines.filter(l => l?.kind === 'dropped').map(l => [l.lineNo, l.why]), [[3, 'timestamp'], [6, 'timestamp']]);
  // a first clock with hour 0 (no 00:00 line) or the word 목차 makes a chapter list too
  assert.deepEqual(on('브이로그\n\n00:15 오프닝\n02:10 장보기\n05:40 요리').steps.map(s => s.title), ['장보기', '요리']);
  assert.deepEqual(on('강의 목차\n\n03:20 개념\n07:10 문제 풀이').steps.map(s => s.memo), [['영상 03:20'], ['영상 07:10']]);
  // a day's routine is not a chapter list: its clocks are times
  p = on('아침 루틴\n\n05:30 기상\n06:00 독서\n07:00 출근 준비');
  assert.deepEqual(p.steps.map(s => [s.title, s.time?.hhmm, s.memo]), [['기상', '05:30', []], ['독서', '06:00', []], ['출근 준비', '07:00', []]]);
  // only greetings left: '단계로 나눌 곳을 못 찾았어요'
  p = on('영상\n\n00:00 인트로\n00:30 인사\n10:00 마무리 및 구독');
  assert.deepEqual([p.steps.length, p.noSplit], [0, { why: 'chapters' }]);
  // off: chapter lines are dropped as before
  assert.deepEqual(readPlanText('00:00 인트로\n00:45 텐트 고르기\n03:10 타프').steps.length, 0);
});

test('R10·R11: day-of-paste words become dates only when the paste day is given; 자모 and blog sign-offs leave', () => {
  const today = (t: string) => readPlanText(t, { milestones: [] }, { rulesV2: true, today: '2026-12-14' }); // a Monday
  const p = today('메모\n\n담주 화욜 치과 예약 전화\n내일 은행\n내일모레 택배\n이번 주말 대청소\n오는 월요일 미용실\n다다음 주 금요일 발표\n오늘의 할 일 정리');
  assert.deepEqual(p.steps.map(s => [s.title, s.when.kind === 'fixed' && `${s.when.day.year}-${s.when.day.month}-${s.when.day.day}`, s.fromToday ?? null]), [
    ['치과 예약 전화', '2026-12-22', '다음 주 화요일'], ['은행', '2026-12-15', '내일'], ['택배', '2026-12-16', '내일모레'],
    ['대청소', '2026-12-19', '이번 주말'], ['미용실', '2026-12-21', '오는 월요일'], ['발표', '2027-1-1', '다다음 주 금요일'], ['오늘의 할 일 정리', false, null],
  ]);
  // no paste day: not read (1분 만들기 may leave it out); a line with its own date keeps it
  assert.equal(on('메모\n\n내일 은행').steps[0].when.kind, 'none');
  assert.ok(today('메모\n\n내일 12/28 마감 서류').steps[0].fromToday === undefined);
  // R10
  const q = today('메모\n\nㅋㅋ 어제 그거\n선물 ㅠ 뭐하지\n보험 갱신 12/28까지!!\n완주!\n공감 ♥ 눌러 주시면 힘이 돼요\n이웃 추가 환영');
  assert.deepEqual(q.steps.map(s => s.title), ['어제 그거', '선물 뭐하지', '보험 갱신', '완주!']);
  assert.deepEqual(q.lines.filter(l => l?.kind === 'dropped').map(l => l.why), ['promo', 'promo']);
  // a title line with 'no ad' words stays the title
  assert.equal(today('캠핑 장비 (협찬 없음)\n\n- 텐트\n- 의자').title, '캠핑 장비 (협찬 없음)');
});

test('R9: prose and one long line are "단계로 나눌 곳을 못 찾았어요"; short clear lines and lists are not', () => {
  const prose = '제주 한 달 살기를 준비하면서 가장 먼저 한 일은 숙소를 정하는 것이었어요. 저는 출발 두 달 전에 계약을 마쳤습니다.\n\n짐은 생각보다 적게 챙겨도 됐어요. 다만 상비약과 아이 학교 서류는 꼭 미리 챙기세요.';
  assert.deepEqual(on(prose).noSplit, { why: 'prose' });
  const long = '내일 아침에 일찍 일어나서 운동 가고 오후에는 은행 들렀다가 저녁에 동생 생일 케이크 찾아와야 함 그리고 주말까지 보고서 초안도 써야 하고 다음 주 월요일에 팀장님께 보내기 그리고 그다음 날에는 병원 예약 확인도 하고 약국 들러서 비타민 사 오기';
  assert.ok(long.length >= 120);
  assert.deepEqual(on(long).noSplit, { why: 'one-line' });
  assert.deepEqual(on('주말에 집 정리하면서 오래된 옷이랑 책을 어떻게 할지 천천히 생각해 보기').noSplit, { why: 'one-vague-step' });
  for (const t of ['내일 오후 3시 치과', '이사 준비 정말 힘들었는데 이번엔 이렇게 정리해 봤어요 다들 참고하세요\n\n- D-30 견적\n- D-7 짐 싸기\n- D-1 청소',
    '주차\t할 일\n1주차\t스쿼트\n2주차\t런지', '이정표: 시험일\n시험이 다가와서 마음이 급한데 무엇부터 해야 할지 모르겠어요 정말로'])
    assert.equal(on(t).noSplit, undefined, t);
  assert.equal(readPlanText(prose).noSplit, undefined); // off: no verdict
  // the request is copied word for word, with the pasted text after '---'
  const req = noSplitRequestText(long);
  assert.ok(req.startsWith('아래 글을 할 일 계획으로 바꿔 주세요. 지켜 주세요.\n1. 첫 줄은 "● 계획 이름"으로 씁니다.'));
  assert.ok(req.endsWith(`7. 바뀐 계획만 보내 주세요. 설명이나 코드 블록은 빼 주세요.\n---\n${long}`));
  assert.equal(NO_SPLIT_REQUEST.split('\n').length, 9);
});

test('Gemini 12/12 cross-review: calendar weeks, look-backs, 빼고 매일, table clocks/totals/cancels, Excel h:mm:00, past and money words', () => {
  const T = (t: string, today = '2026-12-14') => readPlanText(t, { milestones: [] }, { rulesV2: true, today });
  const when = (s: ReturnType<typeof on>['steps'][number]) => s.when.kind === 'relative' ? `+${s.when.ref.gap.days}` : s.when.kind === 'fixed'
    ? `${s.when.day.month}/${s.when.day.day}` : s.when.kind === 'repeat' ? JSON.stringify(s.when.rule) : s.when.kind;
  // R1: '12월 2주차', '다음 달 첫째 주' are calendar weeks, not 시작 날 + N주
  let p = on('회사\n\n12월 2주차 주간 회의\n3주차 발표');
  assert.deepEqual(p.steps.map(s => [s.title, when(s)]), [['12월 2주차 주간 회의', 'none'], ['발표', '+14']]);
  // R2: a look back is not a plan
  p = on('시험\n\n시험 2주 전에 풀었던 기출 다시 보기\n시험 1주 전 모의고사');
  assert.deepEqual(p.steps.map(s => [s.title, when(s)]), [['시험 2주 전에 풀었던 기출 다시 보기', 'none'], ['모의고사', '+-7']]);
  // R3: '일요일 빼고 매일', '주말 빼고 매일'; a bare '평일' is asked
  assert.deepEqual(on('운동\n일요일 빼고 매일 20분\n\n1주차 걷기').headRepeat, { type: 'weekly', days: [1, 2, 3, 4, 5, 6] });
  p = on('루틴\n\n주말 빼고 매일 영어\n평일 스트레칭\n평일 병원 예약');
  assert.deepEqual(p.steps.map(s => [s.title, when(s), !!s.askRepeat]), [
    ['영어', '{"type":"weekly","days":[1,2,3,4,5]}', false], ['스트레칭', '{"type":"weekly","days":[1,2,3,4,5]}', true], ['평일 병원 예약', 'none', false]]);
  // R6: a clock column is the time; total and cancelled rows stay out; 금액·수량 are memos; no header = the first text column
  p = on('시간\t일정\n09:00\t기상\n10:00\t출발\n12:00\t점심');
  assert.deepEqual(p.steps.map(s => [s.title, s.time?.hhmm]), [['기상', '09:00'], ['출발', '10:00'], ['점심', '12:00']]);
  p = on('날짜\t항목\t금액\n12/20\t항공권\t50만\n12/21\t숙소\t30만\n\t합계\t80만');
  assert.deepEqual(p.steps.map(s => [s.title, when(s), s.memo]), [['항공권', '12/20', ['50만']], ['숙소', '12/21', ['30만']]]);
  assert.equal(p.lines[3].why, 'table-skip');
  assert.deepEqual(on('상태\t할 일\n취소\t호텔 A\n보류\t투어\n완료\t항공권').steps.map(s => [s.title, s.done]), [['투어', false], ['항공권', true]]);
  assert.deepEqual(on('항목\t수량\t비고\n두부\t1/2\t부침용\n대파\t1\t국물용\n양파\t2\t볶음용').steps.map(s => [s.title, when(s)]),
    [['두부', 'none'], ['대파', 'none'], ['양파', 'none']]);
  assert.deepEqual(on('여권\t필수\t유효기간 6개월 이상 확인\n지갑\t필수\t현금 조금\n충전기\t선택\t멀티탭 포함').steps.map(s => s.title), ['여권', '지갑', '충전기']);
  // a 2-column table's merged date cell (a line with only a leading tab) is still a row
  assert.deepEqual(on('날짜\t할 일\n12/24\t장보기\n\t청소\n12/25\t파티').steps.map(s => [s.title, when(s)]), [['장보기', '12/24'], ['청소', '12/24'], ['파티', '12/25']]);
  // R8: a wedding 타임라인 is times of day; Excel's 01:00:00 rows too; a video's h:mm:ss stays chapters
  assert.deepEqual(on('결혼식 타임라인\n\n09:00 메이크업\n11:00 입장\n13:00 식사').steps.map(s => [s.title, s.time?.hhmm, s.memo]),
    [['메이크업', '09:00', []], ['입장', '11:00', []], ['식사', '13:00', []]]);
  assert.deepEqual(on('배치\n\n01:00:00 새벽 배치\n02:00:00 점검\n03:00:00 복구').steps.map(s => [s.title, s.time?.hhmm]), [['새벽 배치', '01:00'], ['점검', '02:00'], ['복구', '03:00']]);
  assert.deepEqual(on('강의\n\n0:00:00 인트로\n0:12:30 개념\n1:02:15 문제').steps.map(s => s.memo), [['영상 0:12:30'], ['영상 1:02:15']]);
  // R11: '낼 공과금' is not tomorrow; '이번 주말' on a Sunday is today; a day gone is no date and no repeat; a dated heading wins
  p = T('메모\n\n낼 공과금 확인\n낼 은행 가기\n이번 주말 청소', '2026-12-13');
  assert.deepEqual(p.steps.map(s => [s.title, when(s)]), [['낼 공과금 확인', 'none'], ['은행 가기', '12/14'], ['청소', '12/13']]);
  p = T('메모\n\n이번 주 화요일 회의 정리\n이번 주 금요일 마감', '2026-12-17');
  assert.deepEqual(p.steps.map(s => [s.title, when(s), !!s.askRepeat]), [['이번 주 화요일 회의 정리', 'none', false], ['마감', '12/18', false]]);
  p = T('준비\n\n12월 20일 (일)\n1. 내일 챙길 짐 싸기\n2. 여권');
  assert.deepEqual(p.steps.map(s => [s.title, when(s), s.fromToday ?? null]), [['내일 챙길 짐 싸기', '12/20', null], ['여권', '12/20', null]]);
});

test('Fable 12/12 review: traps that must keep no date, O/X tables, 돌잔치 heads, today dates left out of a Flow', () => {
  const T = (t: string, today: string | null = '2026-12-14') => readPlanText(t, { milestones: [] }, { rulesV2: true, ...(today ? { today } : {}) });
  const dated = (s: ReturnType<typeof on>['steps'][number]) => s.when.kind !== 'none' && s.when.kind !== 'unreadable' || !!s.due;
  // P1: none of these lines is a date, and each keeps its words
  for (const t of ['2주 차량 정기 점검 맡기기', '배송 3일 차이 나는지 비교', '연봉 6개월 차이 계산해 보기', '감기 2주째 안 나음 약 바꾸기',
    '야근 3일째 영양제 사기', '2주 전에 빌린 책 반납', '축의금 낼 사람 명단 정리', '관리비 낼 돈 따로 빼 두기', '다음 주 일 많으니 미리 장보기',
    '이번 주 일 끝나면 회식 장소 예약', '다음 주 금 시세 확인', '차주 월 납입금 확인', '월~금 9시-18시 여는 주민센터에서 등본 떼기',
    'A/S 센터 화/목 휴무인지 확인', '내일 배움 카드 신청', '버전 3.1 릴리스 노트', '수학 1.2 단원 복습', '2/3 이상 찬성해야 통과', '영화 평점 7/10 준 거 리뷰 쓰기']) {
    const p = T(t);
    assert.equal(p.steps.length, 1, t);
    assert.ok(!dated(p.steps[0]), t);
    assert.equal(p.steps[0].title, t);
    assert.deepEqual(p.milestones, [], t);
  }
  // with no paste day, '다음 주 화요일' is not every Tuesday; bare 요일 are always asked
  assert.equal(T('정수기\n\n다음 주 화요일 정수기 필터 교체', null).steps[0].when.kind !== 'repeat', true);
  const trip = T('화수목 출장 짐 싸기').steps[0];
  assert.equal(trip.when.kind, 'repeat');
  assert.equal(trip.askRepeat, true);
  // a routine: '21:30 내일 도시락' under a 매일 title is every night, not tomorrow
  const night = T('저녁 루틴 (매일)\n\n21:30 내일 도시락 싸 두기\n23:00 취침').steps[0];
  assert.deepEqual([night.when.kind, night.fromToday ?? null, night.time?.hhmm], ['repeat', null, '21:30']);
  // a still-valid today word and real numbers stay
  assert.deepEqual(T('메모\n\n낼 은행 가기\n시험 4주 전: SQL 문제집 v1.2 풀기\n11/11 세일 장바구니 담기').steps.map(s => s.title),
    ['은행 가기', 'SQL 문제집 v1.2 풀기', '세일 장바구니 담기']);
  assert.equal(T('설탕 1.5큰술 넣기').steps[0].title, '설탕 1.5큰술 넣기');
  // P1-7: X in an O/X table is 'not done'
  assert.deepEqual(T('할 일\t담당\t완료\n강의실 예약\t민지\tX\nOT 자료\t준호\tO\n공지\t민지\tX').steps.map(s => s.done), [false, true, false]);
  // P2-9: a row with its own 주차 does not take the row above's 요일
  assert.deepEqual(T('주차\t요일\t할 일\n1주차\t화\t기초 회화\n2주차\t\t복습 주간\n3주차\t목\t발표').steps.map(s => s.title), ['기초 회화', '복습 주간', '발표']);
  // P2-10: '## 돌잔치 한 달 전' over numbered lines gives them its date (from the party, not 돌 = 12개월)
  const party = T('# 돌잔치 준비\n\n## 돌잔치 3개월 전\n1. 장소 답사\n2. 스냅 예약\n## 돌잔치 한 달 전\n1. 초대장 보내기');
  assert.deepEqual(party.steps.map(s => s.when.kind === 'relative' ? [s.when.ref.gap.months, s.when.ref.gap.days] : null), [[-3, 0], [-3, 0], [-1, 0]]);
  // P2-11: '준비물 소개' in a chapter list is a chapter, not a heading over the rest; '타임라인' is not a step
  const vlog = T('셀프 도배\n\n타임라인\n0:00 오프닝\n0:42 준비물 소개\n2:15 벽지 뜯기\n5:03 풀 바르기\n14:02 엔딩');
  assert.deepEqual(vlog.steps.map(s => [s.title, s.memo]), [['준비물 소개', ['영상 0:42']], ['벽지 뜯기', ['영상 2:15']], ['풀 바르기', ['영상 5:03']]]);
  // P2-12: a dated two-line memo is split, not prose
  assert.equal(T('운동화는 인터넷보다 싼 매장에서 사고 양말도 세 켤레 같이 사 오기\n12/20 엄마 생신 선물로 드릴 목도리 고르고 포장까지 맡겨서 받아 오기').noSplit, undefined);
  // P2-13: greeting chapters are read word by word (this took seconds as one regex)
  const t0 = Date.now();
  T(`00:00 인트로\n00:30 ${'시작 '.repeat(40)}x\n01:00 본론`);
  assert.ok(Date.now() - t0 < 500);
  // P1-6: a date from '다음 주 화요일' is left out of a Flow (its words stay); a folder memo paste may keep it
  const p = T('치과\n\n다음 주 화요일 치과 예약');
  assert.equal(p.steps[0].fromToday, '다음 주 화요일');
  const out = planToFlowDraftV14(p, { title: 't' });
  assert.deepEqual([out.draft!.steps[0].when.unit, out.draft!.steps[0].title, out.issues.map(i => i.why)], ['none', '다음 주 화요일 치과 예약', ['from-today']]);
  assert.equal(planToFlowDraftV14(p, { title: 't', keepTodayDates: true }).draft!.steps[0].when.unit, 'fixed');
});

test('마지막 주 = the plan length or the largest 주차; 격주 = every 2 weeks; a dated heading passes its date to its numbered list', () => {
  let p = on('4주 계획\n\n1주차 a\n2주차 b\n3주차 c\n마지막 주 d');
  assert.deepEqual(p.steps.map(s => s.when.kind === 'relative' && s.when.ref.gap.days), [0, 7, 14, 21]);
  p = on('운동\n\n1주차 a\n2주차 b\n마지막 주 c');
  assert.equal(p.steps[2].when.kind === 'relative' && p.steps[2].when.ref.gap.days, 7);
  assert.equal(readWhen('이번 달 마지막 주 정리', { ...ctxV2, v2: { startKey: 's', weeks: true, lastWeek: 4 } }).when.kind, 'unreadable');
  let r = readWhen('격주 토요일 대청소', ctxV2);
  assert.deepEqual(r.when.kind === 'repeat' && r.when.rule, { type: 'weekly', days: [6], every: 2 });
  assert.deepEqual(r.when.kind === 'repeat' && toTuRepeatRule(r.when.rule, '2026-12-19'), { ok: true, rule: { freq: 'weekly', interval: 2, weekdays: [6] }, goal: null, notes: [] });
  r = readWhen('격주로 장보기', ctxV2);
  assert.deepEqual(r.when.kind === 'repeat' && r.when.rule, { type: 'interval', months: 0, days: 14, from: 'plan' });
  const offW = readWhen('격주 토요일 대청소', { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null }).when;
  assert.ok(!(offW.kind === 'repeat' && 'every' in offW.rule)); // off: no 격주
  p = on('시험 준비\n\n12월 20일 (일)\n1. 기출 풀기\n2. 오답 정리\n\n12월 22일\n1. 실전');
  assert.deepEqual(p.steps.map(s => [s.title, s.when.kind === 'fixed' && s.when.day.day, s.phase]),
    [['기출 풀기', 20, '12월 20일'], ['오답 정리', 20, '12월 20일'], ['실전', 22, '12월 22일']]);
});

test('holdout 2 (F 12/12): no date unless sure — bare 요일 and N/M only in a date\'s place, a named 돌, table dates, word edges', () => {
  const T = (t: string) => readPlanText(t, { milestones: [] }, { rulesV2: true, today: '2026-12-14' });
  const w = (s: ReadStep) => s.when.kind === 'fixed' ? `${s.when.day.year ?? ''}/${s.when.day.month}/${s.when.day.day}`
    : s.when.kind === 'repeat' ? 'repeat' : s.when.kind === 'relative' ? `${s.when.ref.gap.months}m${s.when.ref.gap.days}d` : s.when.kind;
  // 1. a 요일 without '매주' is a day only at the head of a line
  const days = T('메모\n\n송년회 사회는 금요일 같은 사람 지훈에게 부탁\n불타는 금요일 영화 보기\n금요일 치팅데이\n오후 7시 월수금 수영');
  assert.deepEqual(days.steps.map(s => [s.title, w(s)]), [
    ['송년회 사회는 금요일 같은 사람 지훈에게 부탁', 'none'], ['불타는 금요일 영화 보기', 'none'], ['치팅데이', 'repeat'], ['수영', 'repeat']]);
  // 2. N/M is a day at the head or end of a line, with its 요일, or in a span; in the middle it is an amount
  const parts = T('메모\n\n점심은 밥 2/3 공기만\n케이크 1/4 남기기\n숙제 2/3쯤 끝내기\n관리비 10/12월분 영수증 모으기\n12/3 장보기\n케이크 찾아오기 12/18\n상담 12/9(수) 오후\n신청 11/20 ~ 12/19');
  assert.deepEqual(parts.steps.map(w), ['none', 'none', 'none', 'none', '/12/3', '/12/18', '/12/9', '/11/20']);
  assert.equal(parts.steps[0].title, '점심은 밥 2/3 공기만');
  // 3. '돌' named as the text's 기준 날 adds no '생후 12개월'; an aside in brackets makes no 기준 날
  const party = T('돌잔치 준비 기록\n\n돌 3개월 전: 홀 예약 (연말은 5개월 전에 차기도 함)\n돌 6주 전: 돌상 업체 비교\n돌 열흘 전: 영상 편집\n돌 전날: 한복 다림질');
  assert.deepEqual([party.milestones.map(m => m.name), party.steps.map(w)], [['돌'], ['-3m0d', '0m-42d', '0m-10d', '0m-1d']]);
  const born = T('이정표: 출생일\n돌 1주 전 돌잔치 예약');
  assert.equal(w(born.steps[0]), '12m-7d'); // with the birth day named, the old grammar stays
  // 4. a table date column is never read with less date than off: '2027.01.04', '2027-01-04'
  const sheet = T('2027.01.04\t시무식 준비\t강당\n2027-01-11\t계획서 제출\t팀당 1/4쪽\n2027.01.15\t온보딩\t');
  assert.deepEqual(sheet.steps.map(s => [s.title, w(s)]), [['시무식 준비', '2027/1/4'], ['계획서 제출', '2027/1/11'], ['온보딩', '2027/1/15']]);
  // 5. fixes and lengths only at word edges: '상담 주간' stays, '3분할' is no length, '[1~2주차]' leaves no '[ ]'
  assert.equal(T('학기 일정\n\n학생 상담 주간 3월 16일 ~ 3월 20일').steps[0].title, '학생 상담 주간');
  const gym = T('헬린이 3분할 6주 루틴\n주 3회, 하루 1시간이면 끝\n\n[1~2주차] 자세 익히기\n[3~4주차] 무게 늘리기');
  assert.deepEqual(gym.steps.map(s => [s.title, s.minutes]), [['자세 익히기', 60], ['무게 늘리기', 60]]);
  // a 주차 plan's head repeat stays on its 주차 lines: a closing line with no date gets none
  const course = T('수학 특강 2주\n매주 화·목 오후 2시\n\n1주차: 수열\n2주차: 극한\n\n수강료 문의는 원장실 내선 204번');
  assert.deepEqual(course.steps.map(s => s.when.kind), ['repeat', 'repeat', 'none']);
  // off reads all of these as before
  assert.deepEqual(readPlanText('점심은 밥 2/3 공기만').steps[0].when.kind, 'fixed');
});

test('Gemini 12/12 (rules v2): counts and shares are no day, a mid-line day comes back only when no share can be written so', () => {
  const T = (t: string) => readPlanText(t, { milestones: [] }, { rulesV2: true, today: '2026-12-14' });
  const w = (s: ReadStep) => s.when.kind === 'fixed' ? `${s.when.day.month}/${s.when.day.day}` : s.when.kind;
  // a count word glued on ('2/3차'), and a small share at the line's end ('1/2', '3/5'), are amounts; '12/18' at the end stays a day
  const counts = T('메모\n\n2/3차 접종\n책 읽기 1/2\n진도 3/5\n양배추 1/2 사기\n과제 1/4 제출\n케이크 찾아오기 12/18');
  assert.deepEqual(counts.steps.map(w), ['none', 'none', 'none', 'none', 'none', '12/18']);
  // mid-line: a first number above the second, or a clock or '에' right after, makes a day
  const mid = T('메모\n\n보고서 초안 12/3 팀장님께\n엄마 생신 12/20 오후 6시 저녁\n엄마 생신 12/20에 선물 주기\n엄마 생신 12/20 선물 사기');
  assert.deepEqual(mid.steps.map(w), ['12/3', '12/20', '12/20', 'none']);
  assert.deepEqual([mid.steps[0].title, mid.steps[3].title], ['보고서 초안 팀장님께', '엄마 생신 12/20 선물 사기']);
  // a bare 돌·백일 with no time tail or party word is no 기준 날
  const words = T('메모\n\n정원 돌 치우기\n백일장 참가 신청');
  assert.deepEqual([words.milestones, words.steps.map(s => [s.when.kind, s.checks])], [[], [['none', []], ['none', []]]]);
  assert.ok(T('메모\n\n백일 사진 예약\n돌 전날 한복').steps.every(s => s.when.kind === 'relative' || (s.when.kind === 'none' && s.when.noBase)));
  // a length word glued to another word is no length
  assert.deepEqual(['2분간담회 준비', '30분간의 휴식', '20분정도면 끝'].map(readMinutes), [null, 30, 20]);
  // off reads them as before
  assert.equal(readPlanText('진도 3/5').steps[0].when.kind, 'fixed');
});

test('12/12: a paste past 2,000 lines reads its first lines and says so; cooking with a word between; a folder paste keeps 내일', () => {
  // line cap: on, and at the paste entries (off readPlanText reads it whole, as before)
  const many = (n: number, nl = '\n') => Array.from({ length: n }, (_, i) => `할 일 ${i + 1}`).join(nl);
  assert.deepEqual(capPastedText(many(2000)).cut, null);
  assert.deepEqual(capPastedText(many(2001)).cut, { read: 2000, total: 2001 });
  const crlf = capPastedText(many(2500, '\r\n'));
  assert.deepEqual([crlf.text.split('\n').length, crlf.text.endsWith('할 일 2000'), crlf.cut], [2000, true, { read: 2000, total: 2500 }]);
  assert.equal(cutNotice({ read: 2000, total: 2500 }), '글이 길어 앞 2,000줄만 읽었어요.');
  const big = readPlanText(many(2500), { milestones: [] }, { rulesV2: true });
  assert.deepEqual([big.cut, big.lines.length], [{ read: 2000, total: 2500 }, 2000]);
  assert.equal(readPlanText(many(2500)).cut, undefined);
  assert.equal(readPlanText(many(2500)).lines.length, 2500);
  const t0 = Date.now();
  readPlanText(many(150000), { milestones: [] }, { rulesV2: true });
  assert.ok(Date.now() - t0 < 10000);
  // 400 steps with five memo lines each: the first 2,000 lines hold 333 of them (a Flow takes 500)
  const v14 = `● 이사\n묶음: 짐\n${Array.from({ length: 480 }, (_, i) => `짐 ${i + 1}\n> 가\n> 나\n> 다\n> 라`).join('\n')}`;
  const read = pastedV14Read(v14);
  assert.deepEqual([read.cut, read.draft!.steps.length], [{ read: 2000, total: 2402 }, 400]);
  assert.deepEqual(pastedV14Read('● 이사\n묶음: 짐\n짐 싸기').cut, null);
  assert.equal(pastedV14Read('그냥 메모\n'.repeat(3000)).cut, null); // not plan text: no note, the text keeps its path
  assert.equal(readIncoming({ text: Array.from({ length: 2100 }, (_, i) => `- 할 일 ${i}`).join('\n'), from: 'paste' }, '2026-12-14').plan!.cut?.read, 2000);
  // h05: '3분 더 볶기' is cooking, not a 3-minute step
  assert.deepEqual(['3분 더 볶기', '10분 정도 끓이기', '5분간 뜸 들이기', '1분 더 익히기', '30분 더 달리기', '30분 걷기'].map(readMinutes), [null, null, null, null, 30, 30]);
  // keepTodayDates at the paste entries: a paste into one's own folder keeps '내일'; off reads as before
  const tomorrow = '● 장보기\n묶음: 마트\n내일 우유 사기';
  assert.deepEqual(pastedV14Draft(tomorrow, { rulesV2: true, today: '2026-12-14' })!.steps[0].when, { unit: 'fixed', offset: 0, date: '2026-12-15' });
  assert.deepEqual(pastedV14Draft(tomorrow, {}), pastedV14Draft(tomorrow));
  const folder = { id: null, name: '장보기' };
  const memo = fromPastedText('우유 사기\n내일 세탁소', { today: '2026-12-14', folder, rulesV2: true });
  assert.equal(memo.lines.find(l => l.title === '세탁소')?.date, '2026-12-15');
  assert.deepEqual(fromPastedText('우유 사기\n내일 세탁소', { today: '2026-12-14', folder, rulesV2: false }), fromPastedText('우유 사기\n내일 세탁소', { today: '2026-12-14', folder }));
});
