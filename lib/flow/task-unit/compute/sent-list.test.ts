import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlanDraft } from '../authoring/drafts';
import type { OwnedFlow } from '../flow/api';
import { askDraft } from '../flow/ask';
import { folderToFlowV14, type FlowSendTask } from '../flow/folder-to-flow';
import type { FlowDraft, FlowDraftV14 } from '../flow/types';
import { buildSentList } from './sent-list';

const clock = { today: '2026-12-12', nowMs: Date.parse('2026-12-12T12:00:00+09:00') };
const first = '2026-12-10T09:00:00+09:00', last = '2026-12-11T01:00:00Z';
const folder = { id: 'folder-walk', title: '걷기' };
const task: FlowSendTask = {
  id: 'task-walk', folder_id: folder.id, title: '공원 걷기', sort_key: 'a', parent_id: null, memo: null,
  do_unit: 'none', do_date: null, do_time: null, due_date: null, repeat_from: null, own_values: {}, deleted_at: null,
};
const original = folderToFlowV14({ folder, tasks: [task] }, { lineIds: { was: null } }).draft;
const edited = folderToFlowV14({ folder, tasks: [{ ...task, title: '공원 두 바퀴 걷기', memo: '나만 보는 메모' }] },
  { lineIds: { was: original.steps } }).draft;

function link(id: string, publishedAt = first, data: FlowDraftV14 = original): OwnedFlow {
  // The owner read carries v1.4 fields under the plain FlowPublic type (server/flow-state).
  return { id, folderId: 'source-' + id, seq: 1, link: true, archived: false, draft: null,
    published: { ...data as FlowDraft, flowId: id, versionId: 'version-' + id, number: 1, publishedAt } };
}
function ask(id: string, until = clock.today, publishedAt = first): OwnedFlow {
  const data = askDraft({ title: '물 주기', due: '2026-12-05', name: '나', memo: '화분 두 개' });
  return { ...link(id, publishedAt, data), ask: { until, done: { count: 2, last } } };
}
function draft(id: string, folderId = 'source-' + id): OwnedFlow {
  return { id, folderId, seq: 3, archived: false, published: null,
    draft: { ...edited as FlowDraft, versionId: 'draft-' + id, number: 1, savedAt: last } };
}
function plan(id: string, updatedAt: number): PlanDraft {
  return { id, text: '걷기', anchorDate: null, on: [], picks: {}, from: null, createdAt: 1, updatedAt };
}

test('Flow와 부탁을 발행 시각순으로 섞고 같은 시각에는 seq, id로 정렬한다', () => {
  const earlier = { ...link('early'), seq: 100 };
  const middle = ask('ask', clock.today, '2026-12-11T09:30:00+09:00');
  const owned = Object.freeze([earlier, middle, link('b', last), { ...link('c', last), seq: 2 }, link('a', last)]);
  const model = buildSentList({ ...clock, owned });
  assert.deepEqual(model.sent.map(x => [x.kind, x.flowId]), [
    ['flow', 'c'], ['flow', 'a'], ['flow', 'b'], ['ask', 'ask'], ['flow', 'early'],
  ]);
  assert.deepEqual(buildSentList({ ...clock, owned: [...owned].reverse() }), model);
  assert.equal(model.initialTab, 'mine');
  assert.deepEqual(model.counts, { drafts: 0, sent: 5, off: 0, mine: 5 });
});

test('부탁은 마감이 지나도 마지막 날까지 열리고, 만료와 직접 끄기를 구분한다', () => {
  const owned = [ask('water'), { ...ask('closed', '2026-12-20'), archived: true, seq: 200 },
    { ...link('old', last), archived: true }];
  const { sent, off, counts } = buildSentList({ ...clock, owned });
  assert.deepEqual(sent, [{
    kind: 'ask', flowId: 'water', source: 'source-water', seq: 1, publishedAt: first, status: 'sent', archived: false,
    title: '물 주기', due: '2026-12-05', memo: '화분 두 개', name: '나', until: clock.today, done: { count: 2, last },
  }]);
  assert.deepEqual(off.map(x => x.flowId), ['old', 'closed']);
  assert.deepEqual(counts, { drafts: 0, sent: 1, off: 2, mine: 1 });
  const after = buildSentList({ owned, today: '2026-12-13', nowMs: clock.nowMs + 86400000 });
  assert.deepEqual(after.off.map(x => [x.flowId, x.status, x.archived]), [
    ['old', 'off', true], ['closed', 'off', true], ['water', 'off', false],
  ]);
  assert.deepEqual(after.counts, { drafts: 0, sent: 0, off: 3, mine: 0 });
});

test('같은 원본을 새 주소로 다시 보내면 지난 꺼짐 줄을 대체하고 다른 원본의 같은 제목은 유지한다', () => {
  const expired = ask('expired', '2026-12-11');
  const old = { ...link('old'), archived: true };
  const again = { ...ask('again', clock.today, last), folderId: expired.folderId };
  const newer = { ...link('new', last), folderId: old.folderId };
  const owned = [expired, old, newer, again, ask('other')];
  const result = buildSentList({ ...clock, owned });
  assert.deepEqual(result.sent.map(r => r.flowId), ['again', 'new', 'other']);
  assert.deepEqual(result.off, []);
  const withdrawn = { ...newer, archived: true, seq: 5 };
  const next = buildSentList({ ...clock, owned: [withdrawn, ...owned] });
  assert.deepEqual(next.off.map(r => r.flowId), ['new']);
  assert.equal(next.counts.mine, 2);
});

