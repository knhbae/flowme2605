// 날짜 미정 일정 보관 r5 (Codex item6 r4 re-review, 12/8): one check per rule of briefs/dev-item6-r5-20261208.md. The DB side of
// rules 1·2 (tu_anchor_series_guard_v1 triggers, the 'shape' refusal) is in server/anchor-series-sql.test.ts ('r5 rule 1'); rule 6
// is not closed (ITEM6-REPORT r5). Synthetic rows only (no real account, no operations DB).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { createImport } from '../server/flow-import';
import { planFlow } from '../server/flow-plan';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { emptySnapshot, memoryDatabase } from '../store/idb';
import { enqueue } from '../store/outbox';
import { heldRetryable } from '../model/store-port';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newSeriesId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuAnchorSeries, TuAnchorSeriesDraft } from '../model/anchor-series';
import type { TuRows } from '../model/types';
import type { TuTransport } from '../store/sender';
import { importErrorText } from '../../../../components/flow/task-unit/flow-public/ImportFolder';
import { seriesFolderHint } from '../../../../components/flow/task-unit/actions/series-folder-hint';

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
const dated: TakeChoiceV14 = { ...waiting, anchors: { m1: '2026-12-20' } };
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
async function device(db: TuMemoryBackend, transport: TuTransport = async req => db.handle('owner-6', req)) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner: 'owner-6', database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const move = (store: Store, id: string, date: string): TuOp => {
  const t = store.getTask(id)!;
  return { kind: 'task.move', id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, sort_key: t.sort_key, to: { do_unit: 'day', do_date: date, do_time: null } } as TuOp;
};
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
async function saved(a: Store) {
  const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft, choice: waiting, folderName: '시험', today: TODAY },
    CLOCK, undefined, { series: true });
  await a.commitOps(put.ops);
  return a.getTasks().find(t => t.title === '시험 날')!.id;
}
const draftOf = ({ folder_id, anchor_task_id, anchor_title, start_unit, start_offset, end_count, until_offset, definition, projection_id, origin, ext }: TuAnchorSeries): TuAnchorSeriesDraft =>
  ({ folder_id, anchor_task_id, anchor_title, start_unit, start_offset, end_count, until_offset, definition, projection_id, origin, ext });
const reasonOf = (r: { result: string }) => [r.result, (r as { reason?: string }).reason];
/** An app below series level 4 (next14d): it never reads the series rows, so its commands never carry a series op. */
const oldApp = (db: TuMemoryBackend): TuTransport => async req => {
  const reply = db.handle('owner-6', req) as { ok: boolean; value?: { rows?: TuRows; changed?: TuRows | null } };
  if (reply.ok && reply.value?.rows) delete reply.value.rows.anchorSeries;
  if (reply.ok && reply.value?.changed) delete reply.value.changed.anchorSeries;
  return reply as never;
};

