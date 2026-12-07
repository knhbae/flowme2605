// 날짜 미정 일정 보관 (6번, 12/7; FLOW-A2-SPEC 2-1): a repeat counted from an 이정표 with no date keeps its rule on the server
// (tu_anchor_series_v1) and is placed when the date is set, placed again when it changes, waits again when it is cleared;
// deleting the 이정표 keeps the placed repeats (series to the trash) or, with no date, leaves '기준 날이 지워졌어요 · 날짜
// 정하기 ›'. Undo brings every step back and never hides another device's record. Synthetic rows only (no real account,
// no operations DB).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { takeV14 } from './take-v14';
import { folderToFlowV14 } from './folder-to-flow';
import { createImport, editImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuRows } from '../model/types';
import { anchorPickOps, seriesPlacement, seriesRecords, type SeriesRuleData } from '../compute/anchor-series-rule';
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
/** 명세 2-1 3번의 규칙: '시험 날 14일 전부터 매일 7회'. */
const def = (extra: Partial<TuAnchorSeries> = {}) => ({ start_unit: 'day' as const, start_offset: -14, end_count: 7, until_offset: null,
  definition: { title: '단어 외우기', rule: { freq: 'daily' as const } }, ...extra });

test('seriesPlacement: the spec table (2-1 3번), month ends, an end counted from the date, a rule counted from the done day', () => {
  const at = (s: ReturnType<typeof def>, date: string | null, from: string, done = 0) => seriesPlacement(s, date, from, done);
  assert.deepEqual(at(def(), '2026-12-15', '2026-12-01'), { at: { start_date: '2026-12-01', ends: { kind: 'count', count: 7 } },
    counted: { first: '2026-12-01', last: '2026-12-07' }, missed: 0 }, '12/1에 12/15로: 12/1~12/7, 7회');
  const late = at(def(), '2026-12-15', '2026-12-06');
  assert.deepEqual(late.at, { start_date: '2026-12-06', ends: { kind: 'count', count: 2 } }, '12/6에 12/15로: 12/6, 12/7 두 번');
  assert.equal(late.missed, 5, '"지난 5회는 넣지 않았어요"');
  assert.deepEqual(at(def(), '2026-12-29', '2026-12-04', 3).at, { start_date: '2026-12-15', ends: { kind: 'count', count: 4 } },
    '3회 끝낸 뒤 12/4에 12/29로: 12/15~12/18, 4회');
  const over = at(def(), '2026-12-15', '2026-12-10');
  assert.equal(over.at, null, '12/10에 12/15로: 없음');
  assert.deepEqual(over.counted, { first: '2026-12-01', last: '2026-12-07' }, "'12/1~12/7 · 날짜가 모두 지났어요'");
  assert.equal(at(def(), null, TODAY).at, null, 'no date: it waits');
  // 한 달 뒤 같은 날: 1/31 + 1달 → 2/28; end two months after the date
  assert.deepEqual(at(def({ start_unit: 'monthday', start_offset: 1, end_count: null, until_offset: { months: 2, days: 0 } }), '2027-01-31', TODAY).at,
    { start_date: '2027-02-28', ends: { kind: 'until', date: '2027-03-31' } });
  // '시험 전날까지': every round from today to that day
  const until = at(def({ start_offset: -7, end_count: null, until_offset: 0 }), '2026-12-08', TODAY);
  assert.deepEqual(until.at, { start_date: '2026-12-06', ends: { kind: 'until', date: '2026-12-08' } });
  assert.equal(until.missed, 5);
  // 규칙 5: counted from the day a round was finished, a past start begins today with its count kept
  assert.deepEqual(at(def({ definition: { title: '물 주기', rule: { freq: 'daily', interval: 3 } as never }, end_count: 5 }), '2026-12-15', TODAY).at,
    { start_date: TODAY, ends: { kind: 'count', count: 5 } });
});

