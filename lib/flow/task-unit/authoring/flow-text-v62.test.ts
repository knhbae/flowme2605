import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFieldLine, parseFlowText, parseTiming, resolveDates, type ResolvedTaskSchedule } from './flow-text';

/** Calendar entries a resolved schedule puts in the calendar (the "내 달력에 N개 넣기" count). */
function entries(schedule: ResolvedTaskSchedule): number {
  if (schedule.kind === 'none') return 0;
  if (schedule.kind === 'repeat') return schedule.dates.length;
  if (schedule.kind === 'weekly-count') return schedule.weeks.reduce((sum, week) => sum + week.count, 0);
  return 1;
}

test('v6.2 paste: markdown headings and list markers become phases and tasks', () => {
  const text = [
    '# 해외 출장 준비',
    '기준 날: 출발 날',
    '',
    '## 출발 2주 전',
    '- 비자 확인',
    '• 항공권 예약',
    '### 출발 1주 전',
    '1. 환전',
    '2) 여행자 보험',
    '## 전날',
    '☐ 짐 싸기',
    '[ ] 충전기 챙기기',
    '[x] 여권 사본',
  ].join('\n');
  const doc = parseFlowText(text);
  assert.equal(doc.title, '해외 출장 준비');
  assert.deepEqual(doc.phases.map((p) => p.title), ['출발 2주 전', '출발 1주 전', '전날']);
  assert.deepEqual(doc.phases.map((p) => p.tasks.map((t) => t.text)), [
    ['비자 확인', '항공권 예약'],
    ['환전', '여행자 보험'],
    ['짐 싸기', '충전기 챙기기', '여권 사본'],
  ]);
  const resolved = resolveDates(doc, '2026-12-15');
  // The standalone 전날 phase dates its untimed tasks; "출발 2주 전" keeps its words and still has a range.
  assert.deepEqual(resolved.phases[2].tasks.map((t) => t.range), Array(3).fill({ start: '2026-12-14', end: '2026-12-14' }));
  assert.deepEqual(resolved.phases[0].range, { start: '2026-12-01', end: '2026-12-07' });
  assert.equal(resolved.undatedTasks.length, 0);
});

test('v6.2 paste: a deeper list line is a check item of the task above; a same-level list under a plain line makes it a phase', () => {
  const doc = parseFlowText(['출장', '기준 없음', '', '짐', '- 여권', '  - 사본도', '- 충전기'].join('\n'));
  assert.equal(doc.phases.length, 1);
  assert.equal(doc.phases[0].title, '짐');
  assert.deepEqual(doc.phases[0].tasks.map((t) => t.text), ['여권', '충전기']);
  assert.deepEqual(doc.phases[0].tasks[0].notes.map((n) => [n.kind, n.content]), [['bullet', '사본도']]);
});

test('v6.2 phase names keep timing words unless "·" or ":" separates them', () => {
  const doc = parseFlowText([
    '시험', '기준 날: 시험 날', '',
    '1주차 · 적응하기', '  할 일 하나',
    '출발 2주 전', '  할 일 둘',
    '전날', '  할 일 셋',
    '이사 당일', '  할 일 넷',
    '입학 직전과 당일', '  할 일 다섯',
    '전날 · 짐 챙기기', '  할 일 여섯',
  ].join('\n'));
  assert.deepEqual(doc.phases.map((p) => p.title), ['적응하기', '출발 2주 전', '전날', '이사 당일', '입학 직전과 당일', '짐 챙기기']);
  assert.deepEqual(doc.phases.map((p) => p.timing?.kind ?? null), ['week-number', 'relative-offset', 'anchor-day', null, null, 'anchor-day']);
});

test('v6.2 [선택] tasks are optional, keep their timing, and follow include.optional', () => {
  const text = [
    '주 3회 걷기 6주', '기준 날: 시작하는 날', '',
    '1~2주차 · 가볍게', '  주 3회 저녁 30분 걷기',
    '3~4주차 · 빠르게', '  주 3회 35분 걷기',
    '5~6주차 · 꾸준히', '  주 3회 40분 걷기', '  [선택] 주 1회 주말 낮에 둘레길 걸어 보기', '    걸리는 시간: 50분',
  ].join('\n');
  const doc = parseFlowText(text);
  const optional = doc.tasks.find((t) => t.optional);
  assert.ok(optional);
  assert.equal(optional.text, '주 1회 주말 낮에 둘레길 걸어 보기');
  assert.equal(optional.title, '주말 낮에 둘레길 걸어 보기');
  assert.equal(optional.timing?.kind, 'weekly-count');
  const sum = (r: ReturnType<typeof resolveDates>) => r.tasks.reduce((n, t) => n + entries(t.schedule), 0);
  assert.equal(sum(resolveDates(doc, '2026-11-30', { include: { optional: [] } })), 18);
  assert.equal(sum(resolveDates(doc, '2026-11-30', { include: { optional: [optional.id] } })), 20);
  // Without a selection everything is kept, as for [선택] phases.
  assert.equal(sum(resolveDates(doc, '2026-11-30')), 20);
});