test('r5 rule 1 (Codex r4 P0 롤백, P0-06): a folder or 이정표 a live rule points at is never deleted on its own; a series never goes onto a deleted one', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.flush();
    const folder = a.getTask(ms)!.folder_id!;
    const t = rows().tasks.find(x => x.id === ms)!, cursor = db.flowSnapshot('owner-6').cursor;
    assert.deepEqual(reasonOf(apply([{ kind: 'folder.delete', id: folder, opId: newOpId(), at: CLOCK, base: cursor, withTasks: true, deleteBatch: newCmdId() } as TuOp])[0]),
      ['rejected', 'exists'], 'the folder');
    assert.deepEqual(reasonOf(apply([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: t.seq, deleteBatch: newCmdId() } as TuOp])[0]),
      ['rejected', 'exists'], 'the 이정표');
    assert.ok(rows().anchorSeries!.every(s => !s.deleted_at) && !rows().tasks.find(x => x.id === ms)!.deleted_at, 'nothing changed');
    const gone = newFolderId();
    assert.equal(apply([{ kind: 'folder.put', id: gone, opId: newOpId(), at: CLOCK, row: { title: '지울 폴더', sort_key: 'Z' } } as TuOp])[0].result, 'applied');
    const g = rows().folders.find(x => x.id === gone)!;
    assert.equal(apply([{ kind: 'folder.delete', id: gone, opId: newOpId(), at: CLOCK, base: g.seq, withTasks: false, deleteBatch: newCmdId() } as TuOp])[0].result, 'applied');
    const onto = { ...draftOf(rows().anchorSeries![0]), folder_id: gone, anchor_task_id: null, projection_id: null };
    assert.equal(apply([{ kind: 'series.put', id: newSeriesId(), opId: newOpId(), at: CLOCK, base: 0, row: onto } as TuOp])[0].result, 'rejected', 'onto a deleted folder');
    // This app's 이정표 delete turns its rules off first, on the wire too, in one command: applied; the trash brings all back.
    const sent: string[][] = [];
    const b = await device(db, async req => { if (req.kind === 'apply') sent.push(...req.batch.commands.map(c => c.ops.map(op => op.kind))); return db.handle('owner-6', req); });
    try {
      await b.flush();
      const batch = newCmdId();
      await b.commitOps([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: b.getTask(ms)!.seq, deleteBatch: batch } as TuOp]);
      await b.flush();
      assert.deepEqual(sent[0].slice(0, 2), ['series.delete', 'series.delete'], 'rules off before the 이정표 goes');
      assert.equal(b.getHeld().length, 0);
      assert.ok(rows().tasks.find(x => x.id === ms)!.deleted_at && rows().anchorSeries!.every(s => s.deleted_at === STAMP && s.delete_batch === batch));
      await b.commitOps([{ kind: 'task.restore', id: ms, opId: newOpId(), at: CLOCK } as TuOp]);
      await b.flush();
      assert.ok(!rows().tasks.find(x => x.id === ms)!.deleted_at && rows().anchorSeries!.every(s => !s.deleted_at), 'restored together');
    } finally { b.close(); }
  } finally { a.close(); }
});

test('r5 rule 1: an old app (level 3) deleting the 이정표 is refused; the existing error handling holds it and the server keeps both', async () => {
  const { db, rows } = server();
  const a = await device(db);
  const old = await device(db, oldApp(db));
  try {
    const ms = await saved(a);
    await a.flush();
    await old.flush();
    assert.equal(old.getAnchorSeries?.().length ?? 0, 0, 'it never read the rules');
    await old.commitOps([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: old.getTask(ms)!.seq, deleteBatch: newCmdId() } as TuOp]);
    await old.flush(); await old.flush();
    const held = old.getHeld();
    assert.equal(held.length, 1, '저장 못 한 변경');
    assert.equal(held[0].reason, 'exists');
    assert.ok(!held[0].ops.some(op => op.kind.startsWith('series.')));
    assert.ok(!rows().tasks.find(x => x.id === ms)!.deleted_at, 'the 이정표 stays');
    assert.equal(rows().anchorSeries!.filter(s => !s.deleted_at).length, 2, 'and its rules');
  } finally { a.close(); old.close(); }
});

test('r5 rule 2 (P0-04): a rule\'s folder and 이정표 never change; any other edit goes through', async () => {
  const { rows, apply, db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.flush();
    const other = newFolderId(), otherTask = newTaskId();
    assert.equal(apply([{ kind: 'folder.put', id: other, opId: newOpId(), at: CLOCK, row: { title: '다른 폴더', sort_key: 'Y' } } as TuOp])[0].result, 'applied');
    assert.equal(apply([{ kind: 'task.put', id: otherTask, opId: newOpId(), at: CLOCK, row: { title: '다른 날', do_unit: 'none', sort_key: 'b', folder_id: a.getTask(ms)!.folder_id } } as TuOp])[0].result, 'applied');
    const s = rows().anchorSeries![0];
    const put = (row: TuAnchorSeriesDraft) => apply([{ kind: 'series.put', id: s.id, opId: newOpId(), at: CLOCK, base: s.seq, row } as TuOp])[0];
    assert.deepEqual(reasonOf(put({ ...draftOf(s), folder_id: other })), ['rejected', 'shape'], 'another folder');
    assert.deepEqual(reasonOf(put({ ...draftOf(s), anchor_task_id: otherTask })), ['rejected', 'shape'], 'another 이정표');
    assert.equal(put({ ...draftOf(s), anchor_title: '시험 당일' }).result, 'applied', 'a renamed 이정표');
  } finally { a.close(); }
});

