import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  flowSinceSaved,
  reuseTakeChoice,
  uniqueFolderName,
} from '../compute/folder-journey-open';
import { planPutOps } from '../flow/plan-ops';
import { folderDraft } from '../flow/tasks';
import type { FlowDraft } from '../flow/types';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { memoryFlow } from './flow-handler';
import { TuMemoryBackend } from './memory-backend';

const OWNER = '00000000-0000-4000-8000-000000000001';
const TODAY = '2026-11-25';

function makeEnv(nowRef: { ms: number }) {
  const backend = new TuMemoryBackend([OWNER], () => nowRef.ms);
  const transport = async (req: Parameters<TuMemoryBackend['handle']>[1]) => backend.handle(OWNER, req);
  const applyOp = (ops: TuOp[], deviceId = newDeviceId()) => {
    const reply = backend.handle(OWNER, {
      kind: 'apply',
      batch: {
        schema: 'flowme-tu-batch/1',
        epoch: 1,
        cursor: 0,
        batchId: newBatchId(),
        deviceId,
        commands: [{ cmdId: newCmdId(), ops }],
      },
    });
    assert.ok(reply.ok && reply.value && 'results' in reply.value);
    return reply.value.results;
  };
  const flow = (body: Record<string, unknown>) =>
    memoryFlow(backend, OWNER, { requestId: randomUUID(), epoch: 1, ...body }, nowRef.ms);
  return { backend, transport, applyOp, flow };
}

