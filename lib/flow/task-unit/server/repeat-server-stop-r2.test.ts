// 반복 지울지 멈출지 r2 (12/8, Codex review FIX 9): one rule on every server path. A repeat that would go to the trash, or out
// of it for good, while a round row, record note or time block is on it is stopped instead (repeat/stop-day holdsRecord;
// SQL flowme_private.tu_repeat_holds_v1, repeat-stop-sql.test.ts). One test per finding (P0-1 … P2-2); synthetic rows only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { FlowDraftV14, FlowStepV14, TakeChoiceV14 } from '../flow/types';
import { putV14Ops } from '../flow/put-v14';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuRepeat } from '../model/stage3';
import type { TuRows } from '../model/types';
import { NO_RECORDS, repeatDeletedNow, repeatDeleteSub, repeatEndLine, repeatRecords, repeatStopDay } from '../repeat/stop-day';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import type { TuTransport } from '../store/sender';
import { memoryFlow } from './flow-handler';
import { planFlow } from './flow-plan';
import { TuMemoryBackend } from './memory-backend';

const OWNER = 'owner-r2', TODAY = '2026-12-08', CLOCK = Date.parse('2026-12-08T01:00:00Z'), DAY = 86400000;
const root = path.resolve(__dirname, '../../../..');
const src = (p: string) => readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
type Internals = { accounts: Map<string, { s3: Map<string, object>; seq: number }> };

function server(owners = [OWNER], start = CLOCK) {
  const clock = { now: start };
  const db = new TuMemoryBackend(owners, () => clock.now);
  const rows = (owner = OWNER): TuRows => { const r = db.handle(owner, { kind: 'pull', cursor: 0, max: 5000 }); assert.ok(r.ok); return (r.value as { rows: TuRows }).rows; };
  const repeat = (id: string, owner = OWNER) => rows(owner).repeats?.find(r => r.id === id);
  const raw = (ops: TuOp[], owner = OWNER, deviceId = newDeviceId()) => {
    const r = db.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId,
      commands: [{ cmdId: newCmdId(), ops }] } });
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { results: { result: string; reason?: string }[] }).results;
  };
  return { db, clock, rows, repeat, raw };
}
async function device(db: TuMemoryBackend, now = CLOCK) {
  const storage = new Map<string, string>();
  const transport: TuTransport = async r => db.handle(OWNER, r);
  return createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => now, online: () => true,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport, wait: async () => {},
  });
}
type Store = Awaited<ReturnType<typeof device>>;
const drain = async (s: Store) => { for (let i = 0; i < 4; i++) await s.flush(); };
const putRepeat = (id: string, title: string, start = '2026-12-01', at = CLOCK) =>
  ({ id, opId: newOpId(), at, kind: 'repeat.put', row: { title, rule: { freq: 'daily' }, start_date: start, ends: { kind: 'none' } } }) as TuOp;
const note = (id: string, day: string, text: string, at = CLOCK) =>
  ({ id, opId: newOpId(), at, kind: 'note.put', target: 'repeat', day, expected: null, values: { note: text } }) as TuOp;
const purge = (raw: ReturnType<typeof server>['raw'], at: number, owner = OWNER) => raw([{ id: 'account', opId: newOpId(), at, kind: 'trash.purge' } as TuOp], owner)[0].result;
const notesOn = (rows: TuRows, id: string) => (rows.recordNotes ?? []).filter(n => n.target_id === id && !n.deleted_at).map(n => n.fields.note);

/** 가져온 Flow 하나: 화요일마다 읽기 (기준 날 하루만, untilOffset 0), as Codex's repro. */
const READING = { title: '주간 확인', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', authorLabel: '',
  steps: [{ id: 'weekly', title: '화요일 독서', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: 0 }, time: null,
    dueOffset: null, subchecks: [], repeat: { rule: { freq: 'weekly', weekdays: [2] }, count: null, untilOffset: 0 } }] };

