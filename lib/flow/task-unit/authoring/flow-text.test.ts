import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getVariantGroups,
  isConditionHeading,
  parseFlowText,
  parsePhaseVariant,
  parseTiming,
  resolveDates,
  type AnchorKind,
  type FlowLineLayer,
} from './flow-text';

test('Rule 1 (주차): week ranges on phases and tasks', () => {
  const text = [
    '주차 규칙 테스트',
    '기준 날: 시작하는 날',
    '',
    '● 1주차 · 적응하기',
    '  ☐ 1주차 스트레칭 습관화',
    '● 2~3주차 · 늘리기',
    '  ☐ 2~3주차 매일 기록 확인',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.phases[0].timing?.kind, 'week-number');
  assert.deepEqual(resolved.phases[0].range, { start: '2026-12-03', end: '2026-12-09' });
  assert.equal(doc.phases[0].title, '적응하기');

  assert.equal(doc.phases[0].tasks[0].timing?.kind, 'week-number');
  assert.equal(doc.phases[0].tasks[0].title, '스트레칭 습관화');
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-09',
    inherited: false,
  });

  assert.deepEqual(resolved.phases[1].range, { start: '2026-12-10', end: '2026-12-23' });
  assert.equal(doc.phases[1].title, '늘리기');
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, {
    kind: 'range',
    start: '2026-12-10',
    end: '2026-12-23',
    inherited: false,
  });
});

test('Rule 2 (기준 날 앞뒤): days, weeks, months, D-N, D+N', () => {
  const text = [
    '상대 시점 테스트',
    '기준 날: 행사 날',
    '',
    '● 8~7주 전 · 초기 준비',
    '  ☐ 2주 전 장소 예약',
    '  ☐ 3일 전 최종 확인',
    '  ☐ 1일 뒤 감사 인사',
    '  ☐ D-7 리허설',
    '  ☐ D+1 정산',
    '● 2달 전 · 사전 공지',
    '  ☐ 2달 전 참가 모집 시작',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-05-31');

  // 8~7주 전 on phase: D-56 (2026-04-05) ~ D-43 (2026-04-18)
  assert.deepEqual(resolved.phases[0].range, { start: '2026-04-05', end: '2026-04-18' });

  const p0Tasks = resolved.phases[0].tasks;
  // 2주 전 on task -> single day D-14
  assert.deepEqual(p0Tasks[0].schedule, { kind: 'day', date: '2026-05-17' });
  assert.equal(p0Tasks[0].task.title, '장소 예약');
  // 3일 전 -> D-3
  assert.deepEqual(p0Tasks[1].schedule, { kind: 'day', date: '2026-05-28' });
  assert.equal(p0Tasks[1].task.title, '최종 확인');
  // 1일 뒤 -> D+1
  assert.deepEqual(p0Tasks[2].schedule, { kind: 'day', date: '2026-06-01' });
  assert.equal(p0Tasks[2].task.title, '감사 인사');
  // D-7 -> 2026-05-24
  assert.deepEqual(p0Tasks[3].schedule, { kind: 'day', date: '2026-05-24' });
  assert.equal(p0Tasks[3].task.title, '리허설');
  // D+1 -> 2026-06-01
  assert.deepEqual(p0Tasks[4].schedule, { kind: 'day', date: '2026-06-01' });
  assert.equal(p0Tasks[4].task.title, '정산');

  // 2달 전 on phase -> March 2026 full month (2026-03-01 ~ 2026-03-31)
  assert.deepEqual(resolved.phases[1].range, { start: '2026-03-01', end: '2026-03-31' });
  // 2달 전 on task -> same day 2 months earlier (2026-03-31)
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, { kind: 'day', date: '2026-03-31' });
  assert.equal(resolved.phases[1].tasks[0].task.title, '참가 모집 시작');

  // End-of-month clamping: 1달 전 from 2026-05-31 -> 2026-04-30
  const clampDoc = parseFlowText('제목\n기준 날: 마감\n\n☐ 1달 전 초안 제출');
  const clampResolved = resolveDates(clampDoc, '2026-05-31');
  assert.deepEqual(clampResolved.tasks[0].schedule, { kind: 'day', date: '2026-04-30' });
});

test('Phase vs task meaning of "N주 전": 7-day range on phase, single day on task', () => {
  const text = [
    'N주 전 비교',
    '기준 날: 대회 날',
    '',
    '● 2주 전 · 준비 주간',
    '  ☐ 2주 전 9km 뛰기',
    '● 1주 전 · 직전 주간',
    '  ☐ 1주 전 장비 점검',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  // Phase "2주 전" = D-14 ~ D-8 (7-day range)
  assert.deepEqual(resolved.phases[0].range, { start: '2027-02-21', end: '2027-02-27' });
  // Task "2주 전" = D-14 (single day: 2027-02-21)
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, { kind: 'day', date: '2027-02-21' });
  assert.deepEqual(resolved.phases[0].tasks[0].dates, ['2027-02-21']);

  // Phase "1주 전" = D-7 ~ D-1 (7-day range)
  assert.deepEqual(resolved.phases[1].range, { start: '2027-02-28', end: '2027-03-06' });
  // Task "1주 전" = D-7 (single day: 2027-02-28)
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, { kind: 'day', date: '2027-02-28' });
  assert.deepEqual(resolved.phases[1].tasks[0].dates, ['2027-02-28']);
});

test('Rule 3 (기준 날과 바로 앞뒤): 당일, 전날, 다음 날, D-day', () => {
  const text = [
    '대회 당일 전후',
    '기준 날: 대회 날',
    '',
    '☐ 전날 짐 챙기기',
    '☐ 당일 완주하기',
    '☐ D-day 기념 사진 찍기',
    '☐ 다음 날 회복 걷기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  assert.equal(doc.phases.length, 0);
  assert.equal(doc.unphasedTasks.length, 4);
  assert.deepEqual(
    resolved.tasks.map((t) => ({ title: t.task.title, kind: t.task.timing?.kind, dates: t.dates })),
    [
      { title: '짐 챙기기', kind: 'anchor-day', dates: ['2027-03-06'] },
      { title: '완주하기', kind: 'anchor-day', dates: ['2027-03-07'] },
      { title: '기념 사진 찍기', kind: 'anchor-day', dates: ['2027-03-07'] },
      { title: '회복 걷기', kind: 'anchor-day', dates: ['2027-03-08'] },
    ],
  );
});

test('Rule 4 (며칠째): 1일째, 3일째, 10일차', () => {
  const text = [
    '며칠째 테스트',
    '기준 날: 시작 날',
    '',
    '☐ 1일째 시작',
    '☐ 3일째 중간 점검',
    '☐ 10일차 마무리',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.deepEqual(
    resolved.tasks.map((t) => ({ title: t.task.title, kind: t.task.timing?.kind, dates: t.dates })),
    [
      { title: '시작', kind: 'day-number', dates: ['2026-12-03'] },
      { title: '중간 점검', kind: 'day-number', dates: ['2026-12-05'] },
      { title: '마무리', kind: 'day-number', dates: ['2026-12-12'] },
    ],
  );
});

test('Rule 5 (기간 안 반복): 매주 월·수·금, 매일, 2일마다 (ignored on phase lines)', () => {
  const text = [
    '반복 테스트',
    '기준 날: 시작 날',
    '',
    '● 1주차 · 기본 루틴',
    '  ☐ 매주 월·수·금 달리기',
    '  ☐ 매일 스트레칭',
    '  ☐ 2일마다 근력 운동',
    '● 매일 반복은 단계 줄에서 무시됨',
    '  ☐ 매일 기준 기간 없는 반복',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // 1주차 = 2026-12-03(Thu) ~ 2026-12-09(Wed)

  const [weekly, daily, every2] = resolved.phases[0].tasks;
  assert.deepEqual(weekly.dates, ['2026-12-04', '2026-12-07', '2026-12-09']);
  assert.equal(weekly.task.title, '달리기');

  assert.deepEqual(daily.dates, [
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
  ]);
  assert.equal(daily.task.title, '스트레칭');

  assert.deepEqual(every2.dates, ['2026-12-03', '2026-12-05', '2026-12-07', '2026-12-09']);
  assert.equal(every2.task.title, '근력 운동');

  // Rule 5 is not recognized on phase lines
  assert.equal(doc.phases[1].timing, null);
  assert.equal(resolved.phases[1].range, null);
  // Repeat task under untimed phase cannot expand -> goes to undatedTasks
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, {
    kind: 'none',
    reason: 'missing-phase-range',
  });
  assert.equal(resolved.undatedTasks.length, 1);
});

test('Rule 6 (1주 안의 요일): 월요일, 토, 1주차 월', () => {
  const text = [
    '요일 규칙 테스트',
    '기준 날: 시작 날',
    '',
    '● 1주차 · 첫 주',
    '  ☐ 월요일 하체 운동',
    '  ☐ 토 8km 천천히',
    '● 1~2주차 · 두 주짜리',
    '  ☐ 1주차 월 코어 운동',
    '  ☐ 토요일 장거리',
    '● 월요일은 단계 줄에서 무시됨',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // Thu: 1주차 = 12/3(Thu) ~ 12/9(Wed)

  // Under 1-week phase:
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, { kind: 'day', date: '2026-12-07' });
  assert.equal(resolved.phases[0].tasks[0].task.title, '하체 운동');

  assert.deepEqual(resolved.phases[0].tasks[1].schedule, { kind: 'day', date: '2026-12-05' });
  assert.equal(resolved.phases[0].tasks[1].task.title, '8km 천천히');

  // Under 2-week phase:
  // "1주차 월" carries its own 1-week range -> resolves to 2026-12-07
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, { kind: 'day', date: '2026-12-07' });
  assert.equal(resolved.phases[1].tasks[0].task.title, '코어 운동');

  // Bare "토요일" under a 2-week phase cannot pick a unique day -> undated
  assert.deepEqual(resolved.phases[1].tasks[1].schedule, {
    kind: 'none',
    reason: 'phase-not-single-week',
  });

  // Rule 6 is not recognized on phase lines
  assert.equal(doc.phases[2].timing, null);
});

test('Word boundary: "1주차장" and Hangul-glued words do not match', () => {
  assert.equal(parseTiming('1주차장 청소하기', 'task'), null);
  assert.equal(parseTiming('1주차장 공사', 'phase'), null);
  assert.equal(parseTiming('당일치기 여행', 'task'), null);
  assert.equal(parseTiming('전날밤 준비', 'task'), null);
  assert.equal(parseTiming('3일째날 점검', 'task'), null);
  assert.equal(parseTiming('매일같이 연습', 'task'), null);
  assert.equal(parseTiming('구매일 확인', 'task'), null);
  assert.equal(parseTiming('해당일 확인', 'task'), null);
  assert.equal(parseTiming('CD-7 디스크 정리', 'task'), null);
  assert.equal(parseTiming('매주 수목원 산책', 'task'), null);
  assert.equal(parseTiming('10분 이상 뛸 수 있게 연습하기', 'task'), null);
  assert.equal(parseTiming('중요한 일 정리하기', 'task'), null);

  const doc = parseFlowText('주차장 관리\n기준 날: 개장일\n\n☐ 1주차장 청소하기');
  const resolved = resolveDates(doc, '2026-12-03');
  assert.equal(doc.tasks[0].timing, null);
  assert.equal(doc.tasks[0].title, '1주차장 청소하기');
  assert.equal(resolved.tasks[0].schedule.kind, 'none');
  assert.equal(resolved.undatedTasks.length, 1);
});

test('Lines with no timing: inherit timed phase range, or go to "날짜 없음" otherwise', () => {
  const text = [
    '시점 없는 줄 테스트',
    '기준 날: 시작 날',
    '',
    '● 1~2주차 · 기초',
    '  ☐ 폼롤러 구매',
    '준비물',
    '  ☐ 러닝화 고르기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  // Under timed phase -> inherits phase range
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-16',
    inherited: true,
  });

  // Under untimed phase -> 날짜 없음
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, {
    kind: 'none',
    reason: 'no-timing',
  });
  assert.deepEqual(
    resolved.undatedTasks.map((t) => t.task.title),
    ['러닝화 고르기'],
  );
});

