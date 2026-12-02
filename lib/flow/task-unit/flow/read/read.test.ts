// 묶음 v1.4 글 읽기 규칙 (BATCH-PLAN-v1.4 §10·§11·§12, TECH-DESIGN §2-1, §4 'sim에서 옮길 단위 시험').
// The simulator's selfChecks (stress/sim.mjs 1707) are ported first; rule '라' and near names follow §11, not the simulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTuDate, weekday } from '../../compute/dates';
import { cleanLine, normalizeDates } from './clean-line';
import { nearName } from './near-name';
import { readPlanText } from './plan';
import { applyGap, buildPreview, dropMilestone, milestoneDates, placeDay, readOneLine, splitPlan } from './preview';
import { READ_CHECK_WORDS, type ReadPlan, type ReadStep } from './types';

const TODAY = '2026-12-02'; // Wednesday, the simulator's day
const step = (plan: ReadPlan, lineNo: number): ReadStep => {
  const s = plan.steps.find(x => x.lineNo === lineNo);
  assert.ok(s, `no step on line ${lineNo}`);
  return s!;
};
const rel = (s: ReadStep) => {
  assert.equal(s.when.kind, 'relative', JSON.stringify(s.when));
  return (s.when as Extract<ReadStep['when'], { kind: 'relative' }>).ref;
};
const lines = (...l: string[]) => l.join('\n');

// ───────── sim selfChecks (19), with §11's one-year window for rule '라' ─────────
test('selfChecks: day and month arithmetic (keep the day, clamp to the month end; always from the milestone)', () => {
  assert.equal(weekday(TODAY), 3);
  assert.equal(applyGap('2027-03-31', { months: -1, days: 0 }), '2027-02-28');
  assert.equal(applyGap('2028-03-31', { months: -1, days: 0 }), '2028-02-29');
  assert.equal(applyGap('2027-01-31', { months: 1, days: 0 }), '2027-02-28');
  assert.equal(applyGap('2027-02-28', { months: 1, days: 0 }), '2027-03-28');
  assert.equal(applyGap('2028-02-29', { months: 12, days: 0 }), '2029-02-28');
  assert.equal(isTuDate('2028-02-29'), true);
  assert.equal(isTuDate('2027-02-29'), false);
  // naiveMonth fault (JS overflow 3/31 − 1 → 3/3) never happens
  assert.notEqual(applyGap('2027-03-31', { months: -1, days: 0 }), '2027-03-03');
  // TECH-DESIGN §4: '돌 2주 전' = 2028-02-29 + {12, −14}
  assert.equal(applyGap('2028-02-29', { months: 12, days: -14 }), '2029-02-14');
});

test("selfChecks: rule '라' — no milestone: first day on/after the import day; before/after the milestone within a year", () => {
  assert.equal(placeDay({ year: null, month: 2, day: 29, weekday: null }, 'none', null, TODAY), '2028-02-29');
  assert.equal(placeDay({ year: null, month: 12, day: 24, weekday: null }, 'before', '2027-01-20', TODAY), '2026-12-24');
  assert.equal(placeDay({ year: null, month: 12, day: 24, weekday: null }, 'after', '2027-01-20', TODAY), '2027-12-24');
  // §11: only within a year of the milestone — a year-less 2/29 before a 2026 milestone does not slide back to 2024
  assert.equal(placeDay({ year: null, month: 2, day: 29, weekday: null }, 'before', '2026-06-01', TODAY), null);
  assert.equal(placeDay({ year: null, month: 2, day: 29, weekday: null }, 'after', '2027-06-01', TODAY), '2028-02-29');
  assert.equal(placeDay({ year: 2027, month: 2, day: 29, weekday: null }, 'none', null, TODAY), null);
});

test("selfChecks: near names — spacing, final consonant, '일·날' tail only (§11; the simulator's syllable/first-word dropped)", () => {
  assert.equal(nearName('이사', '이삿날'), 'final');
  assert.equal(nearName('출산예정일', '출산 예정일'), 'space');
  assert.equal(nearName('시험', '시험일'), 'tail');
  assert.equal(nearName('시험날', '시험일'), 'tail');
  assert.equal(nearName('귀국', '출국일'), null);
  assert.equal(nearName('출산', '출산 예정일'), null);
  assert.equal(nearName('출산', '출생일'), null);
});