test('r5 rule 3 (P0-01, P0-03): a command refused for a rule has only 버리기; a 503 resends the first bytes (same op ids, same bases)', async () => {
  assert.equal(heldRetryable({ cmdId: 'c', ops: [{ kind: 'series.delete', id: 's', opId: 'o', at: CLOCK, base: 1, deleteBatch: 'b' } as TuOp], reason: 'stale', heldAt: CLOCK }), false);
  assert.equal(heldRetryable({ cmdId: 'c', ops: [{ kind: 'folder.delete', id: 'f', opId: 'o', at: CLOCK, base: 1, withTasks: false, deleteBatch: 'b' } as TuOp], reason: 'exists', heldAt: CLOCK, series: true }), false,
    'refused for a rule it never read');
  const { db, rows } = server();
  let down = true;
  const sent: string[] = [];
  const a = await device(db, async req => {
    if (req.kind === 'apply') { sent.push(JSON.stringify(req.batch.commands)); if (down) return { ok: false, reason: 'unavailable' }; }
    return db.handle('owner-6', req);
  });
  try {
    await saved(a);
    await a.flush();
    assert.equal(sent.length, 1);
    assert.equal(a.getHeld().length, 0, 'a 503 holds nothing');
    down = false;
    await a.flush();
    assert.equal(sent.length, 2);
    assert.equal(sent[1], sent[0], 'the same bytes');
    assert.equal(rows().anchorSeries!.filter(s => !s.deleted_at).length, 2);
  } finally { a.close(); }
});

test('r5 (out of scope, 새 P1 r3 형식·P1-09): an old held command with no series op still has 다시 시도 and it goes through', async () => {
  const { db, rows } = server();
  const database = memoryDatabase({ durable: true });
  const id = newTaskId(), op = { kind: 'task.put', id, opId: newOpId(), at: CLOCK, row: { title: '장보기', do_unit: 'none', sort_key: 'a' } } as TuOp;
  await database.change('local', s => { s.held.set('cmd-old', { key: 1, cmdId: 'cmd-old', ops: [op], reason: 'stale', heldAt: CLOCK }); });
  const storage = new Map<string, string>();
  const a = await createTuStore({
    owner: 'owner-6', database, autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => db.handle('owner-6', req), wait: async () => {},
  });
  try {
    assert.equal(a.getHeld().length, 1);
    assert.equal(heldRetryable(a.getHeld()[0]), true);
    await a.retryHeld('cmd-old');
    await a.flush();
    assert.equal(a.getHeld().length, 0);
    assert.ok(rows().tasks.some(t => t.id === id && !t.deleted_at));
  } finally { a.close(); }
});

test('r5 rule 4 (P0-02): an older screen\'s 가져오기 되돌리기 is refused \'gone\' before anything is read', () => {
  const { db } = server();
  const s = db.flowSnapshot('owner-6');
  assert.throws(() => planFlow(s, { kind: 'import.undo', importId: 'import-none', base: 0, epoch: s.epoch } as never, null, CLOCK), /gone/);
  assert.equal(importErrorText(new Error('gone')), '이미 받은 Flow예요 · 폴더에서 지울 수 있어요');
});

test('r5 rule 5 (새 P1 꺼 둔 규칙): a rule turned off on its own stays off when its repeat comes back; one deleted with it comes back', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!, mock = liveRepeats(a).find(r => r.title === '모의고사')!;
    const off = liveSeries(a).find(s => s.projection_id === words.id)!;
    await a.commitOps([{ kind: 'series.delete', id: off.id, opId: newOpId(), at: CLOCK, base: off.seq, deleteBatch: newCmdId() } as TuOp]);
    for (const r of [words, mock]) {
      const fresh = a.getRepeats().find(x => x.id === r.id)!;
      await a.commitOps([{ kind: 'repeat.delete', id: r.id, opId: newOpId(), at: CLOCK, base: fresh.seq, deleteBatch: newCmdId() } as TuOp]);
      await a.commitOps([{ kind: 'repeat.restore', id: r.id, opId: newOpId(), at: CLOCK } as TuOp]);
    }
    assert.ok(!a.getRepeats().find(r => r.id === words.id)!.deleted_at, 'the repeat is back');
    assert.ok((a.getAnchorSeries?.() ?? []).find(s => s.id === off.id)!.deleted_at, 'its rule stays off');
    assert.ok(liveSeries(a).some(s => s.projection_id === mock.id), 'the rule deleted with its repeat comes back');
  } finally { a.close(); }
});

