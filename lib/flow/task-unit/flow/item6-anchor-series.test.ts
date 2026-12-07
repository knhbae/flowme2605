// 날짜 미정 일정 보관 (6번, 12/7): a repeat counted from an 이정표 with no date keeps its rule on the server (tu_anchor_series_v1)
// and is placed when the date is set, placed again when it changes, waits again when it is cleared, and stays with
// '기준 날이 지워졌어요' when the 이정표 is deleted; undo brings every step back and never hides another device's record.
// Synthetic rows only (no real account, no operations DB).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { takeV14 } from './take-v14';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { newBatchId, newCmdId, newDeviceId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuRows } from '../model/types';
import { seriesPickOps, seriesSchedule } from '../compute/anchor-series-rule';
import { showDeletedRepeat } from '../compute/trash';

const TODAY = '2026-12-06', CLOCK = Date.parse('2026-12-06T01:00:00Z');
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** 시안 v6 A: 시험 날 (아직 안 정했어요) with 단어 외우기 매일 7회 (7일 전부터) and 모의고사 (14일 전부터, 시험 전날까지 매주 토). */
const draft: FlowDraftV14 = {
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '시험 날' }],
  steps: [
    step('step-1', '단어 외우기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1', time: '07:30', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 7 } }),
    step('step-2', '모의고사', { when: { unit: 'day', offset: -14 }, anchorKey: 'm1', repeat: { rule: { freq: 'weekly', weekdays: [6] }, untilOffset: -1, count: null } }),
    step('step-3', '수험표 챙기기', { when: { unit: 'day', offset: -1 }, anchorKey: 'm1' }),
  ],
};
const waiting: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: draft.steps.map(s => s.id), past: {} };
const def = (extra: Partial<TuAnchorSeries> = {}) => ({ start_unit: 'day' as const, start_offset: -7, end_count: 7, until_offset: null, fixed_start: null, fixed_until: null,
  definition: { title: '단어 외우기', rule: { freq: 'daily' as const } }, ...extra });

test('seriesSchedule: counted from the date, month ends kept, a past start keeps only the rounds left', () => {
  assert.deepEqual(seriesSchedule(def(), '2026-12-24', TODAY), { start_date: '2026-12-17', ends: { kind: 'count', count: 7 } });
  // 한 달 뒤 같은 날: 1/31 + 1달 → 2/28; end one month after the date (3/31 → its own day)
  assert.deepEqual(seriesSchedule(def({ start_unit: 'monthday', start_offset: 1, end_count: null, until_offset: { months: 2, days: 0 } }), '2027-01-31', TODAY),
    { start_date: '2027-02-28', ends: { kind: 'until', date: '2027-03-31' } });
  assert.deepEqual(seriesSchedule(def({ until_offset: -1, end_count: null }), '2027-02-28', TODAY).ends, { kind: 'until', date: '2027-02-27' });
  // 12/12 - 14 = 11/28; 14 rounds to 12/11; 8 are before 12/6: 6 left from today, none piled up as 밀린 일
  assert.deepEqual(seriesSchedule(def({ start_offset: -14, end_count: 14 }), '2026-12-12', TODAY), { start_date: '2026-12-06', ends: { kind: 'count', count: 6 } });
  assert.equal(seriesSchedule(def({ start_offset: -14, end_count: 3 }), '2026-12-12', TODAY), null, 'every round over: nothing placed');
  assert.deepEqual(seriesSchedule(def({ end_count: null, until_offset: 0 }), '2026-12-08', TODAY), { start_date: '2026-12-06', ends: { kind: 'until', date: '2026-12-08' } });
  assert.equal(seriesSchedule(def(), null, TODAY), null, 'no date: it waits');
  assert.deepEqual(seriesSchedule(def({ fixed_start: '2027-01-04', start_offset: 0 }), null, TODAY), { start_date: '2027-01-04', ends: { kind: 'count', count: 7 } });
});

test('take: with the series switch a waiting repeat is a series (not a dateless task); without it nothing changes', () => {
  const old = takeV14(draft, waiting, TODAY);
  assert.ok(!old.rows.some(r => r.kind === 'series'));
  assert.equal(old.rows.filter(r => r.kind === 'task' && r.do_unit === 'none' && !r.milestone).length, 3, 'old: two dateless repeat tasks + the waiting task');
  const now = takeV14(draft, waiting, TODAY, { series: true });
  const series = now.rows.filter(r => r.kind === 'series');
  assert.deepEqual(series.map(r => r.kind === 'series' && [r.title, r.start_offset, r.end_count, r.until_offset, r.projectionRef]),
    [['단어 외우기', -7, 7, null, null], ['모의고사', -14, null, -1, null]]);
  assert.equal(now.rows.filter(r => r.kind === 'task' && !r.milestone).length, 1, 'only the plain step is a task');
  const dated = takeV14(draft, { ...waiting, anchors: { m1: '2026-12-24' } }, TODAY, { series: true });
  assert.deepEqual(dated.rows.filter(r => r.kind === 'series').map(r => r.kind === 'series' && r.projectionRef), ['s:step-1', 's:step-2'],
    'a dated one keeps its rule next to the repeat made now');
});