test("selfChecks: parser bug 1 — '·' inside a 묶음 name keeps the 묶음 milestone", () => {
  const p = readPlanText(lines('이정표: 출생일', '묶음: 서류·지원금 · 이정표 출생일', '2주 뒤 출생신고'));
  assert.equal(p.sections[0].name, '서류·지원금');
  assert.equal(p.sections[0].milestoneKey, 'm1');
  assert.equal(rel(step(p, 3)).via, 'section');
  // a last part that is a known milestone name also works without the word '이정표'
  const q = readPlanText(lines('이정표: 개학일', '묶음: 국어·문학 · 개학일', '1주 전 교과서'));
  assert.deepEqual([q.sections[0].name, q.sections[0].milestoneKey], ['국어·문학', 'm1']);
});

test("selfChecks: parser bug 2 — '~까지' is a repeat's end, '~부터' its start", () => {
  const p = readPlanText(lines('이정표: 시험일', '매일 단어 50개 (시험일 전날까지)', 'D-30부터 매주 토 모의고사'));
  const w = step(p, 2).when;
  assert.equal(w.kind, 'repeat');
  if (w.kind !== 'repeat') return;
  assert.equal(w.start, null);
  assert.ok(w.end && 'point' in w.end && w.end.point.kind === 'relative');
  if (w.end && 'point' in w.end && w.end.point.kind === 'relative') assert.deepEqual(w.end.point.ref.gap, { months: 0, days: -1 });
  assert.equal(step(p, 2).title, '단어 50개');
  const w3 = step(p, 3).when;
  assert.ok(w3.kind === 'repeat' && w3.start?.kind === 'relative' && w3.end === null);
});

test("selfChecks: e1 — 'D-7' with no milestone is no date + 'no-base'; '9시' is a time + 'ampm'", () => {
  const p = readPlanText(lines('D-7 장보기', '전날 9시 이후 금식'));
  assert.equal(p.steps[0].when.kind, 'none');
  assert.ok(p.steps[0].checks.includes('no-base'));
  assert.equal(p.steps[0].title, 'D-7 장보기'); // the unplaced phrase stays in the title
  assert.equal(p.steps[1].time?.hhmm, '09:00');
  assert.ok(p.steps[1].checks.includes('ampm'));
});

// ───────── P6 base search ─────────
test('P6: line name → 묶음 milestone → folder milestone → none; never today, never the line above', () => {
  const p = readPlanText(lines(
    '이정표: 출국일', '이정표: 귀국일 · 출국일 4일 뒤', '묶음: 돌아와서 · 이정표 귀국일',
    '귀국일 다음 날 사진 정리', '3일 뒤 빨래', '출국일 전날 짐 싸기',
  ));
  assert.deepEqual(p.milestones[1].chain, { parentKey: 'm1', gap: { months: 0, days: 4 } });
  assert.deepEqual([rel(step(p, 4)).milestoneKey, rel(step(p, 4)).via], ['m2', 'name']);
  assert.deepEqual([rel(step(p, 5)).milestoneKey, rel(step(p, 5)).via], ['m2', 'section']);
  assert.deepEqual([rel(step(p, 6)).milestoneKey, rel(step(p, 6)).via], ['m1', 'name']);
  const q = readPlanText(lines('이정표: 이사', '1주 전 짐 정리'));
  assert.deepEqual([rel(step(q, 2)).milestoneKey, rel(step(q, 2)).via], ['m1', 'folder']);
  const none = readPlanText(lines('12/20 계약', '2주 뒤 잔금'));
  assert.equal(step(none, 2).when.kind, 'none'); // not 12/20 + 2주
  assert.ok(step(none, 2).checks.includes('no-base'));
});

test("P6: a near name links with 'near-name'; '귀국' does not match '출국일'", () => {
  const p = readPlanText(lines('이정표: 이삿날', '이사 2주 전 짐 싸기'));
  const r = rel(step(p, 2));
  assert.deepEqual([r.via, r.gap], ['name-near', { months: 0, days: -14 }]);
  assert.ok(step(p, 2).checks.includes('near-name'));
  assert.equal(step(p, 2).title, '짐 싸기');
  const q = readPlanText(lines('이정표: 출국일', '귀국 다음 날 사진 정리'));
  assert.equal(rel(step(q, 2)).via, 'folder'); // P6 fallback, not a near name and no 'near-name'
  assert.ok(!step(q, 2).checks.includes('near-name'));
});

