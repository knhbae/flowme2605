// 첫 판 1 · 내 날짜로 따라 하기 (REQ v1.3 V1·V2, 시안 6-1·6-2·6-3): the sheet's rules as a table. Synthetic Flows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FOLLOW_MY_DATE, calendarTookOn, followButton, followChips, followQuestion, followSpanLine, initialFollow, nextMonday, pickDate, pickMethod,
  pickUnknown, rememberCalendarTook, rememberFollowCount, takeFollowCount, pendingFollowCount, settleFollowCount, dropFollowCount,
} from './follow-sheet';
import { buildPublicV14Calendar, buildV14Choice, publicV14FitHash, publicV14HashDates } from './public-v14';
import { FLOW_FIRST_ANCHOR } from './place-v14';
import type { FlowDraftV14, FlowStepV14 } from './types';

const step = (id: string, title: string, unit: 'day' | 'week', offset: number, anchorKey?: string): FlowStepV14 => ({
  id, title, description: '', completion: '', sourceUrl: '', caution: '', when: { unit, offset }, time: null, dueOffset: null,
  subchecks: [], repeat: null, ...(anchorKey ? { anchorKey } : {}),
});
const draft = (steps: FlowStepV14[], anchors?: FlowDraftV14['anchors']): FlowDraftV14 => ({
  title: '합성 계획', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', steps, ...(anchors ? { anchors } : {}),
});

test('the switch is off', () => {
  assert.equal(FOLLOW_MY_DATE, false);
});

test('the question names the 기준 날 (이/가), or asks for the start', () => {
  assert.equal(followQuestion('시험 날'), '시험 날이 언제예요?');
  assert.equal(followQuestion('디데이'), '디데이가 언제예요?');
  assert.equal(followQuestion(null), '언제 시작해요?');
  assert.equal(followQuestion('  '), '언제 시작해요?');
});

test('chips: a named 기준 날 gets [날짜 고르기] [아직 몰라요]; a start gets [오늘] [월요일] too', () => {
  assert.equal(nextMonday('2026-12-12'), '2026-12-14', 'Saturday');
  assert.equal(nextMonday('2026-12-13'), '2026-12-14', 'Sunday');
  assert.equal(nextMonday('2026-12-14'), '2026-12-21', 'a Monday: the next one');
  assert.deepEqual(followChips({ named: true, today: '2026-12-12', picked: null }).map(c => c.label), ['날짜 고르기', '아직 몰라요']);
  assert.deepEqual(followChips({ named: true, today: '2026-12-12', picked: '2027-01-17' }).map(c => c.label), ['1월 17일 일', '아직 몰라요']);
  const start = followChips({ named: false, today: '2026-12-12', picked: '2026-12-14' });
  assert.deepEqual(start.map(c => [c.key, c.label, c.date]), [['today', '오늘', '2026-12-12'], ['monday', '월요일 12/14', '2026-12-14'],
    ['pick', '날짜 고르기', null], ['unknown', '아직 몰라요', null]], 'a chip day picked: the pick chip keeps its words');
});

test('first choice: a phone the first time → calendar; a PC or one coming back → the app', () => {
  assert.equal(initialFollow({ phone: true, returning: false, date: null }).method, 'calendar');
  assert.equal(initialFollow({ phone: false, returning: false, date: null }).method, 'app');
  assert.equal(initialFollow({ phone: true, returning: true, date: null }).method, 'app');
  assert.equal(initialFollow({ phone: true, returning: false, date: null }).counted, true, '★9: counted by default');
});