test('two save paths: an import (data_rows) and 이 Flow로 새 폴더 만들기 (series.put) store the same series', () => {
  const db = new TuMemoryBackend(['owner-a'], () => CLOCK);
  const s = db.flowSnapshot('owner-a'), p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;
  createImport(s, p, flow, { choice: waiting, folderName: '시험', today: TODAY }, new Date(CLOCK).toISOString(), undefined, true);
  const put = putV14Ops({ folders: [], tasks: [], repeats: [] }, { draft, choice: waiting, folderName: '시험', today: TODAY }, CLOCK, undefined, { series: true });
  const shape = (r: Omit<TuAnchorSeries, 'id'> | TuAnchorSeries) => ({ unit: r.start_unit, offset: r.start_offset, count: r.end_count, until: r.until_offset,
    definition: r.definition, projection: r.projection_id, fixed: r.fixed_start });
  const viaPut = put.ops.flatMap(op => op.kind === 'series.put' ? [shape(op.row as TuAnchorSeries)] : []);
  assert.equal(viaPut.length, 2);
  assert.deepEqual((p.rows.anchorSeries ?? []).map(shape), viaPut);
  assert.ok((p.rows.anchorSeries ?? []).every(r => (r.origin as { import_id?: string })?.import_id), 'an import names itself on its series');
  assert.equal(p.rows.tasks.filter(t => t.do_unit === 'none' && !(t.own_values as { milestone?: boolean } | null)?.milestone).length, 1);
});