test('P6: 생후 N일 = +N, 백일 = +99, 돌 = +12개월; 출생 milestone first, then 출산', () => {
  const p = readPlanText(lines('이정표: 출산 예정일', '이정표: 출생일', '생후 14일 검진', '백일 사진', '돌 1주 전 돌잔치 예약', '생후 2개월 접종'));
  assert.deepEqual([rel(step(p, 3)).gap, rel(step(p, 3)).milestoneKey, rel(step(p, 3)).via], [{ months: 0, days: 14 }, 'm2', 'birth']);
  assert.deepEqual(rel(step(p, 4)).gap, { months: 0, days: 99 });
  assert.deepEqual(rel(step(p, 5)).gap, { months: 12, days: -7 });
  assert.deepEqual(rel(step(p, 6)).gap, { months: 2, days: 0 });
  const q = readPlanText(lines('이정표: 출산 예정일', '생후 2주 검진'));
  assert.deepEqual([rel(step(q, 2)).milestoneKey, rel(step(q, 2)).via], ['m1', 'birth-due']);
  const pv = buildPreview(p, { today: TODAY, milestoneDates: { m1: '2027-03-10', m2: '2027-03-08' } });
  assert.deepEqual(pv.steps.map(s => s.date), ['2027-03-22', '2027-06-15', '2028-03-01', '2027-05-08']);
});

// ───────── reading words ─────────
test("dates: first date word only (+ 'multiple-dates'); '12.24' is a date, '1. 한달 전' a list number", () => {
  const p = readPlanText(lines('이정표: 개학일', '12.24 장식', '1. 한달 전 계획', 'D-30 신청 (예정일 40일 전부터 가능)', '3/2 입학식 3/5 상담'));
  assert.deepEqual([step(p, 2).when.kind, (step(p, 2).when as { day: { month: number; day: number } }).day], ['fixed', { year: null, month: 12, day: 24, weekday: null }]);
  assert.deepEqual(rel(step(p, 3)).gap, { months: -1, days: 0 });
  assert.equal(step(p, 3).title, '계획');
  assert.deepEqual(rel(step(p, 4)).gap, { months: 0, days: -30 });
  assert.ok(step(p, 4).checks.includes('multiple-dates'));
  assert.deepEqual((step(p, 5).when as { day: { month: number; day: number } }).day.day, 2);
  assert.ok(step(p, 5).checks.includes('multiple-dates'));
  assert.equal(cleanLine('12. 31 마감').text, '12/31 마감');
  assert.equal(cleanLine('1. 12.24 장식').text, '12/24 장식');
});

test("dates: 'M. D.' with a trailing dot, 'N시간 M분 전', numbers that measure stay numbers", () => {
  assert.equal(normalizeDates('2. 8.(월) 등록'), '2/8(월) 등록');
  assert.equal(normalizeDates('2027. 1. 4.(월)'), '2027년 1월 4일(월)');
  assert.equal(normalizeDates('1.5배 3.5kg 2.5시간'), '1.5배 3.5kg 2.5시간');
  const p = readPlanText(lines('이정표: 출국일', '출국일 2시간 30분 전 공항 도착', '하루 전 환전'));
  assert.deepEqual([rel(step(p, 2)).gap, step(p, 2).title], [{ months: 0, days: 0 }, '공항 도착']);
  assert.deepEqual(rel(step(p, 3)).gap, { months: 0, days: -1 });
});

test("times: 'N시' 1–12 asks 오전/오후, a 24-hour clock does not; 오후/밤 read as 24-hour; minutes and '반'", () => {
  const t = (s: string) => readPlanText(s).steps[0];
  assert.deepEqual([t('3시 상담').time?.hhmm, t('3시 상담').checks.includes('ampm')], ['03:00', true]);
  assert.deepEqual([t('오후 3시 반 상담').time?.hhmm, t('오후 3시 반 상담').checks.includes('ampm')], ['15:30', false]);
  assert.deepEqual([t('19:00 모임').time?.hhmm, t('19:00 모임').checks.includes('ampm')], ['19:00', false]);
  assert.deepEqual([t('07:30 출발').time?.hhmm, t('07:30 출발').checks.includes('ampm')], ['07:30', false]);
  assert.equal(t('매일 밤 11시 전에 자기').time?.hhmm, '23:00');
  assert.equal(t('10월 25일 10시 반 면접').time?.hhmm, '10:30');
});

