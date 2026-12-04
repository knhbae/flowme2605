import test from 'node:test';
import assert from 'node:assert/strict';
import { newOpId, newTaskId } from '../model/ids';
import { compareOrder } from '../model/sort-key';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore, type TuActiveStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { detachTask } from './commands';
import { detachTo, memoAppend, memoFits, nestTask, nestedPlace, promotedPlace, strayMemoTask, taskToMemo } from './line-kind';

// 줄 쓰기 v2.1: → 하위로 · ← 위로 · 메모 change the line being written; these are the commands that follow when it is left.
const owner = 'line-kind-synthetic', clock = Date.parse('2026-11-24T03:00:00Z'), today = '2026-11-24';
const place = { do_unit: 'day' as const, do_date: today, do_time: null, due_date: null, folder_id: null, parent_id: null };
/** apply requests wait while held (a slow or stalled save); pull reads what the server holds. */
const server = { backend: null as TuMemoryBackend | null, held: false, waiting: [] as (() => void)[] };
function release() { server.held = false; for (const go of server.waiting.splice(0)) go(); }
async function fixture(work: (s: TuActiveStore) => Promise<void>) {
  const backend = new TuMemoryBackend([owner], () => clock), storage = new Map<string, string>();
  server.backend = backend; server.held = false; server.waiting = [];
  const s = await createTuStore({ owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => clock,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { if (server.held && req.kind === 'apply') await new Promise<void>(go => server.waiting.push(go)); return backend.handle(owner, req); },
    wait: async () => {} });
  try { await work(s); } finally { s.close(); }
}
const settle = async (s: TuActiveStore) => { await s.flush(); assert.deepEqual(s.getHeld().map(h => h.reason), []); };
async function task(s: TuActiveStore, title: string, sort_key: string, extra: Partial<typeof place> = {}) {
  const id = newTaskId(); await s.putTask(id, { ...place, ...extra, title, sort_key }); await settle(s); return id;
}

test('→ 하위로: a written task becomes the last sub-task of the task above; its folder follows the parent', async () => {
  await fixture(async s => {
    const folder = 'folder-' + newTaskId().slice(5);
    await s.putFolder(folder, '집', 'K'); await settle(s);
    const p = await task(s, '빨래 돌리기', 'J', { folder_id: folder });
    const first = await task(s, '세제 사기', 'J5');
    await s.commitOps(nestTask(s, s.getTask(first)!, p, today)); await settle(s);
    const second = await task(s, '건조대 펴기', 'K', { folder_id: folder });
    await s.commitOps(nestTask(s, s.getTask(second)!, p, today)); await settle(s);
    const kids = s.getTasks().filter(t => t.parent_id === p && !t.deleted_at).sort(compareOrder);
    assert.deepEqual(kids.map(t => t.title), ['세제 사기', '건조대 펴기'], 'in the order they were nested');
    for (const kid of kids) assert.deepEqual([kid.folder_id, kid.do_unit, kid.do_date], [null, 'none', null]);
    assert.deepEqual(nestTask(s, s.getTask(first)!, p, today), [], 'already there');
    assert.throws(() => nestTask(s, s.getTask(p)!, first, today), /하위 할 일이 있는/);
  });
});

test('12/4 rule A: → 하위로 keeps a line\'s own day and time; the parent\'s day (no other time) or no date follows', async () => {
  await fixture(async s => {
    const p = await task(s, '보고서', 'J', { do_time: '09:00:00' } as never);
    const own = await task(s, '자료 찾기', 'K', { do_date: '2026-11-26', do_time: '14:30:00' } as never);
    const same = await task(s, '목차 적기', 'L');
    const none = await task(s, '표 그리기', 'M', { do_unit: 'none', do_date: null } as never);
    for (const id of [own, same, none]) { await s.commitOps(nestTask(s, s.getTask(id)!, p, today)); await settle(s); }
    const when = (id: string) => { const r = s.getTask(id)!; return [r.parent_id, r.do_unit, r.do_date, r.do_time]; };
    assert.deepEqual(when(own), [p, 'day', '2026-11-26', '14:30:00'], 'its own day and time stay');
    assert.deepEqual(when(same), [p, 'none', null, null], 'on the parent\'s day: follows');
    assert.deepEqual(when(none), [p, 'none', null, null]);
  });
});

