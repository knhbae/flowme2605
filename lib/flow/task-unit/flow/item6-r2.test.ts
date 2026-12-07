// 날짜 미정 일정 보관 r2 (Codex item6 r1 FIX, 12/7): one check per finding fixed in r2 (FIX 8 · 9 · 10 are the SQL file
// checks in server/anchor-series-sql.test.ts). Synthetic rows only (no real account, no operations DB).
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
import { emptySnapshot, memoryDatabase, rowKey, type Snapshot } from '../store/idb';
import { seriesRecords } from '../store/series-rule';
import { seriesSplit } from '../store/series-refusal';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from '../model/ids';
import type { TuOp, TuOpResult } from '../model/ops';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuOccurrence } from '../model/stage3';
import type { TuRows, TuTask } from '../model/types';
import { readBase } from '../model/task-base';
import { anchorPickOps, seriesDone, type SeriesRuleData } from '../compute/anchor-series-rule';

const TODAY = '2026-12-06', CLOCK = Date.parse('2026-12-06T01:00:00Z'), STAMP = new Date(CLOCK).toISOString();
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** 시안 v6 A (as item6-anchor-series.test.ts): 시험 날 with 단어 외우기 ×7 from −7, 모의고사 매주 토 −14 ~ −1, 수험표 챙기기 −1. */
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
const dated = (day: string): TakeChoiceV14 => ({ ...waiting, anchors: { m1: day } });
const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;