test("typos (§11): '젼' '욜' '담날' '담달' and glued times are fixed before reading, with 'typo'", () => {
  const p = readPlanText(lines('이정표: 이삿날', '2주젼 대형폐기물 신고', '매주 화욜 목욜 운동', '담날 정리', '담달 1일 카드 해지', '전날9시이후 금식'));
  assert.deepEqual(rel(step(p, 2)).gap, { months: 0, days: -14 });
  assert.ok(step(p, 2).checks.includes('typo'));
  const w3 = step(p, 3).when;
  assert.ok(w3.kind === 'repeat' && w3.rule.type === 'weekly');
  if (w3.kind === 'repeat' && w3.rule.type === 'weekly') assert.deepEqual(w3.rule.days, [2, 4]);
  assert.deepEqual(rel(step(p, 4)).gap, { months: 0, days: 1 });
  assert.equal(step(p, 5).when.kind, 'unreadable'); // '다음 달 1일' is vague: not read, '확인'
  assert.ok(step(p, 5).checks.includes('typo') && step(p, 5).checks.includes('unreadable'));
  assert.deepEqual([rel(step(p, 6)).gap, step(p, 6).time?.hhmm], [{ months: 0, days: -1 }, '09:00']);
});

// ───────── periods ─────────
test("period 'A ~ B' (결정판 8차, §12): date = A, 마감 = B; A passed → the import day, fixed; B relative → due link", () => {
  const p = readPlanText(lines(
    '이정표: 출산 예정일',
    '1) 신청기간: 2027. 1. 2.(토) ~ 1. 31.(일)',
    '아동수당 2026. 11. 20. ~ 12. 19.',
    '원서접수: 2026. 12. 29.(화) 10:00 ~ 12. 31.(목) 18:00',
    '산후도우미 1/5부터 출산 예정일 2주 전까지 신청',
    '접종 2026. 10. 15. ~ 2026. 11. 30.',
  ));
  assert.equal(step(p, 2).title, '신청기간');
  const pv = buildPreview(p, { today: '2026-12-03', milestoneDates: { m1: '2027-03-10' } });
  const s = (n: number) => pv.steps.find(x => x.lineNo === n)!;
  assert.deepEqual([s(2).date, s(2).due, s(2).startMoved, s(2).checks], ['2027-01-02', '2027-01-31', false, []]);
  assert.deepEqual([s(3).date, s(3).due, s(3).startMoved, s(3).base], ['2026-12-03', '2026-12-19', true, null]);
  assert.deepEqual([s(4).date, s(4).due, s(4).time, s(4).title], ['2026-12-29', '2026-12-31', '10:00', '원서접수']);
  assert.deepEqual([s(5).date, s(5).due, s(5).dueBase], ['2027-01-05', '2027-02-24', { id: 'm1', gap: { months: 0, days: -14 } }]);
  assert.deepEqual(s(5).ownValues, { due_base: { id: 'm1', gap: { months: 0, days: -14 } } });
  assert.deepEqual([s(6).past, s(6).due], [true, '2026-11-30']);
  assert.equal(pv.counts.startMoved, 1);
  // year-less and no milestone to lean on: the period still open on the import day (not next year's 11/20)
  const open = buildPreview(readPlanText('아동수당 11/20 ~ 12/19'), { today: '2026-12-03', milestoneDates: {} }).steps[0];
  assert.deepEqual([open.date, open.due, open.startMoved, open.checks], ['2026-12-03', '2026-12-19', true, []]);
  const over = buildPreview(readPlanText('아동수당 11/20 ~ 11/30'), { today: '2026-12-03', milestoneDates: {} }).steps[0];
  assert.deepEqual([over.date, over.due, over.past], ['2027-11-20', '2027-11-30', false]);
});