test('← 위로 · 할 일로: a sub-task line becomes a task right after its parent, on the parent\'s day', async () => {
  await fixture(async s => {
    const p = await task(s, '여행 준비', 'J'); const q = await task(s, '다음 일', 'L');
    const kid = newTaskId(); const np = nestedPlace(s, p)!;
    await s.putTask(kid, { ...np, title: '여권 확인' }); await settle(s);
    const promoted = promotedPlace(s, p)!;
    assert.deepEqual([promoted.parent_id, promoted.do_unit, promoted.do_date], [null, 'day', today]);
    assert.ok(promoted.sort_key > s.getTask(p)!.sort_key && promoted.sort_key < s.getTask(q)!.sort_key, 'between the parent and the next task');
    await s.commitOps(detachTask(s, s.getTask(kid)!, today)); await settle(s);
    const row = s.getTask(kid)!;
    assert.deepEqual([row.parent_id, row.do_unit, row.do_date], [null, 'day', today]);
  });
});

test('메모: the line\'s text joins the memo of the task above as a new memo line, and its own task goes', async () => {
  await fixture(async s => {
    const p = await task(s, '빨래 돌리기', 'J');
    const line = await task(s, '수건은 따로', 'K');
    await s.commitOps(taskToMemo(s, s.getTask(line), p, '수건은 따로')); await settle(s);
    assert.equal(s.getTask(p)!.memo, '수건은 따로');
    assert.ok(!s.getTasks().some(t => t.id === line && !t.deleted_at), 'the line\'s own task is gone');
    // A line typed but not saved yet: its input is taken with the memo, so no task is made for it.
    const fresh = newTaskId(), entry = { text: '흰 옷 먼저', caret: 5, base: 0, at: clock, place: { ...place, sort_key: 'K5' } };
    s.beginEdit(fresh); s.noteInput(fresh, entry, false);
    await s.commitOps(taskToMemo(s, s.getTask(fresh), p, '흰 옷 먼저'), { id: fresh, entry });
    s.endEdit(fresh); await settle(s); await new Promise(r => setTimeout(r, 500)); await settle(s);
    assert.equal(s.getTask(p)!.memo, '수건은 따로\n흰 옷 먼저');
    assert.equal(s.getTask(fresh), undefined);
    assert.deepEqual(taskToMemo(s, undefined, p, '   '), [], 'an empty memo line changes nothing');
  });
});

test('a first save already running when the line became a memo: the task it leaves goes once saves settle', async () => {
  await fixture(async s => {
    const p = await task(s, '빨래 돌리기', 'J');
    // The save of the typed line is already under way (its task appears) when the memo takes the line.
    const stray = await task(s, '수건은 따로', 'K');
    await s.commitOps(taskToMemo(s, undefined, p, '수건은 따로')); await settle(s);
    assert.equal(s.getTask(p)!.memo, '수건은 따로');
    assert.deepEqual(strayMemoTask(s, stray, '다른 글', p), [], 'only a task with the memo text');
    await s.commitOps(strayMemoTask(s, stray, '수건은 따로', p)); await settle(s);
    assert.ok(!s.getTasks().some(t => t.id === stray && !t.deleted_at));
    assert.deepEqual(strayMemoTask(s, stray, '수건은 따로', p), [], 'nothing left to remove');
  });
});

