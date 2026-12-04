// Flow 보내기 F3 (12/4): '이 Flow로 새 폴더 만들기' (putV14Ops) writes what a v1.4 import (server createImport) writes, as
// ordinary operations the server accepts, in one command with one 되돌리기. Synthetic rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { PlanPutError } from './plan-ops';
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';

const owner = '00000000-0000-4000-8000-000000000003', stamp = Date.UTC(2026, 11, 4, 1), today = '2026-12-04';
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** The F1 shape of '이사 준비': 이정표 이삿날 + 계약일 (1개월 전), 묶음 두 개, 박힌 날짜, 반복, 하위 할 일, 걸리는 시간. */
const draft: FlowDraftV14 = {
  title: '이사 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  anchors: [{ key: 'm1', label: '이삿날' }, { key: 'm2', label: '계약일', base: { key: 'm1', months: -1, days: 0 } }],
  sections: [{ key: 's1', label: '이사 전', anchorKey: 'm1' }, { key: 's2', label: '이사 후', anchorKey: null }],
  steps: [
    step('step-1', '화분 물 주기', { when: { unit: 'fixed', offset: 0, date: '12-01' }, time: '07:30', repeat: { rule: { freq: 'weekly', weekdays: [2, 4] }, untilOffset: null, count: 6 } }),
    step('step-2', '송별회', { when: { unit: 'fixed', offset: 0, date: '12-28' } }),
    step('step-3', '짐 싸기', { when: { unit: 'day', offset: -14 }, anchorKey: 'm1', sectionKey: 's1', description: '걸리는 시간: 이틀\n큰 짐부터',
      subchecks: [{ id: 'check-3-1', title: '책 정리' }] }),
    step('step-4', '전입신고', { when: { unit: 'day', offset: 1 }, dueOffset: 14, anchorKey: 'm1', sectionKey: 's2' }),
    step('step-5', '잔금 준비', { when: { unit: 'day', offset: 7 }, anchorKey: 'm2' }),
    step('step-6', '관리비 정산', { when: { unit: 'monthday', offset: 1 }, anchorKey: 'm1', sectionKey: 's2' }),
  ],
};
const choice: TakeChoiceV14 = { anchor: null, anchors: { m1: '2027-03-10' }, selected: draft.steps.map(s => s.id), past: { 'step-1': { action: 'done' } } };

function backend() {
  const db = new TuMemoryBackend([owner], () => stamp);
  const apply = (ops: TuOp[]) => {
    const reply = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value); return reply.value.results;
  };
  return { db, apply };
}
type Row = { id: string; title: string; memo: string | null; status: string; percent: number; done_on: string | null; do_unit: string; do_date: string | null;
  do_time: string | null; due_date: string | null; sort_key: string; parent_id: string | null; own_values?: unknown };