test("Q5 (12/3): a line with only 'B까지' is the period 'import day ~ B' — a linked B links the 마감, a passed B is a past task", () => {
  const p = readPlanText(lines(
    '이정표: 출산 예정일', '12/20까지 서류 내기', '출산 예정일 2주 전까지 신청', '12/31 18:00까지 원서 제출', '2026. 11. 30.까지 접수',
    '1/5 면접 서류는 12/30까지', 'D-7까지 장보기', '당일 아침9시20분까지 입실',
  ));
  assert.deepEqual([2, 3, 4, 5, 7, 8].map(n => step(p, n).when.kind), ['today', 'today', 'today', 'today', 'today', 'today']);
  const pv = buildPreview(p, { today: '2026-12-03', milestoneDates: { m1: '2027-03-10' } });
  const s = (n: number) => pv.steps.find(x => x.lineNo === n)!;
  assert.deepEqual([s(2).title, s(2).kind, s(2).date, s(2).due, s(2).base, s(2).startMoved, s(2).checks], ['서류 내기', 'fixed', '2026-12-03', '2026-12-20', null, false, []]);
  assert.deepEqual([s(3).title, s(3).date, s(3).due, s(3).ownValues], ['신청', '2026-12-03', '2027-02-24', { due_base: { id: 'm1', gap: { months: 0, days: -14 } } }]);
  assert.deepEqual([s(4).title, s(4).due, s(4).time], ['원서 제출', '2026-12-31', null]); // B's clock is the 마감's
  assert.deepEqual([s(5).date, s(5).due, s(5).past], ['2026-11-30', '2026-11-30', true]);
  // the first date word decides: '1/5' is not a 'B까지'; the linked 마감 above says 'before' for rule '라'
  assert.deepEqual([s(6).kind, s(6).date, s(6).due, s(6).checks], ['fixed', '2027-01-05', null, ['multiple-dates']]);
  assert.deepEqual([s(7).date, s(7).due, s(7).dueBase], ['2026-12-03', '2027-03-03', { id: 'm1', gap: { months: 0, days: -7 } }]);
  assert.deepEqual([s(8).title, s(8).date, s(8).due], ['입실', '2026-12-03', '2027-03-10']);
  assert.deepEqual([pv.counts.fixed, pv.counts.startMoved, pv.counts.past], [7, 0, 1]);
  // no milestone: 'D-7까지' has no base (no date + 'no-base'); one line '3일 뒤까지' counts from today
  const nb = readPlanText('D-7까지 장보기').steps[0];
  assert.deepEqual([nb.when.kind, nb.checks, nb.due], ['none', ['no-base'], null]);
  const one = readOneLine('3일 뒤까지 서류 내기', { milestones: [] }, '2026-12-03');
  assert.deepEqual([one.title, one.date, one.due, one.checks], ['서류 내기', '2026-12-03', '2026-12-06', []]);
  const back = readOneLine('2주 전까지 서류 내기', { milestones: [] }, '2026-12-03');
  assert.deepEqual([back.kind, back.date, back.checks], ['none', null, ['no-base']]);
});

// ───────── noise, notes, links (§11, §12) ─────────
test('noise: chapters, 구독·좋아요, emoji/hashtag-only lines are not put in and are counted; numbers in URLs are not dates', () => {
  const p = readPlanText(lines(
    '(00:00 인트로)', '03:20 D-30 산모 용품', '07:15 D-14 아기 용품', '',
    'D-30 산모패드 넣기', '▶ 수유패드 할인 (1.15까지) https://example.com/sale?until=1.15', '구독·좋아요·알림설정 부탁드려요 💕',
    '🍼🍼', '#출산가방 #출산준비', '냉동 반찬 만들어 두면 좋아요', '## 영상 속 정리', '##태그처럼', '문의 example@example.com',
  ));
  const why = (n: number) => p.lines[n - 1].why;
  assert.deepEqual([1, 2, 3].map(why), ['timestamp', 'timestamp', 'timestamp']);
  assert.equal(p.lines[5].kind, 'memo'); // ▶ link line → memo of 'D-30 산모패드 넣기', its '1.15' is not a date
  assert.deepEqual(step(p, 5).memo[0], '수유패드 할인 (1/15까지) https://example.com/sale?until=1.15');
  assert.deepEqual([7, 8, 9].map(why), ['promo', 'emoji', 'hashtag']);
  assert.equal(step(p, 10).title, '냉동 반찬 만들어 두면 좋아요'); // '좋아요' alone is ordinary Korean
  assert.equal(p.lines[10].kind, 'heading');
  assert.equal(p.lines[11].kind, 'step'); // '##' needs a space to be a heading
  assert.equal(p.lines[12].kind, 'memo'); // an e-mail line is a link line
  // a single clock line is a time, not a chapter
  const one = readPlanText('9:30 병원');
  assert.deepEqual([one.steps[0].time?.hhmm, one.lines[0].kind], ['09:30', 'step']);
});

