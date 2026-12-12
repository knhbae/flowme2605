// D1 & I2 date placement tests: single pure function `placeFollowDates` + app / .ics / preview equality.
import assert from 'node:assert/strict';
import test from 'node:test';
import { placeFollowDates, weekNumberOf, type FollowDateStep } from './follow-dates';
import { followSpanLine } from './follow-sheet';
import { FLOW_FIRST_ANCHOR } from './place-v14';
import { publicCalendarSource } from './projection';
import { buildPublicV14Calendar, buildPublicV14View } from './public-v14';
import { buildPublicCalendar } from '../export/calendar';
import { planFlow } from '../server/flow-plan';
import { blankRows, nextRows } from '../server/flow-state';
import { fromFlowPublic } from '../../../../components/flow/task-unit/import/preview-model';
import type { FlowPublic, FlowPublicV14, FlowStepV14 } from './types';

const TODAY = '2026-12-12';
const START = '2026-12-14';

function mkStep(id: string, title: string, when: FlowStepV14['when'] = { unit: 'none', offset: 0 }, extra: Partial<FlowStepV14> = {}): FlowStepV14 {
  return {
    id,
    title,
    description: '',
    completion: '',
    sourceUrl: '',
    caution: '',
    when,
    time: null,
    dueOffset: null,
    subchecks: [],
    repeat: null,
    ...extra,
  };
}

function mkFlow(steps: FlowStepV14[], extra: Partial<FlowPublicV14> = {}): FlowPublicV14 {
  return {
    flowId: 'flow-00000000-0000-4000-8000-0000000000d1',
    versionId: 'fver-00000000-0000-4000-8000-0000000000d1',
    number: 1,
    publishedAt: '2026-12-12T00:00:00Z',
    title: '테스트 흐름',
    summary: '',
    authorLabel: '',
    anchor: 'first',
    source: { kind: 'mine', label: '', url: '' },
    steps,
    ...extra,
  };
}

function parseIcsDatesByTitle(ics: string): Map<string, string> {
  const unfolded = ics.replaceAll('\r\n ', '');
  const events = unfolded.split('BEGIN:VEVENT\r\n').slice(1).map(s => s.split('END:VEVENT\r\n')[0]);
  const map = new Map<string, string>();
  for (const ev of events) {
    const lines = ev.split('\r\n');
    const summary = lines.find(l => l.startsWith('SUMMARY:'))?.slice('SUMMARY:'.length);
    const dt = lines.find(l => l.startsWith('DTSTART;VALUE=DATE:'))?.slice('DTSTART;VALUE=DATE:'.length);
    if (summary && dt && dt.length === 8) {
      map.set(summary, `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`);
    }
  }
  return map;
}

test('D1 all undated: 5 undated steps land on start, start+1, ..., start+4; null start stays undated', () => {
  const steps = ['여권 확인', '항공권 예매', '숙소 예약', '환전', '짐 싸기'].map((t, i) => mkStep(`s${i}`, t));
  const placed = placeFollowDates(steps, { date: START, today: TODAY });
  assert.deepEqual(
    placed.map(p => [p.id, p.date, p.kind]),
    [
      ['s0', '2026-12-14', 'filled'],
      ['s1', '2026-12-15', 'filled'],
      ['s2', '2026-12-16', 'filled'],
      ['s3', '2026-12-17', 'filled'],
      ['s4', '2026-12-18', 'filled'],
    ],
  );
  const none = placeFollowDates(steps, { date: null, today: TODAY });
  assert.deepEqual(none.map(p => p.date), [null, null, null, null, null]);
});

test('D1 partly dated: steps with own fixed or counted dates keep them, undated steps follow prev + 1', () => {
  const steps = [
    mkStep('s0', '접수 시작', { unit: 'fixed', offset: 0, date: '2026-12-10' }),
    mkStep('s1', '서류 모으기'),
    mkStep('s2', '예비 점검'),
    mkStep('s3', '본 제출', { unit: 'fixed', offset: 0, date: '2026-12-20' }),
    mkStep('s4', '결과 확인'),
    mkStep('s5', '후속 조치', { unit: 'day', offset: 12 }), // START + 12 = 2026-12-26
    mkStep('s6', '마무리'),
  ];
  const placed = placeFollowDates(steps, { date: START, today: TODAY });
  assert.deepEqual(
    placed.map(p => [p.id, p.date, p.kind]),
    [
      ['s0', '2026-12-10', 'fixed'],
      ['s1', '2026-12-11', 'filled'],
      ['s2', '2026-12-12', 'filled'],
      ['s3', '2026-12-20', 'fixed'],
      ['s4', '2026-12-21', 'filled'],
      ['s5', '2026-12-26', 'counted'],
      ['s6', '2026-12-27', 'filled'],
    ],
  );
});