test('P0-1: a Flow 기준 날 change that leaves a weekly step no day stops its repeat holding a memo only (plan and server); 31 days of 휴지통 비우기 keep it', () => {
  const author = 'owner-author', taker = 'owner-taker', older = 'owner-older';
  const { db, clock, rows, repeat, raw } = server([author, taker, older], Date.parse('2026-12-08T12:00:00+09:00'));
  const flow = (owner: string, body: object) => memoryFlow(db, owner, { requestId: randomUUID(), epoch: 1, ...body }, clock.now);
  const folderId = 'folder-' + randomUUID();
  assert.equal(raw([{ kind: 'folder.put', id: folderId, opId: newOpId(), at: clock.now, row: { title: '합성 폴더', sort_key: 'A' } } as TuOp], author)[0].result, 'applied');
  const draft = flow(author, { kind: 'draft.create', draft: READING, folderId });
  flow(author, { kind: 'flow.publish', flowId: draft.flowId, base: draft.flows[0].seq, confirmed: true });
  const take = (owner: string) => {
    const got = flow(owner, { kind: 'import.create', flowId: draft.flowId, versionId: draft.versionId, folderName: '독서', today: TODAY,
      choice: { anchor: TODAY, selected: ['weekly'], past: {} } });
    const id = rows(owner).repeats![0].id;
    // A memo of its own on the round (no round row): the kind the note prune trigger took with a purged repeat.
    assert.equal(raw([note(id, TODAY, '한 장 읽음', clock.now)], owner)[0].result, 'applied');
    return { imp: got.imports[0], id };
  };
  // The plan reads the memo (tu_flow_read_v2 recordHolders): the repeat stops from today, the step is a task with no date.
  const mine = take(taker);
  flow(taker, { kind: 'import.anchor', importId: mine.imp.id, base: mine.imp.seq, anchor: '2026-12-09', today: TODAY });
  assert.deepEqual([repeat(mine.id, taker)?.deleted_at, repeat(mine.id, taker)?.stopped_on], [null, TODAY], 'stopped, not trashed');
  assert.ok(rows(taker).tasks.some(t => t.title === '화요일 독서' && t.do_unit === 'none' && !t.deleted_at), 'the step goes on as a task with no date');
  // A plan that did not read it (tu_flow_read_v1 has no recordHolders) trashes it; the server's write stops it instead.
  const theirs = take(older);
  const s = db.flowSnapshot(older);
  delete s.recordHolders;
  const request = { kind: 'import.anchor', importId: theirs.imp.id, base: theirs.imp.seq, anchor: '2026-12-09', today: TODAY, requestId: randomUUID(), epoch: 1 } as const;
  const p = planFlow(s, request, null, clock.now);
  assert.ok(p.rows.repeats.find(r => r.id === theirs.id)?.deleted_at, 'this plan sends it to the trash');
  db.commitFlow(older, p, request.requestId, 'a'.repeat(64), request.kind);
  assert.deepEqual([repeat(theirs.id, older)?.deleted_at, repeat(theirs.id, older)?.delete_batch, repeat(theirs.id, older)?.stopped_on], [null, null, TODAY]);
  // 31 days on, 휴지통 비우기 on both accounts: the memos stay.
  clock.now += 31 * DAY + 1;
  for (const [owner, id] of [[taker, mine.id], [older, theirs.id]]) {
    purge(raw, clock.now, owner);
    assert.ok(repeat(id, owner), 'the repeat stays');
    assert.deepEqual(notesOn(rows(owner), id), ['한 장 읽음']);
  }
});

test('P0-2: a repeat holding a memo already in the trash (an older server took it there) comes back stopped from its delete day when 휴지통 비우기 reaches it', () => {
  const { db, clock, rows, repeat, raw } = server();
  const keep = newRepeatId(), empty = newRepeatId(), folder = 'folder-' + randomUUID();
  const inFolder = putRepeat(keep, '보존') as TuOp & { row: object };
  assert.deepEqual(raw([{ kind: 'folder.put', id: folder, opId: newOpId(), at: CLOCK, row: { title: '지운 폴더', sort_key: 'A' } } as TuOp,
    { ...inFolder, row: { ...inFolder.row, folder_id: folder } } as TuOp, putRepeat(empty, '빈 반복')]).map(r => r.result), ['applied', 'applied', 'applied']);
  assert.equal(raw([note(keep, '2026-12-05', '보존할 메모')])[0].result, 'applied');
  // As next15 left it after 폴더 지우기: the folder and the repeat in the trash, the memo on it (no rule then).
  assert.equal(raw([{ kind: 'folder.delete', id: folder, opId: newOpId(), at: CLOCK, base: 999, withTasks: true, deleteBatch: 'folder-batch' } as TuOp])[0].result, 'applied');
  const account = (db as unknown as Internals).accounts.get(OWNER)!, stamp = new Date(CLOCK).toISOString();
  account.s3.set('repeat:' + keep, { ...repeat(keep)!, deleted_at: stamp, delete_batch: 'folder-batch', seq: ++account.seq, updated_at: stamp });
  assert.equal(raw([{ id: keep, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(keep)!.seq, deleteBatch: newBatchId() } as TuOp])[0].result, 'noop',
    'a delete sent again finds it in the trash already');
  assert.equal(raw([{ id: empty, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(empty)!.seq, deleteBatch: newBatchId() } as TuOp])[0].result, 'applied');
  clock.now = CLOCK + 31 * DAY;
  assert.equal(purge(raw, clock.now), 'noop', 'nothing is due yet');
  assert.ok(repeat(keep)!.deleted_at, 'before its 31 days it stays in the trash (it can still be put back by hand)');
  clock.now = CLOCK + 31 * DAY + 1;
  assert.equal(purge(raw, clock.now), 'applied');
  const back = repeat(keep)!;
  assert.deepEqual([back.deleted_at, back.delete_batch, back.stopped_on, back.folder_id], [null, null, TODAY, null],
    'back, stopped from the day it was deleted, out of the folder that went');
  assert.deepEqual(notesOn(rows(), keep), ['보존할 메모']);
  assert.equal(repeat(empty), undefined, 'the empty one is purged');
  assert.equal(purge(raw, clock.now + DAY), 'noop');
});

