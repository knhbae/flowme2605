// The reader's repeat rules as the app stores them, and a read plan as a v1.4 Flow draft (TECH-DESIGN §1 D4', §2-1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTuOp } from '../../model/wire';
import { validDraftV14 } from '../../server/flow-wire';
import { readPlanText } from './plan';
import { dropMilestone } from './preview';
import { lunarRule, toTuRepeatRule, type MappedRepeat } from './repeat-rule';
import { planToFlowDraftV14 } from './to-draft';
import type { ReadRepeatRule } from './types';

const ruleOf = (line: string): ReadRepeatRule => {
  const w = readPlanText(line).steps[0].when;
  assert.equal(w.kind, 'repeat', line);
  return (w as Extract<typeof w, { kind: 'repeat' }>).rule;
};
const ok = (m: MappedRepeat) => { assert.ok(m.ok, JSON.stringify(m)); return m as Extract<MappedRepeat, { ok: true }>; };
/** The app's own repeat check on this branch (rules without the v1.4 keys). */
const appTakes = (rule: object) => isTuOp({ kind: 'repeat.put', id: 'r', opId: 'o', at: 1, row: { title: '_', rule, start_date: '2026-12-03', ends: { kind: 'none' } } } as never);

test('repeat rules: reader weekdays (0 = 일) become ISO (7 = 일); 평일 is weekdays; every rule is one the app takes', () => {
  const cases: [string, object][] = [
    ['매일 일기', { freq: 'daily' }],
    ['매주 화 목 요가', { freq: 'weekly', weekdays: [2, 4] }],
    ['주말마다 청소', { freq: 'weekly', weekdays: [6, 7] }],
    ['평일마다 출근 체크', { freq: 'weekdays' }],
    ['매달 말일 가계부', { freq: 'monthly', month_day: 31 }],
    ['매달 마지막 금요일 회식', { freq: 'monthly', nth: { week: -1, weekday: 5 } }],
    ['매달 첫째 일요일 대청소', { freq: 'monthly', nth: { week: 1, weekday: 7 } }],
    ['매달 25일 카드값', { freq: 'monthly', month_day: 25 }],
    ['매년 5월 8일 어버이날', { freq: 'yearly', month: 5, month_day: 8 }],
    ['3일마다 물 주기', { freq: 'daily', interval: 3 }],
  ];
  for (const [line, want] of cases) {
    const m = ok(toTuRepeatRule(ruleOf(line), '2026-12-03'));
    assert.deepEqual(m.rule, want, line);
    assert.ok(appTakes(m.rule), line);
  }
  const perWeek = ok(toTuRepeatRule(ruleOf('주 3회 운동'), null));
  assert.deepEqual([perWeek.rule, perWeek.goal], [{ freq: 'weekly', period_only: true }, { target: 3, unit: '회' }]);
});

test("repeat rules that take their day from the start: with one, the start's day; without, '매주 안에' or a refusal", () => {
  // 2026-12-03 is a Thursday
  assert.deepEqual(ok(toTuRepeatRule(ruleOf('매주 장보기'), '2026-12-03')).rule, { freq: 'weekly', weekdays: [4] });
  const any = ok(toTuRepeatRule(ruleOf('매주 장보기'), null));
  assert.deepEqual([any.rule, any.notes], [{ freq: 'weekly', period_only: true }, ['weekly-any-day']]);
  const weeks = ok(toTuRepeatRule(ruleOf('2주마다 산부인과'), '2026-12-03'));
  assert.deepEqual(weeks.rule, { freq: 'weekly', interval: 2, weekdays: [4] });
  assert.ok(appTakes(weeks.rule));
  const days = ok(toTuRepeatRule(ruleOf('2주마다 산부인과'), null));
  assert.deepEqual([days.rule, days.notes], [{ freq: 'daily', interval: 14 }, ['weeks-as-days']]);
  const months = ok(toTuRepeatRule(ruleOf('3개월마다 치과'), '2026-12-31'));
  assert.deepEqual(months.rule, { freq: 'monthly', interval: 3, month_day: 31 });
  assert.ok(appTakes(months.rule));
  assert.deepEqual(toTuRepeatRule(ruleOf('3개월마다 치과'), null), { ok: false, why: 'needs-start-day' });
  assert.deepEqual(toTuRepeatRule({ type: 'interval', months: 1, days: 10, from: 'done' }, '2026-12-03'), { ok: false, why: 'mixed-interval' });
  assert.deepEqual(toTuRepeatRule({ type: 'monthlyDay', day: 32 }, null), { ok: false, why: 'out-of-range' });
  assert.deepEqual(toTuRepeatRule({ type: 'interval', months: 36, days: 0, from: 'done' }, '2026-12-03'), { ok: false, why: 'out-of-range' });
  assert.deepEqual(ok(toTuRepeatRule(ruleOf('1일마다 스트레칭'), null)).rule, { freq: 'daily' });
});