function server() {
  const db = new TuMemoryBackend(['owner-6'], () => CLOCK);
  const rows = () => { const r = db.handle('owner-6', { kind: 'pull', cursor: 0, max: 2000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const apply = (ops: TuOp[]) => {
    const reply = db.handle('owner-6', { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value); return reply.value.results;
  };
  const plan = (): Plan => { const s = db.flowSnapshot('owner-6'); return { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null }; };
  let req = 0;
  const commit = (p: Plan, kind: string) => db.commitFlow('owner-6', p, 'req-' + (++req), (++req).toString(16).padStart(64, '0'), kind);
  return { db, rows, apply, plan, commit };
}
async function device(db: TuMemoryBackend) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner: 'owner-6', database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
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
const del = (store: Store, id: string): TuOp => ({ kind: 'task.delete', id, opId: newOpId(), at: CLOCK, base: store.getTask(id)!.seq, deleteBatch: newCmdId() } as TuOp);
const occDone = (repeatId: string, day: string): TuOp =>
  ({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: CLOCK, base: 0, day, value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp);
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
const dataOf = (store: Store): SeriesRuleData => ({ series: store.getAnchorSeries?.() ?? [], getTask: store.getTask, tasks: () => store.getTasks(),
  getRepeat: id => store.getRepeats().find(r => r.id === id), records: id => seriesRecords(id, store.getOccurrences(), []) });
async function saved(a: Store) {
  const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
    CLOCK, undefined, { series: true });
  await a.commitOps(put.ops);
  return a.getTasks().find(t => t.title === '시험 날')!.id;
}
const sendOf = (a: Store) => folderToFlowV14({ folder: a.getFolders().find(f => f.title === '시험')!, tasks: a.getTasks(), repeats: a.getRepeats(), series: a.getAnchorSeries?.() ?? [] });

test('FIX 1 (apply): undoing a date placed here never takes a repeat another device wrote a round on; the undo goes whole', async () => {
  const { db, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-10')]);
    await a.flush(); await b.flush();
    const words = liveRepeats(b).find(r => r.title === '단어 외우기')!;
    await b.commitOps([occDone(words.id, '2026-12-07')]);
    await b.flush();
    await a.undo();
    await a.flush(); await a.flush();
    const r = rows();
    assert.ok(r.repeats!.some(x => x.id === words.id && !x.deleted_at), "B's round keeps its repeat");
    assert.ok(r.occurrences!.some(o => o.repeat_id === words.id && o.day === '2026-12-07' && o.status === 'done'));
    assert.equal(r.tasks.find(t => t.id === ms)!.do_date, '2026-12-10', 'no part of the undo landed');
    assert.equal(a.getSyncNotice()?.kind, 'kept-other', '"다른 기기에서 나중에 고친 값을 남겼습니다."');
    assert.equal(a.getTask(ms)!.do_date, '2026-12-10', 'the device reads the kept date');
  } finally { a.close(); b.close(); }
});

test('FIX 1 (flow publish): 가져오기 되돌리기 keeps a placed repeat with a round, record note or time block on it', () => {
  const { db, apply, plan, commit } = server();
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: dated('2026-12-15'), folderName: '시험', today: TODAY }, STAMP, undefined, true);
  commit(p, 'import.create');
  const s0 = db.flowSnapshot('owner-6');
  const words = s0.repeats.find(r => r.title === '단어 외우기')!, mock = s0.repeats.find(r => r.title === '모의고사')!;
  assert.equal(apply([occDone(words.id, '2026-12-08')])[0].result, 'applied');
  const s = db.flowSnapshot('owner-6');
  // a record note or time block (another device's too) reaches the plan as recordHolders (tu_flow_read_v2)
  const held = { ...s, recordHolders: [...(s.recordHolders ?? []), mock.id] };
  const undo = plan();
  editImport(held, undo, held.imports[0], { kind: 'import.undo', importId: held.imports[0].id } as never, STAMP, undefined, true);
  const gone = new Set(undo.rows.repeats.filter(r => r.deleted_at).map(r => r.id));
  assert.ok(!gone.has(words.id), 'a round done on it');
  assert.ok(!gone.has(mock.id), 'a record note or time block on it');
  assert.ok(undo.rows.tasks.some(t => t.title === '수험표 챙기기' && t.deleted_at), 'the untouched step still goes');
});

test('FIX 2: a refused series save sends the rest of its command again, with its undo; only an exists refusal splits', async () => {
  const { db, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const ms = await saved(a);
    const other = newTaskId();
    await a.commitOps([{ kind: 'task.put', id: other, opId: newOpId(), at: CLOCK, row: { title: '장보기', do_unit: 'day', do_date: '2026-12-08', do_time: null, sort_key: 'a1' } } as TuOp]);
    await a.flush(); await b.flush();
    await b.commitOps([move(b, ms, '2026-12-15')]);
    await b.flush();
    // A, with its old view, moves the 이정표 and 장보기 in one command
    await a.commitOps([move(a, ms, '2026-12-20'), move(a, other, '2026-12-09')]);
    await a.flush(); await a.flush();
    const r = rows();
    assert.equal(r.tasks.find(t => t.id === ms)!.do_date, '2026-12-15', "B's date stays");
    assert.equal(r.tasks.find(t => t.id === other)!.do_date, '2026-12-09', 'the unrelated move landed');
    assert.equal(a.getSyncNotice()?.kind, 'series-refused');
    assert.equal(a.getHasUnsent(), false, 'nothing waits');
    await a.undo();
    await a.flush();
    assert.equal(rows().tasks.find(t => t.id === other)!.do_date, '2026-12-08', 'its undo was kept');
    assert.equal(rows().tasks.find(t => t.id === ms)!.do_date, '2026-12-15');
  } finally { a.close(); b.close(); }
});

/** A local snapshot holding one series on task-a (and task-c counting from task-a, task-b unrelated). */
function snapshotWithSeries(): Snapshot {
  const s = emptySnapshot();
  const task = (id: string, own: unknown = null) => ({ id, seq: 1, do_unit: 'day', do_date: '2026-12-10', own_values: own, deleted_at: null } as unknown as TuTask);
  s.rows.set(rowKey('task', 'task-a'), { kind: 'task', id: 'task-a', local: false, value: task('task-a') } as never);
  s.rows.set(rowKey('task', 'task-b'), { kind: 'task', id: 'task-b', local: false, value: task('task-b') } as never);
  s.rows.set(rowKey('task', 'task-c'), { kind: 'task', id: 'task-c', local: false, value: task('task-c', { base: { id: 'task-a', gap: { months: 0, days: -1 } } }) } as never);
  const series = { id: 'series-1', anchor_task_id: 'task-a', projection_id: null, deleted_at: null, ext: {} } as unknown as TuAnchorSeries;
  s.rows.set(rowKey('anchorSeries' as never, 'series-1'), { kind: 'anchorSeries', id: 'series-1', local: false, value: series } as never);
  return s;
}
const mv = (id: string): TuOp => ({ kind: 'task.move', id, opId: 'op-' + id, at: CLOCK, base: 1, today: TODAY, sort_key: 'a', to: { do_unit: 'day', do_date: '2026-12-20', do_time: null } } as TuOp);
const refused = (reason: string): TuOpResult => ({ opId: 'op-task-a', result: 'rejected', reason } as TuOpResult);

test('FIX 2: seriesSplit reads the reason; anything but exists (a limit, a bad op) is not a series refusal', () => {
  const s = snapshotWithSeries();
  assert.equal(seriesSplit(s, { ops: [mv('task-a'), mv('task-b')] }, refused('limit')), null);
  assert.equal(seriesSplit(s, { ops: [mv('task-a'), mv('task-b')] }, { opId: 'op-task-a', result: 'applied' } as TuOpResult), null);
  assert.equal(seriesSplit(emptySnapshot(), { ops: [mv('task-a')] }, refused('exists')), null, 'an account with no series');
});

test('FIX 19: an older build moving an 이정표 (no series op) is refused stale; its other moves go again', () => {
  const split = seriesSplit(snapshotWithSeries(), { ops: [mv('task-a'), mv('task-c'), mv('task-b')] }, refused('exists'))!;
  assert.equal(split.stale, true);
  assert.equal(split.undo, false);
  assert.deepEqual(split.gone.map(op => op.id), ['task-a', 'task-c'], 'the 이정표 and the task counting from it');
  assert.deepEqual(split.rest.map(op => op.id), ['task-b']);
  const undo = seriesSplit(snapshotWithSeries(), { ops: [mv('task-a'), { ...mv('task-b'), undoOf: 'op-x' } as TuOp] }, refused('exists'))!;
  assert.equal(undo.undo, true);
  assert.equal(undo.rest.length, 0, 'part of an undo is no undo: it goes whole');
});

test('FIX 3: 할 일은 폴더 없이 남기기 takes the series out of the folder with its tasks; a date then places them; restore puts them back', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!;
    await a.deleteFolder(folder, false);
    assert.equal(liveSeries(a).length, 2, 'the series stay');
    assert.ok(liveSeries(a).every(s => s.folder_id === null && (s.ext.detachedFolder as { id?: string })?.id === folder));
    await a.flush();
    assert.ok(rows().anchorSeries!.every(s => s.folder_id === null), 'the trash emptied later cannot take them');
    await a.commitOps([move(a, ms, '2026-12-15')]);
    await a.flush();
    assert.equal(liveRepeats(a).length, 2);
    assert.equal(a.getSyncNotice()?.kind === 'series-refused', false);
    await a.restoreFolder(folder);
    assert.ok(liveSeries(a).every(s => s.folder_id === folder && !s.ext.detachedFolder), 'back with the folder');
  } finally { a.close(); }
});

