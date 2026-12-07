// 시각 알림 1단계 (12/7): when a 시작 전 push rings, what 자세히 says about it, the settings' choices, the ledger key and
// the push link the app reads back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALARM_WAITING, alarmFire, alarmLedgerKey, alarmLine, alarmUrl, clockLabel, hourLabel, LEAD_CHOICES, leadLabel, MORNING_CHOICES, QUIET_FROM_CHOICES,
  QUIET_TO_CHOICES, type AlarmLineInput } from './alarm-plan';
import { alarmScope } from './alarm-scope';
import { notificationDefaults, notificationPreferences } from './notification-plan';
import { alarmArrival, alarmIdOk, alphaWorkspaceRoute } from '../alpha-routes';
import { isTuOp } from '../model/wire';

const prefs = { ...notificationDefaults };
const line = (o: Partial<AlarmLineInput>) => alarmLine({ day: '2026-12-07', time: '14:00', itemOff: false, prefs, device: 'on', ...o });

test('defaults approved 12/7: 아침 8:00, 10분 전, 밤 10시~아침 7시', () => {
  assert.deepEqual([prefs.morningTime, prefs.leadMinutes, prefs.quiet, prefs.quietFrom, prefs.quietTo], ['08:00', 10, true, '22:00', '07:00']);
  assert.deepEqual(MORNING_CHOICES, ['06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00']);
  assert.deepEqual(LEAD_CHOICES.map(leadLabel), ['5분 전', '10분 전', '30분 전', '1시간 전']);
  assert.deepEqual(QUIET_FROM_CHOICES.map(hourLabel), ['저녁 8시', '밤 9시', '밤 10시', '밤 11시', '밤 12시']);
  assert.deepEqual(QUIET_TO_CHOICES.map(hourLabel), ['아침 6시', '아침 7시', '아침 8시', '아침 9시', '아침 10시']);
  assert.deepEqual([clockLabel('08:00'), clockLabel('10:30'), clockLabel('12:00'), clockLabel('00:05')], ['오전 8:00', '오전 10:30', '오후 12:00', '오전 12:05']);
  // An older app's values stay readable as they were saved.
  assert.deepEqual([leadLabel(0), leadLabel(25), leadLabel(90)], ['시작할 때', '25분 전', '1시간 30분 전']);
  assert.equal(notificationPreferences({ leadMinutes: 25, morningTime: '07:10' }).leadMinutes, 25);
});

test('00:05 with 10분 전 rings at 23:55 the day before; the line says 전날', () => {
  assert.deepEqual(alarmFire('2026-12-08', '00:05', 10), { day: '2026-12-07', time: '23:55' });
  assert.deepEqual(alarmFire('2027-01-01', '00:30', 60), { day: '2026-12-31', time: '23:30' });
  assert.deepEqual(alarmFire('2026-12-07', '14:00:00', 10), { day: '2026-12-07', time: '13:50' });
  assert.deepEqual(alarmFire('2026-12-07', '09:00', 0), { day: '2026-12-07', time: '09:00' });
  const quietOff = { ...prefs, quiet: false };
  assert.deepEqual(line({ day: '2026-12-08', time: '00:05', prefs: quietOff }), { text: '전날 23:55에 알려 줘요 (10분 전)', toggle: 'on' });
  // With 알리지 않는 시간 on, 23:55 is quiet.
  assert.equal(line({ day: '2026-12-08', time: '00:05' })!.text, '알리지 않는 시간이라 울리지 않아요');
});

test('알리지 않는 시간 22:00–07:00 is judged at the ringing time: 22:00 quiet, 07:00 not', () => {
  const at = (time: string, lead = 10) => line({ time, prefs: { ...prefs, leadMinutes: lead } })!;
  assert.equal(at('22:10').text, '알리지 않는 시간이라 울리지 않아요', 'rings 22:00');
  assert.equal(at('22:05').text, '21:55에 알려 줘요 (10분 전)', 'rings 21:55');
  assert.equal(at('07:10').text, '07:00에 알려 줘요 (10분 전)', 'rings 07:00');
  assert.equal(at('07:05').toggle, 'disabled', 'rings 06:55');
  assert.equal(at('07:05').sub, '다음 아침 요약에 함께 알려 드려요');
  // No morning summary to carry it: no promise of one.
  assert.equal(line({ time: '23:00', prefs: { ...prefs, morning: false } })!.sub, undefined);
  // An older all-day value (start = end) is quiet all day; quiet off rings any time.
  assert.equal(line({ time: '14:00', prefs: { ...prefs, quietFrom: '09:00', quietTo: '09:00' } })!.toggle, 'disabled');
  assert.equal(line({ time: '23:00', prefs: { ...prefs, quiet: false } })!.text, '22:50에 알려 줘요 (10분 전)');
});