test('take: with the series switch a waiting repeat is a series (not a dateless task); without it nothing changes', () => {
  const old = takeV14(draft, waiting, TODAY);
  assert.ok(!old.rows.some(r => r.kind === 'series'));
  assert.equal(old.rows.filter(r => r.kind === 'task' && r.do_unit === 'none' && !r.milestone).length, 3, 'old: two dateless repeat tasks + the waiting task');
  const now = takeV14(draft, waiting, TODAY, { series: true });
  const series = now.rows.filter(r => r.kind === 'series');
  assert.deepEqual(series.map(r => r.kind === 'series' && [r.title, r.anchorTitle, r.start_offset, r.end_count, r.until_offset, r.projectionRef]),
    [['단어 외우기', '시험 날', -7, 7, null, null], ['모의고사', '시험 날', -14, null, -1, null]]);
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
    definition: r.definition, projection: r.projection_id, name: r.anchor_title });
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
const del = (store: Store, id: string, batch = newCmdId()): TuOp => ({ kind: 'task.delete', id, opId: newOpId(), at: CLOCK, base: store.getTask(id)!.seq, deleteBatch: batch } as TuOp);
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
const days = (store: Store) => liveRepeats(store).map(r => [r.title, r.start_date, r.ends]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
const dataOf = (store: Store): SeriesRuleData => ({ series: store.getAnchorSeries?.() ?? [], getTask: store.getTask,
  getRepeat: id => store.getRepeats().find(r => r.id === id), records: id => seriesRecords(id, store.getOccurrences(), []) });
async function saved(a: Store) {
  const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
    CLOCK, undefined, { series: true });
  await a.commitOps(put.ops);
  return a.getTasks().find(t => t.title === '시험 날')!.id;
}