test('r5 rule 7 (P1-11): with series writes closed a dated Flow is not taken (no silent downgrade); the screen says so', () => {
  const { db, plan } = server();
  assert.throws(() => createImport(db.flowSnapshot('owner-6'), plan(), flow, { choice: dated, folderName: '시험', today: TODAY }, STAMP, undefined, false), /series-off/);
  assert.equal(importErrorText(new Error('series-off')), '지금은 날짜 규칙이 있는 Flow를 받을 수 없어요 · 잠시 뒤 다시');
});

test('r5 rule 9 (G-02, r4 ①): the lazy 규칙 먼저 끄기 offer turns the folder\'s rules off in one batch; then the folder goes', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!;
    let ids: string[] = [];
    await assert.rejects(a.deleteFolder(folder, true), e => { ids = (e as { series?: string[] }).series ?? []; return (e as Error).message === 'series-folder'; });
    let hint: { text: string; label: string; run: () => void } | null = null, error = '';
    seriesFolderHint(a, ids, h => { hint = h; }, t => { error = t; });
    assert.equal(error, '');
    const offer = hint as unknown as { text: string; label: string; run: () => void };
    assert.deepEqual([offer.text, offer.label], ['이 폴더에 날짜 규칙 2개가 있어요', '규칙 먼저 끄기']);
    offer.run();
    for (let i = 0; i < 100 && liveSeries(a).length; i++) await new Promise(r => setTimeout(r, 1));
    await a.flush();
    assert.equal(liveSeries(a).length, 0);
    assert.equal(new Set(rows().anchorSeries!.map(s => s.delete_batch)).size, 1, 'one batch');
    await a.deleteFolder(folder, true);
    await a.flush();
    assert.ok(rows().folders.find(f => f.id === folder)!.deleted_at, 'the folder goes');
  } finally { a.close(); }
});

// ───────── r5b (Codex r5 closure, 새 P1 3건; P1 3, the _verify trigger mode, is in server/anchor-series-sql.test.ts) ─────────
const rulesOff = (a: Store, batch = newCmdId()) =>
  a.commitOps(liveSeries(a).map(x => ({ kind: 'series.delete', id: x.id, opId: newOpId(), at: CLOCK, base: x.seq, deleteBatch: batch }) as TuOp));

test('r5b P1 1: a delete the guard refuses is a rule refusal, the 이정표 and the folder alike: 버리기 only, both back as the server keeps them', async () => {
  const { db, rows, apply } = server();
  const a = await device(db), b = await device(db), c = await device(db);
  try {
    const ms = await saved(a);
    const batch = newCmdId();
    await rulesOff(a, batch);
    await a.flush(); await b.flush(); await c.flush();
    // another device turns the rules back on after B and C read them off
    for (const s of rows().anchorSeries!) assert.equal(apply([{ kind: 'series.restore', id: s.id, opId: newOpId(), at: CLOCK, deleteBatch: batch } as TuOp])[0].result, 'applied');
    const folder = b.getTask(ms)!.folder_id!;
    await b.commitOps([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: b.getTask(ms)!.seq, deleteBatch: newCmdId() } as TuOp]);
    await b.flush(); await b.flush();
    await c.deleteFolder(folder, false);
    await c.flush(); await c.flush();
    for (const [d, label] of [[b, '이정표'], [c, '폴더']] as const) {
      const held = d.getHeld();
      assert.equal(held.length, 1, label);
      assert.equal(heldRetryable(held[0]), false, label + ': 버리기 only');
      await assert.rejects(d.retryHeld(held[0].cmdId), /series-held/, label);
      assert.deepEqual([d.getSyncNotice()?.kind, d.getSyncNotice()?.deleted], ['series-refused', true], label);
      assert.ok(!d.getTask(ms)!.deleted_at, label + ': the 이정표 shows as the server keeps it');
      assert.ok(!d.getFolders().find(f => f.id === folder)!.deleted_at, label + ': and its folder');
    }
    assert.ok(!rows().tasks.find(x => x.id === ms)!.deleted_at && !rows().folders.find(f => f.id === folder)!.deleted_at);
  } finally { a.close(); b.close(); c.close(); }
});

