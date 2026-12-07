// 날짜 미정 일정 보관 r4 (Codex item6 r3 FIX, 12/8): the scope narrowed by ten rules (briefs/dev-item6-r4-20261208.md), one
// check per finding an r4 rule closed. P0-06 / P0-07 headers are also in server/anchor-series-sql.test.ts ('r4 rules 5, 6');
// the cut ones (P1-13, P1-15, P1-16) are listed in ITEM6-REPORT r4. Synthetic rows only (no real account, no operations DB).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { createImport, editImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { seriesWriteOpen, tuGateRefusal, type TuReadGate } from '../server/read-gate';
import { createTuStore } from '../store/create-store';
import { emptySnapshot, memoryDatabase } from '../store/idb';
import { freshRetryOps } from '../store/held-retry';
import { seriesHold } from '../store/series-rule';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newSeriesId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuAnchorSeries, TuAnchorSeriesDraft } from '../model/anchor-series';
import type { TuRows } from '../model/types';
import { linksTo, repeatStopDay } from '../../../../components/flow/task-unit/v14-view';

const TODAY = '2026-12-06', CLOCK = Date.parse('2026-12-06T01:00:00Z'), STAMP = new Date(CLOCK).toISOString();
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** 시안 v6 A: 시험 날 with 단어 외우기 ×7 from −7, 모의고사 매주 토 −14 ~ −1, 수험표 챙기기 −1. */
const draft: FlowDraftV14 = {
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '시험 날' }],
  steps: [
    step('step-1', '단어 외우기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1', time: '07:30', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 7 } }),
    step('step-2', '모의고사', { when: { unit: 'day', offset: -14 }, anchorKey: 'm1', repeat: { rule: { freq: 'weekly', weekdays: [6] }, untilOffset: -1, count: null } }),
    step('step-3', '수험표 챙기기', { when: { unit: 'day', offset: -1 }, anchorKey: 'm1', subchecks: [{ id: 'check-1', title: '사진' }] }),
  ],
};
const waiting: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: draft.steps.map(s => s.id), past: {} };
const dated: TakeChoiceV14 = { ...waiting, anchors: { m1: '2026-12-15' } };
const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;