test('v6.2 phase dates: "과목 · 12월 14일" anchors its own tasks', () => {
  const text = [
    '기말고사', '기준 날: 시험 날', '',
    '운영체제 · 12월 14일', '  2주 전 강의노트 정리', '  전날 기출 풀기', '  핵심 요약 보기',
    '데이터베이스 · 12월 17일', '  전날 암기 복습',
    '공통', '  D-3 시험 범위 확인',
  ].join('\n');
  const doc = parseFlowText(text);
  assert.deepEqual(doc.phases.map((p) => p.title), ['운영체제', '데이터베이스', '공통']);
  const r = resolveDates(doc, '2026-12-21');
  assert.deepEqual(r.phases[0].range, { start: '2026-12-14', end: '2026-12-14' });
  assert.deepEqual(r.phases[0].tasks.map((t) => t.schedule), [
    { kind: 'day', date: '2026-11-30' },
    { kind: 'day', date: '2026-12-13' },
    { kind: 'range', start: '2026-12-14', end: '2026-12-14', inherited: true },
  ]);
  assert.deepEqual(r.phases[1].tasks[0].schedule, { kind: 'day', date: '2026-12-16' });
  // A phase without its own date still counts from the plan's date.
  assert.deepEqual(r.phases[2].tasks[0].schedule, { kind: 'day', date: '2026-12-18' });
});

test('v6.2 absolute dates pick the year nearest the anchor, or the written one', () => {
  const doc = parseFlowText(['입학', '기준 날: 입학식 날', '', '  1월 5일 예비 소집', '  2027년 2월 1일 서류 내기', '  2월 30일 없는 날'].join('\n'));
  const r = resolveDates(doc, '2026-12-20');
  assert.deepEqual(r.tasks.map((t) => t.schedule), [
    { kind: 'day', date: '2027-01-05' },
    { kind: 'day', date: '2027-02-01' },
    { kind: 'none', reason: 'out-of-range' },
  ]);
  assert.equal(parseTiming('3 월 5일 회의', 'task'), null);
  assert.equal(parseTiming('3월 5일째 정리', 'task')?.kind, 'day-number');
});

test('v6.2 everyday date words', () => {
  const cases: [string, string][] = [
    ['하루 전 짐 싸기', '2026-12-14'], ['이틀 뒤 정리', '2026-12-17'], ['보름 전 확인', '2026-11-30'],
    ['일주일 전 예약', '2026-12-08'], ['한 주 뒤 회고', '2026-12-22'], ['두 주 전 신청', '2026-12-01'], ['2주일 전 신청', '2026-12-01'],
    ['한 달 전 접수', '2026-11-15'], ['석 달 전 예약', '2026-09-15'], ['반년 전 계획', '2026-06-15'],
    ['이튿날 정리', '2026-12-16'], ['전전날 점검', '2026-12-13'], ['디데이 출발', '2026-12-15'],
  ];
  const doc = parseFlowText(['출장', '기준 날: 출발 날', '', ...cases.map(([line]) => '  ' + line)].join('\n'));
  const r = resolveDates(doc, '2026-12-15');
  assert.deepEqual(r.tasks.map((t) => t.schedule.kind === 'day' ? t.schedule.date : t.schedule.kind), cases.map(([, d]) => d));
  assert.deepEqual(doc.tasks.map((t) => t.title).slice(0, 3), ['짐 싸기', '정리', '확인']);
  // Glued nouns are not dates.
  assert.equal(parseTiming('하루전날씨', 'task'), null);
  assert.equal(parseTiming('한 달 전기 요금', 'task'), null);
});

test('v6.2 "6주간", "6주 동안" and "1주~2주" are week ranges', () => {
  const doc = parseFlowText(['홈트', '기준 날: 시작하는 날', '', '6주간 · 꾸준히', '  매주 월·수 스트레칭', '1주~2주 · 적응', '  주 2회 걷기', '3주 동안 · 늘리기', '  매일 물 마시기'].join('\n'));
  assert.deepEqual(doc.phases.map((p) => p.title), ['꾸준히', '적응', '늘리기']);
  const r = resolveDates(doc, '2026-11-30');
  assert.deepEqual(r.phases.map((p) => p.range), [
    { start: '2026-11-30', end: '2027-01-10' },
    { start: '2026-11-30', end: '2026-12-13' },
    { start: '2026-11-30', end: '2026-12-20' },
  ]);
  assert.equal(entries(r.phases[0].tasks[0].schedule), 12);
});