test('Codex P1 (24e): a memo turned back with Ctrl+Z while its save waits keeps the line, with its last title', async () => {
  await fixture(async s => {
    const p = await task(s, '지연 부모', 'J'), line = await task(s, '지연 초안', 'K'), text = '지연 초안 수정';
    server.held = true;
    // What leaving the memo line sends for a saved task: its last title edit first, then the memo (parent memo + delete).
    await s.commitOps([{ kind: 'task.set', group: 'title', id: line, opId: newOpId(), at: clock, base: s.getTask(line)!.seq, value: { title: text } }]);
    await s.commitOps(taskToMemo(s, s.getTask(line), p, text));
    const sending = s.flush(); // the save is under way and waits
    await s.undo(); // Ctrl+Z before it lands
    assert.deepEqual([s.getTask(line)?.deleted_at ?? null, s.getTask(line)?.title, s.getTask(p)?.memo ?? null], [null, text, null], 'back on screen');
    // The sweep after a conversion (for a first save that was already running) must not take the task the undo brought back.
    const stray = strayMemoTask(s, line, text, p);
    assert.deepEqual(stray, [], 'the memo was undone, so the line is not a stray');
    if (stray.length) await s.commitOps(stray);
    release(); await sending; await settle(s);
    const pulled = server.backend!.handle(owner, { kind: 'pull', cursor: 0, max: 2000 }) as { ok: true; value: { rows: { tasks: { id: string; title: string; memo: string | null; deleted_at: string | null }[] } } };
    const rows = new Map(pulled.value.rows.tasks.map(r => [r.id, r]));
    assert.deepEqual([rows.get(line)?.deleted_at ?? null, rows.get(line)?.title, rows.get(p)?.memo ?? null], [null, text, null], 'and on the server');
    assert.deepEqual([s.getTask(line)?.deleted_at ?? null, s.getTask(p)?.memo ?? null], [null, null], 'and after syncing');
  });
});

test('Codex P1 (r3·r4): a memo above with no room takes no memo line — the line stays an ordinary task line, whole', async () => {
  await fixture(async s => {
    const setMemo = async (id: string, memo: string) => { await s.commitOps([{ kind: 'task.set', group: 'memo', id, opId: newOpId(), at: clock, base: s.getTask(id)!.seq, value: { memo } }]); await settle(s); };
    const full = await task(s, '가득 찬 메모의 부모', 'J'), near = await task(s, '거의 찬 메모의 부모', 'K');
    await setMemo(full, '마'.repeat(20000)); await setMemo(near, '바'.repeat(19000));
    const a = '붙여넣기 A'.padEnd(1500, '가'), b = '붙여넣기 B'.padEnd(1500, '나');
    // A full memo: the 메모 button is off and an existing memo line turns into a task line, even before anything is typed.
    assert.deepEqual([memoFits(s, full, ''), memoFits(s, full, '가'), memoFits(s, full, a + '\n' + b)], [false, false, false]);
    // Room for 999 more characters (19,000 + the new line + 999 = 20,000), not one more; every line and a task's own memo count.
    assert.deepEqual([memoFits(s, near, '라'.repeat(999)), memoFits(s, near, '라'.repeat(1000)), memoFits(s, near, '짧은 메모'),
      memoFits(s, near, a + '\n' + b), memoFits(s, near, '짧은 메모', '사'.repeat(1000))], [true, false, true, false, false]);
    assert.equal(memoFits(s, 'task-00000000-0000-4000-8000-00000000dead', '하나'), false, 'a task above that is gone');
    // r3: the two pasted lines, now split as on a task line, are kept whole after saving and reading back (1,001 were lost).
    const line = newTaskId(), next = newTaskId();
    await s.putTask(line, { ...place, title: a, sort_key: 'K5' }); await s.putTask(next, { ...place, title: b, sort_key: 'K6' }); await settle(s);
    const pulled = server.backend!.handle(owner, { kind: 'pull', cursor: 0, max: 2000 }) as { ok: true; value: { rows: { tasks: { id: string; title: string; memo: string | null; deleted_at: string | null }[] } } };
    const rows = pulled.value.rows.tasks.filter(r => !r.deleted_at), byId = new Map(rows.map(r => [r.id, r]));
    assert.deepEqual([byId.get(line)?.title, byId.get(next)?.title, byId.get(full)?.memo?.length, byId.get(near)?.memo?.length], [a, b, 20000, 19000]);
    assert.deepEqual([rows.filter(r => r.title === a).length, rows.filter(r => r.title === b).length], [1, 1], 'each line once (r4: the second was saved twice)');
  });
});