function server() {
  const db = new TuMemoryBackend(['owner-6'], () => CLOCK);
  const rows = () => { const r = db.handle('owner-6', { kind: 'pull', cursor: 0, max: 2000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const apply = (ops: TuOp[]) => {
    const reply = db.handle('owner-6', { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value); return reply.value.results;
  };
  const plan = (): Plan => { const s = db.flowSnapshot('owner-6'); return { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null }; };
  return { db, rows, apply, plan };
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
const occDone = (repeatId: string, day: string): TuOp =>
  ({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: CLOCK, base: 0, day, value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp);
const block = (taskId: string): TuOp =>
  ({ kind: 'block.put', id: newTimeBlockId(), opId: newOpId(), at: CLOCK, target: 'task', targetId: taskId, day: '2026-12-08', start: 900, minutes: 60 } as TuOp);
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
async function saved(a: Store) {
  const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
    CLOCK, undefined, { series: true });
  await a.commitOps(put.ops);
  return a.getTasks().find(t => t.title === '시험 날')!.id;
}
const rulesOff = (a: Store, batch = newCmdId()) =>
  a.commitOps(liveSeries(a).map(x => ({ kind: 'series.delete', id: x.id, opId: newOpId(), at: CLOCK, base: x.seq, deleteBatch: batch }) as TuOp));
const seriesRow = (folder: string | null, anchor: string | null): TuAnchorSeriesDraft => ({ folder_id: folder, anchor_task_id: anchor, anchor_title: '시험 날',
  start_unit: 'day', start_offset: -7, end_count: 7, until_offset: null,
  definition: { title: '단어 외우기', memo: null, time: null, checklist: [], rule: { freq: 'daily' } }, projection_id: null, origin: null, ext: {} });

test('P0-01 (rule 2): 다시 시도 sends a delete with the base it was made with; an undo\'s delete keeps base 0', () => {
  const s = emptySnapshot();
  s.meta.cursor = 500;
  const del = { kind: 'task.delete', id: 'task-1', opId: 'op-1', at: CLOCK, base: 0, deleteBatch: 'cmd-1' } as TuOp;
  const fdel = { kind: 'folder.delete', id: 'folder-1', opId: 'op-2', at: CLOCK, base: 3, withTasks: false, deleteBatch: 'cmd-2' } as TuOp;
  const sput = { kind: 'series.put', id: 'series-1', opId: 'op-3', at: CLOCK, base: 4, row: seriesRow(null, null) } as TuOp;
  const fresh = freshRetryOps(s, [del, fdel, sput], CLOCK + 1);
  assert.deepEqual(fresh.map(op => (op as { base?: number }).base), [0, 3, 4], 'never the current cursor');
  assert.ok(fresh.every((op, i) => op.opId !== [del, fdel, sput][i].opId), 'new op ids (the server keeps a refused op id)');
});

test('P0-01 (rule 2): an undo held for another device\'s block stays refused after 다시 시도; the block and the task stay', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    await saved(a);
    await a.flush();
    const ticket = a.getTasks().find(t => t.title === '수험표 챙기기')!;
    assert.equal(apply([block(ticket.id)])[0].result, 'applied', "B's block");
    await a.undo();
    await a.flush(); await a.flush();
    for (let i = 0; i < 2 && a.getHeld().length; i++) { await a.retryHeld(a.getHeld()[0].cmdId); await a.flush(); await a.flush(); }
    assert.ok(rows().tasks.some(t => t.id === ticket.id && !t.deleted_at), 'the task stays');
    assert.ok((rows().timeBlocks ?? []).some(b => b.target_id === ticket.id && !b.deleted_at), "B's block stays");
  } finally { a.close(); }
});

test('P0-02 (rule 1): a task added under an imported task, any depth, makes 가져오기 되돌리기 refuse whole', () => {
  const { db, apply, plan } = server();
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: dated, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  db.commitFlow('owner-6', p, 'req-1', '1'.padStart(64, '0'), 'import.create');
  const s0 = db.flowSnapshot('owner-6');
  const child = s0.tasks.find(t => t.title === '사진')!;
  assert.ok(child?.parent_id, 'an imported sub-task');
  const undo = { kind: 'import.undo', importId: s0.imports[0].id } as never;
  // B's task two levels under 수험표 챙기기 (its parent is not imported, its grandparent is)
  const x = newTaskId(), y = newTaskId();
  const deep = { ...s0, tasks: [...s0.tasks, { ...child, id: x, parent_id: child.id, folder_id: null, seq: 999 }, { ...child, id: y, parent_id: x, folder_id: null, seq: 1000 }] };
  assert.throws(() => editImport(deep, plan(), deep.imports[0], undo, STAMP, undefined, true), /changed/);
  const onlyDeep = { ...s0, tasks: [...s0.tasks, { ...child, id: x, parent_id: child.id, folder_id: null, seq: 999, deleted_at: STAMP, delete_batch: 'other' },
    { ...child, id: y, parent_id: x, folder_id: null, seq: 1000 }] };
  assert.throws(() => editImport(onlyDeep, plan(), onlyDeep.imports[0], undo, STAMP, undefined, true), /changed/, 'the grandchild alone (its parent in the trash)');
  assert.equal(apply([{ kind: 'task.put', id: newTaskId(), opId: newOpId(), at: CLOCK, row: { title: '내 하위', parent_id: child.id, do_unit: 'none', sort_key: 'X' } } as TuOp])[0].result, 'applied');
  const s1 = db.flowSnapshot('owner-6');
  assert.throws(() => editImport(s1, plan(), s1.imports[0], undo, STAMP, undefined, true), /changed/);
  const clean = server();
  const q = clean.plan();
  createImport(clean.db.flowSnapshot('owner-6'), q, flow, { choice: dated, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  clean.db.commitFlow('owner-6', q, 'req-2', '2'.padStart(64, '0'), 'import.create');
  const c0 = clean.db.flowSnapshot('owner-6'), u = clean.plan();
  editImport(c0, u, c0.imports[0], { kind: 'import.undo', importId: c0.imports[0].id } as never, STAMP, undefined, true);
  assert.ok(u.rows.tasks.length > 0 && u.rows.tasks.every(t => t.deleted_at), 'nobody touched it: all of it goes');
});

test('P0-03 (rule 2): a refused command with a series op is held whole; its block side is never sent apart', async () => {
  const { db, rows } = server();
  const a = await device(db), b = await device(db);
  try {
    const ms = await saved(a);
    const other = newTaskId();
    await a.commitOps([{ kind: 'task.put', id: other, opId: newOpId(), at: CLOCK, row: { title: '장보기', do_unit: 'day', do_date: '2026-12-08', do_time: null, sort_key: 'a1' } } as TuOp]);
    await a.flush(); await b.flush();
    await b.commitOps([move(b, ms, '2026-12-15')]);
    await b.flush();
    const blk = block(other);
    await a.commitOps([move(a, ms, '2026-12-20'), blk]);
    await a.flush(); await a.flush();
    assert.equal(a.getHeld().length, 1, 'one held command');
    assert.ok(a.getHeld()[0].ops.some(op => op.opId === blk.opId), 'the block with its own op id');
    assert.ok(a.getHeld()[0].ops.some(op => op.kind.startsWith('series.')));
    assert.ok(!(rows().timeBlocks ?? []).some(x => x.id === blk.id), 'never sent apart');
  } finally { a.close(); b.close(); }
});

test('P0-04 (rule 3): the server refuses a series restore into a deleted folder or onto a deleted 이정표; a live one comes back', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!;
    const batch = newCmdId();
    await rulesOff(a, batch);
    await a.flush();
    const ids = rows().anchorSeries!.map(x => x.id);
    await a.deleteFolder(folder, false);
    await a.flush();
    const r1 = apply([{ kind: 'series.restore', id: ids[0], opId: newOpId(), at: CLOCK, deleteBatch: batch } as TuOp]);
    assert.deepEqual([r1[0].result, (r1[0] as { reason?: string }).reason], ['rejected', 'exists'], 'into a deleted folder');
    assert.ok(rows().anchorSeries!.every(x => x.deleted_at));
    await a.restoreFolder(folder);
    await a.flush();
    const t = rows().tasks.find(x => x.id === ms)!;
    assert.equal(apply([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: t.seq, deleteBatch: newCmdId() } as TuOp])[0].result, 'applied');
    const r2 = apply([{ kind: 'series.restore', id: ids[0], opId: newOpId(), at: CLOCK, deleteBatch: batch } as TuOp]);
    assert.equal(r2[0].result, 'rejected', 'onto a deleted 이정표');
    assert.equal(apply([{ kind: 'task.restore', id: ms, opId: newOpId(), at: CLOCK } as TuOp])[0].result, 'applied');
    assert.equal(apply([{ kind: 'series.restore', id: ids[0], opId: newOpId(), at: CLOCK, deleteBatch: batch } as TuOp])[0].result, 'applied', 'both live: it comes back');
  } finally { a.close(); }
});

test('P0-04 (rule 3): the store never brings a series back into a deleted folder with its repeat', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    const batch = newCmdId();
    await a.commitOps([{ kind: 'repeat.delete', id: words.id, opId: newOpId(), at: CLOCK, base: words.seq, deleteBatch: batch } as TuOp]);
    assert.equal(liveSeries(a).filter(x => x.definition.title === '단어 외우기').length, 0, 'its rule went with it');
    const folder = a.getTask(ms)!.folder_id!;
    await rulesOff(a);
    await a.deleteFolder(folder, false);
    await a.commitOps([{ kind: 'repeat.restore', id: words.id, opId: newOpId(), at: CLOCK } as TuOp]);
    assert.equal(liveSeries(a).length, 0, 'no live rule in a deleted folder');
  } finally { a.close(); }
});