test('moving 14:00 to 16:00 moves the ring from 13:50 to 15:50 (and its ledger key)', () => {
  assert.equal(line({ time: '14:00' })!.text, '13:50에 알려 줘요 (10분 전)');
  assert.equal(line({ time: '16:00' })!.text, '15:50에 알려 줘요 (10분 전)');
  assert.equal(alarmLedgerKey('task', 't-1', '2026-12-07', '14:00'), 'task|t-1|2026-12-07|840');
  assert.equal(alarmLedgerKey('task', 't-1', '2026-12-07', '16:00:00'), 'task|t-1|2026-12-07|960');
  // A repeat round and a task with the same id are different rows; each round day is its own.
  assert.notEqual(alarmLedgerKey('repeat', 't-1', '2026-12-07', '14:00'), alarmLedgerKey('task', 't-1', '2026-12-07', '14:00'));
  assert.notEqual(alarmLedgerKey('repeat', 'r-1', '2026-12-07', '14:00'), alarmLedgerKey('repeat', 'r-1', '2026-12-08', '14:00'));
  // The morning summary: one per day.
  assert.equal(alarmLedgerKey('morning', 'ignored', '2026-12-07', '08:00'), 'morning||2026-12-07|-1');
});

test('자세히 알림 line: each state in the order the design table gives', () => {
  assert.equal(line({ time: null }), null, 'no time: no line');
  assert.deepEqual(line({ finished: 'done' }), { text: '끝낸 일이라 알리지 않아요', toggle: 'disabled' });
  // r5 원칙 6: the line is a task's; a repeat's 자세히 has only its series switch (no per-round line).
  assert.deepEqual(line({}), { text: '13:50에 알려 줘요 (10분 전)', toggle: 'on' });
  assert.deepEqual(line({ itemOff: true }), { text: '이 할 일은 알리지 않아요', toggle: 'off' });
  assert.deepEqual(line({ prefs: { ...prefs, timed: false } }), { text: '시각 있는 할 일 알림이 꺼져 있어요', toggle: 'none', link: 'settings' });
  assert.deepEqual(line({ device: 'off' }), { text: '기기 알림이 꺼져 있어요', toggle: 'none', link: 'settings' });
  assert.deepEqual(line({ device: 'timed-off' }), { text: '이 기기에서는 시각 알림을 받지 않아요', toggle: 'none', link: 'settings' });
  assert.deepEqual(line({ prefs: { ...prefs, leadMinutes: 60 } }), { text: '13:00에 알려 줘요 (1시간 전)', toggle: 'on' });
  // The item's own switch wins over the account and device lines (it is what the person can change here).
  assert.equal(line({ itemOff: true, device: 'off' })!.toggle, 'off');
});

test('r2: a paused Flow says it will not ring (P1-5); a server not switched on yet says 준비 중, not a time (P1-8)', () => {
  assert.deepEqual(line({ paused: true }), { text: '쉬는 중인 Flow라 알리지 않아요', toggle: 'disabled' });
  assert.deepEqual(line({ paused: true, itemOff: true }), { text: '쉬는 중인 Flow라 알리지 않아요', toggle: 'disabled' });
  assert.deepEqual(line({ device: 'soon' }), { text: '시작 전 알림은 준비 중이에요', toggle: 'on' });
  assert.equal(line({ device: 'soon', itemOff: true })!.toggle, 'off', 'the item switch still works while it is 준비 중');
});

test('r3 (Codex r2 P1-8): 준비 중, a task turned off then back on keeps its switch, so it can be turned off again in place', () => {
  const muted = line({ device: 'soon', itemOff: true })!, back = line({ device: 'soon', itemOff: false })!;
  assert.deepEqual([muted.toggle, back.toggle], ['off', 'on']);
  assert.equal(back.text, '시작 전 알림은 준비 중이에요', 'no time is promised before the switch');
  assert.ok(!/에 알려 줘요/.test(back.text));
});