test('a v1.4 draft lands where createImport puts a published one: same rows, same links (by title), as operations the server accepts', () => {
  const { db, apply } = backend();
  const s = db.flowSnapshot(owner), p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  const flow = { ...draft, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublic;
  createImport(s, p, flow, { choice, folderName: '이사', today }, new Date(stamp).toISOString());
  const result = putV14Ops({ folders: [], tasks: [], repeats: [] }, { draft, choice, folderName: '이사', today }, stamp);
  assert.equal(result.affected, p.outcome.affected);
  assert.equal(result.milestones, 2);
  const results = apply(result.ops);
  assert.ok(results.every(r => r.result === 'applied'), JSON.stringify(results.filter(r => r.result !== 'applied')));
  const after = db.flowSnapshot(owner);
  const folder = after.folders.find(f => f.id === result.folderId)!;
  assert.equal(folder.title, '이사');
  // rows by title; ids inside own_values turned into the titles they point at
  const view = (list: Row[]) => {
    const title = new Map(list.map(t => [t.id, t.title]));
    const named = (x: unknown) => JSON.parse(JSON.stringify(x ?? null), (k, v) => (k === 'id' && typeof v === 'string' ? title.get(v) ?? '?' + v : v));
    return list.map(t => ({ title: t.title, memo: t.memo, status: t.status, percent: t.percent, done_on: t.done_on, do_unit: t.do_unit, do_date: t.do_date,
      do_time: t.do_time?.slice(0, 5) ?? null, due_date: t.due_date, sort_key: t.sort_key, parent: t.parent_id ? title.get(t.parent_id) : null,
      own: named(t.own_values && Object.keys(t.own_values).length ? t.own_values : null) })).sort((a, b) => (a.parent + a.sort_key).localeCompare(b.parent + b.sort_key));
  };
  const mine = after.tasks.filter(t => t.folder_id === folder.id || after.tasks.some(r => r.id === t.parent_id && r.folder_id === folder.id)) as unknown as Row[];
  assert.deepEqual(view(mine), view(p.rows.tasks as unknown as Row[]));
  const rep = (r: { title: string; memo: string | null; time: string | null; checklist: unknown; rule: unknown; start_date: string; ends: unknown }) =>
    ({ title: r.title, memo: r.memo, time: r.time, checklist: r.checklist, rule: r.rule, start_date: r.start_date, ends: r.ends });
  assert.deepEqual(after.repeats.filter(r => r.folder_id === folder.id).map(rep), p.rows.repeats.map(rep));
  const occ = (o: { day: string; status: string }) => [o.day, o.status];
  assert.deepEqual(after.occurrences.filter(o => after.repeats.some(r => r.id === o.repeat_id && r.folder_id === folder.id)).map(occ), p.rows.occurrences.map(occ));
  // spot checks of what both wrote
  const t = (title: string) => mine.find(r => r.title === title)!;
  assert.deepEqual(t('계약일').own_values, { milestone: true, base: { id: t('이삿날').id, gap: { months: -1, days: 0 } } });
  assert.equal(t('계약일').do_date, '2027-02-10');
  assert.deepEqual(t('잔금 준비').own_values, { base: { id: t('계약일').id, gap: { months: 0, days: 7 } } });
  assert.deepEqual(t('짐 싸기').own_values, { duration: '이틀', base: { id: t('이삿날').id, gap: { months: 0, days: -14 } }, section: '이사 전' });
  assert.equal(t('짐 싸기').memo, '큰 짐부터');
  assert.equal(t('송별회').do_date, '2026-12-28');
  // no import row, no origin: an ordinary folder
  assert.equal(after.imports.length, 0);
  assert.ok(result.ops.every(op => !JSON.stringify(op).includes('import_id')));
  assert.deepEqual([result.tasks, result.repeats, result.placed], [8, 1, 6]);
});

test('one command, one 되돌리기: the store puts the folder in and its undo takes it all back', async () => {
  const { createTuStore } = await import('../store/create-store');
  const { memoryDatabase } = await import('../store/idb');
  const store = await createTuStore({ owner: 'synthetic-put-v14', database: memoryDatabase({ durable: true }), autoSync: false, now: () => stamp,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} } as never);
  try {
    const result = putV14Ops({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() }, { draft, choice, folderName: '이사', today }, stamp);
    assert.equal(result.firstOpId, result.ops[0].opId);
    assert.equal(result.ops[0].kind, 'folder.put');
    await store.commitOps(result.ops);
    const live = () => store.getTasks().filter(t => !t.deleted_at);
    assert.ok(store.getFolders().some(f => f.id === result.folderId && !f.deleted_at));
    assert.equal(live().length, 8);
    const move = live().find(t => t.title === '이삿날')!;
    const packOwn = live().find(t => t.title === '짐 싸기')!.own_values as Record<string, unknown> | null;
    assert.deepEqual(packOwn?.base, { id: move.id, gap: { months: 0, days: -14 } }, 'links survive the store');
    await store.undo({ firstOpId: result.firstOpId });
    assert.ok(!store.getFolders().some(f => f.id === result.folderId && !f.deleted_at), 'the folder is gone');
    assert.equal(live().length, 0);
    assert.equal(store.getRepeats().filter(r => !r.deleted_at).length, 0);
  } finally { store.close(); }
});