test('v1.4 rule keys (D1 months, D2 from, D6 lunar) in the shape the data branch checks', () => {
  assert.deepEqual(ok(toTuRepeatRule(ruleOf('매년 12·3·6·9월 1일 분기 점검'), null)).rule, { freq: 'yearly', months: [3, 6, 9, 12], month_day: 1 });
  assert.deepEqual(ok(toTuRepeatRule(ruleOf('정해진 날부터 2주마다 분갈이'), '2026-12-03')).rule, { freq: 'weekly', interval: 2, weekdays: [4], from: 'plan' });
  assert.deepEqual(lunarRule(8, 15, false), { freq: 'yearly', calendar: 'lunar', month: 8, month_day: 15 });
  assert.deepEqual(lunarRule(4, 30, true), { freq: 'yearly', calendar: 'lunar', month: 4, month_day: 30, leap: true });
  assert.equal(lunarRule(8, 31, false), null);
  const w = readPlanText('매년 음력 8월 15일 차례').steps[0].when;
  assert.deepEqual(w, { kind: 'lunar', month: 8, day: 15, leap: false });
  // one lunar day without '매년' is never read as the solar day
  const once = readPlanText('음력 8월 15일 차례').steps[0];
  assert.deepEqual([once.when.kind, once.checks], ['unreadable', ['unreadable']]);
});

const TEXT = [
  '이정표: 출산 예정일', '이정표: 출생일 · 출산 예정일 같은 날', '묶음: 서류·지원금 · 이정표 출생일',
  '생후 14일 출생신고', '생후 2개월 접종', '돌 1주 전 돌잔치 예약', '아동수당 2027. 3. 2. ~ 3. 31.', '산후도우미 1/5부터 출산 예정일 2주 전까지 신청',
  '묶음: 출산 가방', 'D-30 가방 싸기', '12/20까지 카시트 사기', '매일 밤 11시 전에 자기', '2주마다 산부인과 (출산 예정일 전날까지)',
  '매주 화 목 요가 (3/1까지)', '9시 회의', '출생일 다음 날부터 출산 예정일 2주 뒤까지 산후조리', '주 3회 산책 (D-7까지)',
].join('\n');

