import test from 'node:test';
import assert from 'node:assert/strict';
import type { TuOccurrence, TuRepeat } from '../model/stage3';
import { REPEAT_CROSS_DAY_TIP } from '../compute/time-grid';
import { buildRepeatDurationResizeOp, buildRepeatTimeGridDrop } from './time-grid-commands';

const DAY = '2026-11-30';
const NEXT = '2026-12-01';

const mkRepeat = (time: string | null, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-0000000000aa', title: '스트레칭', memo: null, folder_id: null, time, checklist: [],
  rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' }, notify_off: false,
  stopped_on: null, prev_repeat_id: null, goal: null,
  seq: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ext: {}, delete_batch: null, origin: null, groups: {},
  ...over,
} as TuRepeat);

const mkOcc = (over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: 'repeat-00000000-0000-4000-8000-0000000000aa', day: DAY, status: 'open', percent: 0, time: '07:00',
  done_on: null, title_snapshot: '스트레칭', done_item_ids: [], detached_task_id: null, memo: null,
  ext: {}, at_ms: 0, device_id: 'd', seq: 5, created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z', deleted_at: null,
  ...over,
} as TuOccurrence);

test('dropping an untimed repeat on the grid sets this occurrence time only (occ.put, base 0)', () => {
  const res = buildRepeatTimeGridDrop(mkRepeat(null), DAY, undefined, { kind: 'set-time', day: DAY, time: '18:00' });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.ops.length, 1);
  const op = res.ops[0];
  assert.equal(op.kind, 'occ.put');
  if (op.kind !== 'occ.put') return;
  assert.equal(op.day, DAY);
  assert.equal(op.base, 0);
  assert.deepEqual(op.value, { time: '18:00' });
  assert.equal(res.notice, '스트레칭 이번 회차만 18:00으로 정했어요');
});

test('moving a timed repeat block keeps the observed occurrence base and says 옮겼어요', () => {
  const res = buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc(), { kind: 'set-time', day: DAY, time: '06:30' }, 5);
  assert.equal(res.ok, true);
  if (!res.ok || res.ops[0].kind !== 'occ.put') return;
  assert.equal(res.ops[0].base, 5);
  assert.deepEqual(res.ops[0].value, { time: '06:30' });
  assert.match(res.notice, /이번 회차만 06:30으로 옮겼어요$/);
});

test('repeat time drop refusals: other day, done/skipped, stopped or deleted series, same time, past midnight', () => {
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, undefined, { kind: 'set-time', day: NEXT, time: '09:00' }),
    { ok: false, reason: 'repeat', message: REPEAT_CROSS_DAY_TIP },
  );
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, undefined, { kind: 'clear-time', day: NEXT }),
    { ok: false, reason: 'repeat', message: REPEAT_CROSS_DAY_TIP },
  );
  assert.equal(buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ status: 'done' }), { kind: 'set-time', day: DAY, time: '09:00' }).ok, false);
  assert.equal(buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ status: 'skipped' }), { kind: 'set-time', day: DAY, time: '09:00' }).ok, false);
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat('07:00', { stopped_on: DAY }), DAY, undefined, { kind: 'set-time', day: DAY, time: '09:00' }),
    { ok: false, reason: 'missing' },
  );
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat('07:00', { deleted_at: '2026-11-29T00:00:00Z' }), DAY, undefined, { kind: 'set-time', day: DAY, time: '09:00' }),
    { ok: false, reason: 'missing' },
  );
  assert.deepEqual(buildRepeatTimeGridDrop(undefined, DAY, undefined, { kind: 'set-time', day: DAY, time: '09:00' }), { ok: false, reason: 'missing' });
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ time: '09:00' }), { kind: 'set-time', day: DAY, time: '09:00' }),
    { ok: false, reason: 'noop' },
  );
  // No length known: 23:30 or later would pass midnight and snaps back.
  assert.deepEqual(
    buildRepeatTimeGridDrop(mkRepeat(null), DAY, undefined, { kind: 'set-time', day: DAY, time: '23:30' }),
    { ok: false, reason: 'midnight' },
  );
});