test('FIX 5: series writes closed, a 날짜 없이 take with repeats is refused; a dated take goes in as before', () => {
  const { db, plan } = server();
  assert.throws(() => createImport(db.flowSnapshot('owner-6'), plan(), flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP), /series-off/);
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: dated('2026-12-15'), folderName: '시험', today: TODAY }, STAMP);
  assert.equal(p.rows.anchorSeries?.length ?? 0, 0, 'no rule rows while closed');
  assert.deepEqual(p.rows.repeats.map(r => r.title).sort(), ['단어 외우기', '모의고사']);
});

test('FIX 6: a date whose every round is past changes no rule row, and its undo is still accepted', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-05')]);
    assert.equal(liveRepeats(a).length, 0, 'every round is past');
    await a.flush();
    await a.undo();
    await a.flush();
    const t = rows().tasks.find(x => x.id === ms)!;
    assert.deepEqual([t.do_unit, t.do_date], ['none', null], 'the undo landed');
    assert.notEqual(a.getSyncNotice()?.kind, 'series-refused');
  } finally { a.close(); }
});

test('FIX 7: a memo or time block alone keeps its record but not its rounds; a round taken out as a task is not done', () => {
  const occ = (day: string, status: TuOccurrence['status']) => ({ repeat_id: 'r1', day, status, deleted_at: null } as TuOccurrence);
  const notes = [{ target_type: 'repeat', target_id: 'r1', day: '2026-12-12', deleted_at: null }];
  assert.deepEqual(seriesRecords('r1', [occ('2026-12-07', 'done'), occ('2026-12-08', 'detached')], notes), { last: '2026-12-12', bound: '2026-12-08', done: 1 });
  assert.deepEqual(seriesRecords('r1', [], notes), { last: '2026-12-12', bound: null, done: 0 });
  const records = (id: string) => seriesRecords(id, [occ('2026-12-07', 'done'), occ('2026-12-08', 'detached'), { ...occ('2026-12-01', 'skipped'), repeat_id: 'r0' }], []);
  assert.equal(seriesDone({ projection_id: 'r1', ext: { past: ['r0'] } }, { records }), 2, 'done + skipped, not the one taken out');
});

