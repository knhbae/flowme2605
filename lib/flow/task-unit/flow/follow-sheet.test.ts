// 첫 판 1 · 내 날짜로 따라 하기 (REQ v1.3 V1·V2, 시안 6-1·6-2·6-3): the sheet's rules as a table. Synthetic Flows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FOLLOW_MY_DATE, calendarTookOn, followButton, followChips, followQuestion, followSpanLine, initialFollow, nextMonday, pickDate, pickMethod,
  pickUnknown, rememberCalendarTook, rememberFollowCount, takeFollowCount, pendingFollowCount, withFollowConsent,
} from './follow-sheet';
import { buildPublicV14Calendar, buildV14Choice, publicV14FitHash, publicV14HashDates } from './public-v14';
import { ownerLine, peopleLine, readOwnerStats, readPublicNotes } from './loopa';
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

test('a signed-out first phone visit starts on the calendar, desktop and return visits in the app', () => {
  assert.equal(initialFollow({ phone: true, signedIn: false, returning: false, date: null }).method, 'calendar');
  assert.equal(initialFollow({ phone: false, returning: false, date: null }).method, 'app');
  assert.equal(initialFollow({ phone: true, returning: true, date: null }).method, 'app');
  assert.equal(initialFollow({ phone: true, returning: false, date: null }).counted, true, '★9: counted by default');
});

test('a signed-in first phone visit starts in the app and respects a manual calendar choice', () => {
  const first = initialFollow({ phone: true, signedIn: true, returning: false, date: null });
  assert.equal(first.method, 'app');
  assert.equal(pickDate(pickUnknown(first), '2027-01-17').method, 'app');
  assert.equal(pickDate(pickMethod(first, 'calendar'), '2027-01-17').method, 'calendar');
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

test('calendar memory and the one-use login ticket have separate scopes; a task check never sends a device choice', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  const id = 'flow-1', version = 'fver-1';
  rememberCalendarTook(store, id, '2026-12-12');
  assert.equal(calendarTookOn(store, id), '2026-12-12');
  m.set('flowme:follow-count:v1:' + id, '1');
  for (const counted of [false, true]) {
    rememberFollowCount(store, id, version, counted);
    assert.equal(pendingFollowCount(store, id), null, 'a task check keeps the signed account choice');
    assert.equal(takeFollowCount(store, id, 'another-version'), null);
    assert.equal(takeFollowCount(store, 'another-flow', version), null);
    assert.equal(takeFollowCount(store, id, version), counted);
    assert.equal(takeFollowCount(store, id, version), null, 'login consumes it once');
  }
  const broken = { getItem: () => { throw Error(); }, setItem: () => { throw Error(); }, removeItem: () => { throw Error(); } };
  rememberFollowCount(broken, id, version, false);
  assert.equal(takeFollowCount(broken, id, version), null);
  assert.equal(takeFollowCount(null, id, version), null);
  rememberFollowCount(store, id, version, false);
  assert.equal(takeFollowCount({ ...store, removeItem: broken.removeItem }, id, version), null, 'a ticket must be consumed');
  rememberFollowCount(store, id, version, null);
  assert.equal(takeFollowCount(store, id, version), null, 'a login with no choice clears an abandoned ticket');
  m.set('flowme:follow-count:signin:v2:' + id + ':' + version, JSON.stringify({ at: 0, counted: true }));
  assert.equal(takeFollowCount(store, id, version), null, 'an expired ticket cannot opt in');
});

test('a confirmed account choice permits an import and retries preserve a later folder preference', async () => {
  const request = { kind: 'import.create' as const, flowId: 'flow', versionId: 'v', epoch: 1, requestId: 'r', folderName: 'test',
    choice: { anchor: null, selected: ['step'], past: {} }, today: '2026-12-13' };
  const signal = new AbortController().signal;
  for (const counted of [false, true]) {
    const calls: string[] = [];
    const take = withFollowConsent(async r => { calls.push(r.kind); return 'ok'; }, async r => {
      calls.push('follow'); assert.deepEqual(r, { kind: 'follow', flowId: 'flow', counted, finished: null }); return { ok: true, counted };
    }, 'flow', counted, failed => assert.equal(failed, false));
    await take({ kind: 'list' }, signal);
    assert.equal(await take(request, signal), 'ok');
    assert.equal(await take(request, signal), 'ok');
    assert.deepEqual(calls, ['list', 'follow', 'import.create', 'import.create']);
  }
  const failed = { ok: false, reason: 'unavailable' };
  for (const reply of [{ ok: false }, { ok: true }, { ok: true, counted: true }, null]) {
    const take = withFollowConsent(async () => assert.fail('unconfirmed import'), async () => {
      if (reply === null) throw Error('offline');
      return reply;
    }, 'flow', false, value => assert.equal(value, true));
    assert.deepEqual(await take(request, signal), failed);
    assert.deepEqual(await take({ ...request, kind: 'import.again', importId: 'i', base: 1 }, signal), failed);
  }
  for (const missing of ['caller', 'choice', 'flow', 'aborted']) {
    const take = withFollowConsent(async () => assert.fail(), missing === 'caller' ? null : async () => assert.fail(),
      missing === 'flow' ? 'other' : 'flow', missing === 'choice' ? null : false, () => assert.fail());
    assert.deepEqual(await take(request, missing === 'aborted' ? AbortSignal.abort() : signal), failed);
  }
  const controller = new AbortController();
  const closed = withFollowConsent(async () => assert.fail('closed import'), async () => {
    controller.abort();
    return { ok: true, counted: true };
  }, 'flow', true, () => assert.fail('closed form'));
  assert.deepEqual(await closed(request, controller.signal), failed);
});

test('the owner sees exact zeroes and a failed calendar read; public counts start at six and finishers at three', () => {
  const stats = { ok: true, people: 0, finished: 0, notes: 0, notesWeek: 0, calendar: 0 };
  assert.match(ownerLine(readOwnerStats(stats)!), /따라 하는 사람 0명 · 끝까지 0명/);
  assert.match(ownerLine(readOwnerStats(stats)!), /캘린더 파일 요청 0건/);
  assert.match(ownerLine(readOwnerStats({ ...stats, calendar: null })!), /캘린더 파일 요청 수를 불러오지 못했어요/);
  assert.equal(readOwnerStats({ ...stats, ok: false }), null);
  assert.equal(readOwnerStats({ ...stats, finished: 1 }), null);
  const publicLine = (count: number, finished: number) => peopleLine(readPublicNotes({ ok: true, steps: [], people: { count, finished } })!.people);
  assert.equal(publicLine(0, 0), null);
  assert.equal(publicLine(5, 5), null);
  assert.equal(publicLine(6, 2), '따라 하는 사람 6명');
  assert.equal(publicLine(6, 3), '따라 하는 사람 6명 · 끝까지 한 사람 3명');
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
