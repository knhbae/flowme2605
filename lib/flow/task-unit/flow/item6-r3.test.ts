// 날짜 미정 일정 보관 r3 (Codex item6 r2 FIX, 12/7): one check per finding an r3 rule closed. The SQL ones are in
// server/anchor-series-sql.test.ts ('r3 rule 4', 'r3 (Codex r2 precheck)', 'r3 rules 1, 2, 7 in SQL'); #2 whole-held and
// #19 stale are also in item6-r2.test.ts (FIX 2, FIX 19). Synthetic rows only (no real account, no operations DB).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowDraftV14, FlowPublic, FlowStepV14, TakeChoiceV14 } from './types';
import { putV14Ops } from './put-v14';
import { folderToFlowV14 } from './folder-to-flow';
import { createImport, editImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newSeriesId, newTaskId, newTimeBlockId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuAnchorSeriesDraft } from '../model/anchor-series';
import type { TuRows } from '../model/types';
import { readBase, readChecks } from '../model/task-base';
import { anchorPickOps, seriesRecords, type SeriesRuleData } from '../compute/anchor-series-rule';
import { occurrencesBetween } from '../repeat/engine';
import { planSectionRemove } from '../../../../components/flow/task-unit/v14-view';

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
    step('step-3', '수험표 챙기기', { when: { unit: 'day', offset: -1 }, anchorKey: 'm1' }),
  ],
};
const waiting: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: draft.steps.map(s => s.id), past: {} };
const dated = (day: string): TakeChoiceV14 => ({ ...waiting, anchors: { m1: day } });
const publicOf = (d: FlowDraftV14) => ({ ...d, flowId: 'flow-synthetic', versionId: 'fver-synthetic', number: 1, publishedAt: '2026-12-01T00:00:00Z' }) as unknown as FlowPublic;
const flow = publicOf(draft);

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
const putTask = (id: string, title: string, date: string | null): TuOp =>
  ({ kind: 'task.put', id, opId: newOpId(), at: CLOCK, row: { title, do_unit: date ? 'day' : 'none', do_date: date, do_time: null, sort_key: 'a' + title.length } } as TuOp);
const occDone = (repeatId: string, day: string): TuOp =>
  ({ kind: 'occ.put', id: repeatId, opId: newOpId(), at: CLOCK, base: 0, day, value: { status: 'done', percent: 100, done_on: TODAY } } as TuOp);
const liveSeries = (store: Store) => (store.getAnchorSeries?.() ?? []).filter(s => !s.deleted_at);
const liveRepeats = (store: Store) => store.getRepeats().filter(r => !r.deleted_at && !r.stopped_on);
const dataOf = (store: Store): SeriesRuleData => ({ series: store.getAnchorSeries?.() ?? [], getTask: store.getTask, tasks: () => store.getTasks(),
  getRepeat: id => store.getRepeats().find(r => r.id === id), records: id => seriesRecords(id, store.getOccurrences(), []) });
async function put(a: Store, d: FlowDraftV14, choice: TakeChoiceV14) {
  const out = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft: d, choice, folderName: '시험', today: TODAY },
    CLOCK, undefined, { series: true });
  await a.commitOps(out.ops);
  return a.getTasks().find(t => t.title === '시험 날')!.id;
}
const sendOf = (a: Store) => folderToFlowV14({ folder: a.getFolders().find(f => f.title === '시험')!, tasks: a.getTasks(), repeats: a.getRepeats(), series: a.getAnchorSeries?.() ?? [] });

test('#1 ① (rule 1): undoing a task made here keeps it when another device put a time block on it', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    const id = newTaskId();
    await a.commitOps([putTask(id, '장보기', '2026-12-08')]);
    await a.flush();
    const block = { kind: 'block.put', id: newTimeBlockId(), opId: newOpId(), at: CLOCK, target: 'task', targetId: id, day: '2026-12-08', start: 900, minutes: 60 } as TuOp;
    assert.equal(apply([block])[0].result, 'applied', "B's block");
    await a.undo();
    await a.flush(); await a.flush();
    assert.ok(rows().tasks.some(t => t.id === id && !t.deleted_at), 'the task stays (its delete would take the block along)');
    assert.ok((rows().timeBlocks ?? []).some(b => b.target_id === id && !b.deleted_at), "B's block stays");
    assert.equal(a.getSyncNotice()?.kind, 'kept-other');
  } finally { a.close(); }
});