test('FIX 11: a dated rule with no day in its first span keeps its rule row (no repeat, nothing lost)', () => {
  const d: FlowDraftV14 = { ...draft, steps: [step('s-sat', '토요일 모의고사', { when: { unit: 'day', offset: -3 }, anchorKey: 'm1',
    repeat: { rule: { freq: 'weekly', weekdays: [6] }, untilOffset: -1, count: null } })] };
  // 12/16 (수): 12/13 ~ 12/15 holds no Saturday
  const take = takeV14(d, { anchor: null, anchors: { m1: '2026-12-16' }, selected: ['s-sat'], past: {} }, TODAY, { series: true });
  const series = take.rows.filter(r => r.kind === 'series');
  assert.equal(series.length, 1);
  assert.equal(series[0].kind === 'series' && series[0].projectionRef, null);
  assert.equal(take.rows.filter(r => r.kind === 'repeat').length, 0);
});

test('FIX 12: a repeat stopped with 그만하기 does not go out again, nor its series', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    await a.commitOps([{ kind: 'repeat.stop', id: words.id, opId: newOpId(), at: CLOCK, base: words.seq, day: '2026-12-10' } as TuOp]);
    const titles = sendOf(a).draft.steps.map(s => s.title);
    assert.ok(!titles.includes('단어 외우기'), titles.join(','));
    assert.ok(titles.includes('모의고사'));
  } finally { a.close(); }
});

test('FIX 13: 이후 바꾸기 with a new count writes that end into the rule, so the next date keeps it', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const p = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.deepEqual([p.start_date, p.ends], ['2026-12-08', { kind: 'count', count: 7 }]);
    const { id: _i, seq: _q, created_at: _c, updated_at: _u, deleted_at: _d, ext: _x, delete_batch: _b, origin: _o, groups: _g, stopped_on: _s, prev_repeat_id: _p, ...row } = p;
    // from 12/9 (one round before it): 3 more instead of 6
    await a.commitOps([{ kind: 'repeat.split', id: p.id, opId: newOpId(), at: CLOCK, base: p.seq, day: '2026-12-09', newId: newRepeatId(),
      row: { ...row, start_date: '2026-12-09', ends: { kind: 'count', count: 3 } } } as TuOp]);
    const s = liveSeries(a).find(x => x.definition.title === '단어 외우기')!;
    assert.equal(s.end_count, 4, '1 before + 3');
    await a.commitOps([move(a, ms, '2026-12-25')]);
    assert.deepEqual(liveRepeats(a).find(r => r.title === '단어 외우기')!.ends, { kind: 'count', count: 4 });
  } finally { a.close(); }
});