test('Codex r5: the 메모 button and the conversion count the same length (a task\'s own memo with its spaces)', async () => {
  await fixture(async s => {
    const setMemo = async (id: string, memo: string) => { await s.commitOps([{ kind: 'task.set', group: 'memo', id, opId: newOpId(), at: clock, base: s.getTask(id)!.seq, value: { memo } }]); await settle(s); };
    const p = await task(s, '거의 찬 부모', 'J'), line = await task(s, '가', 'K');
    await setMemo(p, '마'.repeat(19994)); await setMemo(line, '  내용  ');
    // 19,994 + the new line + "가" + the new line + "  내용  " = 20,003: the button says no, and so does the conversion.
    assert.equal(memoFits(s, p, '가', s.getTask(line)!.memo), false);
    assert.throws(() => taskToMemo(s, s.getTask(line), p, '가'), /20,000자/);
    // Nine characters less and both say yes.
    await setMemo(p, '마'.repeat(19985));
    assert.equal(memoFits(s, p, '가', s.getTask(line)!.memo), true);
    assert.equal(taskToMemo(s, s.getTask(line), p, '가').length, 2);
  });
});

test('a sub-task given another day leaves its parent as a task on that day, in the parent\'s folder', async () => {
  await fixture(async s => {
    const folder = 'folder-' + newTaskId().slice(5);
    await s.putFolder(folder, '회사', 'K'); await settle(s);
    const p = await task(s, '출장 준비', 'J', { folder_id: folder });
    const kid = newTaskId(); await s.putTask(kid, { ...nestedPlace(s, p)!, title: '보고서 출력' }); await settle(s);
    await s.commitOps(detachTo(s, s.getTask(kid)!, { do_unit: 'day', do_date: '2026-11-25', do_time: null }, today)); await settle(s);
    const row = s.getTask(kid)!;
    assert.deepEqual([row.parent_id, row.folder_id, row.do_unit, row.do_date], [null, folder, 'day', '2026-11-25']);
  });
});

test('Codex P1: a memo that would pass 20,000 characters changes nothing; a task\'s own memo moves with its title', async () => {
  await fixture(async s => {
    const p = await task(s, '긴 메모 할 일', 'J');
    await s.commitOps([{ kind: 'task.set', group: 'memo', id: p, opId: 'op-' + newTaskId(), at: clock, base: s.getTask(p)!.seq, value: { memo: '가'.repeat(19_995) } }]);
    await settle(s);
    const line = await task(s, '여섯 글자 줄', 'K');
    assert.throws(() => taskToMemo(s, s.getTask(line), p, '여섯 글자 줄'), /20,000자/);
    assert.throws(() => memoAppend(s, p, '여섯 글자 줄'), /20,000자/);
    const q = await task(s, '빨래', 'L');
    const own = await task(s, '수건', 'M');
    await s.commitOps([{ kind: 'task.set', group: 'memo', id: own, opId: 'op-' + newTaskId(), at: clock, base: s.getTask(own)!.seq, value: { memo: '흰 것만' } }]);
    await settle(s);
    await s.commitOps(taskToMemo(s, s.getTask(own), q, '수건')); await settle(s);
    assert.equal(s.getTask(q)!.memo, '수건\n흰 것만');
    await s.commitOps(memoAppend(s, q, '첫 줄\n\n둘째 줄')); await settle(s);
    assert.equal(s.getTask(q)!.memo, '수건\n흰 것만\n첫 줄\n둘째 줄', 'lines before the caret join as memo lines');
  });
});