test('#1 ② (rule 1): 가져오기 되돌리기 never takes a repeat another device made with 이후 바꾸기, nor its 이정표', async () => {
  const { db, plan, commit } = server();
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: dated('2026-12-15'), folderName: '시험', today: TODAY }, STAMP, undefined, true);
  commit(p, 'import.create');
  const b = await device(db);
  try {
    await b.flush();
    const words = liveRepeats(b).find(r => r.title === '단어 외우기')!;
    const { id: _i, seq: _q, created_at: _c, updated_at: _u, deleted_at: _d, ext: _x, delete_batch: _b, origin: _o, groups: _g, stopped_on: _s, prev_repeat_id: _p, ...row } = words;
    const newId = newRepeatId();
    await b.commitOps([{ kind: 'repeat.split', id: words.id, opId: newOpId(), at: CLOCK, base: words.seq, day: '2026-12-10', newId,
      row: { ...row, title: '영어 단어 외우기', start_date: '2026-12-10' } } as TuOp]);
    await b.flush();
    const s = db.flowSnapshot('owner-6');
    assert.ok(s.repeats.some(r => r.id === newId && !r.deleted_at), "B's new repeat");
    const undo = plan();
    editImport(s, undo, s.imports[0], { kind: 'import.undo', importId: s.imports[0].id } as never, STAMP, undefined, true);
    assert.ok(!undo.rows.repeats.some(r => r.id === newId && r.deleted_at), "B's repeat stays");
    assert.ok(!undo.rows.tasks.some(t => t.title === '시험 날' && t.deleted_at), 'its 이정표 stays');
    assert.ok(!(undo.rows.anchorSeries ?? []).some(x => x.projection_id === newId && x.deleted_at), 'its rule stays');
    assert.ok(undo.rows.tasks.some(t => t.title === '수험표 챙기기' && t.deleted_at), 'what nobody touched still goes');
  } finally { b.close(); }
});

test('#2, #19, r2 new P1 (rule 2): a new build with no series read yet classifies the refusal from the answer, holds it whole, shows none of it', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    const ms = newTaskId(), other = newTaskId();
    await a.commitOps([putTask(ms, '시험 날', null), putTask(other, '장보기', '2026-12-08')]);
    await a.flush();
    // another device keeps a rule on 시험 날 after A last read
    const row: TuAnchorSeriesDraft = { folder_id: null, anchor_task_id: ms, anchor_title: '시험 날', start_unit: 'day', start_offset: -7, end_count: 7, until_offset: null,
      definition: { title: '단어 외우기', memo: null, time: null, checklist: [], rule: { freq: 'daily' } }, projection_id: null, origin: null, ext: {} };
    assert.equal(apply([{ kind: 'series.put', id: newSeriesId(), opId: newOpId(), at: CLOCK, base: 0, row } as TuOp])[0].result, 'applied');
    assert.equal(liveSeries(a).length, 0, 'A has not read it');
    const asked = [move(a, ms, '2026-12-15'), move(a, other, '2026-12-09')];
    await a.commitOps(asked);
    await a.flush(); await a.flush();
    assert.deepEqual(a.getSyncNotice() && { kind: a.getSyncNotice()!.kind, taskId: (a.getSyncNotice() as { taskId?: string }).taskId,
      stale: (a.getSyncNotice() as { stale?: boolean }).stale }, { kind: 'series-refused', taskId: ms, stale: true }, 'read from the rows the answer brought');
    const r = rows();
    assert.equal(r.tasks.find(t => t.id === ms)!.do_date, null);
    assert.equal(r.tasks.find(t => t.id === other)!.do_date, '2026-12-08', 'never split');
    assert.equal(a.getHeld().length, 1);
    assert.ok(asked.every(op => a.getHeld()[0].ops.some(h => h.opId === op.opId)), 'its own op ids');
    assert.equal(a.getTask(other)!.do_date, '2026-12-08', 'the held command is not shown');
    assert.equal(a.getTask(ms)!.do_date, null);
  } finally { a.close(); }
});

test('#3 (rule 2): the server refuses a folder delete that does not carry its series; the store sends them together', async () => {
  const { db, rows, apply } = server();
  const a = await device(db);
  try {
    await put(a, draft, waiting);
    await a.flush();
    const folder = rows().folders.find(f => f.title === '시험')!;
    const bare = apply([{ kind: 'folder.delete', id: folder.id, opId: newOpId(), at: CLOCK, base: 1000, withTasks: false, deleteBatch: newCmdId() } as TuOp]);
    assert.deepEqual([bare[0].result, (bare[0] as { reason?: string }).reason], ['rejected', 'exists']);
    assert.ok(!rows().folders.find(f => f.id === folder.id)!.deleted_at);
    await a.deleteFolder(folder.id, false);
    await a.flush();
    assert.ok(rows().folders.find(f => f.id === folder.id)!.deleted_at, 'with its series it goes');
    assert.ok(rows().anchorSeries!.every(x => !x.deleted_at && x.folder_id === null), 'the series left the folder first');
  } finally { a.close(); }
});