test('r5b P1 2: restoring a parent leaves the rules of a child 이정표 still in the trash; the parent comes back', async () => {
  const { db, rows } = server();
  const a = await device(db);
  try {
    const ms = await saved(a);
    const folder = a.getTask(ms)!.folder_id!, parent = newTaskId();
    await a.commitOps([{ kind: 'task.put', id: parent, opId: newOpId(), at: CLOCK, row: { title: '준비', do_unit: 'none', sort_key: 'a0', folder_id: folder } } as TuOp]);
    const t = a.getTask(ms)!;
    await a.commitOps([{ kind: 'task.set', group: 'parent', id: ms, opId: newOpId(), at: CLOCK, base: t.seq, value: { parent_id: parent, sort_key: t.sort_key } } as TuOp]);
    await a.flush();
    const childBatch = newCmdId();
    await a.commitOps([{ kind: 'task.delete', id: ms, opId: newOpId(), at: CLOCK, base: a.getTask(ms)!.seq, deleteBatch: childBatch } as TuOp]);
    await a.commitOps([{ kind: 'task.delete', id: parent, opId: newOpId(), at: CLOCK, base: a.getTask(parent)!.seq, deleteBatch: newCmdId() } as TuOp]);
    await a.flush();
    assert.ok(rows().anchorSeries!.every(s => s.deleted_at && s.delete_batch === childBatch));
    await a.commitOps([{ kind: 'task.restore', id: parent, opId: newOpId(), at: CLOCK } as TuOp]);
    await a.flush(); await a.flush();
    assert.equal(a.getHeld().length, 0, 'not refused');
    assert.ok(!rows().tasks.find(x => x.id === parent)!.deleted_at, 'the parent is back');
    assert.ok(rows().tasks.find(x => x.id === ms)!.deleted_at, 'the 이정표 stays in the trash');
    assert.ok(rows().anchorSeries!.every(s => s.deleted_at), 'its rules stay off');
    await a.commitOps([{ kind: 'task.restore', id: ms, opId: newOpId(), at: CLOCK } as TuOp]);
    await a.flush();
    assert.ok(rows().anchorSeries!.every(s => !s.deleted_at), 'the 이정표 itself brings them back');
  } finally { a.close(); }
});

test('r5 rule 8 (P1-08): the outbox does not re-file a command with a series op; its series.delete ops go first', () => {
  const loser = newFolderId(), winner = newFolderId();
  const s = emptySnapshot();
  s.meta.folderRedirects = { [loser]: winner };
  const task = { kind: 'task.put', id: newTaskId(), opId: newOpId(), at: CLOCK, row: { title: '장보기', do_unit: 'none', sort_key: 'a', folder_id: loser } } as TuOp;
  const plain = enqueue(s, [task], CLOCK, false);
  assert.equal((plain.ops[0] as Extract<TuOp, { kind: 'task.put' }>).row.folder_id, winner, 'a plain command is re-filed');
  const del = { kind: 'task.delete', id: newTaskId(), opId: newOpId(), at: CLOCK, base: 1, deleteBatch: 'b' } as TuOp;
  const off = { kind: 'series.delete', id: newSeriesId(), opId: newOpId(), at: CLOCK, base: 1, deleteBatch: 'b' } as TuOp;
  const q = enqueue(s, [{ ...task, opId: newOpId() } as TuOp, del, off], CLOCK, false);
  assert.deepEqual(q.ops.map(op => op.kind), ['series.delete', 'task.put', 'task.delete']);
  assert.equal((q.ops[1] as Extract<TuOp, { kind: 'task.put' }>).row.folder_id, loser, 'not re-filed');
});