test('[이 Flow로 새 폴더 만들기]: plan-ops 명령 모두 적용, 이름 겹침 방지, 되돌리면 새 폴더와 할 일·반복 모두 사라짐', async () => {
  const clock = { ms: Date.UTC(2026, 10, 25, 1, 0, 0) }; // 2026-11-25 10:00 KST
  const { backend, transport } = makeEnv(clock);
  const open = backend.handle(OWNER, { kind: 'open' });
  assert.ok(open.ok && open.value && 'exists' in open.value);

  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
  const store = await createTuStore({
    owner: OWNER,
    open: open.value,
    storage,
    database: memoryDatabase({ durable: true }),
    transport,
    autoSync: false,
    now: () => clock.ms,
    online: () => true,
  });
  try {
    // Existing folder with the same name as the draft
    const origFolderId = newFolderId();
    await store.putFolder(origFolderId, '회사 일', 'a0');
    await store.putTask(newTaskId(), {
      title: '원래 할 일',
      folder_id: origFolderId,
      parent_id: null,
      do_unit: 'day',
      do_date: TODAY,
      sort_key: 'a0',
    });
    await store.flush();

    const draft: FlowDraft = {
      title: '회사 일',
      summary: '',
      authorLabel: '',
      source: { kind: 'mine', label: '', url: '' },
      anchor: 'first',
      steps: [
        {
          id: 'step-1',
          title: '회의록 정리',
          description: '',
          completion: '',
          sourceUrl: '',
          caution: '',
          when: { unit: 'day', offset: 0 },
          time: '09:00',
          dueOffset: null,
          subchecks: [{ id: 'chk-1', title: '참석자 확인' }],
          repeat: null,
        },
        {
          id: 'step-2',
          title: '주간 보고 작성',
          description: '',
          completion: '',
          sourceUrl: '',
          caution: '',
          when: { unit: 'day', offset: 2 },
          time: null,
          dueOffset: null,
          subchecks: [],
          repeat: null,
        },
        {
          id: 'step-3',
          title: '매일 체크',
          description: '',
          completion: '',
          sourceUrl: '',
          caution: '',
          when: { unit: 'day', offset: 0 },
          time: null,
          dueOffset: null,
          subchecks: [],
          repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 5 },
        },
      ],
    };

    // 1. Non-colliding folder name
    const nextName = uniqueFolderName(draft.title, store.getFolders());
    assert.equal(nextName, '회사 일 2');

    // 2. Build plan-ops & commit through store (no public import!)
    const put = planPutOps(
      { folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() },
      { draft, choice: reuseTakeChoice(draft, '2026-12-01'), folderName: nextName, today: TODAY },
      clock.ms,
    );
    await store.commitOps(put.ops);
    await store.flush();

    // Verify all ops applied cleanly on the memory server (no held commands, no imports created)
    assert.equal(store.getHeld().length, 0);
    const snapAfterPut = backend.flowSnapshot(OWNER);
    assert.equal(snapAfterPut.imports.length, 0, 'must not create a public Flow import');
    const createdFolder = snapAfterPut.folders.find(f => f.id === put.folderId);
    assert.ok(createdFolder && !createdFolder.deleted_at);
    assert.equal(createdFolder.title, '회사 일 2');

    const createdRoots = snapAfterPut.tasks.filter(t => !t.deleted_at && t.folder_id === put.folderId);
    assert.equal(createdRoots.length, 2);
    assert.deepEqual(
      createdRoots.map(t => [t.title, t.do_date]).sort((a, b) => a[1]!.localeCompare(b[1]!)),
      [['회의록 정리', '2026-12-01'], ['주간 보고 작성', '2026-12-03']],
    );
    const createdSub = snapAfterPut.tasks.filter(t => !t.deleted_at && t.parent_id === createdRoots.find(r => r.title === '회의록 정리')!.id);
    assert.equal(createdSub.length, 1);
    assert.equal(createdSub[0].title, '참석자 확인');
    const createdRepeats = snapAfterPut.repeats.filter(r => !r.deleted_at && r.folder_id === put.folderId);
    assert.equal(createdRepeats.length, 1);
    assert.equal(createdRepeats[0].start_date, '2026-12-01');

    // Second reuse would pick '회사 일 3'
    assert.equal(uniqueFolderName(draft.title, store.getFolders()), '회사 일 3');

    // 3. Undo removes the new folder, its tasks, its subchecks, AND its repeats
    assert.equal(store.canUndoCommand({ firstOpId: put.firstOpId }), true);
    await store.undo({ firstOpId: put.firstOpId });
    await store.flush();

    assert.equal(store.getHeld().length, 0);
    const snapAfterUndo = backend.flowSnapshot(OWNER);
    const liveFolders = snapAfterUndo.folders.filter(f => !f.deleted_at);
    assert.deepEqual(liveFolders.map(f => f.title), ['회사 일'], 'only original folder remains');
    assert.equal(snapAfterUndo.tasks.filter(t => !t.deleted_at && t.folder_id === put.folderId).length, 0);
    assert.equal(snapAfterUndo.tasks.filter(t => !t.deleted_at && t.title === '참석자 확인').length, 0);
    assert.equal(snapAfterUndo.repeats.filter(r => !r.deleted_at && r.folder_id === put.folderId).length, 0);
  } finally {
    store.close();
  }
});