test('D1 clamp before a fixed date: prev + 1 never passes a later fixed date so order never inverts', () => {
  const steps = [
    mkStep('s0', '준비 1'),
    mkStep('s1', '준비 2'),
    mkStep('s2', '준비 3'),
    mkStep('s3', '고정 마감일', { unit: 'fixed', offset: 0, date: '2026-12-15' }),
    mkStep('s4', '이후 정리'),
  ];
  const placed = placeFollowDates(steps, { date: START, today: TODAY });
  assert.deepEqual(
    placed.map(p => p.date),
    ['2026-12-14', '2026-12-15', '2026-12-15', '2026-12-15', '2026-12-16'],
  );

  // Even when the picked start date is after a later fixed date, earlier undated steps clamp to that fixed date.
  const lateStart = placeFollowDates(steps, { date: '2026-12-18', today: TODAY });
  assert.deepEqual(
    lateStart.map(p => p.date),
    ['2026-12-15', '2026-12-15', '2026-12-15', '2026-12-15', '2026-12-16'],
  );
});

test('D1 week-style: 1주차, 2주차, ... go on the first day of that week counting from start date', () => {
  // Mid-week start (Wednesday 2026-12-16): 1주차 = 12/16, 2주차 = 12/23, 3주차 = 12/30 (not pulled back to Monday).
  const wed = '2026-12-16';
  const steps = [
    mkStep('w1', '1주차 기초 다지기'),
    mkStep('w1b', '기초 복습'),
    mkStep('w2', '2주차 심화 연습'),
    mkStep('w3', 'Week 3 실전 모의'),
    mkStep('w4', '넷째 주 최종 점검'),
  ];
  const placed = placeFollowDates(steps, { date: wed, today: TODAY });
  assert.deepEqual(
    placed.map(p => [p.id, p.date, p.kind]),
    [
      ['w1', '2026-12-16', 'week'],
      ['w1b', '2026-12-17', 'filled'],
      ['w2', '2026-12-23', 'week'],
      ['w3', '2026-12-30', 'week'],
      ['w4', '2027-01-06', 'week'],
    ],
  );

  // Section-level week labels: first step of each section lands on week start, later steps in same section step +1.
  const secSteps = [
    mkStep('a1', '단어 외우기', { unit: 'none', offset: 0 }, { sectionKey: 'sec1' }),
    mkStep('a2', '문법 정리', { unit: 'none', offset: 0 }, { sectionKey: 'sec1' }),
    mkStep('b1', '기출 풀기', { unit: 'none', offset: 0 }, { sectionKey: 'sec2' }),
    mkStep('b2', '오답 노트', { unit: 'none', offset: 0 }, { sectionKey: 'sec2' }),
  ];
  const secPlaced = placeFollowDates(secSteps, {
    date: wed,
    today: TODAY,
    sections: [
      { key: 'sec1', label: '1주차', anchorKey: null },
      { key: 'sec2', label: '2주차', anchorKey: null },
    ],
  });
  assert.deepEqual(secPlaced.map(p => p.date), ['2026-12-16', '2026-12-17', '2026-12-23', '2026-12-24']);

  // False positives are ignored (parking lot, calendar month week).
  assert.equal(weekNumberOf('지하 1주차장 등록'), null);
  assert.equal(weekNumberOf('1주차 무료 주차권'), null);
  assert.equal(weekNumberOf('12월 2주차 회의'), null);
  assert.equal(weekNumberOf('1~2주차 적응'), 1);
});

test('D1 first step undated: lands on start date even when followed by fixed or counted dates', () => {
  const withFixed = [
    mkStep('s0', '사전 조사'),
    mkStep('s1', '신청일', { unit: 'fixed', offset: 0, date: '2026-12-20' }),
    mkStep('s2', '확인'),
  ];
  assert.deepEqual(
    placeFollowDates(withFixed, { date: START, today: TODAY }).map(p => p.date),
    ['2026-12-14', '2026-12-20', '2026-12-21'],
  );

  const withCounted = [
    mkStep('s0', '첫 준비'),
    mkStep('s1', '중간 점검', { unit: 'day', offset: 5 }),
    mkStep('s2', '마무리'),
  ];
  assert.deepEqual(
    placeFollowDates(withCounted, { date: START, today: TODAY }).map(p => p.date),
    ['2026-12-14', '2026-12-19', '2026-12-20'],
  );
});