test("notes: '※'·'참고' and link-only lines are memos of the task above (no date read); a closing '※' after a blank is not put in", () => {
  const p = readPlanText(lines(
    '※ 맨 위 안내', '첫만남이용권 신청 1/2', '※ 주민센터 방문 시 신분증 지참 1/8(금)', 'https://example.go.kr/apply',
    '참고: 온라인은 복지로', '', '※ 문의: 129', '※ 모든 일정은 바뀔 수 있어요',
  ));
  assert.deepEqual(p.lines.map(l => l.kind), ['dropped', 'step', 'memo', 'memo', 'memo', 'blank', 'dropped', 'dropped']);
  assert.deepEqual([p.lines[0].why, p.lines[6].why, p.lines[7].why], ['no-task-above', 'closing-note', 'closing-note']);
  assert.deepEqual(p.steps[0].memo, ['※ 주민센터 방문 시 신분증 지참 1/8(금)', 'https://example.go.kr/apply', '참고: 온라인은 복지로']);
  assert.equal(p.steps.length, 1);
  const pv = buildPreview(p, { today: TODAY, milestoneDates: {} });
  assert.deepEqual([pv.counts.memoLines, pv.counts.droppedLines, pv.counts.tasks], [3, 3, 1]);
  // '참고서 사기' is a task, not a note
  assert.equal(readPlanText('참고서 사기').lines[0].kind, 'step');
});

test("✔ / [x] lines: 'checkmark' + the preview's '끝낸 걸로 넣기' box; duplicates get 'duplicate'", () => {
  const p = readPlanText(lines('✔ 카시트 설치', '[x] 출생신고', '[ ] 통장 만들기', '통장 만들기'));
  assert.deepEqual(p.steps.map(s => s.done), [true, true, false, false]);
  assert.ok(p.steps[0].checks.includes('checkmark'));
  assert.ok(p.steps[3].checks.includes('duplicate'));
  assert.equal(buildPreview(p, { today: TODAY, milestoneDates: {} }).counts.writtenDone, 2);
  assert.deepEqual(buildPreview(p, { today: TODAY, milestoneDates: {}, asDone: true }).steps.map(s => s.done), [true, true, false, false]);
});

// ───────── rule '라' in a plan ─────────
test("rule '라': the nearest linked line above decides before/after, else below; 'year-far' past half a year; '요일' checked", () => {
  const p = readPlanText(lines(
    '이정표: 시험일', '12/24 교재 사기', 'D-30 모의고사', '1/2 오답 정리', 'D+3 채점', '1/24(일) 성적 확인', '1/25(화) 상담',
    '1/3 정리', '7/30 여름 정리',
  ));
  const w = (n: number) => step(p, n).when as { side: string; refKey: string };
  assert.deepEqual([2, 4, 6, 7, 8, 9].map(n => w(n).side), ['before', 'before', 'after', 'after', 'after', 'after']);
  const pv = buildPreview(p, { today: TODAY, milestoneDates: { m1: '2027-01-20' } });
  const s = (n: number) => pv.steps.find(x => x.lineNo === n)!;
  assert.deepEqual([2, 4, 6, 7, 8, 9].map(n => s(n).date), ['2026-12-24', '2027-01-02', '2027-01-24', '2027-01-25', '2028-01-03', '2027-07-30']);
  assert.deepEqual([2, 4, 6, 7, 8, 9].map(n => s(n).checks), [[], [], [], ['weekday-mismatch'], ['year-far'], ['year-far']]);
});

// ───────── limits (e3) ─────────
test('limits: the 9th 묶음 becomes a heading (info); 4 milestones or 501 lines make the preview ask', () => {
  const text = lines('이정표: 개학', ...Array.from({ length: 9 }, (_, i) => `묶음: 과목${i + 1}\n1주 전 준비${i + 1}`));
  const p = readPlanText(text);
  assert.equal(p.sections.length, 8);
  assert.deepEqual(p.demotedSections.map(d => d.name), ['과목9']);
  assert.equal(p.headings.at(-1)?.demoted, true);
  assert.equal(step(p, p.steps.at(-1)!.lineNo).sectionKey, null);
  assert.deepEqual(p.asks, []);
  const four = readPlanText(lines('이정표: 개학', '이정표: 중간고사', '이정표: 기말고사', '이정표: 방학식', 'D-1 준비'));
  assert.deepEqual(four.asks, [{ kind: 'milestone-limit', count: 4 }]);
  const big = readPlanText(Array.from({ length: 501 }, (_, i) => `할 일 ${i + 1}`).join('\n'));
  assert.deepEqual(big.asks, [{ kind: 'step-limit', count: 501 }]);
  // a paste into a folder that already has 3 milestones and declares one more also asks
  const into = readPlanText('이정표: 넷째', { milestones: [{ key: 'a', name: '하나' }, { key: 'b', name: '둘' }, { key: 'c', name: '셋' }] });
  assert.deepEqual(into.asks, [{ kind: 'milestone-limit', count: 4 }]);
});