test('P0-05 (rule 4): a repeat with any record stops from today (tomorrow when today holds one); with none it is deleted', () => {
  const r = { id: 'repeat-1', start_date: '2026-12-01' };
  const occ = (day: string) => ({ repeat_id: 'repeat-1', day, deleted_at: null });
  const note = (day: string) => ({ target_type: 'repeat', target_id: 'repeat-1', day, deleted_at: null });
  assert.equal(repeatStopDay(r, [], [], TODAY), null, 'no record: deleted');
  assert.equal(repeatStopDay(r, [occ('2026-12-01')], [note('2026-12-02')], TODAY), TODAY, 'Monday done, a note alone on Tuesday: stopped');
  assert.equal(repeatStopDay(r, [], [note('2026-12-02')], TODAY), TODAY, 'a note alone is a record');
  assert.equal(repeatStopDay(r, [occ(TODAY)], [], TODAY), '2026-12-07', "today's record stays on it");
  assert.equal(repeatStopDay({ ...r, start_date: '2026-12-10' }, [occ('2026-12-12')], [], TODAY), '2026-12-10', 'not started: from its start');
  assert.equal(repeatStopDay(r, [{ ...occ('2026-12-01'), deleted_at: STAMP }], [], TODAY), null);
});

test('P0-06 (rule 5): an app rollback (MIN_READ back to 3) leaves series writes open for a level-4 app', () => {
  const gate: TuReadGate = { minRead: 3, fields: true, timeBlocks: true, oldScreenClosed: true, dates: true, series: true, seriesRead: true };
  assert.equal(seriesWriteOpen(gate, 4), true);
  const body = { kind: 'apply', batch: { commands: [{ cmdId: 'c', ops: [{ kind: 'series.delete', id: 'series-1' }] }] } } as never;
  assert.equal(tuGateRefusal(gate, 4, body), null);
  assert.equal(tuGateRefusal({ ...gate, series: undefined }, 4, body), 'series-off', 'the server switch alone closes it');
  assert.equal(tuGateRefusal(gate, 3, body), 'series-off', 'an app below level 4 never writes a series');
});