test('Unphased Flow without phases is allowed (with or without ☐)', () => {
  const text = [
    '간단한 출장 준비',
    '기준 날: 출발 날',
    '',
    '2주 전 항공권 예매',
    '  주의: 환불 규정 확인',
    '전날 짐 싸기',
    '  - 여권',
    '  - 충전기',
    '면세점 구경',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-15');

  assert.equal(doc.title, '간단한 출장 준비');
  assert.equal(doc.anchorName, '출발 날');
  assert.equal(doc.phases.length, 0);
  assert.equal(doc.unphasedTasks.length, 3);

  assert.equal(doc.unphasedTasks[0].title, '항공권 예매');
  assert.equal(doc.unphasedTasks[0].notes.length, 1);
  assert.equal(doc.unphasedTasks[0].notes[0].kind, 'caution');
  assert.deepEqual(resolved.unphasedTasks[0].dates, ['2026-12-01']);

  assert.equal(doc.unphasedTasks[1].title, '짐 싸기');
  assert.deepEqual(
    doc.unphasedTasks[1].notes.map((n) => n.content),
    ['여권', '충전기'],
  );
  assert.deepEqual(resolved.unphasedTasks[1].dates, ['2026-12-14']);

  assert.equal(doc.unphasedTasks[2].title, '면세점 구경');
  assert.equal(resolved.unphasedTasks[2].schedule.kind, 'none');
  assert.deepEqual(
    resolved.undatedTasks.map((t) => t.task.title),
    ['면세점 구경'],
  );
});

test('Explicit per-line layer array overrides prefix/indent inference', () => {
  const text = [
    '커스텀 레이어 Flow',
    '시작일',
    '1~2주차 · 기초',
    '매주 월·금 10분 뛰기',
    '천천히 호흡 유지',
    '1일째 첫 걸음',
  ].join('\n');

  const layers: FlowLineLayer[] = ['title', 'anchor', 'phase', 'task', 'note', 'task'];
  const doc = parseFlowText(text, layers);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.title, '커스텀 레이어 Flow');
  assert.equal(doc.anchorName, '시작일');
  assert.equal(doc.phases.length, 1);
  assert.equal(doc.phases[0].title, '기초');
  assert.equal(doc.phases[0].tasks.length, 2);
  assert.equal(doc.phases[0].tasks[0].title, '10분 뛰기');
  assert.equal(doc.phases[0].tasks[0].notes[0].text, '천천히 호흡 유지');
  assert.equal(doc.phases[0].tasks[0].notes[0].kind, 'text');
  assert.deepEqual(resolved.phases[0].tasks[0].dates, [
    '2026-12-04',
    '2026-12-07',
    '2026-12-11',
    '2026-12-14',
  ]);
  assert.deepEqual(resolved.phases[0].tasks[1].dates, ['2026-12-03']);
});

