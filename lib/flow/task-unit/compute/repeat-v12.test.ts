import test from 'node:test';
import assert from 'node:assert/strict';
import { folderRepeatUsable, pastRepeatDays, pastRepeatDone } from './repeat-v12';

const today = '2026-11-23';
const row = (id: string, day: string, status: string) => ({ repeat: { id }, day, status });

test('past view: repeat occurrences before today by day (done, skipped, missed); only the latest missed one is 밀림', () => {
  const rows = [row('r1', '2026-11-10', 'skipped'), row('r1', '2026-11-12', 'done'), row('r1', '2026-11-17', 'missed'),
    row('r1', '2026-11-19', 'missed'), row('r2', '2026-11-21', 'missed'), row('r1', '2026-11-24', 'open')];
  const late = new Set(['r1|2026-11-19', 'r2|2026-11-21']); // missedRepeats: 11/17 is followed by 11/19
  const days = pastRepeatDays(rows, late, today);
  assert.deepEqual([...days.keys()], ['2026-11-10', '2026-11-12', '2026-11-17', '2026-11-19', '2026-11-21'], 'today and later are left out');
  assert.equal(days.get('2026-11-17')![0].late, false, 'an earlier missed one: no 밀림');
  assert.equal(days.get('2026-11-19')![0].late, true);
  assert.equal(days.get('2026-11-21')![0].late, true);
  assert.equal(days.get('2026-11-12')![0].late, false);
  assert.equal(pastRepeatDone(rows, today), 1, 'one done occurrence counts in 어제까지 끝낸 일');
});

test('folder page: after a tick the card moves on to the next open occurrence (preview); detached never', () => {
  assert.equal(folderRepeatUsable(undefined, true), true, 'untouched');
  assert.equal(folderRepeatUsable('open', true), true);
  assert.equal(folderRepeatUsable('done', true), false, 'ticked: skip to the next');
  assert.equal(folderRepeatUsable('skipped', true), false);
  assert.equal(folderRepeatUsable('detached', true), false);
  assert.equal(folderRepeatUsable('done', false), true, 'the default screen keeps showing it (unchanged)');
  assert.equal(folderRepeatUsable('detached', false), false);
});