test('P1-08 (rule 2): a held command with a series op is not split or renumbered by the folder-name recovery', async () => {
  const { db, apply } = server();
  const winner = newFolderId(), loser = newFolderId();
  assert.equal(apply([{ kind: 'folder.put', id: winner, opId: newOpId(), at: CLOCK, row: { title: '시험', sort_key: 'K' } } as TuOp])[0].result, 'applied');
  const a = await device(db);
  try {
    const asked = [{ kind: 'folder.put', id: loser, opId: newOpId(), at: CLOCK, row: { title: '시험', sort_key: 'K' } } as TuOp,
      { kind: 'series.put', id: newSeriesId(), opId: newOpId(), at: CLOCK, base: 0, row: seriesRow(loser, null) } as TuOp];
    await a.commitOps(asked);
    await a.flush(); await a.flush();
    const held = a.getHeld();
    assert.equal(held.length, 1, 'kept whole');
    assert.deepEqual(held[0].ops.map(op => op.opId), asked.map(op => op.opId), 'with the op ids it was made with');
  } finally { a.close(); }
});

test('P1-09 (rule 3): an old folder delete refused for a rule it never read is held as a series command; deleting again asks for 규칙 먼저 끄기', async () => {
  const { db, apply } = server();
  const a = await device(db);
  try {
    const folder = newFolderId(), anchor = newTaskId();
    await a.commitOps([{ kind: 'folder.put', id: folder, opId: newOpId(), at: CLOCK, row: { title: '시험', sort_key: 'K' } } as TuOp,
      { kind: 'task.put', id: anchor, opId: newOpId(), at: CLOCK, row: { title: '시험 날', do_unit: 'none', sort_key: 'a', folder_id: folder } } as TuOp]);
    await a.flush();
    // another device keeps a rule in it after A last read
    assert.equal(apply([{ kind: 'series.put', id: newSeriesId(), opId: newOpId(), at: CLOCK, base: 0, row: seriesRow(folder, anchor) } as TuOp])[0].result, 'applied');
    await a.deleteFolder(folder, false);
    await a.flush(); await a.flush();
    const held = a.getHeld();
    assert.equal(held.length, 1);
    assert.equal((held[0] as { series?: boolean }).series, true, 'the refusal kind is stored with the held command');
    assert.deepEqual([a.getSyncNotice()?.kind, (a.getSyncNotice() as { stale?: boolean }).stale], ['series-refused', true]);
    await a.discardHeld(held[0].cmdId);
    await assert.rejects(a.deleteFolder(folder, false), /series-folder/);
  } finally { a.close(); }
});