test('the refusals of an import: invalid draft or choice, taken folder name, nothing taken, too many', () => {
  const none = { folders: [], tasks: [], repeats: [] };
  const reason = (f: () => unknown) => { try { f(); return 'none'; } catch (e) { return e instanceof PlanPutError ? e.reason : 'other'; } };
  const put = (patch: Partial<Parameters<typeof putV14Ops>[1]>, current = none) => () => putV14Ops(current, { draft, choice, folderName: '새 폴더', today, ...patch });
  assert.equal(reason(put({})), 'none');
  assert.equal(reason(put({ folderName: ' 이사 ' }, { ...none, folders: [{ id: newFolderId(), title: '이사', parent_id: null, deleted_at: null }] as never })), 'folder-name');
  assert.equal(reason(put({ folderName: '' })), 'invalid');
  assert.equal(reason(put({ folderName: 'a\nb' })), 'invalid');
  assert.equal(reason(put({ today: '2026-13-01' })), 'invalid');
  assert.equal(reason(put({ draft: { ...draft, owner } as never })), 'invalid', 'a key no one knows');
  assert.equal(reason(put({ draft: { ...draft, anchors: [1, 2, 3, 4].map(i => ({ key: 'k' + i, label: 'x' })) } })), 'invalid', '4 이정표');
  assert.equal(reason(put({ choice: { ...choice, anchors: { other: '2027-03-10' } } })), 'invalid', 'a choice that does not fit the draft');
  assert.equal(reason(put({ choice: { ...choice, selected: ['step-nope'], past: {} } })), 'invalid');
  assert.equal(reason(put({ choice: { ...choice, past: { 'step-1': { action: 'date', day: '2026-11-30' } } } })), 'invalid', 'a picked day before today');
  assert.equal(reason(put({ choice: { ...choice, selected: ['step-1'], past: { 'step-1': { action: 'omit' } } } })), 'empty');
  assert.equal(reason(put({}, { ...none, folders: Array.from({ length: 1000 }, (_, i) => ({ id: 'f' + i, title: 'f' + i, parent_id: null, deleted_at: null })) as never })), 'limit');
  assert.equal(reason(put({}, { ...none, tasks: { length: 49995 } as never })), 'limit');
  void newOpId;
});

// ───────── Codex next1 r1 FIX 1: a new folder is one command or none ─────────
async function withStore(run: (store: Awaited<ReturnType<typeof import('../store/create-store').createTuStore>>) => Promise<void>) {
  const { createTuStore } = await import('../store/create-store');
  const { memoryDatabase } = await import('../store/idb');
  const store = await createTuStore({ owner: 'synthetic-put-v14-' + crypto.randomUUID(), database: memoryDatabase({ durable: true }), autoSync: false, now: () => stamp,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: () => null, setItem() {}, removeItem() {} }, tabs: {} } as never);
  try { await run(store); } finally { store.close(); }
}
/** n undated plain steps (each one task.put), or n steps counted from one 이정표 (task.put + task.set extra each). */
const many = (n: number, linked = false): FlowDraftV14 => ({
  title: '큰 폴더', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  ...(linked ? { anchors: [{ key: 'm1', label: '기준 날' }] } : {}),
  steps: Array.from({ length: n }, (_, i) => step('step-' + (i + 1), '할 일 ' + (i + 1),
    linked ? { when: { unit: 'day', offset: -(i % 300) }, anchorKey: 'm1' } : { when: { unit: 'none', offset: 0 } })),
});
const takeAll = (d: FlowDraftV14, anchors?: Record<string, string>): TakeChoiceV14 =>
  ({ anchor: null, selected: d.steps.map(s => s.id), past: {}, ...(anchors ? { anchors } : {}) });