function server() {
  const db = new TuMemoryBackend(['owner-6'], () => CLOCK);
  const rows = () => { const r = db.handle('owner-6', { kind: 'pull', cursor: 0, max: 2000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const apply = (ops: TuOp[]) => {
    const reply = db.handle('owner-6', { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value); return reply.value.results;
  };
  return { db, rows, apply };
}
async function device(db: TuMemoryBackend, options: { anchorSeriesWrite?: boolean } = {}) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner: 'owner-6', database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK, ...options,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => db.handle('owner-6', req), wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const move = (store: Store, id: string, date: string | null): TuOp => {
  const t = store.getTask(id)!;
  return { kind: 'task.move', id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, sort_key: t.sort_key,
    to: date ? { do_unit: 'day', do_date: date, do_time: null } : { do_unit: 'none', do_date: null, do_time: null } } as TuOp;
};
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
const days = (store: Store) => liveRepeats(store).map(r => [r.title, r.start_date, r.ends]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

test('store round trip: save undecided → set → change → undo → delete (notice) → undo → clear; another device reads it', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    assert.equal(liveSeries(a).length, 2);
    assert.equal(liveRepeats(a).length, 0, 'waiting: nothing on 오늘 or 밀린 일');
    await a.flush();
    assert.equal(rows().anchorSeries?.length, 2, 'kept on the server');

    // 정하기: 12/15 → 단어 12/8 ×7, 모의고사 매주 토 12/1~12/14 from today (12/12 only left)
    await a.commitOps([move(a, ms, '2026-12-15')]);
    assert.deepEqual(days(a), [['단어 외우기', '2026-12-08', { kind: 'count', count: 7 }], ['모의고사', '2026-12-12', { kind: 'until', date: '2026-12-14' }]]);
    assert.ok(liveSeries(a).every(s => s.projection_id && liveRepeats(a).some(r => r.id === s.projection_id)));
    const first = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.equal(first.time, '07:30');
    // 바꾸기: 12/20 → made again from the rule; the untouched one goes (not to the trash)
    await a.commitOps([move(a, ms, '2026-12-20')]);
    assert.deepEqual(days(a)[0], ['단어 외우기', '2026-12-13', { kind: 'count', count: 7 }]);
    const gone = a.getRepeats().find(r => r.id === first.id)!;
    assert.ok(gone.deleted_at && !showDeletedRepeat(gone), 'a projection the rule takes away is not in 복구함');
    await a.undo();
    assert.deepEqual(days(a)[0], ['단어 외우기', '2026-12-08', { kind: 'count', count: 7 }], 'undo puts the 12/15 days back');
    assert.equal(a.getTask(ms)!.do_date, '2026-12-15');
    await a.flush();
    const server1 = rows();
    assert.deepEqual(server1.repeats!.filter(r => !r.deleted_at).map(r => r.start_date).sort(), ['2026-12-08', '2026-12-12'], 'the server holds what the device shows');

    // 지우기: the series stay with no 이정표 ('기준 날이 지워졌어요'), on no list; undo brings the link back
    const t = a.getTask(ms)!;
    await a.commitOps([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: t.seq, deleteBatch: newCmdId() } as TuOp]);
    assert.ok(liveSeries(a).every(s => s.anchor_task_id === null && s.ext.lost_anchor === '시험 날' && s.projection_id === null));
    assert.equal(liveRepeats(a).length, 0);
    await a.undo();
    assert.ok(liveSeries(a).every(s => s.anchor_task_id === ms && s.projection_id));
    assert.equal(liveRepeats(a).length, 2);
    await a.flush();

    // 날짜 지우기: back to waiting
    await a.commitOps([move(a, ms, null)]);
    assert.equal(liveRepeats(a).length, 0);
    assert.ok(liveSeries(a).every(s => s.projection_id === null && s.anchor_task_id === ms));
    await a.flush();
    const b = await device(db);
    try {
      await b.flush();
      assert.equal(liveSeries(b).length, 2, 'another device opens the same series');
      await b.commitOps([move(b, ms, '2026-12-24')]);
      assert.deepEqual(days(b)[0], ['단어 외우기', '2026-12-17', { kind: 'count', count: 7 }]);
      await b.flush();
      await a.flush();
      assert.deepEqual(days(a)[0], ['단어 외우기', '2026-12-17', { kind: 'count', count: 7 }]);
    } finally { b.close(); }
  } finally { a.close(); }
});

test('no record is hidden: a projection with a round done is stopped, never deleted; a stale device or undo is refused whole', async () => {
  const { db, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    // 정하기 12/10: 단어 starts 12/3, already past: from today with the 4 rounds left (none piled up as 밀린 일)
    await a.commitOps([move(a, ms, '2026-12-10')]);
    await a.flush(); await b.flush();
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.equal(words.start_date, '2026-12-06');
    assert.deepEqual(words.ends, { kind: 'count', count: 4 });
    // device B finishes tomorrow's round and sends it; device A has not read it yet
    await b.commitOps([{ kind: 'occ.put', id: words.id, opId: newOpId(), at: CLOCK, base: 0, day: '2026-12-07', value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp]);
    await b.flush();
    // A moves the date with its old view (the projection looks untouched to it): the server refuses the whole command
    await a.commitOps([move(a, ms, '2026-12-20')]);
    await a.flush();
    const r1 = rows();
    assert.ok(r1.repeats!.some(r => r.id === words.id && !r.deleted_at), 'the round B finished keeps its repeat');
    assert.equal(r1.tasks.find(t => t.id === ms)!.do_date, '2026-12-10', 'nothing of the refused command landed');
    // B, which sees the record, moves the date: the touched projection stops after its record, a new one runs from the rule
    await b.commitOps([move(b, ms, '2026-12-20')]);
    const stopped = b.getRepeats().find(r => r.id === words.id)!;
    assert.equal(stopped.stopped_on, '2026-12-08', 'its rounds up to the record (12/6, 12/7 done) stay where they were');
    assert.ok(!stopped.deleted_at);
    assert.deepEqual(days(b).find(d => d[0] === '단어 외우기'), ['단어 외우기', '2026-12-13', { kind: 'count', count: 7 }]);
    await b.flush();
    assert.ok(rows().occurrences!.some(o => o.repeat_id === words.id && o.day === '2026-12-07' && o.status === 'done'));
    // undo of B's move takes back the new projection; the record stays
    await b.undo();
    await b.flush();
    assert.ok(rows().repeats!.some(r => r.id === words.id && !r.deleted_at && !r.stopped_on));
    assert.ok(rows().occurrences!.some(o => o.repeat_id === words.id && o.day === '2026-12-07' && o.status === 'done'));
  } finally { a.close(); b.close(); }
});

test('기준 날이 지워졌어요 → 날짜 정하기: a start picked by hand keeps the length and shows from that day', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!;
    await a.commitOps([{ kind: 'task.delete', id: ms.id, opId: newOpId(), at: CLOCK, base: ms.seq, deleteBatch: newCmdId() } as TuOp]);
    const mock = liveSeries(a).find(s => s.definition.title === '모의고사')!;
    const data = { series: liveSeries(a), getTask: a.getTask, getRepeat: (id: string) => a.getRepeats().find(r => r.id === id), lastRecord: () => null };
    await a.commitOps(seriesPickOps(mock, '2027-01-02', data, TODAY, CLOCK));
    const picked = liveRepeats(a).find(r => r.title === '모의고사')!;
    assert.equal(picked.start_date, '2027-01-02');
    assert.deepEqual(picked.ends, { kind: 'until', date: '2027-01-15' }, '14일 전 ~ 전날: the same 13 days from the day picked');
    await a.undo();
    assert.equal(liveRepeats(a).length, 0);
  } finally { a.close(); }
});

test('switch off: a series command is refused and an 이정표 move goes on as before', async () => {
  const { db } = server();
  const a = await device(db, { anchorSeriesWrite: false });
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await assert.rejects(a.commitOps(put.ops), /series-off/);
    const old = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY }, CLOCK);
    await a.commitOps(old.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    await a.commitOps([move(a, ms, '2026-12-15')]);
    assert.equal(liveRepeats(a).length, 0, 'the old dateless tasks stay tasks');
  } finally { a.close(); }
});
