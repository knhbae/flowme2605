// F0.6.2 / F0.6.5. Use actual imports and checks on the synthetic backend, including the original copy after link.update.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { readPublicNotes } from '../flow/loopa';
import { pasteStepId } from '../flow/link-update';
import type { FlowDraft, FlowStep } from '../flow/types';
import { newBatchId, newCmdId, newDeviceId, newFolderId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { memoryFlow } from './flow-handler';
import { FlowNotesMemory } from './flow-notes-memory';
import { notesRpc, validNotesRequest } from './flow-notes-wire';
import { TuMemoryBackend } from './memory-backend';

const maker = randomUUID(), operator = randomUUID(), today = '2026-12-12';
const step = (id: string, title: string, offset: number): FlowStep => ({
  id, title, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset },
  time: null, dueOffset: null, subchecks: [], repeat: null,
});
const draft = (title: string): FlowDraft => ({
  title: '시험 준비', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
  steps: [step('step-1000001', '접수', 0), step('step-1000002', title, 1)],
});

function fixture(count: number, repeating = false, paste?: 'ordinal' | 'stable') {
  const writers = Array.from({ length: count }, () => randomUUID());
  const at = Date.UTC(2026, 11, 12, 6);
  const repo = new TuMemoryBackend([maker, ...writers], () => at);
  const notes = new FlowNotesMemory(() => at);
  notes.publicMakers.add(maker);
  notes.operators.add(operator);
  const apply = (owner: string, op: TuOp) => {
    const reply = repo.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0,
      batchId: newBatchId(), deviceId: newDeviceId(), commands: [{ cmdId: newCmdId(), ops: [op] }] } });
    assert.ok(reply.ok && reply.value && 'results' in reply.value);
    assert.equal(reply.value.results[0].result, 'applied');
  };
  const run = (owner: string, body: Record<string, unknown>) =>
    memoryFlow(repo, owner, { requestId: randomUUID(), epoch: 1, ...body }, at);
  const sourceId = newFolderId();
  const ids = paste === 'ordinal' ? ['p1', 'p3'] : paste === 'stable'
    ? [pasteStepId(sourceId, 'a'), pasteStepId(sourceId, 'b')] : ['step-1000001', 'step-1000002'];
  apply(maker, { kind: 'folder.put', id: sourceId, opId: newOpId(), at, row: { title: '시험', sort_key: 'A' } });
  const plan = (title: string) => {
    const data = draft(title);
    data.steps.forEach((step, i) => { step.id = ids[i]; });
    if (repeating) data.steps[0].repeat = { rule: { freq: 'daily' }, untilOffset: null, count: 5 };
    return data;
  };
  const first = run(maker, { kind: 'link.create', sourceId, draft: plan('기출 풀기') });
  const flowId = first.flowId!;
  const update = (title = '기출 두 회 풀기', description = '') => {
    const next = plan(title);
    next.steps[1].description = description;
    return run(maker, { kind: 'link.update', flowId, base: first.flows[0].seq, draft: next });
  };
  const take = (owner: string) => {
    const versionId = repo.publishedFlow(flowId)!.versionId;
    const copy = run(owner, { kind: 'import.create', flowId, versionId, folderName: '내 시험', today,
      choice: { anchor: today, selected: ids, past: {} } }).imports[0];
    const task = copy.items.find(i => i.stepId === ids[1])!.id;
    const check = (done: boolean) => {
      const base = repo.flowSnapshot(owner).tasks.find(t => t.id === task)!.seq;
      apply(owner, { kind: 'task.set', group: 'done', id: task, opId: newOpId(), at, base,
        value: done ? { status: 'done', percent: 100, done_on: today } : { status: 'open', percent: 0, done_on: null } });
    };
    check(true);
    return { check, put(body: string) {
      const r = notes.handle(repo, owner, { kind: 'put', task, body, public: true });
      assert.ok(r.ok && r.public && typeof r.id === 'string');
      return r.id;
    } };
  };
  const read = () => notes.handle(repo, null, { kind: 'public', flowId });
  return { writers, repo, notes, first, flowId, update, take, read, apply };
}

for (const kind of ['ordinal', 'stable'] as const) {
  test('next53b: 같은 주소의 ' + kind + ' 링크를 고쳐도 가져간 일정과 후기는 원래 단계에 남는다', () => {
    const { writers: [b], repo, take, update, read, flowId } = fixture(1, false, kind);
    const body = '한 번 더 풀었어요';
    const id = take(b).put(body);
    const before = structuredClone(repo.flowSnapshot(b));
    const original = repo.publishedFlow(flowId)!;
    if (kind === 'ordinal') {
      assert.throws(() => update(), /steps-changed/);
      assert.deepEqual(repo.publishedFlow(flowId), original);
    }
    const title = kind === 'ordinal' ? original.steps[1].title : '기출 두 회 풀기';
    assert.equal(update(title, '기출 문제를 먼저 보세요').flowId, flowId);
    const live = repo.publishedFlow(flowId)!;
    assert.notEqual(live.versionId, original.versionId);
    assert.equal(live.steps[1].description, '기출 문제를 먼저 보세요');
    assert.equal(live.steps[1].id, original.steps[1].id);
    assert.deepEqual(repo.flowSnapshot(b), before);
    assert.deepEqual(readPublicNotes(read())!.steps, [{ id: live.steps[1].id, total: 1,
      notes: [{ id, month: '2026-12', body, earlierVersion: true }] }]);
  });
}