const reasonOf = (f: () => unknown) => { try { f(); return 'none'; } catch (e) { return e instanceof PlanPutError ? e.reason : 'other'; } };

test('FIX 1: 499 plain tasks are 500 operations, one command; the store puts them in and one 되돌리기 takes all back', async () => {
  await withStore(async store => {
    const d = many(499);
    const result = putV14Ops({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() }, { draft: d, choice: takeAll(d), folderName: '큰 폴더', today }, stamp);
    assert.equal(result.ops.length, 500);
    await store.commitOps(result.ops);
    assert.equal(store.getTasks().filter(t => !t.deleted_at && t.folder_id === result.folderId).length, 499);
    assert.equal(store.canUndoCommand({ firstOpId: result.firstOpId }), true);
    await store.undo({ firstOpId: result.firstOpId });
    assert.ok(!store.getFolders().some(f => f.id === result.folderId && !f.deleted_at));
    assert.equal(store.getTasks().filter(t => !t.deleted_at).length, 0, 'not one task left outside a folder');
  });
});

test('FIX 1: past one command (500 tasks = 501 operations, 이정표 + 249 linked = 501, or the batch size) nothing is made', async () => {
  await withStore(async store => {
    const current = () => ({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() });
    const d500 = many(500);
    assert.equal(reasonOf(() => putV14Ops(current(), { draft: d500, choice: takeAll(d500), folderName: '큰 폴더', today }, stamp)), 'too-big');
    const linked = many(249, true);
    // (the 이정표 far enough ahead that no step is over and moved off its link)
    assert.equal(reasonOf(() => putV14Ops(current(), { draft: linked, choice: takeAll(linked, { m1: '2028-06-30' }), folderName: '큰 폴더', today }, stamp)), 'too-big');
    const fits = many(248, true);
    assert.equal(putV14Ops(current(), { draft: fits, choice: takeAll(fits, { m1: '2028-06-30' }), folderName: '큰 폴더', today }, stamp).ops.length, 499);
    // few operations, but each memo long: over the batch size (checkCommand's TU_BATCH_TARGET_BYTES)
    const heavy: FlowDraftV14 = { ...many(30), steps: many(30).steps.map(s => ({ ...s, description: '가'.repeat(20000) })) };
    assert.equal(reasonOf(() => putV14Ops(current(), { draft: heavy, choice: takeAll(heavy), folderName: '큰 폴더', today }, stamp)), 'too-big');
    // nothing was written
    assert.equal(store.getFolders().length, 0);
    assert.equal(store.getTasks().length, 0);
  });
});

// ───────── Codex next1 r1 FIX 3: the year picked for a 박힌 날짜 is the year saved ─────────
test('FIX 3: choice.years places a 박힌 날짜 on the year picked (rule \'라\' otherwise); a year for a step with no 박힌 날짜 is refused', () => {
  const none = { folders: [], tasks: [], repeats: [] };
  const base = putV14Ops(none, { draft, choice, folderName: 'a', today }, stamp);
  const party = (ops: typeof base.ops) => (ops.find(op => op.kind === 'task.put' && op.row.title === '송별회') as Extract<TuOp, { kind: 'task.put' }>).row.do_date;
  assert.equal(party(base.ops), '2026-12-28');
  const picked = putV14Ops(none, { draft, choice: { ...choice, years: { 'step-2': 2027 } }, folderName: 'a', today }, stamp);
  assert.equal(party(picked.ops), '2027-12-28');
  // the fixed repeat's series starts on its picked year too
  const plant = putV14Ops(none, { draft, choice: { ...choice, past: {}, years: { 'step-1': 2027 } }, folderName: 'a', today }, stamp);
  assert.equal((plant.ops.find(op => op.kind === 'repeat.put') as Extract<TuOp, { kind: 'repeat.put' }>).row.start_date, '2027-12-01');
  assert.equal(reasonOf(() => putV14Ops(none, { draft, choice: { ...choice, years: { 'step-3': 2027 } }, folderName: 'a', today }, stamp)), 'invalid');
});