test('I2 reference-date mode: last step or D-day step lands on reference date with D1 gaps backwards', () => {
  // 1. All undated: last step lands on reference date (2026-12-20)
  const undated = ['개념 정리', '기출 풀기', '오답 정리', '최종 점검', '시험'].map((t, i) => mkStep(`u${i}`, t));
  assert.deepEqual(
    placeFollowDates(undated, { date: '2026-12-20', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'],
  );

  // 2. Explicit D-day step in the middle via ddayStepId: earlier go backwards, later go forwards
  const trip = ['여권 확인', '환전', '출발일', '현지 투어', '귀국 정리'].map((t, i) => mkStep(`t${i}`, t));
  assert.deepEqual(
    placeFollowDates(trip, { date: '2026-12-20', mode: 'reference', ddayStepId: 't2', today: TODAY }).map(p => p.date),
    ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'],
  );

  // 3. Explicit step.dday marker and D-day title marker
  const marked: FollowDateStep[] = [
    mkStep('m0', '접수'),
    { ...mkStep('m1', '시험 날'), dday: true },
    mkStep('m2', '성적 확인'),
  ];
  assert.deepEqual(
    placeFollowDates(marked, { date: '2026-12-20', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-19', '2026-12-20', '2026-12-21'],
  );
  const titleMarked = [mkStep('d0', '준비'), mkStep('d1', '출국 D-day'), mkStep('d2', '복귀')];
  assert.deepEqual(
    placeFollowDates(titleMarked, { date: '2026-12-20', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-19', '2026-12-20', '2026-12-21'],
  );

  // 4. Week-style + undated preserves exact D1 gaps backwards
  const weekly = [
    mkStep('w1', '1주차 개념'),
    mkStep('w1r', '요약 정리'),
    mkStep('w2', '2주차 기출'),
    mkStep('exam', '시험'),
  ];
  assert.deepEqual(
    placeFollowDates(weekly, { date: '2026-12-28', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28'],
  );

  // 5. Partly fixed in reference mode keeps fixed date and never inverts
  const withFixed = [
    mkStep('f0', '사전 준비'),
    mkStep('f1', '고정 접수', { unit: 'fixed', offset: 0, date: '2026-12-15' }),
    mkStep('f2', '최종 점검'),
    mkStep('f3', '본 시험'),
  ];
  assert.deepEqual(
    placeFollowDates(withFixed, { date: '2026-12-20', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-14', '2026-12-15', '2026-12-19', '2026-12-20'],
  );

  // Tight fixed date before reference date clamps instead of inverting
  const tightFixed = [
    mkStep('tf0', '고정 접수', { unit: 'fixed', offset: 0, date: '2026-12-19' }),
    mkStep('tf1', '준비 1'),
    mkStep('tf2', '준비 2'),
    mkStep('tf3', '본 시험'),
  ];
  assert.deepEqual(
    placeFollowDates(tightFixed, { date: '2026-12-20', mode: 'reference', today: TODAY }).map(p => p.date),
    ['2026-12-19', '2026-12-19', '2026-12-19', '2026-12-20'],
  );
});

test('App tasks, .ics calendar, and preview sheets produce identical dates across all D1 cases', () => {
  const cases: { name: string; flow: FlowPublicV14; start: string; expected: string[]; plain?: boolean }[] = [
    {
      name: 'all undated',
      flow: mkFlow(['여권 확인', '항공권', '숙소', '환전', '짐 싸기'].map((t, i) => mkStep(`u${i}`, t))),
      start: START,
      expected: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'],
      plain: true,
    },
    {
      name: 'partly dated with clamp before fixed date',
      flow: mkFlow([
        mkStep('c0', '준비 1'),
        mkStep('c1', '준비 2'),
        mkStep('c2', '준비 3'),
        mkStep('c3', '고정 마감일', { unit: 'fixed', offset: 0, date: '2026-12-15' }),
        mkStep('c4', '이후 정리'),
      ]),
      start: START,
      expected: ['2026-12-14', '2026-12-15', '2026-12-15', '2026-12-15', '2026-12-16'],
    },
    {
      name: 'week-style steps',
      flow: mkFlow([
        mkStep('w1', '1주차 기초'),
        mkStep('w1b', '기초 복습'),
        mkStep('w2', '2주차 연습'),
        mkStep('w3', '3주차 실전'),
      ]),
      start: '2026-12-16',
      expected: ['2026-12-16', '2026-12-17', '2026-12-23', '2026-12-30'],
      plain: true,
    },
  ];

  for (const tc of cases) {
    const choice = { anchor: tc.start, selected: tc.flow.steps.map(s => s.id), past: {} };

    // 1. Direct single source of truth
    const direct = placeFollowDates(tc.flow.steps, { date: tc.start, today: TODAY }).map(p => p.date);
    assert.deepEqual(direct, tc.expected, `${tc.name}: direct`);

    // 2. App tasks (server import.create)
    const snap = { ...blankRows(), dayMemos: [], state: 'moved', epoch: 1, cursor: 0, repeatableFlows: [] };
    const plan = planFlow(
      snap,
      {
        kind: 'import.create',
        epoch: 1,
        requestId: 'req-' + tc.name,
        flowId: tc.flow.flowId,
        versionId: tc.flow.versionId,
        today: TODAY,
        folderName: tc.flow.title,
        choice,
      },
      tc.flow as unknown as FlowPublic,
      Date.parse(tc.flow.publishedAt),
    );
    const appDates = plan.rows.tasks.map(t => t.do_date);
    assert.deepEqual(appDates, tc.expected, `${tc.name}: app tasks`);
    assert.ok(plan.rows.tasks.every(t => t.do_unit === 'day'), `${tc.name}: app tasks have do_unit='day'`);

    // 3. Calendar (.ics) via buildPublicV14Calendar
    const cal = buildPublicV14Calendar(tc.flow, { [FLOW_FIRST_ANCHOR]: tc.start }, TODAY);
    assert.equal(cal.eventCount, tc.flow.steps.length, `${tc.name}: .ics event count`);
    const icsByTitle = parseIcsDatesByTitle(cal.text);
    const icsDates = tc.flow.steps.map(s => icsByTitle.get(s.title) ?? null);
    assert.deepEqual(icsDates, tc.expected, `${tc.name}: v14 .ics`);

    // 3b. Classic .ics path (publicCalendarSource + buildPublicCalendar) for plain Flows
    if (tc.plain) {
      const src = publicCalendarSource(tc.flow as unknown as FlowPublic, choice, TODAY)!;
      const classicCal = buildPublicCalendar(src);
      const classicByTitle = parseIcsDatesByTitle(classicCal.text);
      const classicDates = tc.flow.steps.map(s => classicByTitle.get(s.title) ?? null);
      assert.deepEqual(classicDates, tc.expected, `${tc.name}: classic .ics`);
    }

    // 4. Preview: PublicV14View (timeline + FollowSheet span line)
    const view = buildPublicV14View(tc.flow, { [FLOW_FIRST_ANCHOR]: tc.start }, TODAY);
    const viewSteps = view.groups.flatMap(g => g.steps);
    assert.deepEqual(viewSteps.map(s => s.date), tc.expected, `${tc.name}: PublicV14View preview`);
    const span = followSpanLine({
      method: 'calendar',
      date: tc.start,
      eventCount: cal.eventCount,
      steps: viewSteps.map(it => ({ title: it.step.title, date: it.date, past: it.past, off: it.off })),
      undated: cal.omittedUndated,
      past: cal.omittedPast,
    });
    assert.ok(span[0].includes(`일정 ${tc.flow.steps.length}개`), `${tc.name}: FollowSheet span count`);

    // 5. Preview: FlowImportSheet (fromFlowPublic)
    const sheetModel = fromFlowPublic(tc.flow, choice, TODAY);
    assert.deepEqual(sheetModel.lines.map(l => l.date), tc.expected, `${tc.name}: FlowImportSheet preview`);

    // 6. App import.anchor after an undated (anchor: null) import also lands on the same D1 dates (for plain Flows)
    if (tc.plain) {
      const undatedPlan = planFlow(
        snap,
        {
          kind: 'import.create',
          epoch: 1,
          requestId: 'req-undated-' + tc.name,
          flowId: tc.flow.flowId,
          versionId: tc.flow.versionId,
          today: TODAY,
          folderName: tc.flow.title,
          choice: { anchor: null, selected: tc.flow.steps.map(s => s.id), past: {} },
        },
        tc.flow as unknown as FlowPublic,
        Date.parse(tc.flow.publishedAt),
      );
      assert.ok(undatedPlan.rows.tasks.every(t => t.do_date === null));
      const afterUndated = nextRows(snap, undatedPlan);
      const imp = afterUndated.imports[0];
      const anchored = planFlow(
        afterUndated,
        { kind: 'import.anchor', epoch: 1, requestId: 'req-anchor-' + tc.name, importId: imp.id, base: imp.seq, anchor: tc.start, today: TODAY },
        null,
        Date.parse(tc.flow.publishedAt),
      );
      assert.deepEqual(anchored.rows.tasks.map(t => t.do_date), tc.expected, `${tc.name}: import.anchor`);
    }
  }
});

test('D1 uses calendar days at the year boundary, leap day and both DST changes', () => {
  const steps = ['a', 'b', 'c'].map(id => mkStep(id, id));
  for (const days of [
    ['2026-12-31', '2027-01-01', '2027-01-02'],
    ['2028-02-28', '2028-02-29', '2028-03-01'],
    ['2027-03-13', '2027-03-14', '2027-03-15'],
    ['2027-11-06', '2027-11-07', '2027-11-08'],
  ]) {
    assert.deepEqual(placeFollowDates(steps, { date: days[0] }).map(p => p.date), days);
    assert.deepEqual(placeFollowDates(steps, { date: days[2], mode: 'reference' }).map(p => p.date), days);
  }
});

test('I2 translates D1 gaps once even when a month-end or a Monday changes', () => {
  const date = '2027-01-31';
  for (const unit of ['monthday', 'month', 'week'] as const) {
    const steps = [mkStep('a', '첫날'), mkStep('b', '시험', { unit, offset: 1 })];
    const first = { monthday: '2027-01-03', month: '2027-01-30', week: '2027-01-30' }[unit];
    assert.deepEqual(placeFollowDates(steps, { date, mode: 'reference' }).map(p => p.date), [first, date], unit);
  }
  const steps = [mkStep('a', '접수', { unit: 'day', offset: 0 }), mkStep('b', '시험')];
  assert.deepEqual(placeFollowDates(steps, {
    mode: 'reference', date, anchors: [{ key: 'm', label: '첫날' }], anchorDates: { m: date },
  }).map(p => p.date), ['2027-01-30', date]);
});

test('I2 refuses a conflicting fixed D-day instead of returning a different day', () => {
  const steps = [mkStep('exam', '시험', { unit: 'fixed', date: START, offset: 0 })];
  assert.equal(placeFollowDates(steps, { date: START, mode: 'reference' })[0].date, START);
  assert.throws(() => placeFollowDates(steps, { date: TODAY, mode: 'reference' }), RangeError);
});

test('D1 resume recalculates the complete source, retaining a dated repeat and its count', () => {
  const flow = mkFlow([
    mkStep('a', '시작'),
    mkStep('b', '반복', { unit: 'day', offset: 2 }, { repeat: { rule: { freq: 'daily' }, count: 3, untilOffset: null } }),
    mkStep('c', '확인'),
  ]) as FlowPublic;
  const snap = { ...blankRows(), dayMemos: [], state: 'moved', epoch: 1, cursor: 0, repeatableFlows: [] };
  const now = Date.parse(flow.publishedAt);
  const taken = nextRows(snap, planFlow(snap, {
    kind: 'import.create', epoch: 1, requestId: 'take', flowId: flow.flowId, versionId: flow.versionId, today: TODAY,
    folderName: flow.title, choice: { anchor: START, selected: flow.steps.map(s => s.id), past: {} },
  }, flow, now));
  const importId = taken.imports[0].id;
  const paused = nextRows(taken, planFlow(taken, {
    kind: 'import.pause', epoch: 1, requestId: 'pause', importId, base: taken.imports[0].seq,
  }, null, now));
  const resumed = planFlow(paused, {
    kind: 'import.resume', epoch: 1, requestId: 'resume', importId, base: paused.imports[0].seq, anchor: '2026-12-30', today: TODAY,
  }, null, now);
  assert.deepEqual(resumed.rows.tasks.map(t => [t.do_unit, t.do_date]), [['day', '2026-12-30'], ['day', '2027-01-02']]);
  assert.equal(resumed.rows.repeats[0].start_date, '2027-01-01');
  assert.deepEqual(resumed.rows.repeats[0].ends, { kind: 'count', count: 3 });
});

test('a week label cannot move a repeat or a deadline-only step, or cross a later fixed date', () => {
  const steps = [
    mkStep('a', '첫날'),
    mkStep('b', '2주차 반복', undefined, { repeat: { rule: { freq: 'daily' }, count: 3, untilOffset: null } }),
    mkStep('c', '2주차 신청', undefined, { dueOffset: 2 }),
    mkStep('d', '다음'),
    mkStep('e', '3주차 점검'),
    mkStep('f', '고정', { unit: 'fixed', offset: 0, date: '2026-12-17' }),
  ];
  assert.deepEqual(placeFollowDates(steps, { date: START }).map(p => p.date),
    [START, null, null, '2026-12-15', '2026-12-17', '2026-12-17']);
});