test('an occurrence time overrides the series time: dropping at the series time still changes a moved occurrence', () => {
  const res = buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ time: '09:00' }), { kind: 'set-time', day: DAY, time: '07:00' });
  assert.equal(res.ok, true);
});

test('dropping a timed repeat on the all-day strip clears this occurrence time; an untimed one is a no-op', () => {
  const res = buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, undefined, { kind: 'clear-time', day: DAY });
  assert.equal(res.ok, true);
  if (!res.ok || res.ops[0].kind !== 'occ.put') return;
  assert.deepEqual(res.ops[0].value, { time: null });
  assert.equal(res.notice, '스트레칭 이번 회차 시간을 뺐어요');
  assert.deepEqual(buildRepeatTimeGridDrop(mkRepeat(null), DAY, undefined, { kind: 'clear-time', day: DAY }), { ok: false, reason: 'noop' });
});

test('a drop is refused when the occurrence changed during the drag (another device saved first)', () => {
  // Drag started before any occurrence row existed (base 0); another device then saved 10:00 (row seq 7).
  const changed = buildRepeatTimeGridDrop(mkRepeat(null), DAY, mkOcc({ time: '10:00', seq: 7 }), { kind: 'set-time', day: DAY, time: '11:00' }, 0);
  assert.equal(changed.ok, false);
  if (!changed.ok) assert.equal(changed.reason, 'changed');
  // Same for clearing the time.
  const cleared = buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ seq: 9 }), { kind: 'clear-time', day: DAY }, 5);
  assert.equal(cleared.ok, false);
  // Unchanged base still goes through.
  assert.equal(buildRepeatTimeGridDrop(mkRepeat('07:00'), DAY, mkOcc({ seq: 5 }), { kind: 'set-time', day: DAY, time: '08:00' }, 5).ok, true);
});

test('resizing a repeat block writes this occurrence length only, keeping the occurrence own values (occ.put own_values)', () => {
  const rep = mkRepeat('07:00', { own_values: { place: '공원', duration: '30분' } } as Partial<TuRepeat>);
  const res = buildRepeatDurationResizeOp(rep, DAY, mkOcc({ ext: { own_values: { cost: '0원' } } } as Partial<TuOccurrence>), 60, 5);
  assert.equal(res.ok, true);
  if (!res.ok || res.ops[0].kind !== 'occ.put') return;
  assert.equal(res.ops[0].base, 5);
  assert.deepEqual(res.ops[0].value, { own_values: { cost: '0원', duration: '1시간' } });
  assert.match(res.notice, /이번 회차만 1시간으로 정했어요$/);
});

test('repeat resize refusals: changed during drag, done, time goal, same length, past midnight', () => {
  assert.equal(buildRepeatDurationResizeOp(mkRepeat('07:00'), DAY, mkOcc({ seq: 9 }), 60, 5).ok, false);
  assert.equal(buildRepeatDurationResizeOp(mkRepeat('07:00'), DAY, mkOcc({ status: 'done' }), 60).ok, false);
  const goal = mkRepeat('07:00', { goal: { target: 40, unit: '분' } } as Partial<TuRepeat>);
  const g = buildRepeatDurationResizeOp(goal, DAY, undefined, 60);
  assert.equal(g.ok, false); if (!g.ok) assert.equal(g.reason, 'goal');
  const same = buildRepeatDurationResizeOp(mkRepeat('07:00', { own_values: { duration: '1시간' } } as Partial<TuRepeat>), DAY, undefined, 60);
  assert.equal(same.ok, false); if (!same.ok) assert.equal(same.reason, 'noop');
  const late = buildRepeatDurationResizeOp(mkRepeat('23:30'), DAY, undefined, 60);
  assert.equal(late.ok, false); if (!late.ok) assert.equal(late.reason, 'bounds');
});