test('FIX 15: a task counting from a waiting 이정표 keeps its link; 날짜 정하기 dates it, also when the 이정표 is made again', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const ticket = () => a.getTasks().find(t => t.title === '수험표 챙기기' && !t.deleted_at)!;
    assert.equal(readBase(ticket().own_values)?.id, ms, 'linked while it waits');
    await a.commitOps([del(a, ms)]);
    assert.equal(readBase(ticket().own_values)?.id, ms, 'the link stays while the 이정표 is in the trash');
    assert.ok(sendOf(a).issues.some(i => i.why === 'series-left'), "'기준 날이 지워졌거나 …' on 보내기");
    await a.commitOps(anchorPickOps(ms, '2026-12-24', dataOf(a), TODAY, CLOCK));
    assert.equal(ticket().do_date, '2026-12-23', '날짜 정하기 dates it (−1)');
    await a.undo();
    // gone from the trash: made again, the task now counts from the new one
    const gone = { ...dataOf(a), getTask: (id: string) => (id === ms ? undefined : a.getTask(id)) };
    await a.commitOps(anchorPickOps(ms, '2026-12-24', gone, TODAY, CLOCK));
    const made = a.getTasks().find(t => !t.deleted_at && t.title === '시험 날' && t.id !== ms)!;
    assert.equal(readBase(ticket().own_values)?.id, made.id);
    assert.equal(ticket().do_date, '2026-12-23');
  } finally { a.close(); }
});

test('FIX 16: a 묶음 stays with a repeat that waits (take, 다시 보내기)', async () => {
  const d: FlowDraftV14 = { ...draft, sections: [{ key: 'sec-1', label: '아침', anchorKey: null }],
    steps: draft.steps.map(s => (s.id === 'step-1' ? { ...s, sectionKey: 'sec-1' } : s)) };
  const take = takeV14(d, waiting, TODAY, { series: true });
  const words = take.rows.find(r => r.kind === 'series' && r.title === '단어 외우기');
  assert.equal(words?.kind === 'series' && words.section, '아침');
  const { db } = server();
  const a = await device(db);
  try {
    const put = putV14Ops({ folders: [], tasks: [], repeats: [] }, { draft: d, choice: waiting, folderName: '시험', today: TODAY }, CLOCK, undefined, { series: true });
    await a.commitOps(put.ops);
    assert.equal(liveSeries(a).find(x => x.definition.title === '단어 외우기')!.ext.section, '아침');
    const sent = sendOf(a).draft;
    const key = sent.steps.find(s => s.title === '단어 외우기')!.sectionKey;
    assert.equal(sent.sections?.find(sec => sec.key === key)?.label, '아침', '다시 보내기 keeps its 묶음');
  } finally { a.close(); }
});

test('FIX 17: 5,000 rule rows — an import that would pass them is refused', () => {
  const { db, plan } = server();
  const s = db.flowSnapshot('owner-6');
  const full = { ...s, repeats: Array.from({ length: 4999 }, (_, i) => ({ ...s.repeats[0], id: 'repeat-fill-' + i, deleted_at: null, folder_id: null }) as never) };
  assert.throws(() => createImport(full, plan(), flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true), /limit/);
  createImport(s, plan(), flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true);
});

test('FIX 18: 다시 살리기 does not bring back a series whose 이정표 the trash already emptied', () => {
  const { db, plan, commit } = server();
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  commit(p, 'import.create');
  const u = plan(), s = db.flowSnapshot('owner-6');
  editImport(s, u, s.imports[0], { kind: 'import.undo', importId: s.imports[0].id } as never, STAMP, undefined, true);
  commit(u, 'import.undo');
  const s2 = db.flowSnapshot('owner-6');
  const ms = s2.tasks.find(t => t.title === '시험 날')!.id;
  const purged = { ...s2, tasks: s2.tasks.filter(t => t.id !== ms) };
  const back = plan();
  editImport(purged, back, purged.imports[0], { kind: 'import.restore', importId: purged.imports[0].id } as never, STAMP, undefined, true);
  assert.equal((back.rows.anchorSeries ?? []).filter(x => !x.deleted_at).length, 0, 'the rule stays down');
  const kept = plan();
  editImport(s2, kept, s2.imports[0], { kind: 'import.restore', importId: s2.imports[0].id } as never, STAMP, undefined, true);
  assert.equal((kept.rows.anchorSeries ?? []).filter(x => !x.deleted_at).length, 2, 'with its 이정표 it comes back');
});