test("'하나 빼기' (§12 one rule): leaning lines keep the counted date; a dateless milestone leaves no date + 'no-base'", () => {
  const text = lines('이정표: 개학', '이정표: 중간고사', '이정표: 방학식', '이정표: 캠프 · 방학식 3일 뒤',
    '개학 1주 전 준비물', '방학식 1주 전 정리', '방학식 다음 날 여행', '7/20 방학 숙제', '매일 일기 (방학식 전날까지)', '캠프 전날 짐');
  const p = readPlanText(text);
  assert.deepEqual(p.asks, [{ kind: 'milestone-limit', count: 4 }]);
  const given = { m1: '2027-03-02', m2: '2027-04-26', m3: '2027-07-16' };
  const { plan, milestoneDates: md } = dropMilestone(p, 'm3', given, TODAY);
  assert.deepEqual(plan.milestones.map(m => m.key), ['m1', 'm2', 'm4']);
  assert.equal(plan.milestones[2].chain, null);
  assert.equal(md.m4, '2027-07-19'); // the chained one stays on its counted date, now standalone
  const pv = buildPreview(plan, { today: TODAY, milestoneDates: md });
  const s = (n: number) => pv.steps.find(x => x.lineNo === n)!;
  assert.deepEqual([s(6).date, s(6).kind, s(6).base], ['2027-07-09', 'fixed', null]);
  assert.deepEqual([s(7).date, s(7).kind], ['2027-07-17', 'fixed']);
  assert.deepEqual([s(9).repeat?.until], ['2027-07-15']);
  assert.deepEqual([s(10).date, s(10).base?.id], ['2027-07-18', 'm4']);
  assert.equal(s(5).base?.id, 'm1');
  assert.deepEqual(plan.asks, []);
  // the dropped milestone had no date yet
  const undated = dropMilestone(p, 'm3', { ...given, m3: null }, TODAY);
  const u = buildPreview(undated.plan, { today: TODAY, milestoneDates: undated.milestoneDates });
  const us = u.steps.find(x => x.lineNo === 6)!;
  assert.deepEqual([us.kind, us.date, us.checks.includes('no-base')], ['none', null, true]);
});

test("'둘로 나누기' (e3, §12): cut between segments; the 4th milestone starts ②; a folder without one gets an unlinked copy", () => {
  const four = readPlanText(lines('이정표: 개학', '이정표: 중간고사', '이정표: 기말고사', '이정표: 방학식',
    '묶음: 1학기', '개학 1주 전 준비', '중간고사 2주 전 범위', '기말고사 2주 전 범위', '묶음: 방학', '방학식 다음 날 여행', '방학식 1주 뒤 캠프'));
  const given = { m1: '2027-03-02', m2: '2027-04-26', m3: '2027-06-28', m4: '2027-07-16' };
  const parts = splitPlan(four, given);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map(x => x.plan.milestones.map(m => m.name)), [['개학', '중간고사', '기말고사'], ['방학식']]);
  assert.deepEqual(parts.map(x => x.plan.steps.length), [3, 2]);
  assert.deepEqual(parts.map(x => x.plan.sections.map(s => s.name)), [['1학기'], ['방학']]);
  assert.deepEqual(parts[1].milestoneDates, { m4: '2027-07-16' });
  assert.deepEqual(parts.map(x => x.plan.asks), [[], []]);
  // 501 lines, one milestone: both folders hold '수능' on the same date; ②'s is a copy, not linked
  const big = readPlanText(lines('이정표: 수능', '묶음: 국어', ...Array.from({ length: 300 }, (_, i) => `D-${300 - i} 국어 ${i}`),
    '묶음: 수학', ...Array.from({ length: 201 }, (_, i) => `수학 ${i}`)));
  assert.deepEqual(big.asks, [{ kind: 'step-limit', count: 501 }]);
  const halves = splitPlan(big, { m1: '2027-11-18' });
  assert.deepEqual(halves.map(x => x.plan.steps.length), [300, 201]);
  assert.deepEqual(halves.map(x => x.plan.milestones.map(m => m.name)), [['수능'], ['수능']]);
  assert.deepEqual(halves.map(x => x.copiedMilestones), [[], ['m1']]);
  assert.deepEqual(halves[1].milestoneDates, { m1: '2027-11-18' });
  const pv2 = buildPreview(halves[1].plan, { today: TODAY, milestoneDates: halves[1].milestoneDates });
  assert.deepEqual(pv2.milestones[0].ownValues, { milestone: true }); // no base to ①'s milestone
});