const TODAY6 = '2026-12-06', CLOCK6 = Date.parse('2026-12-06T01:00:00Z');
const step = (id: string, title: string, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({ id, title, description: '', completion: '', sourceUrl: '', caution: '',
  when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra });
/** 시안 v6 A (as item6-anchor-series.test.ts): 시험 날 with 단어 외우기 ×7 from −7. */
const EXAM: FlowDraftV14 = {
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', anchors: [{ key: 'm1', label: '시험 날' }],
  steps: [step('step-1', '단어 외우기', { when: { unit: 'day', offset: -7 }, anchorKey: 'm1', time: '07:30', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 7 } })],
};
const WAITING: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: EXAM.steps.map(s => s.id), past: {} };

test('P1-1: an 이정표 move from a device that had not read today\'s memo is refused whole; placed again with it, the old repeat stops tomorrow and stays in the series\' past', async () => {
  const { db, rows } = server([OWNER], CLOCK6);
  const a = await device(db, CLOCK6), b = await device(db, CLOCK6);
  try {
    const put = putV14Ops({ folders: a.getFolders(), tasks: a.getTasks(), repeats: a.getRepeats() }, { draft: EXAM, choice: WAITING, folderName: '시험', today: TODAY6 },
      CLOCK6, undefined, { series: true });
    await a.commitOps(put.ops);
    const ms = a.getTasks().find(t => t.title === '시험 날')!.id;
    const move = (date: string): TuOp => {
      const t = a.getTask(ms)!;
      return { kind: 'task.move', id: ms, opId: newOpId(), at: CLOCK6, base: t.seq, today: TODAY6, sort_key: t.sort_key, to: { do_unit: 'day', do_date: date, do_time: null } } as TuOp;
    };
    await drain(a);
    await a.commitOps([move('2026-12-10')]);
    await drain(a); await drain(b);
    const old = a.getRepeats().find(r => r.title === '단어 외우기' && !r.deleted_at && !r.stopped_on)!;
    await b.commitOps([note(old.id, TODAY6, '오늘 한 장', CLOCK6)]);
    await drain(b);
    // A has not read B's memo: its move deletes the old repeat and leaves it out of the past list.
    await a.commitOps([move('2026-12-20')]);
    await drain(a);
    const server1 = rows();
    assert.equal(server1.tasks.find(t => t.id === ms)?.do_date, '2026-12-10', 'refused whole');
    assert.deepEqual([server1.repeats!.find(r => r.id === old.id)?.deleted_at, server1.repeats!.find(r => r.id === old.id)?.stopped_on], [null, null]);
    assert.equal(server1.anchorSeries!.find(s => !s.deleted_at)?.projection_id, old.id);
    assert.deepEqual(notesOn(server1, old.id), ['오늘 한 장']);
    assert.equal(a.getHeld().length, 1, 'held on A (저장 못 한 변경), as next15 did');
    // Placed again with the memo read: stopped tomorrow (today holds a record), and kept in the past list.
    await a.commitOps([move('2026-12-20')]);
    await drain(a);
    const server2 = rows(), series = server2.anchorSeries!.find(s => !s.deleted_at)!;
    assert.equal(server2.tasks.find(t => t.id === ms)?.do_date, '2026-12-20');
    assert.deepEqual([server2.repeats!.find(r => r.id === old.id)?.deleted_at, server2.repeats!.find(r => r.id === old.id)?.stopped_on], [null, '2026-12-07']);
    assert.ok(Array.isArray(series.ext.past) && series.ext.past.includes(old.id));
    assert.deepEqual(notesOn(server2, old.id), ['오늘 한 장']);
  } finally { a.close(); b.close(); }
});