test('store round trip: save undecided → set → change → undo → delete with a date (repeats stay) → undo, trash → clear; another device', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    assert.equal(liveSeries(a).length, 2);
    assert.ok(liveSeries(a).every(s => s.anchor_title === '시험 날'), 'the name copy is kept');
    assert.equal(liveRepeats(a).length, 0, 'waiting: nothing on 오늘 or 밀린 일');
    await a.flush();
    assert.equal(rows().anchorSeries?.length, 2, 'kept on the server');

    // 정하기: 12/15 → 단어 12/8 ×7, 모의고사 매주 토 12/1~12/14 from today (12/12 only left)
    await a.commitOps([move(a, ms, '2026-12-15')]);
    assert.deepEqual(days(a), [['단어 외우기', '2026-12-08', { kind: 'count', count: 7 }], ['모의고사', '2026-12-12', { kind: 'until', date: '2026-12-14' }]]);
    assert.ok(liveSeries(a).every(s => s.projection_id && liveRepeats(a).some(r => r.id === s.projection_id)));
    const first = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.equal(first.time, '07:30');
    // 바꾸기: 12/20 → placed again from the rule; the untouched one goes (not to the trash)
    await a.commitOps([move(a, ms, '2026-12-20')]);
    assert.deepEqual(days(a)[0], ['단어 외우기', '2026-12-13', { kind: 'count', count: 7 }]);
    const gone = a.getRepeats().find(r => r.id === first.id)!;
    assert.ok(gone.deleted_at && !showDeletedRepeat(gone), 'a projection the rule takes away is not in 복구함');
    await a.undo();
    assert.deepEqual(days(a)[0], ['단어 외우기', '2026-12-08', { kind: 'count', count: 7 }], 'undo puts the 12/15 days back');
    assert.equal(a.getTask(ms)!.do_date, '2026-12-15');
    await a.flush();
    assert.deepEqual(rows().repeats!.filter(r => !r.deleted_at).map(r => r.start_date).sort(), ['2026-12-08', '2026-12-12'], 'the server holds what the device shows');

    // 이름 바꾸기: the copy follows
    await a.commitOps([{ kind: 'task.set', id: ms, opId: newOpId(), at: CLOCK, base: a.getTask(ms)!.seq, group: 'title', value: { title: '기말 시험' } } as TuOp]);
    assert.ok(liveSeries(a).every(s => s.anchor_title === '기말 시험'));

    // 날짜 있는 기준 날 지우기 (규칙 8): the placed repeats stay as ordinary repeats; the series go with it; undo binds them again
    const batch = newCmdId();
    await a.commitOps([del(a, ms, batch)]);
    assert.equal(liveRepeats(a).length, 2, 'the placed days stay');
    assert.equal(liveSeries(a).length, 0);
    assert.ok((a.getAnchorSeries?.() ?? []).every(s => s.delete_batch === batch), 'in the 이정표 delete batch');
    await a.undo();
    assert.ok(liveSeries(a).every(s => s.anchor_task_id === ms && liveRepeats(a).some(r => r.id === s.projection_id)));
    // the trash (task.restore) brings them back too
    await a.commitOps([del(a, ms)]);
    await a.commitOps([{ kind: 'task.restore', id: ms, opId: newOpId(), at: CLOCK } as TuOp]);
    assert.equal(liveSeries(a).length, 2);
    await a.flush();
    assert.equal(rows().anchorSeries!.filter(s => !s.deleted_at).length, 2);

    // 날짜 지우기 (규칙 7): back to waiting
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

test('규칙 6·10: done rounds stay and count; a stale device is refused whole; two devices setting a date make one set of rounds', async () => {
  const { db, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const ms = await saved(a);
    // 정하기 12/10: 단어 counted 12/3~12/9; from today 12/6: 4 rounds (none piled up as 밀린 일)
    await a.commitOps([move(a, ms, '2026-12-10')]);
    await a.flush(); await b.flush();
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.equal(words.start_date, '2026-12-06');
    assert.deepEqual(words.ends, { kind: 'count', count: 4 });
    // device B finishes tomorrow's round and sends it; device A has not read it yet
    await b.commitOps([{ kind: 'occ.put', id: words.id, opId: newOpId(), at: CLOCK, base: 0, day: '2026-12-07', value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp]);
    await b.flush();
    // A moves the date with its old view: the server refuses the whole command
    await a.commitOps([move(a, ms, '2026-12-20')]);
    await a.flush();
    const r1 = rows();
    assert.ok(r1.repeats!.some(r => r.id === words.id && !r.deleted_at), 'the round B finished keeps its repeat');
    assert.equal(r1.tasks.find(t => t.id === ms)!.do_date, '2026-12-10', 'nothing of the refused command landed');
    // B, which sees the record, moves the date: the touched repeat stops after its record, the rest (7 − 1 done) is placed
    await b.commitOps([move(b, ms, '2026-12-20')]);
    const stopped = b.getRepeats().find(r => r.id === words.id)!;
    // r3 rule 6 (Codex r2 #7): stopped from today, so no open round is left; the round done ahead (12/7) keeps its row
    assert.equal(stopped.stopped_on, '2026-12-06', 'no open round left from today');
    assert.ok(!stopped.deleted_at);
    assert.deepEqual(days(b).find(d => d[0] === '단어 외우기'), ['단어 외우기', '2026-12-13', { kind: 'count', count: 6 }]);
    assert.ok(liveSeries(b).find(s => s.definition.title === '단어 외우기')!.ext.past, 'the done round counts on later moves');
    await b.flush();
    assert.ok(rows().occurrences!.some(o => o.repeat_id === words.id && o.day === '2026-12-07' && o.status === 'done'));
    // undo of B's move takes back the new repeat; the record stays
    await b.undo();
    await b.flush();
    assert.ok(rows().repeats!.some(r => r.id === words.id && !r.deleted_at && !r.stopped_on));
    assert.ok(rows().occurrences!.some(o => o.repeat_id === words.id && o.day === '2026-12-07' && o.status === 'done'));
  } finally { a.close(); b.close(); }
  // 규칙 10: both devices set the waiting date; the later save is refused whole, so the rounds exist once
  const two = server();
  const c = await device(two.db), d = await device(two.db);
  try {
    const ms = await saved(c);
    await c.flush(); await d.flush();
    await c.commitOps([move(c, ms, '2026-12-15')]);
    await d.commitOps([move(d, ms, '2026-12-20')]);
    await c.flush(); await d.flush(); await c.flush();
    const r = two.rows();
    assert.equal(r.tasks.find(t => t.id === ms)!.do_date, '2026-12-15');
    assert.equal(r.repeats!.filter(x => !x.deleted_at).length, 2, 'one repeat per series');
    assert.deepEqual(days(d), days(c), 'the refused device reads the saved days');
    assert.equal(d.getSyncNotice()?.kind, 'series-refused', "\"다른 기기에서 '시험 날'을 12/15로 정했어요.\"");
    assert.equal(d.getTask(ms)!.do_date, '2026-12-15');
  } finally { c.close(); d.close(); }
});

test('기준 날이 지워졌어요 → 날짜 정하기: the 이정표 comes back on that day (trash or made again) and every series is placed', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([del(a, ms)]);
    assert.equal(liveSeries(a).length, 2, 'with no date the series stay');
    assert.ok(liveSeries(a).every(s => s.anchor_task_id === ms) && a.getTask(ms)!.deleted_at);
    assert.equal(liveRepeats(a).length, 0, 'on no list');
    await a.commitOps(anchorPickOps(ms, '2026-12-24', dataOf(a), TODAY, CLOCK));
    assert.equal(a.getTask(ms)!.deleted_at, null);
    assert.equal(a.getTask(ms)!.do_date, '2026-12-24');
    assert.deepEqual(days(a), [['단어 외우기', '2026-12-17', { kind: 'count', count: 7 }], ['모의고사', '2026-12-12', { kind: 'until', date: '2026-12-23' }]]);
    await a.undo();
    assert.ok(a.getTask(ms)!.deleted_at);
    assert.equal(liveRepeats(a).length, 0);
    // gone from the trash: made again under the kept name, every series bound to it
    const gone = { ...dataOf(a), getTask: () => undefined };
    await a.commitOps(anchorPickOps(ms, '2026-12-24', gone, TODAY, CLOCK));
    const made = a.getTasks().find(t => !t.deleted_at && t.title === '시험 날')!;
    assert.ok(made && made.id !== ms && made.do_date === '2026-12-24');
    assert.ok(liveSeries(a).every(s => s.anchor_task_id === made.id && s.projection_id));
    assert.equal(liveRepeats(a).length, 2);
  } finally { a.close(); }
});