test('read plan → FlowDraftV14: milestones, 묶음, days from the step milestone, calendar days as written, both kinds of 마감', () => {
  const { draft, issues } = planToFlowDraftV14(readPlanText(TEXT), { title: '출산 준비', planText: TEXT });
  assert.ok(draft && validDraftV14(draft));
  assert.deepEqual(draft!.anchors, [{ key: 'm1', label: '출산 예정일' }, { key: 'm2', label: '출생일', base: { key: 'm1', months: 0, days: 0 } }]);
  assert.deepEqual(draft!.sections, [{ key: 's1', label: '서류·지원금', anchorKey: 'm2' }, { key: 's2', label: '출산 가방', anchorKey: null }]);
  assert.equal(draft!.planText, TEXT);
  const by = (title: string) => { const s = draft!.steps.find(x => x.title === title); assert.ok(s, title); return s!; };
  const pick = (title: string, ...keys: string[]) => { const s = by(title) as Record<string, unknown>; return Object.fromEntries(keys.map(k => [k, s[k]])); };
  assert.deepEqual(pick('출생신고', 'when', 'anchorKey', 'sectionKey'), { when: { unit: 'day', offset: 14 }, anchorKey: 'm2', sectionKey: 's1' });
  assert.deepEqual(pick('접종', 'when', 'anchorKey'), { when: { unit: 'monthday', offset: 2 }, anchorKey: 'm2' });
  assert.deepEqual(pick('아동수당', 'when', 'dueDate', 'dueOffset'), { when: { unit: 'fixed', offset: 0, date: '2027-03-02' }, dueDate: '03-31', dueOffset: null });
  assert.deepEqual(pick('산후도우미 신청', 'when', 'dueOffset', 'anchorKey'), { when: { unit: 'fixed', offset: 0, date: '01-05' }, dueOffset: -14, anchorKey: 'm1' });
  assert.deepEqual(pick('가방 싸기', 'when', 'anchorKey', 'sectionKey'), { when: { unit: 'day', offset: -30 }, anchorKey: 'm1', sectionKey: 's2' });
  // Q5: no day of its own (the importer puts it on the import day), 마감 kept
  assert.deepEqual(pick('카시트 사기', 'when', 'dueDate', 'anchorKey'), { when: { unit: 'none', offset: 0 }, dueDate: '12-20', anchorKey: undefined });
  // a repeat with no start keeps its time; its end from the plan text is a span ({months, days})
  assert.deepEqual(pick('밤 11시 전에 자기', 'when', 'time', 'repeat'), { when: { unit: 'none', offset: 0 }, time: '23:00', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: null } });
  assert.deepEqual(pick('산부인과', 'repeat', 'anchorKey'), { repeat: { rule: { freq: 'daily', interval: 14 }, untilOffset: { months: 0, days: -1 }, count: null }, anchorKey: 'm1' });
  assert.deepEqual(pick('산책', 'repeat', 'goal', 'anchorKey'), {
    repeat: { rule: { freq: 'weekly', period_only: true }, untilOffset: { months: 0, days: -7 }, count: null }, goal: { target: 3, unit: '회' }, anchorKey: 'm1',
  });
  // what a step cannot hold is listed, and the line keeps its date words
  assert.deepEqual(issues, [
    { lineNo: 6, why: 'months-and-days' }, { lineNo: 13, why: 'weeks-as-days' }, { lineNo: 14, why: 'repeat-end-date' },
    { lineNo: 15, why: 'time-dropped' }, { lineNo: 16, why: 'two-milestones' },
  ]);
  assert.deepEqual(pick('돌 1주 전 돌잔치 예약', 'when', 'anchorKey'), { when: { unit: 'none', offset: 0 }, anchorKey: undefined });
  assert.deepEqual(pick('요가', 'repeat'), { repeat: { rule: { freq: 'weekly', weekdays: [2, 4] }, untilOffset: null, count: null } });
  assert.deepEqual(pick('9시 회의', 'time'), { time: null });
  assert.deepEqual(pick('산후조리', 'when', 'anchorKey', 'dueOffset'), { when: { unit: 'day', offset: 1 }, anchorKey: 'm2', dueOffset: null });
  assert.equal(draft!.steps.length, 13);
});

test('read plan → FlowDraftV14: no draft while the plan still asks; folder milestones are not the Flow’s own', () => {
  const four = readPlanText(['이정표: 개학', '이정표: 중간고사', '이정표: 기말고사', '이정표: 방학식', '방학식 1주 전 정리'].join('\n'));
  assert.deepEqual(planToFlowDraftV14(four, { title: '1학기' }), { draft: null, issues: [{ lineNo: 0, why: 'limits' }] });
  const three = dropMilestone(four, 'm2', { m1: '2027-03-02', m2: '2027-04-26', m3: '2027-06-28', m4: '2027-07-16' }, '2026-12-03').plan;
  const r = planToFlowDraftV14(three, { title: '1학기' });
  assert.ok(r.draft && validDraftV14(r.draft));
  assert.deepEqual(r.draft!.steps[0].when, { unit: 'day', offset: -7 });
  const pasted = readPlanText('2주 전 짐 싸기', { milestones: [{ key: 'task-1', name: '이삿날' }] });
  const p = planToFlowDraftV14(pasted, { title: '이사' });
  assert.deepEqual([p.draft!.steps[0].when, p.draft!.steps[0].title, p.issues], [{ unit: 'none', offset: 0 }, '2주 전 짐 싸기', [{ lineNo: 1, why: 'folder-milestone' }]]);
  assert.ok(validDraftV14(p.draft));
});
