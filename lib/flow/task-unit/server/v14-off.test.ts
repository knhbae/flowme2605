// int-v14 (12/3): the server side of v1.4 answers as ad7c2f0a until its dates gate opens (FLOWME_TU_DATES_WRITE on + read
// level 3): the Flow request checks refuse the D4' keys as unknown, and the gate is the only way they are read. The off build
// (5c4125cc) also had the UI flags and app write switches off; the ON build turns them on (lunar stays off: no converter).
import assert from 'node:assert/strict';
import test from 'node:test';
import { V14_FOLDER_ARCHIVE, V14_UI } from '../../../../components/flow/task-unit/v14-flag';
import { OVERDUE_DUE_SPLIT } from '../compute/overdue';
import { newFolderId, newOpId } from '../model/ids';
import { LINKED_DATES_WRITE } from '../model/task-base';
import { LUNAR_WRITE } from '../repeat/lunar';
import { createFlowHandler, memoryFlow } from './flow-handler';
import { FlowError } from './flow-state';
import { validFlowRequest } from './flow-wire';
import { TuMemoryBackend } from './memory-backend';

const CLOCK = Date.parse('2026-12-03T10:00:00Z');
const owner = '00000000-0000-4000-8000-' + '9'.padStart(12, '0');
const origin = 'http://localhost:3104';
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_TU_PUBLIC: 'enabled' };
const datesOn = { FLOWME_TU_MIN_READ: '3', FLOWME_TU_DATES_WRITE: 'on' };

const plainStep = { id: 'step-1', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -14 },
  time: null, dueOffset: null, subchecks: [], repeat: null };
const plainDraft = { title: '이사 준비', summary: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'last', authorLabel: '나', steps: [plainStep] };
const v14Draft = { ...plainDraft, anchors: [{ key: 'move', label: '이삿날' }], sections: [{ key: 'pack', label: '짐', anchorKey: 'move' }],
  steps: [{ ...plainStep, anchorKey: 'move', sectionKey: 'pack' }, { ...plainStep, id: 'step-2', title: '전입 신고', when: { unit: 'fixed', offset: 0, date: '01-05' } }] };

test('v1.4 ON: UI flags and app write switches are on, lunar writes on since S3a (kor-lunar KASI check)', () => {
  assert.equal(V14_UI, true);
  assert.equal(V14_FOLDER_ARCHIVE, true);
  assert.equal(LINKED_DATES_WRITE, true);
  assert.equal(OVERDUE_DUE_SPLIT, true);
  assert.equal(LUNAR_WRITE, true);
});

test('Flow request checks: the D4\' keys are read only with the v14 flag (the dates gate)', () => {
  const create = (draft: unknown) => ({ kind: 'draft.create', requestId: 'r1', epoch: 1, folderId: 'folder-1', draft });
  const take = (choice: unknown) => ({ kind: 'import.create', requestId: 'r2', epoch: 1, flowId: 'flow-00000000-0000-4000-8000-000000000001',
    versionId: 'fver-00000000-0000-4000-8000-000000000002', choice, folderName: '이사', today: '2026-12-03' });
  const plainChoice = { anchor: '2026-12-24', selected: ['step-1'], past: {} };
  const v14Choice = { ...plainChoice, anchors: { move: '2026-12-24' }, sections: ['pack'] };
  assert.equal(validFlowRequest(create(plainDraft)), true);
  assert.equal(validFlowRequest(create(v14Draft)), false, 'off: refused as on ad7c2f0a');
  assert.equal(validFlowRequest(create(v14Draft), true), true);
  assert.equal(validFlowRequest(take(plainChoice)), true);
  assert.equal(validFlowRequest(take(v14Choice)), false, 'off: refused as on ad7c2f0a');
  assert.equal(validFlowRequest(take(v14Choice), true), true);
  assert.equal(validFlowRequest(create(plainDraft), true), true, 'a plain draft is the same either way');
});