test('§7 Example A: 처음 달리기 6주 (anchor 2026-12-03) end-to-end', () => {
  const text = [
    '처음 달리기 6주',
    '기준 날: 시작하는 날',
    '',
    '● 1~2주차 · 걷기와 달리기 섞기',
    '  ☐ 매주 월·수·금 1분 달리기 + 2분 걷기 8번',
    '      주의: 말할 수 있는 속도로',
    '  ☐ 1일째 러닝화 신고 5분 걸어 보기',
    '● 3~4주차 · 달리는 시간 늘리기',
    '  ☐ 매주 월·수·금 3분 달리기 + 1분 걷기 6번',
    '  ☐ 매주 일 30분 빠르게 걷기',
    '● 5~6주차 · 쉬지 않고 달리기',
    '  ☐ 매주 월·금 15~20분 달리기',
    '  ☐ 42일째 30분 쉬지 않고 달려 보기',
    '준비물',
    '  ☐ 러닝화 고르기',
    '      - 발볼 넓은 것',
    '      - 저녁에 신어 보기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.title, '처음 달리기 6주');
  assert.equal(doc.anchorName, '시작하는 날');
  assert.equal(doc.phases.length, 4);
  assert.equal(doc.unphasedTasks.length, 0);
  assert.equal(doc.tasks.length, 7);

  // Phase ranges
  assert.deepEqual(resolved.phases[0].range, { start: '2026-12-03', end: '2026-12-16' });
  assert.equal(resolved.phases[0].phase.title, '걷기와 달리기 섞기');
  assert.deepEqual(resolved.phases[1].range, { start: '2026-12-17', end: '2026-12-30' });
  assert.equal(resolved.phases[1].phase.title, '달리는 시간 늘리기');
  assert.deepEqual(resolved.phases[2].range, { start: '2026-12-31', end: '2027-01-13' });
  assert.equal(resolved.phases[2].phase.title, '쉬지 않고 달리기');
  assert.equal(resolved.phases[3].range, null);
  assert.equal(resolved.phases[3].phase.title, '준비물');

  // Task 1: 매주 월·수·금 (1~2주차) -> 6회
  const t1 = resolved.tasks[0];
  assert.equal(t1.task.title, '1분 달리기 + 2분 걷기 8번');
  assert.equal(t1.task.phaseTitle, '걷기와 달리기 섞기');
  assert.deepEqual(
    t1.task.notes.map((n) => ({ kind: n.kind, text: n.text })),
    [{ kind: 'caution', text: '주의: 말할 수 있는 속도로' }],
  );
  assert.equal(t1.schedule.kind, 'repeat');
  assert.deepEqual(t1.dates, [
    '2026-12-04',
    '2026-12-07',
    '2026-12-09',
    '2026-12-11',
    '2026-12-14',
    '2026-12-16',
  ]);

  // Task 2: 1일째 -> 2026-12-03
  const t2 = resolved.tasks[1];
  assert.equal(t2.task.title, '러닝화 신고 5분 걸어 보기');
  assert.deepEqual(t2.schedule, { kind: 'day', date: '2026-12-03' });
  assert.deepEqual(t2.dates, ['2026-12-03']);

  // Task 3: 매주 월·수·금 (3~4주차) -> 6회 (12/18~12/30, incl. 12/25)
  const t3 = resolved.tasks[2];
  assert.equal(t3.task.title, '3분 달리기 + 1분 걷기 6번');
  assert.equal(t3.schedule.kind, 'repeat');
  assert.deepEqual(t3.dates, [
    '2026-12-18',
    '2026-12-21',
    '2026-12-23',
    '2026-12-25',
    '2026-12-28',
    '2026-12-30',
  ]);

  // Task 4: 매주 일 (3~4주차) -> 2회 (12/20, 12/27)
  const t4 = resolved.tasks[3];
  assert.equal(t4.task.title, '30분 빠르게 걷기');
  assert.equal(t4.schedule.kind, 'repeat');
  assert.deepEqual(t4.dates, ['2026-12-20', '2026-12-27']);

  // Task 5: 매주 월·금 (5~6주차) -> 4회 (1/1, 1/4, 1/8, 1/11)
  const t5 = resolved.tasks[4];
  assert.equal(t5.task.title, '15~20분 달리기');
  assert.equal(t5.schedule.kind, 'repeat');
  assert.deepEqual(t5.dates, ['2027-01-01', '2027-01-04', '2027-01-08', '2027-01-11']);

  // Task 6: 42일째 -> 2027-01-13
  const t6 = resolved.tasks[5];
  assert.equal(t6.task.title, '30분 쉬지 않고 달려 보기');
  assert.deepEqual(t6.schedule, { kind: 'day', date: '2027-01-13' });
  assert.deepEqual(t6.dates, ['2027-01-13']);

  // Task 7: 러닝화 고르기 -> 날짜 없음 + two bullet notes
  const t7 = resolved.tasks[6];
  assert.equal(t7.task.title, '러닝화 고르기');
  assert.equal(t7.task.phaseTitle, '준비물');
  assert.deepEqual(
    t7.task.notes.map((n) => ({ kind: n.kind, content: n.content })),
    [
      { kind: 'bullet', content: '발볼 넓은 것' },
      { kind: 'bullet', content: '저녁에 신어 보기' },
    ],
  );
  assert.deepEqual(t7.schedule, { kind: 'none', reason: 'no-timing' });
  assert.deepEqual(t7.dates, []);
  assert.deepEqual(
    resolved.undatedTasks.map((t) => t.task.title),
    ['러닝화 고르기'],
  );
});

test('§7 Example B: 첫 10km 대회 준비 (anchor 2027-03-07) end-to-end', () => {
  const text = [
    '첫 10km 대회 준비',
    '기준 날: 대회 날',
    '',
    '● 4~3주 전 · 거리 늘리기',
    '  ☐ 매주 화·목 5km',
    '  ☐ 매주 토 8km 천천히',
    '● 2~1주 전 · 힘 아끼기',
    '  ☐ D-8 9km 실전처럼 뛰어 보기',
    '  ☐ 전날 배번호·러닝화 챙기기',
    '대회와 회복',
    '  ☐ 당일 10km 완주',
    '  ☐ 다음 날 20분 걷기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  assert.equal(doc.title, '첫 10km 대회 준비');
  assert.equal(doc.anchorName, '대회 날');
  assert.equal(doc.phases.length, 3);
  assert.equal(doc.tasks.length, 6);
  assert.equal(resolved.undatedTasks.length, 0);

  // Phase ranges
  assert.deepEqual(resolved.phases[0].range, { start: '2027-02-07', end: '2027-02-20' });
  assert.equal(resolved.phases[0].phase.title, '거리 늘리기');
  assert.deepEqual(resolved.phases[1].range, { start: '2027-02-21', end: '2027-03-06' });
  assert.equal(resolved.phases[1].phase.title, '힘 아끼기');
  assert.equal(resolved.phases[2].range, null);
  assert.equal(resolved.phases[2].phase.title, '대회와 회복');

  // Task 1: 매주 화·목 5km -> 2/9, 2/11, 2/16, 2/18 (4회)
  assert.equal(resolved.tasks[0].task.title, '5km');
  assert.deepEqual(resolved.tasks[0].dates, [
    '2027-02-09',
    '2027-02-11',
    '2027-02-16',
    '2027-02-18',
  ]);

  // Task 2: 매주 토 8km 천천히 -> 2/13, 2/20 (2회)
  assert.equal(resolved.tasks[1].task.title, '8km 천천히');
  assert.deepEqual(resolved.tasks[1].dates, ['2027-02-13', '2027-02-20']);

  // Task 3: D-8 9km 실전처럼 뛰어 보기 -> 2/27
  assert.equal(resolved.tasks[2].task.title, '9km 실전처럼 뛰어 보기');
  assert.deepEqual(resolved.tasks[2].schedule, { kind: 'day', date: '2027-02-27' });

  // Task 4: 전날 배번호·러닝화 챙기기 -> 3/6
  assert.equal(resolved.tasks[3].task.title, '배번호·러닝화 챙기기');
  assert.deepEqual(resolved.tasks[3].schedule, { kind: 'day', date: '2027-03-06' });

  // Task 5: 당일 10km 완주 -> 3/7
  assert.equal(resolved.tasks[4].task.title, '10km 완주');
  assert.deepEqual(resolved.tasks[4].schedule, { kind: 'day', date: '2027-03-07' });

  // Task 6: 다음 날 20분 걷기 -> 3/8
  assert.equal(resolved.tasks[5].task.title, '20분 걷기');
  assert.deepEqual(resolved.tasks[5].schedule, { kind: 'day', date: '2027-03-08' });
});

test('Deeper-indented plain notes, timing spans, and invalid anchor validation', () => {
  const text = [
    '세부 메모 확인',
    '기준 날: 시작일',
    '',
    '● 1주차 · 시작',
    '  ☐ 1일째 가볍게 걷기',
    '      무리하지 않고 천천히',
    '준비물',
    '☐ 물통 챙기기',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.equal(doc.phases.length, 2);
  assert.equal(doc.phases[1].title, '준비물');
  assert.equal(doc.phases[1].tasks[0].title, '물통 챙기기');

  const firstTask = doc.phases[0].tasks[0];
  assert.equal(firstTask.notes.length, 1);
  assert.equal(firstTask.notes[0].kind, 'text');
  assert.equal(firstTask.notes[0].content, '무리하지 않고 천천히');
  assert.ok(firstTask.timing);
  assert.equal(
    firstTask.text.slice(firstTask.timing.start, firstTask.timing.end),
    firstTask.timing.raw,
  );

  const invalidResolved = resolveDates(doc, '2026-02-30');
  assert.equal(invalidResolved.anchor, null);
  assert.equal(invalidResolved.warnings.length, 1);
  assert.equal(invalidResolved.warnings[0].code, 'invalid-anchor');
  assert.equal(invalidResolved.undatedTasks.length, doc.tasks.length);
  for (const rt of invalidResolved.tasks) {
    assert.deepEqual(rt.schedule, { kind: 'none', reason: 'invalid-anchor' });
  }
});

test('Pass 2 #1: Korean particles after recognized tokens (while rejecting noun-gluing)', () => {
  const text = [
    '조사 허용 테스트',
    '기준 날: 대회 날',
    '',
    '☐ 2주 전에 예약',
    '☐ 당일에 10km 완주',
    '☐ 전날에 짐 챙기기',
    '☐ 3일 전까지 제출',
    '☐ 1주차부터 시작',
    '☐ 당일에는 휴식',
    '☐ 전날엔 일찍 자기',
    '☐ 1주차의 목표 정리',
    '☐ 2주 전쯤 중간 점검',
    '☐ 1주차안에 장비 구입',
    '☐ 2주차전에 준비 끝내기',
    '☐ 1주차에서 속도 확인',
    '☐ 1~2주차동안 기초 다지기',
    '☐ D-7까지 접수 완료',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  assert.deepEqual(
    resolved.tasks.map((t) => ({
      raw: t.task.timing?.raw,
      title: t.task.title,
      dates: t.dates,
      range: t.range,
    })),
    [
      { raw: '2주 전', title: '예약', dates: ['2027-02-21'], range: null },
      { raw: '당일', title: '10km 완주', dates: ['2027-03-07'], range: null },
      { raw: '전날', title: '짐 챙기기', dates: ['2027-03-06'], range: null },
      { raw: '3일 전', title: '제출', dates: ['2027-03-04'], range: null },
      { raw: '1주차', title: '시작', dates: [], range: { start: '2027-03-07', end: '2027-03-13' } },
      { raw: '당일', title: '휴식', dates: ['2027-03-07'], range: null },
      { raw: '전날', title: '일찍 자기', dates: ['2027-03-06'], range: null },
      { raw: '1주차', title: '목표 정리', dates: [], range: { start: '2027-03-07', end: '2027-03-13' } },
      { raw: '2주 전', title: '중간 점검', dates: ['2027-02-21'], range: null },
      { raw: '1주차', title: '장비 구입', dates: [], range: { start: '2027-03-07', end: '2027-03-13' } },
      { raw: '2주차', title: '준비 끝내기', dates: [], range: { start: '2027-03-14', end: '2027-03-20' } },
      { raw: '1주차', title: '속도 확인', dates: [], range: { start: '2027-03-07', end: '2027-03-13' } },
      { raw: '1~2주차', title: '기초 다지기', dates: [], range: { start: '2027-03-07', end: '2027-03-20' } },
      { raw: 'D-7', title: '접수 완료', dates: ['2027-02-28'], range: null },
    ],
  );

  // Noun-gluing and particles glued into longer words must still be rejected
  assert.equal(parseTiming('1주차장 청소하기', 'task'), null);
  assert.equal(parseTiming('전날씨 확인', 'task'), null);
  assert.equal(parseTiming('전날에어컨 청소', 'task'), null);
  assert.equal(parseTiming('1주차의미 파악', 'task'), null);
  assert.equal(parseTiming('당일치기 여행', 'task'), null);
  assert.equal(parseTiming('목에 파스 붙이기', 'task'), null);
  assert.equal(parseTiming('일에 집중하기', 'task'), null);
});

test('Pass 2 #2: Rule 5 매주 accepts spaces, commas, and 요일 on each weekday', () => {
  const text = [
    '매주 변형 테스트',
    '기준 날: 시작 날',
    '',
    '● 1주차 · 루틴',
    '  ☐ 매주 월 수 금 달리기',
    '  ☐ 매주 월요일, 수요일 스트레칭',
    '  ☐ 매주 화, 목, 토에 5km',
    '  ☐ 매주 월요일 수요일 금요일 코어',
    '  ☐ 매주 월요일 목 스트레칭',
    '  ☐ 매주 월 수목원 산책',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // 1주차 = 2026-12-03(Thu) ~ 2026-12-09(Wed)

  const tasks = resolved.phases[0].tasks;
  assert.deepEqual(tasks[0].dates, ['2026-12-04', '2026-12-07', '2026-12-09']);
  assert.equal(tasks[0].task.title, '달리기');

  assert.deepEqual(tasks[1].dates, ['2026-12-07', '2026-12-09']);
  assert.equal(tasks[1].task.title, '스트레칭');

  assert.deepEqual(tasks[2].dates, ['2026-12-03', '2026-12-05', '2026-12-08']);
  assert.equal(tasks[2].task.title, '5km');

  assert.deepEqual(tasks[3].dates, ['2026-12-04', '2026-12-07', '2026-12-09']);
  assert.equal(tasks[3].task.title, '코어');

  // After full "월요일" + space, bare "목" is left as part of "목 스트레칭"
  assert.deepEqual(tasks[4].dates, ['2026-12-07']);
  assert.equal(tasks[4].task.title, '목 스트레칭');

  // "수목원" is glued Hangul, so stops at "매주 월"
  assert.deepEqual(tasks[5].dates, ['2026-12-07']);
  assert.equal(tasks[5].task.title, '수목원 산책');

  // Glued "수목원" right after 매주 must still fail
  assert.equal(parseTiming('매주 수목원 산책', 'task'), null);
});

test('Pass 2 #3: Rule 2 hyphen range "4-3주 전" and calendar-month "2달 전" on phase vs clamped day on task', () => {
  const text = [
    'Rule 2 보강',
    '기준 날: 대회 날',
    '',
    '● 4-3주 전 · 거리 늘리기',
    '  ☐ 4-3주 전 주간 체크',
    '● 2달 전 · 조기 접수',
    '  ☐ 2달 전 참가 신청',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  // "4-3주 전" resolves identically to "4~3주 전" (D-28 ~ D-15)
  assert.deepEqual(resolved.phases[0].range, { start: '2027-02-07', end: '2027-02-20' });
  assert.equal(resolved.phases[0].phase.title, '거리 늘리기');
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, {
    kind: 'range',
    start: '2027-02-07',
    end: '2027-02-20',
    inherited: false,
  });

  // On a phase line, "2달 전" from 2027-03-07 is calendar January 2027 (2027-01-01 ~ 2027-01-31),
  // not a rolling 30-day window (2027-01-07 ~ 2027-02-06).
  assert.deepEqual(resolved.phases[1].range, { start: '2027-01-01', end: '2027-01-31' });
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, { kind: 'day', date: '2027-01-07' });

  // Task-line month-end clamp preserved (2026-04-30 minus 2 months -> 2026-02-28)
  const clampDoc = parseFlowText('월말 보정\n기준 날: 마감\n\n☐ 2달 전 사전 접수');
  const clampResolved = resolveDates(clampDoc, '2026-04-30');
  assert.deepEqual(clampResolved.tasks[0].schedule, { kind: 'day', date: '2026-02-28' });
});

test('Pass 2 #4: D-day matches case-insensitively ("D-DAY", "D-Day", "d-day")', () => {
  const text = [
    'D-day 대소문자',
    '기준 날: 대회 날',
    '',
    '☐ D-DAY 10km 완주',
    '☐ D-Day 행사 시작',
    '☐ d-day 사진 찍기',
    '☐ D-DAY에 완주 메달 받기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2027-03-07');

  assert.deepEqual(
    resolved.tasks.map((t) => ({
      raw: t.task.timing?.raw,
      kind: t.task.timing?.kind,
      title: t.task.title,
      dates: t.dates,
    })),
    [
      { raw: 'D-DAY', kind: 'anchor-day', title: '10km 완주', dates: ['2027-03-07'] },
      { raw: 'D-Day', kind: 'anchor-day', title: '행사 시작', dates: ['2027-03-07'] },
      { raw: 'd-day', kind: 'anchor-day', title: '사진 찍기', dates: ['2027-03-07'] },
      { raw: 'D-DAY', kind: 'anchor-day', title: '완주 메달 받기', dates: ['2027-03-07'] },
    ],
  );
});

test('Pass 2 #5: Zero is rejected for 주차, 일째/일차, and 일마다', () => {
  assert.equal(parseTiming('0주차 준비', 'phase'), null);
  assert.equal(parseTiming('0~2주차 준비', 'phase'), null);
  assert.equal(parseTiming('0주차 월 운동', 'task'), null);
  assert.equal(parseTiming('0일째 시작', 'task'), null);
  assert.equal(parseTiming('0일차 확인', 'task'), null);
  assert.equal(parseTiming('0일마다 반복', 'task'), null);

  const text = [
    '0 입력 무시 테스트',
    '기준 날: 시작 날',
    '',
    '☐ 0주차 준비',
    '☐ 0일째 시작',
    '☐ 0일마다 스트레칭',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.deepEqual(
    doc.tasks.map((t) => ({ title: t.title, timing: t.timing })),
    [
      { title: '0주차 준비', timing: null },
      { title: '0일째 시작', timing: null },
      { title: '0일마다 스트레칭', timing: null },
    ],
  );
  assert.equal(resolved.undatedTasks.length, 3);
});

test('Pass 2 #6: Rule 6 bare weekday ordinary-word guard, mid-line matching, and phase-width resolution', () => {
  const text = [
    '규칙 6 보강',
    '기준 날: 시작 날',
    '',
    '● 1주차 · 첫 주',
    '  ☐ 일 정리하기',
    '  ☐ 목 스트레칭',
    '  ☐ 오전 토 8km',
    '  ☐ 오후 월 · 하체 운동',
    '  ☐ 아침 목 스트레칭',
    '  ☐ 목 · 하체 운동',
    '● 1~2주차 · 두 주',
    '  ☐ 1주차 월 코어 운동',
    '  ☐ 오전 토 8km',
    '준비물',
    '  ☐ 1주차 월 장비 점검',
    '  ☐ 토 8km',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // 1주차 = 2026-12-03(Thu) ~ 2026-12-09(Wed)

  const p0 = resolved.phases[0].tasks;
  // Ordinary words at start of line are NOT parsed as weekdays -> inherit 1주차 range
  assert.equal(p0[0].task.timing, null);
  assert.equal(p0[0].task.title, '일 정리하기');
  assert.deepEqual(p0[0].schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-09',
    inherited: true,
  });

  assert.equal(p0[1].task.timing, null);
  assert.equal(p0[1].task.title, '목 스트레칭');
  assert.deepEqual(p0[1].schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-09',
    inherited: true,
  });

  // Mid-line bare weekday followed by space + number -> resolves inside 1주차
  assert.equal(p0[2].task.timing?.kind, 'weekday-in-week');
  assert.equal(p0[2].task.timing?.raw, '토');
  assert.equal(p0[2].task.title, '오전 8km');
  assert.deepEqual(p0[2].schedule, { kind: 'day', date: '2026-12-05' });

  // Mid-line bare weekday followed by explicit separator -> resolves inside 1주차
  assert.equal(p0[3].task.timing?.kind, 'weekday-in-week');
  assert.equal(p0[3].task.timing?.raw, '월');
  assert.equal(p0[3].task.title, '오후 하체 운동');
  assert.deepEqual(p0[3].schedule, { kind: 'day', date: '2026-12-07' });

  // Mid-line ordinary word "아침 목 스트레칭" is rejected
  assert.equal(p0[4].task.timing, null);
  assert.equal(p0[4].task.title, '아침 목 스트레칭');

  // Explicit separator disambiguates "목 · 하체 운동" as Thursday
  assert.equal(p0[5].task.timing?.kind, 'weekday-in-week');
  assert.equal(p0[5].task.title, '하체 운동');
  assert.deepEqual(p0[5].schedule, { kind: 'day', date: '2026-12-03' });

  // Under a 2-week phase:
  const p1 = resolved.phases[1].tasks;
  // "1주차 월" binds to its own week (week 1 Monday = 2026-12-07)
  assert.deepEqual(p1[0].schedule, { kind: 'day', date: '2026-12-07' });
  // Bare mid-line "토" cannot resolve under a 2-week phase -> undated with reason
  assert.deepEqual(p1[1].schedule, { kind: 'none', reason: 'phase-not-single-week' });

  // Under an untimed phase:
  const p2 = resolved.phases[2].tasks;
  // "1주차 월" still binds to its own week
  assert.deepEqual(p2[0].schedule, { kind: 'day', date: '2026-12-07' });
  // Bare "토" goes to undated with missing-phase-range
  assert.deepEqual(p2[1].schedule, { kind: 'none', reason: 'missing-phase-range' });

  // Additional mid-line ordinary-word guards
  assert.equal(parseTiming('중요한 일 정리하기', 'task'), null);
  assert.equal(parseTiming('10분 이상 뛸 수 있게 연습하기', 'task'), null);
  assert.equal(parseTiming('어깨 목 풀기', 'task'), null);
  assert.equal(parseTiming('할 일 3가지 정리', 'task'), null);
  assert.equal(parseTiming('3 월 5일 회의', 'task'), null);
});

test('Pass 3 #1 (P1): linear scan on long digit runs without quadratic backtracking', () => {
  const input = '1'.repeat(16_000) + 'x 2주차 2주 전 2일째 2일마다';
  const t0 = performance.now();
  const timing = parseTiming(input, 'task');
  const elapsedMs = performance.now() - t0;

  assert.ok(timing);
  assert.equal(timing.kind, 'week-number');
  assert.equal(timing.raw, '2주차');
  assert.equal(timing.start, 16_002);
  assert.ok(elapsedMs < 100, `Expected linear scan (<100ms), took ${elapsedMs.toFixed(1)}ms`);
});

test('Pass 3 #2 (P2): out-of-range offsets reject per line without throwing or aborting other lines', () => {
  const text = [
    '범위 초과 테스트',
    '기준 날: 시작 날',
    '',
    '☐ D+99999999 점검',
    '☐ 당일 정상 할 일',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(resolved.tasks.length, 2);
  assert.deepEqual(resolved.tasks[0].schedule, { kind: 'none', reason: 'out-of-range' });
  assert.deepEqual(resolved.tasks[0].dates, []);
  assert.deepEqual(resolved.tasks[1].schedule, { kind: 'day', date: '2026-12-03' });
  assert.deepEqual(resolved.tasks[1].dates, ['2026-12-03']);
  assert.equal(resolved.undatedTasks.length, 1);

  // Out-of-range phase also does not throw and leaves subsequent phases intact
  const phaseDoc = parseFlowText(
    ['단계 범위 초과', '기준 날: 시작 날', '', '● D+99999999 먼 미래', '  ☐ 준비', '● 1주차 · 정상', '  ☐ 당일 실행'].join('\n'),
  );
  const phaseResolved = resolveDates(phaseDoc, '2026-12-03');
  assert.equal(phaseResolved.phases[0].range, null);
  assert.equal(phaseResolved.phases[0].rangeError, 'out-of-range');
  assert.deepEqual(phaseResolved.phases[0].tasks[0].schedule, { kind: 'none', reason: 'out-of-range' });
  assert.deepEqual(phaseResolved.phases[1].range, { start: '2026-12-03', end: '2026-12-09' });
  assert.deepEqual(phaseResolved.phases[1].tasks[0].schedule, { kind: 'day', date: '2026-12-03' });
});

test('Pass 3 #3 (P2): ranges with zero and decimals must not partially match', () => {
  const text = [
    '부분 일치 방지 테스트',
    '기준 날: 시작 날',
    '',
    '☐ 0~2주차 월 운동',
    '☐ 1.5주 전 예약',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.tasks[0].timing, null);
  assert.equal(doc.tasks[0].title, '0~2주차 월 운동');
  assert.deepEqual(resolved.tasks[0].schedule, { kind: 'none', reason: 'no-timing' });

  assert.equal(doc.tasks[1].timing, null);
  assert.equal(doc.tasks[1].title, '1.5주 전 예약');
  assert.deepEqual(resolved.tasks[1].schedule, { kind: 'none', reason: 'no-timing' });

  // Additional partial-match guards
  assert.equal(parseTiming('0 ~ 2주차 월 운동', 'task'), null);
  assert.equal(parseTiming('0-2주 전 예약', 'task'), null);
  assert.equal(parseTiming('1.5주차 준비', 'phase'), null);
  assert.equal(parseTiming('D-1.5 점검', 'task'), null);
});

test('Pass 3 #4 (P2): 매주 space-separated ordinary-word guard and mixed 요일 lists', () => {
  const text = [
    '매주 요일 목록 보강',
    '기준 날: 시작 날',
    '',
    '● 1주차 · 루틴',
    '  ☐ 매주 월 목 스트레칭',
    '  ☐ 매주 월요일 수 금 달리기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // 1주차 = 2026-12-03(Thu) ~ 2026-12-09(Wed)

  const [neck, mixed] = resolved.phases[0].tasks;
  // "목 스트레칭" must not consume "목" as Thursday
  assert.deepEqual(neck.dates, ['2026-12-07']);
  assert.equal(neck.task.title, '목 스트레칭');

  // "매주 월요일 수 금 달리기" keeps 수·금
  assert.deepEqual(mixed.dates, ['2026-12-04', '2026-12-07', '2026-12-09']);
  assert.equal(mixed.task.title, '달리기');
});

test('Pass 3 #5 (P2): cap phase range and repeat date expansion', () => {
  const hugeDoc = parseFlowText(['초대형 범위', '기준 날: 시작 날', '', '● 1~52000주차', '  ☐ 매일 달리기'].join('\n'));
  const t0 = performance.now();
  const hugeResolved = resolveDates(hugeDoc, '2026-12-03');
  const elapsedMs = performance.now() - t0;

  assert.equal(hugeResolved.phases[0].range, null);
  assert.equal(hugeResolved.phases[0].rangeError, 'range-too-large');
  assert.deepEqual(hugeResolved.phases[0].tasks[0].schedule, { kind: 'none', reason: 'range-too-large' });
  assert.deepEqual(hugeResolved.phases[0].tasks[0].dates, []);
  assert.equal(hugeResolved.undatedTasks.length, 1);
  assert.ok(elapsedMs < 50, `Expected fast rejection (<50ms), took ${elapsedMs.toFixed(1)}ms`);

  // 60-week phase (420 days) is within phase cap, but daily repeat (420 dates > 400) is rejected with reason
  const capDoc = parseFlowText(
    [
      '반복 상한 테스트',
      '기준 날: 시작 날',
      '',
      '● 1~60주차 · 장기 계획',
      '  ☐ 매일 달리기',
      '  ☐ 매주 월·수·금 달리기',
    ].join('\n'),
  );
  const capResolved = resolveDates(capDoc, '2026-12-03');
  assert.ok(capResolved.phases[0].range);
  assert.deepEqual(capResolved.phases[0].tasks[0].schedule, {
    kind: 'none',
    reason: 'repeat-limit-exceeded',
  });
  assert.deepEqual(capResolved.phases[0].tasks[0].dates, []);
  assert.equal(capResolved.phases[0].tasks[1].schedule.kind, 'repeat');
  assert.equal(capResolved.phases[0].tasks[1].dates.length, 180);
});

test('Pass 3 #6 (P3): fullwidth colon in bare weekday detection', () => {
  const text = [
    '전각 콜론 테스트',
    '기준 날: 시작 날',
    '',
    '● 1주차',
    '  ☐ 목：코어 운동',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // Thu

  const task = resolved.phases[0].tasks[0];
  assert.equal(task.task.timing?.kind, 'weekday-in-week');
  assert.equal(task.task.timing?.raw, '목');
  assert.equal(task.task.title, '코어 운동');
  assert.deepEqual(task.schedule, { kind: 'day', date: '2026-12-03' });
  assert.deepEqual(task.dates, ['2026-12-03']);
});

test('Pass 4 #1 (P2): strict mid-line bare weekday rejects Korean prose like "어깨랑 목 주변에 온찜질하기"', () => {
  const text = [
    '온찜질 테스트',
    '기준 날: 시작 날',
    '',
    '● 1주차',
    '  ☐ 어깨랑 목 주변에 온찜질하기',
    '  ☐ 오전 목: 코어 운동',
    '  ☐ 오전 목：코어 운동',
    '  ☐ 오전 목 · 코어 운동',
    '  ☐ 오전 토 8km',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03'); // 1주차 = 2026-12-03(Thu) ~ 2026-12-09(Wed)

  const tasks = resolved.phases[0].tasks;
  // Mid-line bare "목" in ordinary Korean prose must NOT match Thursday -> inherits 1주차 range
  assert.equal(tasks[0].task.timing, null);
  assert.equal(tasks[0].task.title, '어깨랑 목 주변에 온찜질하기');
  assert.deepEqual(tasks[0].schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-09',
    inherited: true,
  });
  assert.deepEqual(tasks[0].dates, []);

  // Mid-line bare weekday with explicit separators or space + digit still resolves
  assert.equal(tasks[1].task.timing?.kind, 'weekday-in-week');
  assert.equal(tasks[1].task.title, '오전 코어 운동');
  assert.deepEqual(tasks[1].schedule, { kind: 'day', date: '2026-12-03' });

  assert.equal(tasks[2].task.timing?.kind, 'weekday-in-week');
  assert.equal(tasks[2].task.title, '오전 코어 운동');
  assert.deepEqual(tasks[2].schedule, { kind: 'day', date: '2026-12-03' });

  assert.equal(tasks[3].task.timing?.kind, 'weekday-in-week');
  assert.equal(tasks[3].task.title, '오전 코어 운동');
  assert.deepEqual(tasks[3].schedule, { kind: 'day', date: '2026-12-03' });

  assert.equal(tasks[4].task.timing?.kind, 'weekday-in-week');
  assert.equal(tasks[4].task.title, '오전 8km');
  assert.deepEqual(tasks[4].schedule, { kind: 'day', date: '2026-12-05' });

  // Mid-line bare weekdays without explicit separator or space+digit remain plain text
  assert.equal(parseTiming('오후 월 하체 운동', 'task'), null);
  assert.equal(parseTiming('어깨랑 목 주변에 온찜질하기', 'task'), null);
  assert.equal(parseTiming('할 일: 정리하기', 'task'), null);
  assert.equal(parseTiming('목 주변에 온찜질하기', 'task'), null);
});

test('Pass 4 #2 (P2): reject numeric tails after slash, spaced fraction, or thousands comma', () => {
  const text = [
    '분수 및 천 단위 쉼표 테스트',
    '기준 날: 기준일',
    '',
    '☐ 1 / 2주 전쯤 작성한 초안 다시 읽기',
    '☐ 1,500일 전 기록 확인하기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.tasks[0].timing, null);
  assert.equal(doc.tasks[0].title, '1 / 2주 전쯤 작성한 초안 다시 읽기');
  assert.deepEqual(resolved.tasks[0].schedule, { kind: 'none', reason: 'no-timing' });
  assert.deepEqual(resolved.tasks[0].dates, []);

  assert.equal(doc.tasks[1].timing, null);
  assert.equal(doc.tasks[1].title, '1,500일 전 기록 확인하기');
  assert.deepEqual(resolved.tasks[1].schedule, { kind: 'none', reason: 'no-timing' });
  assert.deepEqual(resolved.tasks[1].dates, []);

  // Additional slash / spaced-fraction / thousands-comma guards
  assert.equal(parseTiming('1/2주 전 예약', 'task'), null);
  assert.equal(parseTiming('/2주 전 예약', 'task'), null);
  assert.equal(parseTiming('1 / 2주차 준비', 'phase'), null);
  assert.equal(parseTiming('1,500일째 점검', 'task'), null);
  assert.equal(parseTiming('1,500일마다 점검', 'task'), null);
  assert.equal(parseTiming('1,000,000일 전 기록', 'task'), null);
  assert.equal(parseTiming('D-1,500 점검', 'task'), null);
  assert.equal(parseTiming('D-1/2 점검', 'task'), null);

  // Legitimate comma/slash prose separators before timing still match
  assert.equal(parseTiming('준비, 2주 전 예약', 'task')?.raw, '2주 전');
  assert.equal(parseTiming('메모 / 2주 전 예약', 'task')?.raw, '2주 전');
});

test('Pass 5 #1: AnchorKind "none" skips all timing/repeat parsing and emits zero warnings', () => {
  const text = [
    '비상 대응 절차',
    '기준 없음',
    '',
    '경고등이 켜지면',
    '  ☐ 3일째 점검 기록 확인하기',
    '  ☐ 매주 월·수·금 상태 살피기',
    '  ☐ 주 3회 로그 남기기',
    '  ☐ 5월 점검표 열기',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.deepEqual(doc.anchor, { kind: 'none' });
  assert.equal(doc.anchorName, null);
  assert.equal(doc.phases.length, 1);
  assert.equal(doc.phases[0].timing, null);
  assert.equal(doc.phases[0].isCondition, true);

  for (const task of doc.tasks) {
    assert.equal(task.timing, null);
  }
  assert.deepEqual(
    doc.tasks.map((t) => t.title),
    [
      '3일째 점검 기록 확인하기',
      '매주 월·수·금 상태 살피기',
      '주 3회 로그 남기기',
      '5월 점검표 열기',
    ],
  );

  // Resolves without needing a date argument, and with explicit { kind: 'none' }
  const resolvedDefault = resolveDates(doc);
  const resolvedExplicit = resolveDates(doc, { kind: 'none' });
  for (const resolved of [resolvedDefault, resolvedExplicit]) {
    assert.equal(resolved.anchor, null);
    assert.deepEqual(resolved.anchorKind, { kind: 'none' });
    assert.equal(resolved.warnings.length, 0);
    assert.equal(resolved.phases[0].range, null);
    for (const rt of resolved.tasks) {
      assert.deepEqual(rt.schedule, { kind: 'none', reason: 'anchor-none' });
      assert.deepEqual(rt.dates, []);
      assert.equal(rt.range, null);
      assert.equal(rt.warning, undefined);
    }
  }

  assert.equal(parseTiming('3일째 확인', 'task', { anchorKind: 'none' }), null);
  assert.equal(parseTiming('매주 월·수·금 운동', 'task', { anchorKind: 'none' }), null);
});

test('Pass 5 #2: Condition phase headings (isCondition) detection without blocking prose', () => {
  assert.equal(isConditionHeading('체온이 평소보다 높으면'), true);
  assert.equal(isConditionHeading('경고등이 켜지면'), true);
  assert.equal(isConditionHeading('바로 병원에 가야 할 때'), true);
  assert.equal(isConditionHeading('열이 난다고 느껴질 때'), true);
  assert.equal(isConditionHeading('18세 미만일 때'), true);
  assert.equal(isConditionHeading('비가 오는 경우'), true);
  assert.equal(isConditionHeading('학생이라면'), true);

  assert.equal(isConditionHeading('준비물'), false);
  assert.equal(isConditionHeading('대회 직전과 회복'), false);
  assert.equal(isConditionHeading('대회 뒤 정리'), false);
  assert.equal(isConditionHeading('라면'), false);
  assert.equal(isConditionHeading('스마트폰 화면'), false);

  const text = [
    '조건 머리줄 확인',
    '기준 없음',
    '',
    '체온이 평소보다 높으면',
    '  ☐ 상태 기록하기',
    '경고등이 켜지면',
    '  ☐ 안내 책자 확인하기',
    '바로 병원에 가야 할 때',
    '  ☐ 가까운 진료 가능한 곳 확인하기',
    '준비물',
    '  ☐ 수첩 챙기기',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.deepEqual(
    doc.phases.map((p) => ({ title: p.title, isCondition: p.isCondition })),
    [
      { title: '체온이 평소보다 높으면', isCondition: true },
      { title: '경고등이 켜지면', isCondition: true },
      { title: '바로 병원에 가야 할 때', isCondition: true },
      { title: '준비물', isCondition: false },
    ],
  );

  // Timed phase is not flagged as a condition heading
  const timedDoc = parseFlowText('제목\n기준 날: 시작일\n\n● 1주차 · 시작할 때\n  ☐ 1일째 확인');
  assert.equal(timedDoc.phases[0].isCondition, false);
});

test('Pass 5 #3: Rule 7 (주 N회) per-week buckets, particles, boundaries, warnings, and ignoredTokens', () => {
  const text = [
    '주간 횟수 테스트',
    '기준 날: 시작하는 날',
    '',
    '● 1~2주차 · 기초 루틴',
    '  ☐ 주 3회 1분 달리기',
    '  ☐ 주 3회씩 스트레칭',
    '  ☐ 주 2회만 빠르게 걷기',
    '  ☐ 주 0회 무시 테스트',
    '  ☐ 주 8회 무시 테스트',
    '  ☐ 주 10회 무시 테스트',
    '  ☐ 우주 3회 관람',
    '  ☐ 주 3회전 연습',
    '● 주 3회 단계 줄에서는 무시됨',
    '  ☐ 주 3회 기간 없는 단계 아래',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  const p0 = resolved.phases[0].tasks;
  // "주 3회 1분 달리기" -> 2 week buckets, count 3, no fixed weekdays
  assert.equal(p0[0].task.timing?.kind, 'weekly-count');
  assert.equal(p0[0].task.title, '1분 달리기');
  assert.deepEqual(p0[0].dates, []);
  assert.deepEqual(p0[0].schedule, {
    kind: 'weekly-count',
    count: 3,
    weeks: [
      { start: '2026-12-03', end: '2026-12-09', count: 3 },
      { start: '2026-12-10', end: '2026-12-16', count: 3 },
    ],
    range: { start: '2026-12-03', end: '2026-12-16' },
  });

  // Particles attached to 주 N회 ("씩", "만") are stripped cleanly
  assert.equal(p0[1].task.timing?.kind, 'weekly-count');
  assert.equal(p0[1].task.title, '스트레칭');
  assert.equal(p0[2].task.timing?.kind, 'weekly-count');
  assert.equal(p0[2].task.title, '빠르게 걷기');

  // Out-of-range counts (0, 8, 10) and glued words are ignored -> inherit 1~2주차 range
  for (const idx of [3, 4, 5, 6, 7]) {
    assert.equal(p0[idx].task.timing, null);
    assert.deepEqual(p0[idx].schedule, {
      kind: 'range',
      start: '2026-12-03',
      end: '2026-12-16',
      inherited: true,
    });
  }

  // Ignored on phase line
  assert.equal(doc.phases[1].timing, null);
  assert.equal(resolved.phases[1].range, null);

  // Under untimed phase -> missing-phase-range + warning
  const warnTask = resolved.phases[1].tasks[0];
  assert.deepEqual(warnTask.schedule, { kind: 'none', reason: 'missing-phase-range' });
  assert.equal(warnTask.warning?.code, 'missing-phase-range');
  assert.equal(warnTask.warning?.message, '큰 단계 기간이 있어야 주별 횟수를 계산해요');
  assert.equal(resolved.warnings.length, 1);
  assert.equal(resolved.warnings[0].taskId, warnTask.task.id);

  // Non-7-day-multiple phase clamps the final weekly bucket
  const clampText = '월 구간\n기준 날: 마감일\n\n● 1개월 안에 · 정리\n  ☐ 주 2회 물건 정리';
  const clampResolved = resolveDates(parseFlowText(clampText), '2026-02-01'); // 2026-02-01 ~ 2026-03-01 (29 days)
  const clampSched = clampResolved.phases[0].tasks[0].schedule;
  assert.equal(clampSched.kind, 'weekly-count');
  if (clampSched.kind === 'weekly-count') {
    assert.equal(clampSched.weeks.length, 5);
    assert.deepEqual(clampSched.weeks[0], { start: '2026-02-01', end: '2026-02-07', count: 2 });
    assert.deepEqual(clampSched.weeks[4], { start: '2026-03-01', end: '2026-03-01', count: 1 });
  }
  assert.equal(clampResolved.warnings.length, 1);
  assert.equal(clampResolved.warnings[0].code, 'weekly-count-clamped');

  // ignoredTokens integration
  const ignoredDoc = parseFlowText('무시 테스트\n기준 날: 시작일\n\n● 1주차\n  ☐ 주 3회 1분 달리기', {
    ignoredTokens: ['주 3회'],
  });
  assert.equal(ignoredDoc.tasks[0].timing, null);
  assert.equal(ignoredDoc.tasks[0].title, '주 3회 1분 달리기');
});

test('Pass 5 #4: Phase variants ([선택] and [선택: 이름]) coexist with timing and expose variantGroups', () => {
  assert.deepEqual(parsePhaseVariant('[선택] 대회 뒤 정리'), {
    variant: { kind: 'optional' },
    text: '대회 뒤 정리',
    offset: 5,
  });
  assert.deepEqual(parsePhaseVariant('[선택: 목표] 처음 완주 · 2~1주 전'), {
    variant: { kind: 'choice', group: '목표' },
    text: '처음 완주 · 2~1주 전',
    offset: 9,
  });

  const text = [
    '선택 단계 테스트',
    '기준 날: 대회 날',
    '',
    '● [선택: 목표] 처음 완주 · 2~1주 전',
    '  ☐ D-8 8km 뛰어 보기',
    '● [선택: 목표] 1시간 안에 완주 · 2~1주 전',
    '  ☐ D-8 9km 뛰어 보기',
    '[선택: 수준] 초급',
    '  ☐ 가볍게 걷기',
    '[선택: 수준] 중급',
    '  ☐ 빠르게 걷기',
    '[선택] 대회 뒤 정리',
    '  ☐ 기록 메모하기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, { kind: 'date', label: '대회 날', exampleDate: '2027-03-07' });

  assert.equal(doc.phases.length, 5);
  assert.deepEqual(doc.phases[0].variant, { kind: 'choice', group: '목표' });
  assert.equal(doc.phases[0].title, '처음 완주');
  assert.ok(doc.phases[0].timing);
  assert.equal(
    doc.phases[0].text.slice(doc.phases[0].timing.start, doc.phases[0].timing.end),
    '2~1주 전',
  );
  assert.deepEqual(resolved.phases[0].range, { start: '2027-02-21', end: '2027-03-06' });
  assert.equal(doc.phases[0].tasks[0].phaseTitle, '처음 완주');

  assert.deepEqual(doc.phases[1].variant, { kind: 'choice', group: '목표' });
  assert.equal(doc.phases[1].title, '1시간 안에 완주');
  assert.deepEqual(resolved.phases[1].range, { start: '2027-02-21', end: '2027-03-06' });

  assert.deepEqual(doc.phases[4].variant, { kind: 'optional' });
  assert.equal(doc.phases[4].title, '대회 뒤 정리');

  // variantGroups & optionalPhases exposed for import toggling
  assert.deepEqual(
    doc.variantGroups.map((g) => ({ group: g.group, phaseIds: g.phaseIds, titles: g.phases.map((p) => p.title) })),
    [
      { group: '목표', phaseIds: ['phase-1', 'phase-2'], titles: ['처음 완주', '1시간 안에 완주'] },
      { group: '수준', phaseIds: ['phase-3', 'phase-4'], titles: ['초급', '중급'] },
    ],
  );
  assert.deepEqual(
    getVariantGroups(doc.phases).map((g) => g.group),
    ['목표', '수준'],
  );
  assert.deepEqual(
    doc.optionalPhases.map((p) => ({ id: p.id, title: p.title })),
    [{ id: 'phase-5', title: '대회 뒤 정리' }],
  );
});

test('Pass 5 #5: AnchorKind "calendar" (Rule 8) recognizes months only and isolates "date" mode', () => {
  const text = [
    '계절별 집 관리',
    '매년 달력',
    '',
    '● 5월 · 여름 준비',
    '  ☐ 에어컨 필터 청소',
    '  ☐ D-7 같은 상대 규칙은 무시됨',
    '● 매년 10월 · 겨울 준비',
    '  ☐ 보일러 점검',
    '[선택] 12월 · 연말 정리',
    '  ☐ 2월 난방비 정산 비교',
    '  ☐ 1주차 점검은 무시됨',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.deepEqual(doc.anchor, { kind: 'calendar' });
  assert.equal(doc.anchorName, null);

  const calAnchor: AnchorKind = { kind: 'calendar', year: 2026 };
  const resolved = resolveDates(doc, calAnchor);
  assert.equal(resolved.anchor, null);
  assert.deepEqual(resolved.anchorKind, calAnchor);
  assert.equal(resolved.warnings.length, 0);

  // 5월 phase -> 2026-05-01 ~ 2026-05-31
  assert.equal(doc.phases[0].title, '여름 준비');
  assert.equal(doc.phases[0].timing?.kind, 'calendar-month');
  assert.deepEqual(resolved.phases[0].range, { start: '2026-05-01', end: '2026-05-31' });
  // Untimed task inherits May range; "D-7" is ignored and also inherits May range
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, {
    kind: 'range',
    start: '2026-05-01',
    end: '2026-05-31',
    inherited: true,
  });
  assert.equal(doc.phases[0].tasks[1].timing, null);
  assert.equal(doc.phases[0].tasks[1].title, 'D-7 같은 상대 규칙은 무시됨');

  // 매년 10월 phase -> 2026-10-01 ~ 2026-10-31
  assert.equal(doc.phases[1].title, '겨울 준비');
  assert.equal(doc.phases[1].timing?.kind, 'calendar-month');
  if (doc.phases[1].timing?.kind === 'calendar-month') {
    assert.equal(doc.phases[1].timing.yearly, true);
  }
  assert.deepEqual(resolved.phases[1].range, { start: '2026-10-01', end: '2026-10-31' });

  // [선택] 12월 phase + task-level 2월
  assert.deepEqual(doc.phases[2].variant, { kind: 'optional' });
  assert.equal(doc.phases[2].title, '연말 정리');
  assert.deepEqual(resolved.phases[2].range, { start: '2026-12-01', end: '2026-12-31' });
  assert.equal(doc.phases[2].tasks[0].title, '난방비 정산 비교');
  assert.deepEqual(resolved.phases[2].tasks[0].schedule, {
    kind: 'range',
    start: '2026-02-01',
    end: '2026-02-28',
    inherited: false,
  });
  // Leap year check (2028)
  const leapResolved = resolveDates(doc, { kind: 'calendar', year: 2028 });
  assert.deepEqual(leapResolved.phases[2].tasks[0].schedule, {
    kind: 'range',
    start: '2028-02-01',
    end: '2028-02-29',
    inherited: false,
  });

  // 1주차 ignored in calendar mode
  assert.equal(doc.phases[2].tasks[1].timing, null);

  // Direct parseTiming isolation checks
  assert.equal(parseTiming('5월 에어컨 점검', 'task', { anchorKind: 'calendar' })?.kind, 'calendar-month');
  assert.equal(parseTiming('5월처럼 따뜻할 때', 'task', { anchorKind: 'date' }), null);
  assert.equal(parseTiming('5월 에어컨 점검', 'task', { anchorKind: 'date' }), null);
  assert.equal(parseTiming('5월처럼 따뜻할 때', 'task', { anchorKind: 'calendar' }), null);
  assert.equal(parseTiming('0월 점검', 'phase', { anchorKind: 'calendar' }), null);
  assert.equal(parseTiming('13월 점검', 'phase', { anchorKind: 'calendar' }), null);
  const zeroYearResolved = resolveDates(doc, { kind: 'calendar', year: 0 });
  assert.equal(zeroYearResolved.anchor, null);
  assert.equal(zeroYearResolved.warnings.length, 1);
  assert.equal(zeroYearResolved.warnings[0].code, 'invalid-anchor');
  assert.equal(zeroYearResolved.undatedTasks.length, doc.tasks.length);
});

test('Pass 5 #6: Rule 2 forward months (N달 뒤, N개월 뒤, N개월 안에) and 2nd-wave reserved guards', () => {
  const text = [
    '순산 달·개월 및 2차 예약 가드',
    '기준 날: 이사일',
    '',
    '● 1개월 뒤 · 사후 정리',
    '  ☐ 1달 뒤 주소 이전 재확인',
    '  ☐ 1개월 뒤 우편물 확인',
    '  ☐ 1개월 안에 전입신고',
    '  ☐ 2달 안에 확정일자 서류 정리',
    '2차 예약 문구',
    '  ☐ 끝낸 뒤 3개월마다 필터 교체',
    '  ☐ 끝낸 뒤 2주마다 청소하기',
    '  ☐ 끝낸 뒤 3일마다 물 갈기',
    '  ☐ 생후 4~6개월 초기 이유식',
    '  ☐ 생후 6개월 안에 영유아 검진',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-01-31');

  // 1개월 뒤 on phase -> from the anchor's day a month on, for a month (12/1 flow-dates; was the whole of February):
  // 1/31 + 1개월 = 2/28 (clamped), to the day before 1/31 + 2개월 (3/31)
  assert.deepEqual(resolved.phases[0].range, { start: '2026-02-28', end: '2026-03-30' });
  const p0 = resolved.phases[0].tasks;
  // 1달 뒤 / 1개월 뒤 on task -> clamped 2026-02-28
  assert.deepEqual(p0[0].schedule, { kind: 'day', date: '2026-02-28' });
  assert.equal(p0[0].task.title, '주소 이전 재확인');
  assert.deepEqual(p0[1].schedule, { kind: 'day', date: '2026-02-28' });
  assert.equal(p0[1].task.title, '우편물 확인');
  // 1개월 안에 / 2달 안에 -> anchor ~ anchor + N months
  assert.deepEqual(p0[2].schedule, {
    kind: 'range',
    start: '2026-01-31',
    end: '2026-02-28',
    inherited: false,
  });
  assert.equal(p0[2].task.title, '전입신고');
  assert.deepEqual(p0[3].schedule, {
    kind: 'range',
    start: '2026-01-31',
    end: '2026-03-31',
    inherited: false,
  });
  assert.equal(p0[3].task.title, '확정일자 서류 정리');

  // 2nd-wave reserved phrases pass through as plain text (no partial match)
  for (const rt of resolved.phases[1].tasks) {
    assert.equal(rt.task.timing, null);
    assert.deepEqual(rt.schedule, { kind: 'none', reason: 'no-timing' });
  }
  assert.equal(parseTiming('끝낸 뒤 3개월마다 필터 교체', 'task', { anchorKind: 'calendar' }), null);
  assert.equal(parseTiming('생후 4~6개월 초기 이유식', 'phase', { anchorKind: 'date' }), null);
  assert.equal(parseTiming('생후 4~6개월 초기 이유식', 'phase', { anchorKind: 'calendar' }), null);
});

test('Pass 5 #7: v2 Example 1 — 첫 10km 대회 준비 (anchor 2027-03-07) end-to-end', () => {
  const text = [
    '첫 10km 대회 준비',
    '기준 날: 대회 날',
    '',
    '● 4~3주 전 · 거리 늘리기',
    '  ☐ 주 2회 5km 가볍게 달리기',
    '  ☐ 매주 토 8km 천천히 달리기',
    '      주의: 속도를 올리지 말고 끝까지 걷지 않고 버티는 감각에 집중해요',
    '',
    '● [선택: 목표] 처음 완주 · 2~1주 전',
    '  ☐ 주 2회 4~5km 편하게 달리기',
    '  ☐ D-8 8km 무리 없이 뛰어 보기',
    '',
    '● [선택: 목표] 1시간 안에 완주 · 2~1주 전',
    '  ☐ 매주 수 4km 빠르게 달리기',
    '  ☐ D-8 9km 실전 속도로 뛰어 보기',
    '',
    '대회 직전과 회복',
    '  ☐ 전날 대회 짐 챙기기',
    '      - 배번호와 옷핀',
    '      - 평소 신던 러닝화와 양말',
    '      - 출발지 이동 시간과 물품 보관 위치 확인',
    '      주의: 새 신발이나 처음 입는 옷은 물집이 생길 수 있어요',
    '  ☐ 당일 10km 완주',
    '  ☐ 다음 날 20분 가볍게 걷기',
    '',
    '[선택] 대회 뒤 정리',
    '  ☐ 완주 기록과 컨디션 메모 남기기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, { kind: 'date', label: '대회 날', exampleDate: '2027-03-07' });

  assert.equal(doc.title, '첫 10km 대회 준비');
  assert.deepEqual(doc.anchor, { kind: 'date', label: '대회 날' });
  assert.equal(doc.anchorName, '대회 날');
  assert.equal(doc.phases.length, 5);
  assert.equal(doc.tasks.length, 10);
  assert.equal(resolved.warnings.length, 0);

  // Pick-one & optional phase metadata
  assert.equal(doc.variantGroups.length, 1);
  assert.equal(doc.variantGroups[0].group, '목표');
  assert.deepEqual(
    doc.variantGroups[0].phases.map((p) => p.title),
    ['처음 완주', '1시간 안에 완주'],
  );
  assert.deepEqual(
    doc.optionalPhases.map((p) => p.title),
    ['대회 뒤 정리'],
  );

  // Phase 0: 4~3주 전 (2027-02-07 ~ 2027-02-20)
  assert.deepEqual(resolved.phases[0].range, { start: '2027-02-07', end: '2027-02-20' });
  assert.equal(resolved.phases[0].tasks[0].task.title, '5km 가볍게 달리기');
  assert.deepEqual(resolved.phases[0].tasks[0].schedule, {
    kind: 'weekly-count',
    count: 2,
    weeks: [
      { start: '2027-02-07', end: '2027-02-13', count: 2 },
      { start: '2027-02-14', end: '2027-02-20', count: 2 },
    ],
    range: { start: '2027-02-07', end: '2027-02-20' },
  });
  assert.deepEqual(resolved.phases[0].tasks[0].dates, []);
  assert.equal(resolved.phases[0].tasks[1].task.title, '8km 천천히 달리기');
  assert.deepEqual(resolved.phases[0].tasks[1].dates, ['2027-02-13', '2027-02-20']);
  assert.equal(resolved.phases[0].tasks[1].task.notes[0].kind, 'caution');

  // Phase 1 & 2: [선택: 목표] 2~1주 전 (2027-02-21 ~ 2027-03-06)
  assert.deepEqual(resolved.phases[1].range, { start: '2027-02-21', end: '2027-03-06' });
  assert.equal(resolved.phases[1].tasks[0].task.title, '4~5km 편하게 달리기');
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, {
    kind: 'weekly-count',
    count: 2,
    weeks: [
      { start: '2027-02-21', end: '2027-02-27', count: 2 },
      { start: '2027-02-28', end: '2027-03-06', count: 2 },
    ],
    range: { start: '2027-02-21', end: '2027-03-06' },
  });
  assert.deepEqual(resolved.phases[1].tasks[1].dates, ['2027-02-27']);

  assert.deepEqual(resolved.phases[2].range, { start: '2027-02-21', end: '2027-03-06' });
  assert.deepEqual(resolved.phases[2].tasks[0].dates, ['2027-02-24', '2027-03-03']);
  assert.deepEqual(resolved.phases[2].tasks[1].dates, ['2027-02-27']);

  // Phase 3: 대회 직전과 회복
  assert.equal(resolved.phases[3].range, null);
  assert.deepEqual(resolved.phases[3].tasks[0].dates, ['2027-03-06']);
  assert.equal(resolved.phases[3].tasks[0].task.notes.length, 4);
  assert.deepEqual(
    resolved.phases[3].tasks[0].task.notes.map((n) => n.kind),
    ['bullet', 'bullet', 'bullet', 'caution'],
  );
  assert.deepEqual(resolved.phases[3].tasks[1].dates, ['2027-03-07']);
  assert.deepEqual(resolved.phases[3].tasks[2].dates, ['2027-03-08']);

  // Phase 4: [선택] 대회 뒤 정리 -> undated
  assert.deepEqual(resolved.phases[4].tasks[0].schedule, { kind: 'none', reason: 'no-timing' });
  assert.deepEqual(
    resolved.undatedTasks.map((t) => t.task.title),
    ['완주 기록과 컨디션 메모 남기기'],
  );
});

test('Pass 5 #8: v2 Example 2 — 처음 30분 달리기 6주 (anchor 2026-12-03) end-to-end', () => {
  const text = [
    '처음 30분 달리기 6주',
    '기준 날: 시작하는 날',
    '',
    '● 1~2주차 · 걷기와 달리기 섞기',
    '  ☐ 1일째 러닝화 신고 5분 걸어 보기',
    '  ☐ 주 3회 1분 달리기 + 2분 걷기 8번',
    '      주의: 숨이 차면 걷는 시간을 늘리고, 말할 수 있는 속도를 지켜요',
    '',
    '● 3~4주차 · 달리는 시간 늘리기',
    '  ☐ 주 3회 3분 달리기 + 1분 걷기 6번',
    '  ☐ 주 1회 30분 빠르게 걷기',
    '',
    '● 5~6주차 · 쉬지 않고 달리기',
    '  ☐ 주 2회 15~20분 천천히 달리기',
    '  ☐ 42일째 30분 쉬지 않고 달려 보기',
    '',
    '[선택] 시작 전 준비물',
    '  ☐ 러닝화 고르기',
    '      - 발볼이 편한지 확인하기',
    '      - 발이 살짝 붓는 저녁 시간에 신어 보기',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  assert.equal(doc.title, '처음 30분 달리기 6주');
  assert.deepEqual(doc.anchor, { kind: 'date', label: '시작하는 날' });
  assert.equal(doc.phases.length, 4);
  assert.equal(doc.tasks.length, 7);
  assert.equal(doc.variantGroups.length, 0);
  assert.deepEqual(
    doc.optionalPhases.map((p) => p.title),
    ['시작 전 준비물'],
  );
  assert.equal(resolved.warnings.length, 0);

  // 1~2주차
  assert.deepEqual(resolved.phases[0].tasks[0].dates, ['2026-12-03']);
  assert.deepEqual(resolved.phases[0].tasks[1].schedule, {
    kind: 'weekly-count',
    count: 3,
    weeks: [
      { start: '2026-12-03', end: '2026-12-09', count: 3 },
      { start: '2026-12-10', end: '2026-12-16', count: 3 },
    ],
    range: { start: '2026-12-03', end: '2026-12-16' },
  });
  assert.equal(resolved.phases[0].tasks[1].task.title, '1분 달리기 + 2분 걷기 8번');
  assert.equal(resolved.phases[0].tasks[1].task.notes[0].kind, 'caution');

  // 3~4주차
  assert.deepEqual(resolved.phases[1].tasks[0].schedule, {
    kind: 'weekly-count',
    count: 3,
    weeks: [
      { start: '2026-12-17', end: '2026-12-23', count: 3 },
      { start: '2026-12-24', end: '2026-12-30', count: 3 },
    ],
    range: { start: '2026-12-17', end: '2026-12-30' },
  });
  assert.deepEqual(resolved.phases[1].tasks[1].schedule, {
    kind: 'weekly-count',
    count: 1,
    weeks: [
      { start: '2026-12-17', end: '2026-12-23', count: 1 },
      { start: '2026-12-24', end: '2026-12-30', count: 1 },
    ],
    range: { start: '2026-12-17', end: '2026-12-30' },
  });

  // 5~6주차
  assert.deepEqual(resolved.phases[2].tasks[0].schedule, {
    kind: 'weekly-count',
    count: 2,
    weeks: [
      { start: '2026-12-31', end: '2027-01-06', count: 2 },
      { start: '2027-01-07', end: '2027-01-13', count: 2 },
    ],
    range: { start: '2026-12-31', end: '2027-01-13' },
  });
  assert.deepEqual(resolved.phases[2].tasks[1].dates, ['2027-01-13']);

  // [선택] 시작 전 준비물
  assert.deepEqual(resolved.phases[3].tasks[0].schedule, { kind: 'none', reason: 'no-timing' });
  assert.equal(resolved.phases[3].tasks[0].task.notes.length, 2);
});

test('Pass 5 #9: v2 Example 3 — 아이가 열이 날 때 (기준 없음, no medical numbers) end-to-end', () => {
  const text = [
    '아이가 열이 날 때',
    '기준 없음',
    '',
    '열이 난다고 느껴질 때',
    '  ☐ 체온을 재고 시각과 함께 메모해 두기',
    '      - 측정한 시각과 체온 적기',
    '      - 옷을 너무 두껍게 입었는지 확인하기',
    '  ☐ 아이 컨디션과 동반 증상 살피기',
    '      - 물이나 음료를 잘 마시는지 확인하기',
    '      - 평소처럼 반응하는지, 축 처지는지 살피기',
    '',
    '열이 계속 오르거나 아이가 힘들어할 때',
    '  ☐ 실내 온도를 쾌적하게 맞추고 가벼운 옷으로 갈아입히기',
    '  ☐ 수분을 조금씩 자주 챙겨 주기',
    '      주의: 찬물이나 알코올로 몸을 닦는 등 임의의 방법은 피하고, 의료진 안내를 따르세요',
    '',
    '[선택] 해열제를 먹여야 할 때',
    '  ☐ 집에 있는 해열제의 성분과 안내 확인하기',
    '      - 개봉 날짜와 사용 기한 확인하기',
    '      - 먹인 시각과 해열제 이름을 메모에 남기기',
    '      주의: 해열제의 종류·용량·복용 간격은 아이의 연령, 체중, 건강 상태에 따라 다릅니다. 반드시 소아과 의사나 약사의 안내, 또는 제품 설명서를 확인한 뒤 먹이세요',
    '',
    '바로 병원에 가거나 상담해야 할 때',
    '  ☐ 가까운 소아과 또는 야간·응급 진료 가능한 곳 확인하기',
    '  ☐ 적어 둔 체온·증상 메모와 수첩 챙겨 이동하기',
    '      주의: 아이가 축 처지거나 숨쉬기 힘들어하는 등 평소와 다른 증상이 보이면 지체하지 말고 소아과 상담이나 응급실 방문을 결정하세요',
  ].join('\n');

  const doc = parseFlowText(text);
  const resolved = resolveDates(doc);

  assert.equal(doc.title, '아이가 열이 날 때');
  assert.deepEqual(doc.anchor, { kind: 'none' });
  assert.equal(doc.anchorName, null);
  assert.equal(doc.phases.length, 4);
  assert.equal(doc.tasks.length, 7);
  assert.equal(doc.variantGroups.length, 0);
  assert.deepEqual(
    doc.optionalPhases.map((p) => p.title),
    ['해열제를 먹여야 할 때'],
  );

  assert.deepEqual(
    doc.phases.map((p) => ({
      title: p.title,
      isCondition: p.isCondition,
      variant: p.variant?.kind ?? null,
    })),
    [
      { title: '열이 난다고 느껴질 때', isCondition: true, variant: null },
      { title: '열이 계속 오르거나 아이가 힘들어할 때', isCondition: true, variant: null },
      { title: '해열제를 먹여야 할 때', isCondition: true, variant: 'optional' },
      { title: '바로 병원에 가거나 상담해야 할 때', isCondition: true, variant: null },
    ],
  );

  // Every task is undated with reason 'anchor-none', zero warnings, notes preserved
  assert.equal(resolved.anchor, null);
  assert.deepEqual(resolved.anchorKind, { kind: 'none' });
  assert.equal(resolved.warnings.length, 0);
  for (const rt of resolved.tasks) {
    assert.equal(rt.task.timing, null);
    assert.deepEqual(rt.schedule, { kind: 'none', reason: 'anchor-none' });
    assert.deepEqual(rt.dates, []);
    assert.equal(rt.range, null);
  }
  assert.equal(doc.phases[2].tasks[0].notes.length, 3);
  assert.deepEqual(
    doc.phases[2].tasks[0].notes.map((n) => n.kind),
    ['bullet', 'bullet', 'caution'],
  );
  assert.equal(doc.phases[3].tasks[1].notes[0].kind, 'caution');
});

test('Pass 6 #1 (P1): linear time on long lines with repeated punctuation or unclosed [선택:', () => {
  const longDotsDoc = ['제목', '기준 없음', '', `● 안내${'.'.repeat(64_000)} 확인`].join('\n');
  const t0 = performance.now();
  const parsedDots = parseFlowText(longDotsDoc);
  const dotsMs = performance.now() - t0;

  assert.equal(parsedDots.phases.length, 1);
  assert.equal(parsedDots.phases[0].isCondition, false);
  assert.ok(dotsMs < 100, `Expected linear time on 64k dots (<100ms), took ${dotsMs.toFixed(1)}ms`);

  const unclosedVariantDoc = `제목\n[선택:${' '.repeat(64_000)}x`;
  const t1 = performance.now();
  const parsedUnclosed = parseFlowText(unclosedVariantDoc);
  const unclosedMs = performance.now() - t1;

  assert.equal(parsedUnclosed.phases.length, 0);
  assert.equal(parsedUnclosed.tasks.length, 1);
  assert.ok(
    unclosedMs < 100,
    `Expected linear time on 64k unclosed [선택: (<100ms), took ${unclosedMs.toFixed(1)}ms`,
  );
});

test('Pass 6 #2 (P2): resolveDates selection options and filtered phases drop excluded tasks from tasks/undatedTasks', () => {
  const text = [
    '선택 단계 필터링',
    '기준 날: 시작일',
    '',
    '[선택: 수준] 초급',
    '  ☐ 당일 걷기',
    '[선택: 수준] 중급',
    '  ☐ 당일 달리기',
    '  ☐ 날짜 없는 중급 메모',
    '[선택] 준비물',
    '  ☐ 당일 신발 사기',
    '  ☐ 날짜 없는 준비물',
  ].join('\n');

  const doc = parseFlowText(text);
  const beginnerId = doc.phases[0].id;
  const intermediateId = doc.phases[1].id;
  const gearId = doc.phases[2].id;

  // Explicit options: include only 초급, exclude 중급 and 준비물
  const onlyBeginner = resolveDates(doc, '2026-12-03', {
    include: { optional: [], groups: { 수준: beginnerId } },
  });
  assert.deepEqual(
    onlyBeginner.phases.map((p) => p.phase.title),
    ['초급'],
  );
  assert.deepEqual(
    onlyBeginner.tasks.map((t) => ({ title: t.task.title, dates: t.dates })),
    [{ title: '걷기', dates: ['2026-12-03'] }],
  );
  assert.deepEqual(onlyBeginner.undatedTasks, []);

  // Explicit options: include 중급 + optional 준비물
  const withGear = resolveDates(doc, '2026-12-03', {
    include: { optional: [gearId], groups: { 수준: intermediateId } },
  });
  assert.deepEqual(
    withGear.phases.map((p) => p.phase.title),
    ['중급', '준비물'],
  );
  assert.deepEqual(
    withGear.tasks.map((t) => t.task.title),
    ['달리기', '날짜 없는 중급 메모', '신발 사기', '날짜 없는 준비물'],
  );
  assert.deepEqual(
    withGear.undatedTasks.map((t) => t.task.title),
    ['날짜 없는 중급 메모', '날짜 없는 준비물'],
  );

  // Even when a caller manually pre-filters doc.phases, excluded tasks are not resurrected
  const preFiltered = resolveDates({ ...doc, phases: [doc.phases[0]] }, '2026-12-03');
  assert.deepEqual(
    preFiltered.phases.map((p) => p.phase.title),
    ['초급'],
  );
  assert.deepEqual(
    preFiltered.tasks.map((t) => t.task.title),
    ['걷기'],
  );
  assert.deepEqual(preFiltered.undatedTasks, []);
});

test('Pass 6 #3 (P2): weekly-count clamps last partial week count to min(N, days) and emits warning', () => {
  // 1-day trailing chunk: 2026-12-04~12-10 (3) and 2026-12-11~12-11 (min(3,1) = 1)
  const doc1 = parseFlowText(['짧은 끝 구간', '기준 날: 기준일', '', '● 8~1일 뒤', '  ☐ 주 3회 달리기'].join('\n'));
  const res1 = resolveDates(doc1, '2026-12-03');
  const task1 = res1.phases[0].tasks[0];
  assert.deepEqual(task1.schedule, {
    kind: 'weekly-count',
    count: 3,
    weeks: [
      { start: '2026-12-04', end: '2026-12-10', count: 3 },
      { start: '2026-12-11', end: '2026-12-11', count: 1 },
    ],
    range: { start: '2026-12-04', end: '2026-12-11' },
  });
  assert.equal(task1.warning?.code, 'weekly-count-clamped');
  assert.equal(res1.warnings.length, 1);
  assert.equal(res1.warnings[0].code, 'weekly-count-clamped');
  assert.equal(res1.warnings[0].taskId, task1.task.id);

  // Leap-year boundary: anchor 2028-01-31, 1~2개월 뒤 (12/1 flow-dates: 2028-02-29 ~ 2028-04-29, 61 days, from the anchor's day)
  const doc2 = parseFlowText(['윤년 월 경계', '기준 날: 기준일', '', '● 1~2개월 뒤', '  ☐ 주 7회 걷기'].join('\n'));
  const res2 = resolveDates(doc2, '2028-01-31');
  const task2 = res2.phases[0].tasks[0];
  assert.equal(task2.schedule.kind, 'weekly-count');
  if (task2.schedule.kind === 'weekly-count') {
    assert.equal(task2.schedule.weeks.length, 9);
    assert.deepEqual(task2.schedule.weeks[0], { start: '2028-02-29', end: '2028-03-06', count: 7 });
    assert.deepEqual(task2.schedule.weeks[8], { start: '2028-04-25', end: '2028-04-29', count: 5 });
  }
  assert.equal(task2.warning?.code, 'weekly-count-clamped');
  assert.equal(res2.warnings.length, 1);
  assert.equal(res2.warnings[0].code, 'weekly-count-clamped');
});

test('Pass 6 #4 (P2): resolveDates never throws for odd or missing anchors', () => {
  // 매년 달력: 0000 -> warning + undated, no RangeError
  const zeroCalDoc = parseFlowText('제목\n매년 달력: 0000\n● 5월 점검\n☐ 먼지 제거');
  const zeroCalRes = resolveDates(zeroCalDoc);
  assert.equal(zeroCalRes.anchor, null);
  assert.equal(zeroCalRes.warnings.length, 1);
  assert.equal(zeroCalRes.warnings[0].code, 'invalid-anchor');
  assert.equal(zeroCalRes.phases[0].range, null);
  assert.equal(zeroCalRes.undatedTasks.length, 1);
  assert.deepEqual(zeroCalRes.tasks[0].schedule, { kind: 'none', reason: 'invalid-anchor' });

  // 매년 달력 (missing year) -> warning + undated, no RangeError
  const missingYearDoc = parseFlowText('제목\n매년 달력\n● 5월 점검\n☐ 먼지 제거');
  const missingYearRes = resolveDates(missingYearDoc);
  assert.equal(missingYearRes.anchor, null);
  assert.equal(missingYearRes.warnings.length, 1);
  assert.equal(missingYearRes.warnings[0].code, 'missing-anchor');
  assert.equal(missingYearRes.undatedTasks.length, 1);
  assert.deepEqual(missingYearRes.tasks[0].schedule, { kind: 'none', reason: 'missing-anchor' });

  // 기준 없음 + empty string '' -> resolves cleanly with zero warnings
  const noneDoc = parseFlowText('제목\n기준 없음\n● 안내\n☐ 확인');
  const noneEmptyRes = resolveDates(noneDoc, '');
  assert.equal(noneEmptyRes.anchor, null);
  assert.deepEqual(noneEmptyRes.anchorKind, { kind: 'none' });
  assert.equal(noneEmptyRes.warnings.length, 0);
  assert.deepEqual(noneEmptyRes.tasks[0].schedule, { kind: 'none', reason: 'anchor-none' });

  // 기준 날 + empty string '' -> warning + undated, no RangeError
  const dateDoc = parseFlowText('제목\n기준 날: 시작일\n● 1주차\n☐ 확인');
  const dateEmptyRes = resolveDates(dateDoc, '');
  assert.equal(dateEmptyRes.anchor, null);
  assert.equal(dateEmptyRes.warnings.length, 1);
  assert.equal(dateEmptyRes.warnings[0].code, 'missing-anchor');
  assert.equal(dateEmptyRes.undatedTasks.length, 1);
  assert.deepEqual(dateEmptyRes.tasks[0].schedule, { kind: 'none', reason: 'missing-anchor' });
});

test('Pass 6 #5 (P3): condition headings require conditional endings, rejecting ordinary nouns like 후면/전면', () => {
  const text = [
    '차량 점검',
    '기준 없음',
    '',
    '● 자동차 후면',
    '  ☐ 후미등 확인',
    '● 사진의 전면',
    '  ☐ 초점 확인',
    '● 경고가 필요하면',
    '  ☐ 안내 읽기',
    '● 문제가 되면',
    '  ☐ 중단하기',
    '● 18세 미만이면',
    '  ☐ 보호자 동의 확인',
    '● 열이 날 때는',
    '  ☐ 체온 기록하기',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.deepEqual(
    doc.phases.map((p) => ({ title: p.title, isCondition: p.isCondition })),
    [
      { title: '자동차 후면', isCondition: false },
      { title: '사진의 전면', isCondition: false },
      { title: '경고가 필요하면', isCondition: true },
      { title: '문제가 되면', isCondition: true },
      { title: '18세 미만이면', isCondition: true },
      { title: '열이 날 때는', isCondition: true },
    ],
  );
  assert.equal(doc.phases[0].tasks[0].title, '후미등 확인');
  assert.equal(doc.phases[1].tasks[0].title, '초점 확인');

  // Additional noun vs conditional checks
  assert.equal(isConditionHeading('자동차 후면'), false);
  assert.equal(isConditionHeading('사진의 전면'), false);
  assert.equal(isConditionHeading('종이의 이면'), false);
  assert.equal(isConditionHeading('부품 하면'), false);
  assert.equal(isConditionHeading('땅의 지면'), false);
  assert.equal(isConditionHeading('체온이 높으면'), true);
  assert.equal(isConditionHeading('바로 가야 할 때'), true);
  assert.equal(isConditionHeading('18세 미만일 때'), true);
  assert.equal(isConditionHeading('비가 올 때는'), true);
});

test('Pass 6 #6 (P3): weekly-count requires a boundary after 회 so "주 3회15분" does not match', () => {
  const text = ['경계 테스트', '기준 날: 시작일', '', '● 1주차', '  ☐ 주 3회15분 걷기'].join('\n');
  const doc = parseFlowText(text);
  const resolved = resolveDates(doc, '2026-12-03');

  const task = resolved.phases[0].tasks[0];
  assert.equal(task.task.timing, null);
  assert.equal(task.task.title, '주 3회15분 걷기');
  assert.deepEqual(task.schedule, {
    kind: 'range',
    start: '2026-12-03',
    end: '2026-12-09',
    inherited: true,
  });

  assert.equal(parseTiming('주 3회15분', 'task'), null);
  assert.equal(parseTiming('주 3회15분 걷기', 'task'), null);
  assert.equal(parseTiming('주 3회씩15분 걷기', 'task'), null);
  assert.equal(parseTiming('주 3회 15분 걷기', 'task')?.kind, 'weekly-count');
});

test('Pass 7 #1 (P2): duplicate option titles in one [선택: 묶음] group get unique stable IDs, warn, and select by ID only', () => {
  const text = [
    '중복 선택지 테스트',
    '기준 날: 시작일',
    '',
    '● [선택: 수준] 초급 · 1주차',
    '  ☐ 걷기',
    '● [선택: 수준] 초급 · 2주차',
    '  ☐ 뛰기',
  ].join('\n');

  const doc = parseFlowText(text);
  assert.equal(doc.phases.length, 2);
  assert.equal(doc.phases[0].title, '초급');
  assert.equal(doc.phases[1].title, '초급');

  assert.equal(doc.variantGroups.length, 1);
  const group = doc.variantGroups[0];
  assert.equal(group.group, '수준');
  assert.equal(group.options.length, 2);
  assert.notEqual(group.options[0].id, group.options[1].id);
  assert.deepEqual(
    group.options.map((o) => ({ id: o.id, title: o.title, phaseId: o.phaseId })),
    [
      { id: 'phase-1', title: '초급', phaseId: 'phase-1' },
      { id: 'phase-2', title: '초급', phaseId: 'phase-2' },
    ],
  );
  assert.deepEqual(group.duplicateTitles, ['초급']);
  assert.equal(doc.warnings.length, 1);
  assert.equal(doc.warnings[0].code, 'duplicate-variant-title');
  assert.equal(doc.warnings[0].phaseId, 'phase-2');

  // Re-parsing produces the exact same stable option IDs
  const reparsed = parseFlowText(text);
  assert.deepEqual(
    reparsed.variantGroups[0].options.map((o) => o.id),
    group.options.map((o) => o.id),
  );

  // Selecting by title must NOT silently pick the first option; returns no selected phase + warns
  const byTitle = resolveDates(doc, '2026-12-03', {
    include: { groups: { 수준: '초급' } },
  });
  assert.deepEqual(byTitle.phases, []);
  assert.deepEqual(byTitle.tasks, []);
  assert.deepEqual(
    byTitle.warnings.map((w) => w.code),
    ['duplicate-variant-title', 'invalid-variant-selection'],
  );

  // Selecting by the 2nd option ID resolves only 2주차 + 뛰기
  const bySecondId = resolveDates(doc, '2026-12-03', {
    include: { groups: { 수준: group.options[1].id } },
  });
  assert.deepEqual(
    bySecondId.phases.map((p) => ({ id: p.phase.id, range: p.range })),
    [{ id: 'phase-2', range: { start: '2026-12-10', end: '2026-12-16' } }],
  );
  assert.deepEqual(
    bySecondId.tasks.map((t) => t.task.title),
    ['뛰기'],
  );
  assert.deepEqual(
    bySecondId.warnings.map((w) => w.code),
    ['duplicate-variant-title'],
  );

  // Selecting by the 1st option ID resolves only 1주차 + 걷기
  const byFirstId = resolveDates(doc, '2026-12-03', {
    include: { groups: { 수준: group.options[0].id } },
  });
  assert.deepEqual(
    byFirstId.phases.map((p) => ({ id: p.phase.id, range: p.range })),
    [{ id: 'phase-1', range: { start: '2026-12-03', end: '2026-12-09' } }],
  );
  assert.deepEqual(
    byFirstId.tasks.map((t) => t.task.title),
    ['걷기'],
  );

  // Even when titles are unique, selection is by ID only (title must not match)
  const uniqueDoc = parseFlowText(
    ['고유 제목', '기준 날: 시작일', '', '[선택: 수준] 초급', '  ☐ 당일 걷기', '[선택: 수준] 중급', '  ☐ 당일 뛰기'].join(
      '\n',
    ),
  );
  assert.deepEqual(uniqueDoc.warnings, []);
  const uniqueByTitle = resolveDates(uniqueDoc, '2026-12-03', {
    include: { groups: { 수준: '초급' } },
  });
  assert.deepEqual(uniqueByTitle.phases, []);
  assert.deepEqual(uniqueByTitle.tasks, []);
  assert.deepEqual(
    uniqueByTitle.warnings.map((w) => w.code),
    ['invalid-variant-selection'],
  );
});

test('Pass 7 #2 (P2): resolveDates(doc, "") uses document year for 매년 달력 docs', () => {
  const text = ['연간 점검', '매년 달력: 2028년', '', '● 2월 점검', '  ☐ 상태 확인'].join('\n');
  const doc = parseFlowText(text);
  assert.deepEqual(doc.anchor, { kind: 'calendar', year: 2028 });

  const omitted = resolveDates(doc);
  const emptyStr = resolveDates(doc, '');
  const whitespaceStr = resolveDates(doc, '   ');

  for (const resolved of [omitted, emptyStr, whitespaceStr]) {
    assert.equal(resolved.anchor, null);
    assert.deepEqual(resolved.anchorKind, { kind: 'calendar', year: 2028 });
    assert.deepEqual(resolved.warnings, []);
    assert.deepEqual(resolved.phases[0].range, { start: '2028-02-01', end: '2028-02-29' });
    assert.deepEqual(resolved.tasks[0].schedule, {
      kind: 'range',
      start: '2028-02-01',
      end: '2028-02-29',
      inherited: true,
    });
    assert.deepEqual(resolved.undatedTasks, []);
  }

  // 매년 달력 without a year in the document still reports missing-anchor when passed ''
  const noYearDoc = parseFlowText('연간 점검\n매년 달력\n\n● 2월 점검\n  ☐ 상태 확인');
  const noYearEmpty = resolveDates(noYearDoc, '');
  assert.equal(noYearEmpty.warnings.length, 1);
  assert.equal(noYearEmpty.warnings[0].code, 'missing-anchor');
  assert.equal(noYearEmpty.undatedTasks.length, 1);

  // 매년 달력: 0000 with '' still reports invalid-anchor
  const zeroYearDoc = parseFlowText('연간 점검\n매년 달력: 0000\n\n● 2월 점검\n  ☐ 상태 확인');
  const zeroYearEmpty = resolveDates(zeroYearDoc, '');
  assert.equal(zeroYearEmpty.warnings.length, 1);
  assert.equal(zeroYearEmpty.warnings[0].code, 'invalid-anchor');
  assert.equal(zeroYearEmpty.undatedTasks.length, 1);
});

test('Pass 7 #3 (P3): "[선택] 신호가 바뀌면" preserves isCondition true after stripping [선택]', () => {
  const text = ['교차로 대응', '기준 없음', '', '[선택] 신호가 바뀌면', '  ☐ 속도 줄이기'].join('\n');
  const doc = parseFlowText(text);

  assert.equal(doc.phases.length, 1);
  assert.deepEqual(doc.phases[0].variant, { kind: 'optional' });
  assert.equal(doc.phases[0].title, '신호가 바뀌면');
  assert.equal(doc.phases[0].isCondition, true);
  assert.deepEqual(
    doc.phases[0].tasks.map((t) => t.title),
    ['속도 줄이기'],
  );

  assert.equal(isConditionHeading('신호가 바뀌면'), true);
  assert.equal(isConditionHeading('[선택] 신호가 바뀌면'), true);
  assert.equal(isConditionHeading('자동차 후면'), false);
  assert.equal(isConditionHeading('사진의 전면'), false);
});