test('folder trash and 이후 바꾸기: the series go and come back with the folder; a content edit keeps it, a moved start ends it', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!;
    await a.deleteFolder(folder, true);
    assert.equal(liveSeries(a).length, 0, 'the waiting series go with the folder');
    await a.restoreFolder(folder);
    assert.equal(liveSeries(a).length, 2, 'and come back with it');
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const p = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    const { id: _i, seq: _q, created_at: _c, updated_at: _u, deleted_at: _d, ext: _x, delete_batch: _b, origin: _o, groups: _g, stopped_on: _s, prev_repeat_id: _p, ...row } = p;
    const newId = newRepeatId();
    await a.commitOps([{ kind: 'repeat.split', id: p.id, opId: newOpId(), at: CLOCK, base: p.seq, day: '2026-12-09', newId,
      row: { ...row, title: '단어 100개 외우기', start_date: '2026-12-09', ends: { kind: 'count', count: 6 } } } as TuOp]);
    const s = liveSeries(a).find(x => x.definition.title === '단어 100개 외우기')!;
    assert.equal(s.projection_id, newId, '이후 바꾸기 keeps the series on the new repeat with its content');
    const q = a.getRepeats().find(r => r.id === newId)!;
    await a.commitOps([{ kind: 'repeat.split', id: q.id, opId: newOpId(), at: CLOCK, base: q.seq, day: '2026-12-10', newId: newRepeatId(),
      row: { ...row, title: '단어 100개 외우기', start_date: '2026-12-11', ends: { kind: 'count', count: 4 } } } as TuOp]);
    assert.ok(!liveSeries(a).some(x => x.id === s.id), 'a start moved by hand ends the link (규칙 9)');
    assert.equal(liveSeries(a).length, 1);
  } finally { a.close(); }
});