test('P1-2: an imported repeat a Flow write changed (no device on it) is refused to a delete sent with the older version, as the SQL now reads it', () => {
  const author = 'owner-author', taker = 'owner-taker';
  const { db, clock, repeat, rows, raw } = server([author, taker], Date.parse('2026-12-08T12:00:00+09:00'));
  const flow = (owner: string, body: object) => memoryFlow(db, owner, { requestId: randomUUID(), epoch: 1, ...body }, clock.now);
  const folderId = 'folder-' + randomUUID();
  raw([{ kind: 'folder.put', id: folderId, opId: newOpId(), at: clock.now, row: { title: '합성 폴더', sort_key: 'A' } } as TuOp], author);
  const draft = flow(author, { kind: 'draft.create', draft: READING, folderId });
  flow(author, { kind: 'flow.publish', flowId: draft.flowId, base: draft.flows[0].seq, confirmed: true });
  const got = flow(taker, { kind: 'import.create', flowId: draft.flowId, versionId: draft.versionId, folderName: '독서', today: TODAY,
    choice: { anchor: TODAY, selected: ['weekly'], past: {} } });
  const before = rows(taker).repeats![0];
  flow(taker, { kind: 'import.anchor', importId: got.imports[0].id, base: got.imports[0].seq, anchor: '2026-12-15', today: TODAY });
  const after = repeat(before.id, taker)!;
  assert.ok(after.seq > before.seq && !(after.groups as { change?: unknown }).change, 'moved by the Flow write: no device on it');
  const refused = raw([{ id: before.id, opId: newOpId(), at: clock.now, kind: 'repeat.delete', base: before.seq, deleteBatch: newBatchId() } as TuOp], taker);
  assert.deepEqual(refused.map(r => [r.result, r.reason]), [['rejected', 'exists']]);
  assert.equal(repeat(before.id, taker)?.deleted_at, null);
  // The SQL shared body reads it the same way now (IS DISTINCT FROM; tu_dispatch_stage3 unchanged): repeat-stop-sql.test.ts.
  assert.match(src('supabase/migrations/20261208150000_flowme_tu_repeat_stop_v1.sql'), /r\.groups#>>'\{change,d\}' is distinct from batch->>'deviceId'/);
});

test('P1-3: B wrote a memo and 500 other repeats; A\'s delete is answered over two pull pages and A still says the server stopped it', async () => {
  const { db, repeat, raw } = server();
  const a = await device(db), b = await device(db);
  try {
    const walk = newRepeatId();
    await a.commitOps([putRepeat(walk, '걷기')]);
    await drain(a); await drain(b);
    await b.commitOps([note(walk, '2026-12-05', '발목 조심')]);
    await drain(b);
    for (let n = 0; n < 2; n++) raw(Array.from({ length: 250 }, (_, i) => putRepeat(newRepeatId(), '다른 반복 ' + (n * 250 + i))));
    await a.commitOps([{ id: walk, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: a.getRepeats().find(r => r.id === walk)!.seq, deleteBatch: newBatchId() } as TuOp]);
    await drain(a);
    assert.deepEqual([repeat(walk)?.deleted_at, repeat(walk)?.stopped_on], [null, TODAY]);
    assert.equal(a.getRepeats().length, 501, 'both pages read');
    assert.deepEqual([a.getSyncNotice()?.kind, a.getSyncNotice()?.taskId], ['repeat-kept', walk]);
  } finally { a.close(); b.close(); }
});

test('P1-4: the notice after 반복 지우기 says what the server did once it answered', () => {
  const live = { deleted_at: null, stopped_on: TODAY } as Pick<TuRepeat, 'deleted_at' | 'stopped_on'>;
  assert.equal(repeatDeletedNow(live), '기록이 있어서 지우지 않고 멈췄어요');
  assert.equal(repeatDeletedNow({ deleted_at: new Date(CLOCK).toISOString(), stopped_on: null }), '반복을 지웠어요');
  assert.equal(repeatDeletedNow(undefined), '반복을 지웠어요');
  // Both screens that send it give the notice that reading (D4Snackbar shows it once the change is sent): repeat-delete-notice.test.ts.
  for (const file of ['components/flow/task-unit/repeat/RepeatRowV4.tsx', 'components/flow/task-unit/today/TaskDetail.tsx'])
    assert.match(src(file), /settled: \(\) => repeatDeletedNow\(store\.getRepeats\(\)\.find\(r => r\.id === series\.id\)\)/, file);
});

test('P2-1: a time block alone is a record for the screens too (confirmations, 묶음 빼기 and 폴더 지우기 counts) and for the server', () => {
  const { db, rows, repeat, raw } = server();
  const id = newRepeatId();
  raw([putRepeat(id, '시간만')]);
  // The app writes time blocks on tasks only; a repeat's comes from elsewhere (synthetic row, as Codex's repro).
  const account = (db as unknown as Internals).accounts.get(OWNER)!, stamp = new Date(CLOCK).toISOString(), bid = 'block-' + randomUUID();
  account.s3.set('timeBlock:' + bid, { id: bid, target_type: 'repeat', target_id: id, day: TODAY, start_min: 600, minutes: 15, seq: ++account.seq, deleted_at: null,
    created_at: stamp, updated_at: stamp, at_ms: CLOCK, device_id: 'device-x' });
  const r = rows();
  assert.deepEqual(repeatRecords(id, r.occurrences ?? [], r.recordNotes ?? [], TODAY, r.timeBlocks ?? []), { any: true, today: true });
  assert.equal(repeatStopDay(repeat(id)!, r.occurrences ?? [], r.recordNotes ?? [], TODAY, r.timeBlocks ?? []), TODAY);
  assert.equal(raw([{ id, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(id)!.seq, deleteBatch: newBatchId() } as TuOp])[0].result, 'applied');
  assert.deepEqual([repeat(id)?.deleted_at, repeat(id)?.stopped_on], [null, TODAY]);
  // Every screen that reads it passes the store's time blocks.
  for (const [file, call] of [['components/flow/task-unit/repeat/RepeatRowV4.tsx', 'repeatRecords('], ['components/flow/task-unit/today/TaskDetail.tsx', 'repeatRecords('],
    ['components/flow/task-unit/repeat/RepeatList.tsx', 'repeatRecords('], ['components/flow/task-unit/folders/FolderV2Detail.tsx', 'repeatStopDay('],
    ['components/flow/task-unit/folders/FoldersView.tsx', 'repeatStopDay(']])
    assert.match(src(file), new RegExp(call.replace('(', '\\(') + '[^;]*?(getTimeBlocks|timeBlocks)'), file);
});

test('P2-2: an empty repeat goes to the trash and says so; one holding a record that has not started stops on its start and says that day', () => {
  assert.equal(repeatEndLine('delete', NO_RECORDS, TODAY, TODAY, '2026-12-01'), '반복을 휴지통으로 보내요.');
  assert.equal(repeatDeleteSub(NO_RECORDS, '2026-12-01', TODAY), '반복을 휴지통으로 보내요');
  const held = { any: true, today: false };
  assert.equal(repeatEndLine('delete', held, TODAY, TODAY, '2026-12-01'), '기록이 있어서 지우지 않고 멈춰요. 오늘부터 안 나오고 기록은 그대로 남아요.');
  assert.equal(repeatDeleteSub(held, '2026-12-01', TODAY), '기록이 있어서 지우지 않고 멈춰요');
  assert.equal(repeatEndLine('delete', held, TODAY, TODAY, '2026-12-09'), '12/9부터 멈춰요. 기록은 남아요.');
  assert.equal(repeatDeleteSub(held, '2026-12-09', TODAY), '12/9부터 멈춰요');
  // The server stops it there: a repeat starting 12/9 with a memo written ahead, deleted on 12/8.
  const { repeat, raw } = server();
  const id = newRepeatId();
  raw([putRepeat(id, '내일부터', '2026-12-09'), note(id, '2026-12-09', '미리 적은 준비물')]);
  raw([{ id, opId: newOpId(), at: CLOCK, kind: 'repeat.delete', base: repeat(id)!.seq, deleteBatch: newBatchId() } as TuOp]);
  assert.deepEqual([repeat(id)?.deleted_at, repeat(id)?.stopped_on], [null, '2026-12-09']);
  assert.match(src('components/flow/task-unit/repeat/RepeatRowV4.tsx'), /sub: repeatDeleteSub\(held, series\.start_date, today\)/);
});