test('F0.5.8 accepts exactly one target, validates the day and passes the occurrence to the write RPC', () => {
  const put = { kind: 'put', repeat: 'r1', day: '2024-02-29', body: '한번 더', public: true } as const;
  assert.ok(validNotesRequest(put));
  assert.deepEqual(notesRpc(put), { fn: 'flowme_tu_flow_note_v1',
    args: { op: { action: 'put', repeat: 'r1', day: '2024-02-29', body: put.body, public: true } } });
  for (const invalid of [{ task: 't' }, { day: '2025-02-29' }, { day: '2026-1-02' }, { day: null },
    { repeat: '' }, { repeat: 'a'.repeat(161) }, { body: '긴'.repeat(81) }, { public: 1 }, { owner: maker }]) {
    assert.equal(validNotesRequest({ ...put, ...invalid }), false);
  }
  assert.equal(validNotesRequest({ kind: 'put', repeat: 'r1', body: '글', public: false }), false);
});

test('F0.5.8 repeat puts are scoped to writer, series and occurrence day and retain their imported version', () => {
  const { writers: [b, c], repo, notes, take, apply, update, read } = fixture(2, true);
  take(b);
  const repeat = repo.flowSnapshot(b).repeats[0].id, tomorrow = '2026-12-13';
  const check = (day: string, done = true) => {
    const base = repo.flowSnapshot(b).occurrences.find(o => o.repeat_id === repeat && o.day === day)?.seq ?? 0;
    apply(b, { kind: 'occ.put', opId: newOpId(), at: Date.UTC(2026, 11, 13), id: repeat, day, base,
      value: done ? { status: 'done', done_on: tomorrow, percent: 100 } : { status: 'open', done_on: null, percent: 0 } });
  };
  const put = { kind: 'put', repeat, day: today, public: true, body: '늦게 마침' } as const;
  assert.equal(notes.handle(repo, b, put).reason, 'not-done');
  check(today);
  assert.equal(notes.handle(repo, c, put).reason, 'not-found');
  const id = notes.handle(repo, b, put).id;
  assert.equal(typeof id, 'string');
  assert.equal(notes.handle(repo, b, { ...put, day: tomorrow }).reason, 'not-done');
  check(tomorrow);
  const second = notes.handle(repo, b, { ...put, day: tomorrow, public: false }).id;
  assert.equal(typeof second, 'string');
  assert.notEqual(second, id);
  update();
  assert.equal(notes.handle(repo, b, { ...put, body: '고친 후기' }).id, id);
  const mine = notes.handle(repo, b, { kind: 'mine' }).notes as Record<string, unknown>[];
  assert.deepEqual(mine.map(n => [n.task, n.repeat, n.day, n.public]), [[null, repeat, today, true], [null, repeat, tomorrow, false]]);
  assert.deepEqual(readPublicNotes(read())!.steps[0].notes, [{ id, month: '2026-12', body: '고친 후기', earlierVersion: true }]);
  check(today, false);
  assert.equal(read().notes, 0);
  assert.equal(notes.handle(repo, b, put).reason, 'not-done');
});

test('same link, new text and stable step ids, with the old schedule, check and review intact', () => {
  const { writers: [b, c], repo, notes, first, flowId, take, update, read } = fixture(2);
  const copy = take(b), body = '두 번 나눠 했어요', id = copy.put(body);
  const before = structuredClone(repo.flowSnapshot(b));
  const mine = notes.handle(repo, b, { kind: 'mine' });
  const task = before.tasks.find(t => t.title === '기출 풀기')!;
  assert.deepEqual([task.status, task.do_date], ['done', '2026-12-13']);
  assert.equal(readPublicNotes(read())!.steps[0].notes[0].earlierVersion, false);
  const second = update();
  assert.equal(second.flowId, flowId);
  const current = repo.publishedFlow(flowId)!;
  assert.notEqual(current.versionId, first.versionId);
  assert.deepEqual(current.steps.map(s => [s.id, s.title]), [['step-1000001', '접수'], ['step-1000002', '기출 두 회 풀기']]);
  assert.deepEqual(repo.flowSnapshot(b), before);
  assert.deepEqual(notes.handle(repo, b, { kind: 'mine' }), mine);
  const expected = [{ id: 'step-1000002', total: 1, notes: [{ id, month: '2026-12', body, earlierVersion: true }] }];
  assert.deepEqual(read().steps, expected, 'anonymous wire carries no account, version, task or precise date');
  assert.deepEqual(readPublicNotes(read())!.steps, expected);
  assert.equal(copy.put('고친 후기'), id);
  const newer = take(c).put('새 판에서 했어요');
  const rows = readPublicNotes(read())!.steps[0].notes;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find(n => n.id === id), { id, month: '2026-12', body: '고친 후기', earlierVersion: true });
  assert.equal(rows.find(n => n.id === newer)?.earlierVersion, false);
});