test('Flow route: a v1.4 draft is 400 invalid with the gate closed, and saves as a private draft with it open (F3); a plain one saves', async () => {
  const backend = new TuMemoryBackend([owner], () => CLOCK);
  const folderId = newFolderId();
  backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, batchId: 'batch-' + crypto.randomUUID(), deviceId: 'device-' + crypto.randomUUID(),
    cursor: 0, commands: [{ cmdId: 'cmd-' + crypto.randomUUID(), ops: [{ kind: 'folder.put', id: folderId, opId: newOpId(), at: CLOCK, row: { title: '이사', sort_key: 'A' } }] }] } } as never);
  const send = async (extra: Record<string, string>, draft: unknown, level = '3') => {
    const body = { kind: 'draft.create', requestId: crypto.randomUUID(), epoch: 1, folderId, draft };
    const r = await createFlowHandler({ ...env, ...extra }, noNetwork, backend)(new Request(origin + '/api/alpha/tasks/flow', { method: 'POST',
      body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': level } }));
    const json = await r.json() as { ok: boolean; reason?: string };
    return { status: r.status, reason: json.ok ? 'ok' : json.reason };
  };
  assert.deepEqual(await send({}, v14Draft), { status: 400, reason: 'invalid' }, 'nothing set');
  assert.deepEqual(await send({ FLOWME_TU_DATES_WRITE: 'on' }, v14Draft), { status: 400, reason: 'invalid' }, 'switch on, floor not 3');
  // an app below the gate's level is not open: its D4' keys are unknown (400), as a plain request below the floor waits (503)
  assert.deepEqual(await send(datesOn, v14Draft, '2'), { status: 400, reason: 'invalid' });
  assert.deepEqual(await send(datesOn, plainDraft, '2'), { status: 503, reason: 'unavailable' });
  // F3 (12/4): no longer 'flow-v14-pending'
  assert.deepEqual(await send(datesOn, v14Draft), { status: 200, reason: 'ok' });
  assert.deepEqual(await send({}, plainDraft), { status: 200, reason: 'ok' });
});

test('Flow take: a v1.4 choice must fit its version; a published Flow without milestones takes none', () => {
  const backend = new TuMemoryBackend([owner], () => CLOCK);
  const folderId = newFolderId();
  backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, batchId: 'batch-' + crypto.randomUUID(), deviceId: 'device-' + crypto.randomUUID(),
    cursor: 0, commands: [{ cmdId: 'cmd-' + crypto.randomUUID(), ops: [{ kind: 'folder.put', id: folderId, opId: newOpId(), at: CLOCK, row: { title: '이사', sort_key: 'A' } }] }] } } as never);
  const created = memoryFlow(backend, owner, { kind: 'draft.create', requestId: crypto.randomUUID(), epoch: 1, folderId, draft: plainDraft }, CLOCK, false);
  const head = created.flows.find(f => f.id === created.flowId)!;
  const published = memoryFlow(backend, owner, { kind: 'flow.publish', requestId: crypto.randomUUID(), epoch: 1, flowId: head.id, base: head.seq, confirmed: true },
    CLOCK, false);
  const versionId = published.versionId as string;
  let n = 0;
  const take = (choice: unknown, open: boolean) => () => memoryFlow(backend, owner, { kind: 'import.create', requestId: crypto.randomUUID(), epoch: 1,
    flowId: head.id, versionId, choice, folderName: '이사 가져옴 ' + ++n, today: '2026-12-03' }, CLOCK, open);
  const plainChoice = { anchor: '2026-12-24', selected: ['step-1'], past: {} };
  assert.throws(take({ ...plainChoice, anchors: { move: '2026-12-24' } }, false), (e: unknown) => e instanceof FlowError && e.message === 'invalid', 'closed: unknown key');
  assert.throws(take({ ...plainChoice, anchors: { move: '2026-12-24' } }, true), (e: unknown) => e instanceof FlowError && e.message === 'invalid', 'open: no such milestone');
  assert.ok(take({ ...plainChoice, sections: [] }, true)().importId, 'open: a choice that fits is the import it was');
  assert.ok(take(plainChoice, false)().importId);
});

test('Codex r1 FIX 5: switch off, the Flow route answers as ad7c2f0a (no floor, v1.4 repeat keys 400 invalid)', async () => {
  const backend = new TuMemoryBackend([owner], () => CLOCK);
  const folderId = newFolderId();
  backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, batchId: 'batch-' + crypto.randomUUID(), deviceId: 'device-' + crypto.randomUUID(),
    cursor: 0, commands: [{ cmdId: 'cmd-' + crypto.randomUUID(), ops: [{ kind: 'folder.put', id: folderId, opId: newOpId(), at: CLOCK, row: { title: '이사', sort_key: 'A' } }] }] } } as never);
  const send = async (extra: Record<string, string>, body: unknown, level?: string) => {
    const r = await createFlowHandler({ ...env, ...extra }, noNetwork, backend)(new Request(origin + '/api/alpha/flows', { method: 'POST',
      body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner,
        ...(level === undefined ? {} : { 'x-flowme-tu-read': level }) } }));
    const json = await r.json() as { ok: boolean; reason?: string };
    return { status: r.status, reason: json.ok ? 'ok' : json.reason, gate: r.headers.get('x-flowme-tu-gate') };
  };
  const prod = { FLOWME_TU_MIN_READ: '2' };
  // ad7c2f0a: 200 with or without the read header (the floor is the tasks route's).
  assert.deepEqual(await send(prod, { kind: 'list' }), { status: 200, reason: 'ok', gate: null });
  assert.deepEqual(await send(prod, { kind: 'list' }, '2'), { status: 200, reason: 'ok', gate: null });
  // A yearly months:[3,6] repeat (D1) is a rule ad7c2f0a does not know: 400 invalid, not 503 dates-off.
  const repeatStep = { ...plainStep, when: { unit: 'day', offset: 0 }, repeat: { rule: { freq: 'yearly', months: [3, 6], month_day: 1 }, untilOffset: null, count: null } };
  // second in the list, so no step is checked with another flag than the first (every(s => step(s)), not every(step))
  const repeatDraft = { ...plainDraft, steps: [plainStep, { ...repeatStep, id: 'step-2' }] };
  const create = (draft: unknown) => ({ kind: 'draft.create', requestId: crypto.randomUUID(), epoch: 1, folderId, draft });
  assert.equal(validFlowRequest(create(repeatDraft)), false);
  assert.deepEqual(await send(prod, create(repeatDraft), '2'), { status: 400, reason: 'invalid', gate: null });
  assert.deepEqual(await send(prod, create(repeatDraft)), { status: 400, reason: 'invalid', gate: null });
  // A plain yearly rule is the Flow it was.
  const yearly = { ...plainDraft, steps: [{ ...repeatStep, repeat: { ...repeatStep.repeat, rule: { freq: 'yearly', month: 3, month_day: 1 } } }] };
  assert.deepEqual(await send(prod, create(yearly), '2'), { status: 200, reason: 'ok', gate: null });
  // Gate open (switch on, read level 3): the rule is read, and the draft saves like every v1.4 draft (F3, 12/4).
  assert.equal(validFlowRequest(create(repeatDraft), true), true);
  assert.deepEqual(await send(datesOn, create(repeatDraft), '3'), { status: 200, reason: 'ok', gate: null });
});
