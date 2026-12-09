// 핵심 줄 A 알림 icon (12/9 총괄 rule): only an exception gets an icon.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rowAlarmIcon } from './row-when';

const base = { open: true, timed: true, muted: false, accountOn: true };

test('a timed row that rings as usual has no icon; a muted one shows the bell with a slash', () => {
  assert.equal(rowAlarmIcon(base), null);
  assert.equal(rowAlarmIcon({ ...base, muted: true }), 'alarm-off');
});

test('account 시각 알림 off, a done row or an untimed muted row: nothing', () => {
  assert.equal(rowAlarmIcon({ ...base, muted: true, accountOn: false }), null);
  assert.equal(rowAlarmIcon({ ...base, muted: true, open: false }), null);
  assert.equal(rowAlarmIcon({ ...base, muted: true, timed: false }), null);
});

test('an alarm set on the row itself shows the bell (no such field is stored yet)', () => {
  assert.equal(rowAlarmIcon({ ...base, custom: true }), 'alarm');
  assert.equal(rowAlarmIcon({ ...base, timed: false, custom: true }), 'alarm');
  assert.equal(rowAlarmIcon({ ...base, custom: true, accountOn: false }), null);
});