test('P1-09 (rule 2): seriesHold reads the series the answer brought: own ops, an 이정표 move or a folder holding a rule', () => {
  const series = [{ id: 'series-1', anchor_task_id: 'task-a', projection_id: null, folder_id: 'folder-1', deleted_at: null, ext: {} } as unknown as TuAnchorSeries];
  const fdel = { kind: 'folder.delete', id: 'folder-1', opId: 'op-f', at: CLOCK, base: 1, withTasks: false, deleteBatch: 'b' } as TuOp;
  assert.deepEqual(seriesHold([fdel], series), { taskId: 'task-a', own: false });
  assert.equal(seriesHold([{ ...fdel, id: 'folder-2' } as TuOp], series), null);
  assert.equal(seriesHold([fdel], [{ ...series[0], deleted_at: STAMP }]), null, 'a rule already off');
});

test('P1-10 (rule 3): a folder delete is undone by one folder.restore, also from the 되돌리기 notice', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!;
    await rulesOff(a);
    const deleteBatch = newCmdId();
    await a.deleteFolder(folder, false, deleteBatch);
    await a.flush();
    assert.ok(rows().folders.find(f => f.id === folder)!.deleted_at);
    await a.undo({ folderId: folder, deleteBatch });
    await a.flush();
    assert.equal(rows().folders.find(f => f.id === folder)!.deleted_at, null, 'the notice undo worked');
  } finally { a.close(); }
});

test('P1-11 (rule 7): the store writes a series with no app switch; the server switch alone decides', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    await saved(a);
    await a.flush();
    assert.equal(rows().anchorSeries!.filter(x => !x.deleted_at).length, 2, 'sent and kept');
    assert.equal(a.getHeld().length, 0);
  } finally { a.close(); }
  const { plan } = server();
  assert.throws(() => createImport(db.flowSnapshot('owner-6'), plan(), flow, { choice: waiting, folderName: '시험2', today: TODAY }, STAMP, undefined, false), /series-off/,
    'a public import with the server switch off');
});

test('P1-12 (rule 8): the old repeat stops on the day the new one starts; a record today keeps today on the old one', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-10')]);
    const first = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.deepEqual([first.start_date, first.ends], [TODAY, { kind: 'count', count: 4 }], '12/6 ~ 12/9');
    await a.commitOps([occDone(first.id, TODAY)]);
    await a.commitOps([move(a, ms, '2026-12-12')]);
    const old = a.getRepeats().find(r => r.id === first.id)!;
    const next = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.equal(old.stopped_on, '2026-12-07');
    assert.equal(next.start_date, '2026-12-07', 'one cut: no day twice, no day lost');
    assert.deepEqual(next.ends, { kind: 'count', count: 5 }, '12/7 ~ 12/11; the one done counts');
  } finally { a.close(); }
});

test('P1-12 (rule 8): a round done ahead does not take the open rounds before it; every open one goes to the new days', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const first = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.deepEqual([first.start_date, first.ends], ['2026-12-08', { kind: 'count', count: 7 }]);
    await a.commitOps([occDone(first.id, '2026-12-14')]);
    await a.commitOps([move(a, ms, '2026-12-16')]);
    const next = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.deepEqual([next.start_date, next.ends], ['2026-12-09', { kind: 'count', count: 6 }], '12/9 ~ 12/14, not 12/15 alone');
    assert.equal(a.getRepeats().find(r => r.id === first.id)!.stopped_on, '2026-12-08', 'the old one shows no open round');
  } finally { a.close(); }
});

test('P1-14 (rule 9): deleting an 이정표 clears only the links that point at it', () => {
  const gap = { months: 0, days: -1 };
  assert.deepEqual(linksTo({ base: { id: 'task-m1', gap }, due_base: { id: 'task-m2', gap } }, 'task-m1'), { base: null });
  assert.deepEqual(linksTo({ base: { id: 'task-m2', gap }, due_base: { id: 'task-m1', gap } }, 'task-m1'), { due_base: null });
  assert.deepEqual(linksTo({ base: { id: 'task-m2', gap } }, 'task-m1'), {});
});