test('아직 몰라요 moves the calendar to the app and says so; a day brings the calendar back unless the app was picked by hand after', () => {
  const s0 = initialFollow({ phone: true, returning: false, date: null });
  const s1 = pickUnknown(s0);
  assert.deepEqual([s1.method, s1.autoSwitched, s1.date, s1.unknown], ['app', true, null, true]);
  const s2 = pickDate(s1, '2027-01-17');
  assert.deepEqual([s2.method, s2.autoSwitched, s2.unknown], ['calendar', false, false], 'the day back: the calendar back');
  const byHand = pickDate(pickMethod(pickUnknown(s0), 'app'), '2027-01-17');
  assert.equal(byHand.method, 'app', 'the app picked by hand stays');
  const appFirst = pickDate(pickUnknown(initialFollow({ phone: false, returning: false, date: null })), '2027-01-17');
  assert.deepEqual([appFirst.method, appFirst.autoSwitched], ['app', false], 'already the app: nothing switched, nothing put back');
});

test('the button: short, one line; the calendar waits for a day and an event', () => {
  assert.deepEqual(followButton({ method: 'calendar', date: null }, false, 7), { label: '캘린더에 넣기', disabled: true });
  assert.deepEqual(followButton({ method: 'calendar', date: '2027-01-17' }, false, 0), { label: '캘린더에 넣기', disabled: true });
  assert.deepEqual(followButton({ method: 'calendar', date: '2027-01-17' }, false, 7), { label: '캘린더에 넣기', disabled: false });
  assert.deepEqual(followButton({ method: 'app', date: null }, false, 0), { label: '로그인하고 넣기', disabled: false });
  assert.deepEqual(followButton({ method: 'app', date: null }, true, 0), { label: '할 일 목록에 넣기', disabled: false });
});

test('the line under the day: count and span, what stays out; the app without a day waits', () => {
  const steps = [
    { title: '시험 날 정하기', date: '2026-12-27', past: false, off: false },
    { title: '오답 노트', date: '2027-01-16', past: false, off: false },
    { title: '지난 일', date: '2026-12-01', past: true, off: false },
    { title: '날짜 없음', date: null, past: false, off: false },
    { title: '뺀 줄', date: '2027-01-01', past: false, off: true },
  ];
  assert.deepEqual(followSpanLine({ method: 'calendar', date: '2027-01-17', eventCount: 2, steps, undated: 1, past: 1 }),
    ['일정 2개 · 12월 27일 시험 날 정하기 → 1월 16일 오답 노트', '날짜 없는 1개는 캘린더에서 빠져요', '지난 단계 1개는 빼요']);
  assert.deepEqual(followSpanLine({ method: 'app', date: '2027-01-17', eventCount: 2, steps, undated: 1, past: 1 }),
    ['4단계 · 12월 27일 시험 날 정하기 → 1월 16일 오답 노트'], 'the app takes every line not left out');
  assert.deepEqual(followSpanLine({ method: 'app', date: null, eventCount: 0, steps, undated: 0, past: 0 }), ["날짜 없이 4단계가 '날짜 기다림'에 들어가요"]);
  assert.deepEqual(followSpanLine({ method: 'calendar', date: null, eventCount: 0, steps, undated: 0, past: 0 }), []);
});

test('device memory: the calendar day taken, and the count choice taken once', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  const id = 'flow-00000000-0000-4000-8000-0000000e5101';
  assert.equal(calendarTookOn(store, id), null);
  rememberCalendarTook(store, id, '2026-12-12');
  assert.equal(calendarTookOn(store, id), '2026-12-12');
  assert.equal(calendarTookOn(store, 'flow-other'), null);
  assert.equal(takeFollowCount(store, id), null);
  rememberFollowCount(store, id, false);
  assert.equal(takeFollowCount(store, id), false);
  assert.equal(takeFollowCount(store, id), null, 'taken once');
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => {} };
  assert.equal(calendarTookOn(broken, id), null);
  rememberCalendarTook(broken, id, '2026-12-12');
  assert.equal(takeFollowCount(broken, id), null);
});