test('가져오기 되돌리기 · 다시 살리기 take the series and the days placed from them; an old screen moving the 이정표 is refused', async () => {
  const { db, rows, apply } = server();
  const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;
  const planOf = (d: TuMemoryBackend): Plan => { const s = d.flowSnapshot('owner-6'); return { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null }; };
  const plan = () => planOf(db);
  const take = (d: TuMemoryBackend) => {
    const p = planOf(d);
    createImport(d.flowSnapshot('owner-6'), p, flow, { choice: waiting, folderName: '시험', today: TODAY }, new Date(CLOCK).toISOString(), undefined, true);
    d.commitFlow('owner-6', p, 'req-import', '0'.repeat(64), 'import.create');
  };
  /** 되돌리기 or 다시 살리기 of the only import, series writes open. */
  const edit = (d: TuMemoryBackend, kind: 'import.undo' | 'import.restore', req: string) => {
    const p = planOf(d), s = d.flowSnapshot('owner-6');
    editImport(s, p, s.imports[0], { kind, importId: s.imports[0].id } as never, new Date(CLOCK).toISOString(), undefined, true);
    d.commitFlow('owner-6', p, req, req.length.toString(16).padStart(64, '0'), kind);
  };
  take(db);
  const a = await device(db);
  try {
    await a.flush();
    assert.equal(liveSeries(a).length, 2);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    // an old screen (no series known) moving the 이정표: refused whole (규칙 10)
    const t = rows().tasks.find(x => x.id === ms)!;
    const old = apply([{ kind: 'task.move', id: ms, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, sort_key: t.sort_key,
      to: { do_unit: 'day', do_date: '2026-12-15', do_time: null } } as TuOp]);
    assert.equal(old[0].result, 'rejected');
    await a.commitOps([move(a, ms, '2026-12-15')]);
    await a.flush();
    assert.equal(liveRepeats(a).length, 2);
    // Series writes closed (Codex r1 FIX 5): 되돌리기 is refused and nothing of it changes.
    const shut = plan(), s0 = db.flowSnapshot('owner-6');
    assert.throws(() => editImport(s0, shut, s0.imports[0], { kind: 'import.undo', importId: s0.imports[0].id } as never, new Date(CLOCK).toISOString()), /series-off/);
    // The 이정표 was dated after the import (Codex r1 FIX 1): it stays, with its series and the days placed from them.
    edit(db, 'import.undo', 'req-undo');
    await a.flush();
    assert.equal(a.getTask(ms)!.deleted_at, null, 'the 이정표 I dated stays');
    assert.equal(liveSeries(a).length, 2, 'its series stay');
    assert.equal(liveRepeats(a).length, 2, 'and the days placed from them');
  } finally { a.close(); }
  // An import nobody touched: 되돌리기 takes the series with the 이정표, 다시 살리기 brings them back, a date then places them.
  const two = server();
  take(two.db);
  const b = await device(two.db);
  try {
    await b.flush();
    const ms = b.getTasks().find(t => t.title === '시험 날')!.id;
    edit(two.db, 'import.undo', 'req-undo-2');
    await b.flush();
    assert.equal(liveSeries(b).length, 0, 'the series go with the import');
    assert.ok(b.getTask(ms)?.deleted_at ?? true, 'and the 이정표');
    edit(two.db, 'import.restore', 'req-restore-2');
    await b.flush();
    assert.equal(liveSeries(b).length, 2, '다시 살리기 brings them back');
    await b.commitOps([move(b, ms, '2026-12-15')]);
    assert.equal(liveRepeats(b).length, 2, 'and a date places them');
  } finally { b.close(); }
});

