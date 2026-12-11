// Paste rules v2 (PASTE-RULES v1 R1·R2·R3·R5 + the R4 shape they stand on, 12/11), behind readPlanText's `rulesV2`.
// Off must read exactly as next25 (5c8644c4) did; on is scored against the 27-text corpus (paste-corpus/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readPlanText } from './plan';
import { buildPreview } from './preview';
import { planToFlowDraftV14 } from './to-draft';
import { readWhen } from './when';
import { offFingerprints } from './paste-corpus/off-fingerprint';
import { readOff, readOn, scoreCorpus } from './paste-corpus/score';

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

test('corpus: off 1 text right, on 12 (+6 differing only by R7 minutes); dated steps 11 → 96 of 116', () => {
  const off = scoreCorpus(readOff), v2 = scoreCorpus(readOn);
  assert.deepEqual([off.allRight, off.datedRight, off.titleRight, off.stepTotal, off.datedTotal], [1, 11, 40, 140, 116]);
  assert.ok(v2.allRight >= 12, `all right ${v2.allRight}`);
  assert.ok(v2.allRight + v2.rightButMinutes >= 18, `all right but minutes ${v2.allRight + v2.rightButMinutes}`);
  assert.ok(v2.datedRight >= 96, `dated ${v2.datedRight}`);
  assert.ok(v2.titleRight >= 111, `titles ${v2.titleRight}`);
  // the Flow grammar regression text stays right with the rules on
  assert.ok(v2.items.find(i => i.id === '26-flow-grammar-regression')!.allRight);
  const right = v2.items.filter(i => i.allRight).map(i => i.id.slice(0, 2));
  for (const id of ['02', '05', '06', '11', '15', '18', '20', '22', '23', '26', '27']) assert.ok(right.includes(id), id);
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