// ───────── one-line input (e7, §11) ─────────
test("one line: P6 in a folder with milestones; without one '뒤' counts from today and '전' gets no date + 'no-base'", () => {
  const empty = { milestones: [] };
  const later = readOneLine('3일 뒤 서류 내기', empty, TODAY);
  assert.deepEqual([later.date, later.title, later.checks, later.base], ['2026-12-05', '서류 내기', [], null]);
  const before = readOneLine('2주 전 짐 싸기', empty, TODAY);
  assert.deepEqual([before.date, before.kind, before.checks.includes('no-base')], [null, 'none', true]);
  const moving = { milestones: [{ key: 't-ms', name: '이삿날', date: '2027-01-30' }] };
  const linked = readOneLine('이사 2주 전 짐 싸기', moving, TODAY);
  assert.deepEqual([linked.date, linked.base, linked.checks], ['2027-01-16', { id: 't-ms', gap: { months: 0, days: -14 } }, ['near-name']]);
  assert.deepEqual(linked.ownValues, { base: { id: 't-ms', gap: { months: 0, days: -14 } }, checks: ['near-name'] });
  const plain = readOneLine('2주 전 짐 싸기', moving, TODAY);
  assert.equal(plain.base?.id, 't-ms');
  const fixed = readOneLine('12/24 장식', empty, TODAY);
  assert.equal(fixed.date, '2026-12-24');
});

// ───────── preview counts and own_values ─────────
test('preview: counts per milestone (이어진 일 · 날짜 박힘 · 기대는 줄), waiting, past, own_values shapes', () => {
  const p = readPlanText(lines(
    '이정표: 출산 예정일', '이정표: 출생일 · 출산 예정일 같은 날',
    'D-30 가방', 'D-14 조리원 확인', '12/20 카시트', '생후 14일 검진', '매일 수유 기록', '통장 만들기', '5월 말 앨범',
  ));
  const pv = buildPreview(p, { today: TODAY, milestoneDates: { m1: '2027-01-10' } });
  assert.deepEqual(pv.milestones.map(m => [m.name, m.date, m.linked, m.fixed, m.leaning]), [
    ['출산 예정일', '2027-01-10', 2, 1, 2], ['출생일', '2027-01-10', 1, 0, 1],
  ]);
  assert.deepEqual(pv.milestones[1].ownValues, { milestone: true, base: { id: 'm1', gap: { months: 0, days: 0 } } });
  assert.deepEqual(pv.counts, {
    tasks: 7, linked: 3, fixed: 1, waiting: 0, noDate: 2, repeats: 1, withChecks: 1, memoLines: 0, droppedLines: 0, writtenDone: 0,
    past: 0, startMoved: 0, demotedSections: 0,
  });
  assert.deepEqual(pv.steps[0].ownValues, { base: { id: 'm1', gap: { months: 0, days: -30 } } });
  assert.deepEqual(pv.steps.find(s => s.kind === 'repeat')!.ownValues, {}); // a repeat row cannot hold v1.4 keys
  for (const s of pv.steps) for (const c of s.checks) assert.ok((READ_CHECK_WORDS as readonly string[]).includes(c), c);
  // '나중에 정하기': linked lines wait; mid-way import: passed steps are folded as '지난 일'
  const later = buildPreview(p, { today: TODAY, milestoneDates: { m1: null } });
  assert.deepEqual([later.counts.waiting, later.steps[0].date, later.steps[0].waiting], [3, null, true]);
  const late = buildPreview(p, { today: '2026-12-28', milestoneDates: { m1: '2027-01-10' } });
  assert.deepEqual(late.steps.filter(s => s.past).map(s => s.title), ['가방', '조리원 확인', '카시트']);
  assert.deepEqual(milestoneDates(p, { m1: '2027-01-10' }), { m1: '2027-01-10', m2: '2027-01-10' });
});

test('milestone chains: a loop is broken at the later line; an unknown parent leaves a standalone milestone', () => {
  const p = readPlanText(lines('이정표: 가 · 나 같은 날', '이정표: 나 · 가 3일 뒤', '이정표: 다 · 없는이름 2일 뒤'));
  assert.deepEqual(p.milestones.map(m => m.chain?.parentKey ?? null), ['m2', null, null]);
  assert.deepEqual(p.brokenChains, [{ key: 'm2', lineNo: 2 }]);
});