test('#7 (rule 6): clearing the date stops the repeat from its first open day; the round done ahead keeps its row', async () => {
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await put(a, draft, waiting);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    assert.deepEqual([words.start_date, words.ends], ['2026-12-08', { kind: 'count', count: 7 }], '12/8 ~ 12/14');
    await a.commitOps([occDone(words.id, '2026-12-14')]);
    await a.commitOps([move(a, ms, null)]);
    const w = a.getRepeats().find(r => r.id === words.id)!;
    assert.ok(!w.deleted_at);
    assert.deepEqual(occurrencesBetween(w, '2026-12-06', '2026-12-31'), [], 'no open round 12/8 ~ 12/13 is left');
    assert.ok(a.getOccurrences().some(o => o.repeat_id === w.id && o.day === '2026-12-14' && o.status === 'done' && !o.deleted_at), 'the record stays');
  } finally { a.close(); }
});

test('#11 (rule 5): with series writes closed, a repeat its rule cannot place on the date picked is refused, not made a task', () => {
  const d: FlowDraftV14 = { ...draft, steps: [step('s-sat', '토요일 모의고사', { when: { unit: 'day', offset: -3 }, anchorKey: 'm1',
    repeat: { rule: { freq: 'weekly', weekdays: [6] }, untilOffset: -1, count: null } })] };
  // 12/16 (수): 12/13 ~ 12/15 holds no Saturday
  const choice: TakeChoiceV14 = { anchor: null, anchors: { m1: '2026-12-16' }, selected: ['s-sat'], past: {} };
  const { db, plan } = server();
  assert.throws(() => createImport(db.flowSnapshot('owner-6'), plan(), publicOf(d), { choice, folderName: '시험', today: TODAY }, STAMP), /series-off/);
  assert.throws(() => putV14Ops({ folders: [], tasks: [], repeats: [] }, { draft: d, choice, folderName: '시험', today: TODAY }, CLOCK),
    (e: unknown) => (e as { reason?: string }).reason === 'series-off');
  const open = plan();
  createImport(db.flowSnapshot('owner-6'), open, publicOf(d), { choice, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  assert.equal((open.rows.anchorSeries ?? []).length, 1, 'open: the rule is kept');
  assert.ok(!open.rows.tasks.some(t => t.title === '토요일 모의고사'), 'never a dateless task');
});

test('#14 (rule 5): a step whose start was left open, copied to my folder with 오늘, goes out with its start open again', async () => {
  const d: FlowDraftV14 = { ...draft, steps: [step('s-open', '짐 정리', { when: { unit: 'none', offset: 0 }, dueOffset: 14, anchorKey: 'm1' })] };
  const { db } = server();
  const a = await device(db);
  try {
    await put(a, d, { ...dated('2026-12-10'), selected: ['s-open'], early: 'today' });
    const t = a.getTasks().find(x => x.title === '짐 정리')!;
    assert.ok(t.do_date, 'my copy starts on a day of mine');
    const sent = sendOf(a).draft.steps.find(s => s.title === '짐 정리')!;
    assert.equal(sent.when.unit, 'none', 'the next person picks their start');
    assert.ok(!JSON.stringify(sent).includes(t.do_date!.slice(5)), 'my day is not in the link');
    assert.equal(sent.dueOffset, 14);
  } finally { a.close(); }
});

test('#15 (rule 8): in a folder of one-offs, an 이정표 deleted with no date keeps its followers linked; back on a day, it dates them', async () => {
  const d: FlowDraftV14 = { ...draft, steps: [draft.steps[2]] };
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await put(a, d, { ...waiting, selected: ['step-3'] });
    const ticket = () => a.getTasks().find(t => t.title === '수험표 챙기기' && !t.deleted_at)!;
    assert.equal(readBase(ticket().own_values)?.id, ms);
    await a.commitOps([del(a, ms)]);
    assert.equal(readBase(ticket().own_values)?.id, ms, 'the link stays');
    assert.ok(readChecks(ticket().own_values).includes('no-base'), "'기준 날이 지워졌어요' in the 확인 place");
    await a.commitOps(anchorPickOps(ms, '2026-12-24', dataOf(a), TODAY, CLOCK));
    assert.equal(ticket().do_date, '2026-12-23', 'back on 12/24, it dates the follower (−1)');
  } finally { a.close(); }
});

test('#16 (rule 8): 묶음 빼기 takes the 묶음\'s series and the repeat a placed one shows', async () => {
  const d: FlowDraftV14 = { ...draft, sections: [{ key: 'sec-1', label: '아침', anchorKey: null }],
    steps: draft.steps.map(s => (s.id === 'step-1' ? { ...s, sectionKey: 'sec-1' } : s)) };
  const { db } = server();
  const a = await device(db);
  try {
    const ms = await put(a, d, waiting);
    await a.commitOps([move(a, ms, '2026-12-15')]);
    const folder = a.getFolders().find(f => f.title === '시험')!;
    const words = liveRepeats(a).find(r => r.title === '단어 외우기')!;
    const series = liveSeries(a).filter(x => x.folder_id === folder.id);
    const plan = planSectionRemove(a.getTasks().filter(t => t.folder_id === folder.id), a.getRepeats().filter(r => r.folder_id === folder.id),
      a.getOccurrences(), '아침', undefined, series);
    assert.deepEqual(plan.openFlowRepeats.map(r => r.id), [words.id], 'the repeat it shows is in the 묶음');
    assert.deepEqual(plan.sectionSeries.map(x => x.id), series.filter(x => x.projection_id === words.id).map(x => x.id), 'its series');
    // what FolderV2Detail executeSectionRemove writes for them
    const batch = newCmdId();
    await a.commitOps([
      ...plan.openFlowRepeats.map(r => ({ kind: 'repeat.delete', id: r.id, opId: newOpId(), at: CLOCK, base: r.seq, deleteBatch: batch }) as TuOp),
      ...plan.sectionSeries.map(x => ({ kind: 'series.delete', id: x.id, opId: newOpId(), at: CLOCK, base: x.seq, deleteBatch: batch }) as TuOp),
    ]);
    assert.ok(!liveRepeats(a).some(r => r.title === '단어 외우기'));
    assert.ok(!sendOf(a).draft.steps.some(s => s.title === '단어 외우기'), '다시 보내기 does not bring it back');
    assert.ok(sendOf(a).draft.steps.some(s => s.title === '모의고사'), 'the rest stays');
  } finally { a.close(); }
});

test('#17 (rule 7): one active-rule count: deleted repeats do not count, a restore counts', () => {
  const { db, plan, commit } = server();
  const s = db.flowSnapshot('owner-6');
  const filler = (n: number, deleted: boolean) => Array.from({ length: n }, (_, i) =>
    ({ ...(s.repeats[0] ?? {}), id: 'repeat-fill-' + i, folder_id: null, deleted_at: deleted ? STAMP : null }) as never);
  createImport({ ...s, repeats: filler(5000, true) }, plan(), flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  const p = plan();
  createImport(s, p, flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  commit(p, 'import.create');
  const s1 = db.flowSnapshot('owner-6'), u = plan();
  editImport(s1, u, s1.imports[0], { kind: 'import.undo', importId: s1.imports[0].id } as never, STAMP, undefined, true);
  commit(u, 'import.undo');
  const s2 = db.flowSnapshot('owner-6');
  const restore = { kind: 'import.restore', importId: s2.imports[0].id } as never;
  assert.throws(() => editImport({ ...s2, repeats: [...s2.repeats, ...filler(4999, false)] }, plan(), s2.imports[0], restore, STAMP, undefined, true), /limit/,
    '4,999 + its 2 waiting rules');
  editImport(s2, plan(), s2.imports[0], restore, STAMP, undefined, true);
  assert.throws(() => putV14Ops({ folders: [], tasks: [], repeats: filler(4999, false) }, { draft, choice: waiting, folderName: '시험', today: TODAY }, CLOCK, undefined, { series: true }),
    (e: unknown) => (e as { reason?: string }).reason === 'limit');
  putV14Ops({ folders: [], tasks: [], repeats: filler(5000, true) }, { draft, choice: waiting, folderName: '시험', today: TODAY }, CLOCK, undefined, { series: true });
});

test('#18 (rule 1): a series comes back only with its 이정표: one deleted apart stays down after the import is undone and restored', async () => {
  const { db, plan, commit } = server();
  const p = plan();
  createImport(db.flowSnapshot('owner-6'), p, flow, { choice: waiting, folderName: '시험', today: TODAY }, STAMP, undefined, true);
  commit(p, 'import.create');
  const a = await device(db);
  try {
    await a.flush();
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    await a.commitOps([del(a, ms)]);
    await a.flush();
    const s1 = db.flowSnapshot('owner-6'), u = plan();
    editImport(s1, u, s1.imports[0], { kind: 'import.undo', importId: s1.imports[0].id } as never, STAMP, undefined, true);
    commit(u, 'import.undo');
    const s2 = db.flowSnapshot('owner-6'), back = plan();
    editImport(s2, back, s2.imports[0], { kind: 'import.restore', importId: s2.imports[0].id } as never, STAMP, undefined, true);
    assert.ok(!back.rows.tasks.some(t => t.id === ms && !t.deleted_at), 'the 이정표 deleted apart stays in the trash');
    assert.equal((back.rows.anchorSeries ?? []).filter(x => !x.deleted_at).length, 0, 'so its rules stay down');
    assert.ok(s2.tasks.some(t => t.title === '수험표 챙기기' && !t.deleted_at), 'a step changed since (its no-base mark) was kept by the undo');
  } finally { a.close(); }
});