test('switch off: a series command is refused; a take that would wait is refused (r3 rule 5), a dated one goes in as plain repeats', async () => {
  const { db } = server();
  const a = await device(db, { anchorSeriesWrite: false });
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
      CLOCK, undefined, { series: true });
    await assert.rejects(a.commitOps(put.ops), /series-off/);
    assert.throws(() => putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY }, CLOCK),
      (e: unknown) => (e as { reason?: string }).reason === 'series-off', 'never a dateless task in its place');
    const old = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() },
      { draft, choice: { ...waiting, anchors: { m1: '2026-12-15' } }, folderName: '시험', today: TODAY }, CLOCK);
    await a.commitOps(old.ops);
    assert.equal(liveRepeats(a).length, 2, 'placed as ordinary repeats');
    assert.equal(liveSeries(a).length, 0);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    await a.commitOps([move(a, ms, '2026-12-20')]);
    assert.equal(a.getTask(ms)!.do_date, '2026-12-20', 'an 이정표 move goes on as before');
  } finally { a.close(); }
});

test('다시 보내기: the series go as their rule (gap, count, end), waiting or placed; no day of mine is in the link; taken again they are the same rule', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getFolders().find(f => f.title === '시험')!;
    const send = () => folderToFlowV14({ folder, tasks: a.getTasks(), repeats: a.getRepeats(), series: a.getAnchorSeries?.() ?? [] });
    const shape = (steps: readonly FlowStepV14[]) => steps.map(s => [s.title, s.when, s.anchorKey ?? null, s.repeat, s.time])
      .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    const want = shape(draft.steps);
    const waitingSend = send();
    assert.equal(waitingSend.shape, 'milestones');
    assert.deepEqual(shape(waitingSend.draft.steps), want, 'undecided: the rule goes as it was taken');
    assert.deepEqual(waitingSend.rows.filter(r => r.repeat).map(r => r.kind), ['linked', 'linked']);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    assert.equal(liveRepeats(a).length, 2, 'placed: 12/8 ×7 and 매주 토');
    const placedSend = send();
    assert.deepEqual(shape(placedSend.draft.steps), want, 'placed: still the rule, not the days placed');
    const text = JSON.stringify(placedSend.draft) + placedSend.planText;
    for (const day of ['2026-12-15', '12-15', '12/15', '2026-12-08', '12/8', '2026-12-12']) assert.ok(!text.includes(day), 'no day of mine: ' + day);
    // 2-1 확인 4: another account takes it with 1/20: 단어 외우기 1/13 ×7 (−7), 모의고사 매주 토 from 1/6 (−14; rounds 1/9, 1/16) to 1/19
    const all = (d: FlowDraftV14): TakeChoiceV14 => ({ anchor: null, anchors: { m1: '2027-01-20' }, selected: d.steps.map(s => s.id), past: {} });
    const other = takeV14(placedSend.draft, all(placedSend.draft), TODAY, { series: true });
    assert.deepEqual(other.rows.flatMap(r => r.kind === 'repeat' ? [[r.title, r.start_date, r.ends]] : []).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      [['단어 외우기', '2027-01-13', { kind: 'count', count: 7 }], ['모의고사', '2027-01-06', { kind: 'until', date: '2027-01-19' }]]);
    // and undecided: the same series rows as the first take
    const series = (d: FlowDraftV14) => takeV14(d, { ...waiting, selected: d.steps.map(s => s.id) }, TODAY, { series: true }).rows
      .flatMap(r => r.kind === 'series' ? [[r.title, r.start_unit, r.start_offset, r.end_count, r.until_offset, r.rule, r.time]] : []).sort();
    assert.deepEqual(series(placedSend.draft), series(draft));
  } finally { a.close(); }
});