test('서버와 기기 초안을 각각 ID로 한 번만 세고 링크가 있는 폴더의 초안은 보낸 줄에 담는다', () => {
  const live = { ...link('sent'), folderId: folder.id };
  const waiting = draft('other');
  const owned = [waiting, draft('separate', folder.id), live, { ...waiting, seq: 2, draft: null },
    { ...draft('deleted'), archived: true }, { ...link('empty'), published: null }, { ...link('public'), link: undefined }];
  const local = plan('local', clock.nowMs);
  const model = buildSentList({ ...clock, owned, planDrafts: [local, plan('local', 2)] });
  assert.deepEqual(model.drafts.map(x => [x.kind, x.id]), [['plan', 'local'], ['server', 'other']]);
  assert.equal(model.drafts[0].updatedAtMs, clock.nowMs);
  assert.deepEqual(model.counts, { drafts: 2, sent: 1, off: 0, mine: 3 });
  assert.equal(model.sent[0].kind, 'flow');
  assert.deepEqual(model.sent[0].pending, { changed: 1, stepsChanged: false });
});

test('링크를 끌 때 예전 초안은 중복 집계하지 않고 끈 뒤 새로 저장한 초안은 남긴다', () => {
  const saved = draft('saved', folder.id);
  const live = { ...link('walk'), folderId: folder.id, seq: 4 };
  const off = { ...live, archived: true, seq: 5 };
  const newer = { ...saved, seq: 6 };
  const list = (...owned: OwnedFlow[]) => buildSentList({ ...clock, owned });
  assert.deepEqual(list(saved, live).counts, { drafts: 0, sent: 1, off: 0, mine: 1 });
  assert.deepEqual(list(saved, off).counts, { drafts: 0, sent: 0, off: 1, mine: 0 });
  assert.deepEqual(list(newer, off).counts, { drafts: 1, sent: 0, off: 1, mine: 1 });
});

test('폴더의 한 단계 수정은 원래 링크 한 줄에 1건, 같은 주소로 새 판을 보내면 0건이다', () => {
  const live = { ...link('walk'), folderId: folder.id };
  const before = structuredClone(live);
  const currentBySource = new Map([[folder.id, edited]]);
  const { sent } = buildSentList({ ...clock, owned: [live], currentBySource });
  assert.equal(sent[0].kind, 'flow');
  assert.deepEqual(sent[0].pending, { changed: 1, stepsChanged: false });
  assert.equal(sent[0].source, folder.id);
  assert.equal(sent[0].flowId, 'walk');
  assert.deepEqual(live, before);
  assert.ok(!JSON.stringify(sent).includes('나만 보는 메모'));
  const updated = { ...live, seq: 4, published: { ...live.published!, ...edited as FlowDraft,
    publishedAt: last, versionId: 'version-2', number: 2 } };
  const after = buildSentList({ ...clock, owned: [live, updated, ask('earlier')], currentBySource });
  assert.deepEqual(after.sent.map(r => r.flowId), ['walk', 'earlier']);
  assert.equal(after.sent[0].kind, 'flow');
  assert.equal(after.sent[0].pending, null);
});

test('공개본과 초안이 한 행에 있어도 중복 없이 변경 수와 단계 교체 여부를 보존한다', () => {
  const live = { ...link('walk'), draft: { ...draft('same').draft!, title: '새 제목' } };
  const model = buildSentList({ ...clock, owned: [live] });
  assert.deepEqual(model.counts, { drafts: 0, sent: 1, off: 0, mine: 1 });
  assert.equal(model.sent[0].kind, 'flow');
  assert.equal(model.sent[0].title, original.title);
  assert.deepEqual(model.sent[0].pending, { changed: 2, stepsChanged: false });
  const replacement = { ...original, steps: [{ ...original.steps[0], id: 'step-9876543' }] };
  const currentBySource = new Map([[live.folderId, replacement]]);
  const { sent } = buildSentList({ ...clock, owned: [live], currentBySource });
  assert.equal(sent[0].kind, 'flow');
  assert.deepEqual(sent[0].pending, { changed: 1, stepsChanged: true });
  const { off } = buildSentList({ ...clock, owned: [{ ...live, archived: true }], currentBySource });
  assert.equal(off[0].kind, 'flow');
  assert.equal(off[0].pending, null);
});

test('비어 있거나 발행 정보가 깨진 링크는 보낸 것으로 세지 않는다', () => {
  const empty = buildSentList(clock);
  assert.deepEqual(empty.counts, { drafts: 0, sent: 0, off: 0, mine: 0 });
  assert.equal(empty.initialTab, 'examples');
  const malformed = ask('many');
  const owned = [ask('missing-date', clock.today, 'invalid'), { ...link('missing'), published: null },
    { ...malformed, published: { ...malformed.published!, steps: [] } }];
  assert.deepEqual(buildSentList({ ...clock, owned }), empty);
  const invalid = buildSentList({ ...clock, owned: [ask('bad-until', 'not-a-day'), draft('only')] });
  assert.deepEqual(invalid.counts, { drafts: 1, sent: 0, off: 1, mine: 1 });
  assert.equal(invalid.initialTab, 'examples');
});