test('the push link: exactly the allowed shapes open the new screen; the scope is not the account id', () => {
  const owner = '00000000-0000-4000-8000-0000000000a1', scope = alarmScope(owner);
  assert.match(scope, /^[0-9a-f]{8}$/);
  assert.notEqual(scope, alarmScope('00000000-0000-4000-8000-0000000000a2'));
  const url = alarmUrl(owner, 'repeat', 'r-1', '2026-12-08');
  assert.equal(url, '/alpha?from=timed&kind=repeat&id=r-1&day=2026-12-08&scope=' + scope);
  const params = (q: string) => new URLSearchParams(q);
  assert.deepEqual(alarmArrival(params(url.slice(7))), { from: 'timed', kind: 'repeat', id: 'r-1', day: '2026-12-08', scope });
  assert.deepEqual(alarmArrival(params('from=push-test')), { from: 'push-test' });
  assert.deepEqual(alarmArrival(params('from=morning&task=t1')), { from: 'morning' });
  for (const bad of ['from=push-test&id=1', 'from=timed&kind=task&id=t&day=2026-12-07', 'from=timed&kind=task&id=t&day=2026-12-07&scope=ABCDEF12',
    'from=timed&kind=memo&id=t&day=2026-12-07&scope=0a1b2c3d', 'from=timed&kind=task&id=%20%20&day=2026-12-07&scope=0a1b2c3d',
    'from=timed&kind=task&id=a%00b&day=2026-12-07&scope=0a1b2c3d', 'from=timed&kind=task&id=' + 'x'.repeat(161) + '&day=2026-12-07&scope=0a1b2c3d',
    'from=timed&kind=task&id=t&day=2026-12-07&scope=0a1b2c3d&x=1', 'from=timed&from=timed&kind=task&id=t&day=2026-12-07',
    'from=timed&kind=task&id=t&day=7-12-2026&scope=0a1b2c3d', 'from=other'])
    assert.equal(alarmArrival(params(bad)), null, bad);
  // r2 (Codex P2-5): every id the store accepts opens (model/wire.ts: up to 160 code points, spaces and Korean allowed).
  const stored = (id: string) => isTuOp({ opId: 'o1', kind: 'repeat.restore', id, at: Date.UTC(2026, 11, 7) });
  for (const id of ['  ', 'a\0b', 'x'.repeat(161), '가'.repeat(161), '\uD800x', 'a b', '😀'.repeat(160)])
    assert.equal(alarmIdOk(id), stored(id), JSON.stringify(id));
  for (const id of ['a b', '치과 예약-1', 'x'.repeat(160), '가'.repeat(160)]) {
    assert.equal(stored(id), true, id);
    assert.deepEqual(alarmArrival(params(alarmUrl(owner, 'task', id, '2026-12-08').slice(7))), { from: 'timed', kind: 'task', id, day: '2026-12-08', scope }, id);
  }
  // The route: the allowed shapes go to the new screen; anything else keeps the old rule (old screen / closed notice).
  assert.deepEqual(alphaWorkspaceRoute('/alpha', params(url.slice(7)), true), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.deepEqual(alphaWorkspaceRoute('/alpha', params('from=push-test'), true), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.deepEqual(alphaWorkspaceRoute('/alpha', params('from=push-test&id=1'), true), { kind: 'redirect', pathname: '/alpha/old', status: 307 });
  assert.deepEqual(alphaWorkspaceRoute('/alpha', params('from=push-test&id=1'), true, true), { kind: 'redirect', pathname: '/alpha', status: 307, search: '?old=closed' });
  assert.equal(alphaWorkspaceRoute('/alpha', params('from=push-test'), false), null, 'without the new screen nothing changes');
});

test('r5 (Codex r4 P1-15): a change to the task\'s alarm still on this device says 저장 대기 under the line', () => {
  assert.deepEqual(line({ itemOff: true, waiting: true }), { text: '이 할 일은 알리지 않아요', toggle: 'off', sub: ALARM_WAITING });
  assert.equal(line({ waiting: false })!.sub, undefined);
  assert.equal(line({ time: null, waiting: true }), null);
  assert.equal(ALARM_WAITING, '저장 대기 중이에요. 연결되면 바꾼 대로 알려요.');
});