test('after update only visible reviews count, a maker hide leaves just its count, and a restore keeps the original version', () => {
  const { writers, take, repo, notes, flowId, update, read } = fixture(5);
  const copies = writers.map(take);
  const [hidden, blocked, folded, withdrawn] = copies.map((c, i) => c.put('후기 ' + i));
  assert.ok(notes.handle(repo, maker, { kind: 'maker.hide', note: hidden, hide: true }).ok);
  assert.ok(notes.handle(repo, operator, { kind: 'op.act', note: blocked, action: 'hide' }).ok);
  assert.ok(notes.handle(repo, null, { kind: 'report', flowId, noteId: folded, reason: 'privacy', body: null }).ok);
  assert.ok(notes.handle(repo, writers[3], { kind: 'unpublish', id: withdrawn }).ok);
  copies[4].check(false);
  update();
  assert.deepEqual(read().steps, [{ id: 'step-1000002', total: 0, notes: [], makerHidden: 1 }]);
  assert.equal(read().notes, 0);
  assert.ok(notes.handle(repo, maker, { kind: 'maker.hide', note: hidden, hide: false }).ok);
  assert.deepEqual(readPublicNotes(read())!.steps, [{ id: 'step-1000002', total: 1, notes: [
    { id: hidden, month: '2026-12', body: '후기 0', earlierVersion: true },
  ] }]);
  notes.publicMakers.delete(maker);
  assert.deepEqual(read().steps, []);
});

test('the public wire accepts a complete cursor only and maps it to the page RPC', () => {
  const first = { kind: 'public' as const, flowId: 'flow-' + randomUUID() };
  const more = { ...first, stepId: 'step-1000002', afterNote: randomUUID() };
  assert.ok(validNotesRequest(first) && validNotesRequest(more));
  assert.deepEqual(notesRpc(first), { fn: 'flowme_tu_flow_notes_public_v1', args: { flow_id: first.flowId } });
  assert.deepEqual(notesRpc(more), { fn: 'flowme_tu_flow_notes_page_v1',
    args: { flow_id: more.flowId, step_id: more.stepId, after_note: more.afterNote } });
  for (const bad of [{ ...first, stepId: more.stepId }, { ...first, afterNote: more.afterNote },
    { ...more, stepId: '' }, { ...more, stepId: 's'.repeat(81) }, { ...more, stepId: 's/s' },
    { ...more, afterNote: 'x' }, { ...more, flowId: '' }, { ...more, owner: maker }, { ...more, kind: 'stats' }]) {
    assert.equal(validNotesRequest(bad), false);
  }
});

test('page after 20 uses a visible id within the step, even at identical timestamps or after hides', () => {
  const { writers, take, repo, notes, flowId, update, read } = fixture(23);
  const copies = writers.map(take);
  update();
  const ids = copies.map((copy, i) => copy.put('나중에 쓴 후기 ' + i)).sort().reverse();
  const next = (afterNote: string, stepId = 'step-1000002') => notes.handle(repo, null, { kind: 'public', flowId, stepId, afterNote });
  const first = readPublicNotes(read())!.steps[0];
  assert.deepEqual([first.total, first.notes.length, first.nextAfter], [23, 20, ids[19]]);
  assert.ok(first.notes.every(n => n.earlierVersion === true));
  assert.equal(next(first.nextAfter!, 'step-1000001').ok, false);
  const hide = (note: string) => assert.ok(notes.handle(repo, maker, { kind: 'maker.hide', note, hide: true }).ok);
  hide(ids[0]);
  hide(ids[20]);
  const rest = readPublicNotes(next(first.nextAfter!))!.steps[0];
  assert.deepEqual([rest.total, rest.makerHidden, rest.nextAfter], [21, 2, undefined]);
  assert.deepEqual([...first.notes, ...rest.notes].map(n => n.id), ids.filter(id => id !== ids[20]));
  hide(first.nextAfter!);
  assert.equal(next(first.nextAfter!).ok, false, 'reload instead of using a now hidden cursor');
  assert.equal(readPublicNotes(read())!.steps[0].nextAfter, undefined, 'exactly 20 left');
});

test('the parser trusts only a boolean mark and never copies source data onto a folded or legacy reply', () => {
  const note = { id: 'n', month: '2026-12', body: '후기' };
  const r = readPublicNotes({ ok: true, people: {}, steps: [{ id: 's', nextAfter: 'other', notes: [
    { ...note, earlierVersion: 'true', owner: 'w', versionId: 'v' }, { ...note, id: 'f', folded: true, earlierVersion: true },
  ] }] });
  assert.deepEqual(r!.steps, [{ id: 's', total: 2, notes: [note, { id: 'f', month: note.month, folded: true }] }]);
});