test('Fable P2-2: the count choice stays until the server takes it; the finish bar then sends it instead of null', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  const id = 'flow-00000000-0000-4000-8000-0000000e5102';
  assert.equal(pendingFollowCount(store, id), null, 'nothing chosen: the bar sends null (a new row counts, ★9)');
  rememberFollowCount(store, id, false);
  // The import's follow failed: nothing settled, read again by the bar.
  assert.equal(pendingFollowCount(store, id), false);
  assert.equal(pendingFollowCount(store, id), false, 'reading does not take it');
  settleFollowCount(store, id, true);
  assert.equal(pendingFollowCount(store, id), false, 'another value sent: a newer choice stays');
  settleFollowCount(store, id, false);
  assert.equal(pendingFollowCount(store, id), null, 'the server took it');
  rememberFollowCount(store, id, true);
  dropFollowCount(store, id);
  assert.equal(pendingFollowCount(store, id), null, "the folder's choice replaces it");
  const broken = { getItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(pendingFollowCount(broken, id), null);
  settleFollowCount(broken, id, false);
  dropFollowCount(broken, id);
});

test('QA #2: the start day of a Flow with no named 기준 날 rides the sign-in hash and comes back; nothing picked, nothing added', () => {
  const plain = draft([step('w1', '1주차 기초', 'week', 0), step('w2', '2주차 연습', 'week', 1)]);
  const hash = publicV14FitHash(plain, { [FLOW_FIRST_ANCHOR]: '2026-12-11' }, undefined, { resume: true });
  assert.match(hash, /d=2026-12-11/);
  assert.deepEqual(publicV14HashDates(hash, plain), [{ key: FLOW_FIRST_ANCHOR, date: '2026-12-11' }]);
  assert.equal(buildV14Choice(plain, Object.fromEntries(publicV14HashDates(hash, plain).map(d => [d.key, d.date]))).anchor, '2026-12-11',
    'after the sign-in the import starts on the day picked');
  assert.equal(publicV14FitHash(plain, {}), '', 'nothing picked: no hash, as before');
  assert.equal(publicV14FitHash(plain, { [FLOW_FIRST_ANCHOR]: null }), '');
  assert.doesNotMatch(publicV14FitHash(plain, {}, undefined, { resume: true }), /d=/);
  // A named 기준 날 keeps its own place; the start key is not one.
  const named = draft([step('a', '접수', 'day', -21, 'm1')], [{ key: 'm1', label: '시험 날' }]);
  assert.equal(publicV14FitHash(named, { [FLOW_FIRST_ANCHOR]: '2026-12-11' }), '');
  assert.deepEqual(publicV14HashDates(publicV14FitHash(named, { m1: '2027-01-17' }), named), [{ key: 'm1', date: '2027-01-17' }]);
});

test('1d: a Flow with no named 기준 날 takes the start day; a named one ignores it', () => {
  const plain = draft([step('w1', '1주차 기초', 'week', 0), step('w2', '2주차 연습', 'week', 1), step('d3', '마무리', 'day', 20)]);
  assert.equal(buildV14Choice(plain, {}).anchor, null, 'nothing picked: as before');
  assert.equal(buildV14Choice(plain, { [FLOW_FIRST_ANCHOR]: '2026-12-14' }).anchor, '2026-12-14');
  assert.equal(buildV14Choice(plain, { [FLOW_FIRST_ANCHOR]: 'nope' }).anchor, null);
  const cal = buildPublicV14Calendar(plain, { [FLOW_FIRST_ANCHOR]: '2026-12-14' }, '2026-12-12');
  assert.equal(cal.eventCount, 3, 'every step placed from the Monday');
  assert.match(cal.text, /DTSTART;VALUE=DATE:20270103/, 'the day step: 20 days on');
  const named = draft([step('a', '접수', 'day', -21, 'm1'), step('b', '오답', 'day', -1, 'm1')], [{ key: 'm1', label: '시험 날' }]);
  assert.equal(buildV14Choice(named, { [FLOW_FIRST_ANCHOR]: '2026-12-14' }).anchor, null, 'the start key is not a named 기준 날');
  assert.equal(buildV14Choice(named, { m1: '2027-01-17' }).anchor, '2027-01-17');
});
