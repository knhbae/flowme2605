import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../model/conflict';
import { newTaskId } from '../model/ids';
import type { TuOccurrence, TuRepeat, TuRepeatRule, TuTask } from '../model/types';
import { buildCalendar } from './calendar';
import type { TuExportSource } from './types';

const today = '2026-12-10';
const updated = today + 'T09:00:00Z';
const base = decide(
  null,
  { id: newTaskId(), kind: 'task.put', opId: 'put', at: 0, row: { title: '합성', do_unit: 'day', do_date: today, sort_key: 'a' } },
  'test',
  1,
  null,
).row!;

const task = (id: string, patch: Partial<TuTask> = {}): TuTask => ({ ...base, id, title: id, updated_at: updated, ...patch });
const repeat = (id: string, rule: TuRepeatRule, patch: Partial<TuRepeat> = {}): TuRepeat => ({
  id, title: id, rule, start_date: '2026-12-08', ends: { kind: 'count', count: 5 }, seq: 1,
  created_at: updated, updated_at: updated, deleted_at: null, delete_batch: null, prev_repeat_id: null,
  stopped_on: null, folder_id: null, ext: {}, groups: {}, origin: null, memo: null, time: null,
  notify_off: false, checklist: [], ...patch,
});
const occ = (id: string, day: string, patch: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: id, day, status: 'open', percent: 0, time: null, title_snapshot: id, deleted_at: null,
  created_at: updated, updated_at: updated, seq: 4, at_ms: 0, device_id: 'local', done_on: null,
  done_item_ids: [], detached_task_id: null, memo: null, ext: {}, ...patch,
});

const source = (tasks: TuTask[] = [], repeats: TuRepeat[] = [], occurrences: TuOccurrence[] = []): TuExportSource => ({
  rows: { tasks, folders: [], dayRecords: [], repeats, occurrences },
  today,
  scope: { kind: 'all' },
});
const unfolded = (text: string) => text.replaceAll('\r\n ', '');
const entries = (text: string) => unfolded(text).split('BEGIN:VEVENT\r\n').slice(1).map(s => s.split('END:VEVENT\r\n')[0]);
const prop = (event: string, key: string) => event.split('\r\n').find(line => line.startsWith(key + ':'))?.slice(key.length + 1);
const byUid = (text: string) => new Map(entries(text).map(e => [prop(e, 'UID'), e]));

test('.ics export carries DURATION for timed tasks with duration or time goal, and omits it for all-day or unparseable tasks', () => {
  const res = buildCalendar(source([
    task('t-hm', { do_time: '09:00', own_values: { duration: '1시간 30분' } }),
    task('t-min', { do_time: '11:00', own_values: { duration: '45분' } }),
    task('t-goal', { do_time: '14:00', own_values: { goal: { target: 1, unit: '시간' } } }),
    task('t-vague', { do_time: '16:00', own_values: { duration: '한참' } }),
    task('t-allday', { do_time: null, own_values: { duration: '1시간' } }),
  ]));
  const events = byUid(res.text);

  assert.equal(prop(events.get('flowme-task-t-hm@flowme')!, 'DURATION'), 'PT1H30M');
  assert.equal(prop(events.get('flowme-task-t-min@flowme')!, 'DURATION'), 'PT45M');
  assert.equal(prop(events.get('flowme-task-t-goal@flowme')!, 'DURATION'), 'PT1H');
  assert.equal(prop(events.get('flowme-task-t-vague@flowme')!, 'DURATION'), undefined);
  // RFC 5545: all-day event already uses DTEND;VALUE=DATE and must not also emit DURATION.
  assert.equal(prop(events.get('flowme-task-t-allday@flowme')!, 'DTEND;VALUE=DATE'), '20261211');
  assert.equal(prop(events.get('flowme-task-t-allday@flowme')!, 'DURATION'), undefined);
});

test('.ics export carries DURATION for timed repeats, time goals, and occurrence duration overrides', () => {
  const r1 = repeat('r-dur', { freq: 'daily' }, { time: '08:00', own_values: { duration: '30분' } });
  const r2 = repeat('r-goal', { freq: 'daily' }, { time: '20:00', goal: { target: 40, unit: '분' } });
  const override = occ('r-dur', '2026-12-09', { time: '08:00', ext: { own_values: { duration: '1시간' } } });

  const out = buildCalendar(source([], [r1, r2], [override]));
  const list = entries(out.text);
  const r1Master = list.find(e => prop(e, 'UID') === 'flowme-repeat-r-dur@flowme' && !prop(e, 'RECURRENCE-ID;TZID=Asia/Seoul'))!;
  const r1Exc = list.find(e => prop(e, 'UID') === 'flowme-repeat-r-dur@flowme' && prop(e, 'RECURRENCE-ID;TZID=Asia/Seoul') === '20261209T080000')!;
  const r2Master = list.find(e => prop(e, 'UID') === 'flowme-repeat-r-goal@flowme')!;

  assert.equal(prop(r1Master, 'DURATION'), 'PT30M');
  assert.ok(r1Exc, 'occurrence with overridden duration emits a recurrence exception');
  assert.equal(prop(r1Exc, 'DURATION'), 'PT1H');
  assert.equal(prop(r2Master, 'DURATION'), 'PT40M');
});

test('.ics never emits exponential durations or combines DTEND and DURATION across timed and all-day overrides', () => {
  const huge = '9'.repeat(30) + '분';
  const timed = repeat('clock', { freq: 'daily' }, { time: '08:00', own_values: { duration: '25시간' } });
  const allDay = repeat('day', { freq: 'daily' }, { own_values: { duration: '30분' } });
  const list = entries(buildCalendar(source([
    task('large', { do_time: '10:00', own_values: { duration: huge } }),
    task('last', { do_date: '9999-12-31' }),
  ], [timed, allDay], [
    occ('clock', '2026-12-09', { time: null }),
    occ('day', '2026-12-09', { time: '11:00' }),
  ])).text);
  assert.equal(list.length, 6);
  for (const event of list) {
    const duration = prop(event, 'DURATION');
    if (duration) {
      assert.match(duration, /^P(?:\d+D|T(?:\d+H(?:\d+M)?|\d+M))$/);
      assert.doesNotMatch(event, /^DTEND[;:]/m);
    }
  }
  assert.equal(prop(list.find(e => e.includes('task-large@'))!, 'DURATION'), undefined);
  assert.equal(prop(list.find(e => e.includes('task-last@'))!, 'DURATION'), 'P1D');
  assert.equal(prop(list.find(e => e.includes('repeat-clock@') && e.includes('RRULE:'))!, 'DURATION'), 'PT25H');
  assert.equal(prop(list.find(e => e.includes('RECURRENCE-ID;TZID='))!, 'DTEND;VALUE=DATE'), '20261210');
  assert.equal(prop(list.find(e => e.includes('RECURRENCE-ID;VALUE=DATE'))!, 'DURATION'), 'PT30M');
});