test('[그 뒤 기록 넣기] 뒤 초안 저장(draft.save): 단일 초안 갱신, 저장일 갱신, 그 뒤 기록 0으로 초기화', () => {
  // Saved initially on 2026-11-20 10:00 KST (2026-11-20T01:00:00Z)
  const clock = { ms: Date.UTC(2026, 10, 20, 1, 0, 0) };
  const { backend, applyOp, flow } = makeEnv(clock);

  const folderId = newFolderId();
  const t1 = newTaskId();
  const t2 = newTaskId();
  const resInit = applyOp([
    { kind: 'folder.put', id: folderId, opId: newOpId(), at: clock.ms, row: { title: '회사 일', sort_key: 'a0' } },
    { kind: 'task.put', id: t1, opId: newOpId(), at: clock.ms, row: { title: '주간 계획 메일', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-18', sort_key: 'a0' } },
    { kind: 'task.set', id: t1, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-18' } },
    { kind: 'task.put', id: t2, opId: newOpId(), at: clock.ms, row: { title: '회의록 정리', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-20', sort_key: 'a1' } },
    { kind: 'task.set', id: t2, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-20' } },
  ]);
  assert.ok(resInit.every(r => r.result === 'applied'));

  const snap1 = backend.flowSnapshot(OWNER);
  const initialDraft = folderDraft({ folders: snap1.folders, tasks: snap1.tasks, dayRecords: [], repeats: snap1.repeats }, folderId, 'first');
  const created = flow({ kind: 'draft.create', folderId, draft: initialDraft });
  const owned1 = created.flows.find(f => f.folderId === folderId)!;
  assert.ok(owned1.draft);
  assert.equal(owned1.draft.steps.length, 2);
  assert.equal(owned1.draft.savedAt, new Date(clock.ms).toISOString());

  // 0 records strictly after 11/20
  const beforeMore = flowSinceSaved({ folderId, savedAt: owned1.draft.savedAt, tasks: snap1.tasks });
  assert.equal(beforeMore.savedDay, '2026-11-20');
  assert.equal(beforeMore.sinceCount, 0);

  // Advance clock to 2026-11-25 14:00 KST and finish 3 more tasks after 11/20
  clock.ms = Date.UTC(2026, 10, 25, 5, 0, 0);
  const t3 = newTaskId(), t4 = newTaskId(), t5 = newTaskId();
  const resMore = applyOp([
    { kind: 'task.put', id: t3, opId: newOpId(), at: clock.ms, row: { title: '고객 미팅 자료', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-22', sort_key: 'a2' } },
    { kind: 'task.set', id: t3, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-22' } },
    { kind: 'task.put', id: t4, opId: newOpId(), at: clock.ms, row: { title: '주간 보고 정리', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-24', sort_key: 'a3' } },
    { kind: 'task.set', id: t4, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-24' } },
    { kind: 'task.put', id: t5, opId: newOpId(), at: clock.ms, row: { title: '분기 보고서 초안', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-25', sort_key: 'a4' } },
    { kind: 'task.set', id: t5, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-25' } },
  ]);
  assert.ok(resMore.every(r => r.result === 'applied'));

  const snap2 = backend.flowSnapshot(OWNER);
  const since = flowSinceSaved({ folderId, savedAt: owned1.draft.savedAt, tasks: snap2.tasks });
  assert.equal(since.sinceCount, 3);
  assert.equal(since.headerText, 'Flow · 11/20 저장 · 그 뒤 기록 3개');
  assert.equal(since.refillLabel, '그 뒤 기록 3개 넣기');

  // [그 뒤 기록 넣기] refills steps from current folder tasks and saves over the single draft via draft.save
  const refilled = folderDraft({ folders: snap2.folders, tasks: snap2.tasks, dayRecords: [], repeats: snap2.repeats }, folderId, owned1.draft.anchor);
  const saved = flow({ kind: 'draft.save', flowId: owned1.id, base: owned1.seq, draft: refilled });
  const owned2 = saved.flows.find(f => f.folderId === folderId)!;
  assert.ok(owned2.draft);
  assert.equal(owned2.draft.versionId, owned1.draft.versionId, 'single draft version is overwritten in place');
  assert.equal(owned2.draft.steps.length, 5);
  assert.deepEqual(
    owned2.draft.steps.map(s => s.title),
    ['주간 계획 메일', '회의록 정리', '고객 미팅 자료', '주간 보고 정리', '분기 보고서 초안'],
  );
  assert.equal(owned2.draft.savedAt, new Date(clock.ms).toISOString());

  // Only one version row in tu_flow_versions_v1 (no multiple saved versions in stage 1)
  const snap3 = backend.flowSnapshot(OWNER);
  assert.equal(snap3.versions.filter(v => v.flow_id === owned1.id).length, 1);

  // After save on 11/25, "그 뒤 기록" resets to 0
  const afterSave = flowSinceSaved({ folderId, savedAt: owned2.draft.savedAt, tasks: snap3.tasks });
  assert.equal(afterSave.savedLabel, '11/25 저장');
  assert.equal(afterSave.sinceCount, 0);
  assert.equal(afterSave.headerText, 'Flow · 11/25 저장');

  // Finishing another task later on the SAME day (11/25 15:00 KST) counts in "그 뒤 기록"
  clock.ms = Date.UTC(2026, 10, 25, 6, 0, 0);
  const t6 = newTaskId();
  const resSameDay = applyOp([
    { kind: 'task.put', id: t6, opId: newOpId(), at: clock.ms, row: { title: '저장 뒤 같은 날 끝낸 일', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-25', sort_key: 'a5' } },
    { kind: 'task.set', id: t6, opId: newOpId(), at: clock.ms, base: 0, group: 'done', value: { status: 'done', percent: 100, done_on: '2026-11-25' } },
  ]);
  assert.ok(resSameDay.every(r => r.result === 'applied'));
  const snap4 = backend.flowSnapshot(OWNER);
  const afterSameDay = flowSinceSaved({ folderId, savedAt: owned2.draft.savedAt, tasks: snap4.tasks });
  assert.equal(afterSameDay.sinceCount, 1);
  assert.equal(afterSameDay.headerText, 'Flow · 11/25 저장 · 그 뒤 기록 1개');
});

test('기한 미루기(folder.set end_date): 적용 뒤 firstOpId로 되돌리면 원래 끝나는 날로 복원됨', async () => {
  const clock = { ms: Date.UTC(2026, 10, 25, 1, 0, 0) };
  const { backend, transport } = makeEnv(clock);
  const open = backend.handle(OWNER, { kind: 'open' });
  assert.ok(open.ok && open.value && 'exists' in open.value);

  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
  const store = await createTuStore({
    owner: OWNER,
    open: open.value,
    storage,
    database: memoryDatabase({ durable: true }),
    transport,
    autoSync: false,
    now: () => clock.ms,
    online: () => true,
  });
  try {
    const folderId = newFolderId();
    await store.putFolder(folderId, '이사 준비', 'a0', { end_date: '2026-11-22' });
    await store.flush();

    const folder = store.getFolders().find(f => f.id === folderId)!;
    assert.equal(folder.end_date, '2026-11-22');

    const op: TuOp = {
      kind: 'folder.set',
      id: folderId,
      opId: newOpId(),
      at: clock.ms,
      base: folder.seq,
      value: { end_date: '2026-12-02' },
    };
    await store.commitOps([op]);
    await store.flush();
    assert.equal(store.getFolders().find(f => f.id === folderId)?.end_date, '2026-12-02');
    assert.equal(store.canUndoCommand({ firstOpId: op.opId }), true);

    await store.undo({ firstOpId: op.opId });
    await store.flush();
    assert.equal(store.getFolders().find(f => f.id === folderId)?.end_date, '2026-11-22');
    assert.equal(backend.flowSnapshot(OWNER).folders.find(f => f.id === folderId)?.end_date, '2026-11-22');
  } finally {
    store.close();
  }
});

test('Flow 초안 A/B 동시 편집(Codex int-i r2 P1-1): B가 먼저 저장하면 A의 옛 base 저장은 stale 거부되고, 시트 재조정 시 B의 단계를 보존하고 A 편집은 내가 고친 것에 남김', async () => {
  const clock = { ms: Date.UTC(2026, 10, 25, 1, 0, 0) };
  const { backend, applyOp, flow } = makeEnv(clock);

  const folderId = newFolderId();
  const t1 = newTaskId();
  const t2 = newTaskId();
  const resInit = applyOp([
    { kind: 'folder.put', id: folderId, opId: newOpId(), at: clock.ms, row: { title: '회사 일', sort_key: 'a0' } },
    { kind: 'task.put', id: t1, opId: newOpId(), at: clock.ms, row: { title: '첫째 단계', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-25', sort_key: 'a0' } },
    { kind: 'task.put', id: t2, opId: newOpId(), at: clock.ms, row: { title: '둘째 단계', folder_id: folderId, parent_id: null, do_unit: 'day', do_date: '2026-11-26', sort_key: 'a1' } },
  ]);
  assert.ok(resInit.every(r => r.result === 'applied'));

  const snap0 = backend.flowSnapshot(OWNER);
  const initialDraft = folderDraft({ folders: snap0.folders, tasks: snap0.tasks, dayRecords: [], repeats: snap0.repeats }, folderId, 'first');
  const created = flow({ kind: 'draft.create', folderId, draft: initialDraft });
  // Both A and B open the same draft at its initial seq (analogous to seq 200 in QA report)
  const ownedAtOpenA = created.flows.find(f => f.folderId === folderId)!;
  const ownedAtOpenB = structuredClone(ownedAtOpenA);
  assert.ok(ownedAtOpenA.draft && ownedAtOpenB.draft);

  // B edits the second step and saves -> seq moves forward (200 -> 202)
  const bDraft: FlowDraft = {
    ...initialDraft,
    steps: initialDraft.steps.map((st, idx) => (idx === 1 ? { ...st, title: 'B가 고친 둘째 단계' } : st)),
  };
  const afterB = flow({ kind: 'draft.save', flowId: ownedAtOpenB.id, base: ownedAtOpenB.seq, draft: bDraft });
  const ownedAfterB = afterB.flows.find(f => f.folderId === folderId)!;
  assert.ok(ownedAfterB.seq > ownedAtOpenA.seq);
  assert.equal(ownedAfterB.draft?.steps[1].title, 'B가 고친 둘째 단계');

  // Case 1: A edits step 1 without reloading and sends its opened base seq -> server rejects with stale, B's step 2 stays intact
  const aStaleDraft: FlowDraft = {
    ...initialDraft,
    steps: initialDraft.steps.map((st, idx) => (idx === 0 ? { ...st, title: 'A가 고친 첫째 단계' } : st)),
  };
  assert.throws(
    () => flow({ kind: 'draft.save', flowId: ownedAtOpenA.id, base: ownedAtOpenA.seq, draft: aStaleDraft }),
    /stale/,
  );
  const afterStaleReject = memoryFlow(backend, OWNER, { kind: 'list' }, clock.ms);
  assert.equal(afterStaleReject.flows.find(f => f.folderId === folderId)?.draft?.steps[1].title, 'B가 고친 둘째 단계');

  // Case 2 (QA visibilitychange reload path): A reloads list while open, receives ownedAfterB
  // A's sheet reconciles to latest steps (picking up B's step 2), then A edits step 1 and saves -> BOTH changes survive
  const { createRequire } = await import('node:module');
  const req = createRequire(__filename);
  req.extensions['.css'] = (m: NodeJS.Module) => { m.exports = {}; };
  const { reconcileRemoteDraft } = req('../../../../components/flow/task-unit/folders/FolderJourneyParts') as typeof import('../../../../components/flow/task-unit/folders/FolderJourneyParts');

  const reconciledWithEdits = reconcileRemoteDraft({
    baseOwned: ownedAtOpenA,
    currentOwned: ownedAfterB,
    opened: initialDraft,
    draft: aStaleDraft,
    fallbackDraft: () => initialDraft,
  });
  assert.equal(reconciledWithEdits.moved, true);
  assert.equal(reconciledWithEdits.nextBaseOwned?.seq, ownedAfterB.seq);
  assert.deepEqual(reconciledWithEdits.nextDraft.steps.map(st => st.title), ['첫째 단계', 'B가 고친 둘째 단계']);
  assert.deepEqual(reconciledWithEdits.edits, ['단계 이름 · 첫째 단계 → A가 고친 첫째 단계']);

  // After reloading latest steps, A applies its edit to step 1 and saves against ownedAfterB.seq -> both A and B preserved
  const mergedDraft: FlowDraft = {
    ...reconciledWithEdits.nextDraft,
    steps: reconciledWithEdits.nextDraft.steps.map((st, idx) => (idx === 0 ? { ...st, title: 'A가 고친 첫째 단계' } : st)),
  };
  const afterA = flow({ kind: 'draft.save', flowId: ownedAfterB.id, base: ownedAfterB.seq, draft: mergedDraft });
  const finalOwned = afterA.flows.find(f => f.folderId === folderId)!;
  assert.deepEqual(finalOwned.draft?.steps.map(st => st.title), ['A가 고친 첫째 단계', 'B가 고친 둘째 단계']);
});