test('v6.2 details: known "이름: 값" lines are fields; unknown names stay notes', () => {
  const doc = parseFlowText([
    '발표', '기준 날: 발표 날', '',
    '  D-3 리허설하기', '    시각: 14:00~15:30', '    장소: 3층 회의실', '    알림: 10분 전', '    준비물: 노트북, 클리커',
    '    마감: D-3 16:00', '    걸리는 시간: 1시간', '    주의: 2분 짧게', '    - 파일 두 곳에 올리기', '    참고: 지난 발표 자료', '    하루 종일',
  ].join('\n'));
  const notes = doc.tasks[0].notes;
  assert.deepEqual(notes.map((n) => n.kind), ['field', 'field', 'field', 'field', 'field', 'field', 'caution', 'bullet', 'text', 'field']);
  assert.deepEqual(notes.filter((n) => n.field).map((n) => [n.field!.key, n.field!.value]), [
    ['time', '14:00~15:30'], ['place', '3층 회의실'], ['alarm', '10분 전'], ['prep', '노트북, 클리커'],
    ['due', 'D-3 16:00'], ['duration', '1시간'], ['time', '하루 종일'],
  ]);
  assert.equal(parseFieldLine('비용 : 15,000원')?.key, 'cost');
  assert.equal(parseFieldLine('색:'), null);
});

test('v6.2 one repeat setting: "반복:" under a task works like the same words on its line', () => {
  const doc = parseFlowText([
    '주 4회 홈트 6주', '기준 날: 시작하는 날', '',
    '  저녁 홈트', '    반복: 주 4회 (월·화·목·토) · 6주', '    시각: 19:00~20:00',
    '  아침 스트레칭', '    반복: 매주 월·수·금',
    '  주 2회 장보기', '    반복: 주 2회 (수·토)',
  ].join('\n'));
  const [home, stretch, shop] = doc.tasks;
  assert.equal(home.timing?.kind, 'weekly-count');
  assert.equal(home.timingSource, 'repeat-field');
  assert.equal(home.title, '저녁 홈트');
  assert.deepEqual(home.weekdays, [1, 2, 4, 6]);
  assert.equal(home.repeatWeeks, 6);
  assert.equal(shop.timingSource, 'line');
  assert.deepEqual(shop.weekdays, [3, 6]);
  // Without phases nothing has a range unless a default is given; the task's own "6주" wins over it.
  const bare = resolveDates(doc, '2026-11-30');
  assert.equal(entries(bare.tasks[0].schedule), 24);
  assert.equal(bare.tasks[1].schedule.kind, 'none');
  const r = resolveDates(doc, '2026-11-30', { defaultRepeatWeeks: 4 });
  assert.deepEqual(r.tasks.map((t) => entries(t.schedule)), [24, 12, 8]);
  assert.equal(stretch.timing?.kind, 'repeat');
});

test('v6.2 calendar plans read "5월 15일" as one day', () => {
  const doc = parseFlowText(['내 차', '매년 달력', '', '5월 · 정비', '  5월 15일 자동차 보험 갱신', '  엔진오일 교환', '  11월 20일 타이어 점검'].join('\n'));
  const r = resolveDates(doc, { kind: 'calendar', year: 2027 });
  assert.deepEqual(r.tasks.map((t) => t.schedule), [
    { kind: 'day', date: '2027-05-15' },
    { kind: 'range', start: '2027-05-01', end: '2027-05-31', inherited: true },
    { kind: 'day', date: '2027-11-20' },
  ]);
  assert.equal(doc.tasks[0].title, '자동차 보험 갱신');
});

test('v6.2 a repeat detail\'s weeks: from a long phase\'s start, back from a one-day phase in a 정해진 날 plan, forward in a 반복 plan', () => {
  const text = [
    '기말', '기준 날: 시험 날', '',
    '운영체제 · 12월 14일', '  요약 노트', '    반복: 주 3회 (수·금·토) · 2주',
    '4~3주 전 · 기본서', '  문제 풀기', '    반복: 주 2회 · 3주',
    '  복습', '    반복: 매주 월 · 1주',
  ].join('\n');
  const doc = parseFlowText(text);
  const back = resolveDates(doc, '2026-12-21', { repeatWeeksBack: true });
  const [notes, drill, review] = back.tasks;
  assert.deepEqual(notes.range, { start: '2026-11-30', end: '2026-12-13' });
  assert.equal(entries(notes.schedule), 6);
  assert.deepEqual(drill.range, { start: '2026-11-23', end: '2026-12-13' });
  assert.deepEqual(review.range, { start: '2026-11-23', end: '2026-11-29' });
  const forward = resolveDates(doc, '2026-12-21');
  assert.deepEqual(forward.tasks[0].range, { start: '2026-12-14', end: '2026-12-27' });
});
