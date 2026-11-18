import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { ProgramPrivateSpace, ProgramPublicFlow, ProgramPublicRepository, ProgramPublicVersion } from '../../integrated-poc/contract';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { previewSource, type MigrationChanges, type MigrationRequest, type MigrationResponse, type MigrationSource } from '../migration/session';
import { TuMemoryBackend } from './memory-backend';
import { MemoryMigration } from './migration-memory';
import { type MigrationPublicSource, publishedFlowRefs } from './migration-public-refs';
import { runMigration } from './migration-service';

const owner = 'account-one', other = 'account-two', ownAlias = 'member-one', otherAlias = 'member-two';
const now = Date.UTC(2026, 10, 19);
const publicText = '공개 본문에만 있는 합성 문구', otherText = '다른 작성자의 합성 글';
const ownRefs = [
  { flowId: 'flow-a', versionId: 'a1' },
  { flowId: 'flow-a', versionId: 'a2' },
  { flowId: 'flow-z', versionId: 'z1' },
];

function flow(id: string, ownerId: string, currentVersionId: string): ProgramPublicFlow {
  return { id, ownerId, currentVersionId, category: '', situations: [], archived: false, derivedFrom: null };
}
function version(id: string, flowId: string, createdBy: string): ProgramPublicVersion {
  return { id, flowId, createdBy, number: id === 'a2' ? 2 : 1, parentVersionId: id === 'a2' ? 'a1' : null,
    title: publicText, summary: publicText, items: [], source: { kind: 'simulated-example', label: '', url: null, checkedAt: null },
    createdAt: new Date(now).toISOString() };
}
function fixture() {
  const identities = new Map([[owner, ownAlias], [other, otherAlias]]);
  const repository: ProgramPublicRepository = {
    flows: [flow('flow-z', ownAlias, 'z1'), flow('flow-other', otherAlias, 'other1'), flow('flow-a', ownAlias, 'a2')],
    versions: [version('z1', 'flow-z', ownAlias), version('a2', 'flow-a', otherAlias),
      version('other1', 'flow-other', ownAlias), version('a1', 'flow-a', ownAlias)],
    posts: [{ id: 'post-other', authorId: otherAlias, kind: 'experience', title: otherText, body: otherText,
      topic: '', flowId: 'flow-a', versionId: 'a2', itemId: null, evidencePostIds: [], media: [], deleted: false,
      createdAt: '2026-11-18', updatedAt: '2026-11-18' }], replies: [], proposals: [], reactions: [],
  };
  const ownSpace = createProgramPrivateSpace(), otherSpace = createProgramPrivateSpace();
  const addDocument = (space: ProgramPrivateSpace, id: string, text: string) => {
    space.text.documents.push({ id, title: id, folder: '미분류', folderId: 'folder-unfiled', lines: [{ id: id + '-line', text }] });
  };
  addDocument(ownSpace, 'private-doc', '내 문서 원문');
  addDocument(otherSpace, 'other-private-doc', otherText);
  ownSpace.publications.push({ flowId: 'flow-a', documentId: 'private-doc', creatorDraftId: null });
  ownSpace.publicationDrafts.push({ id: 'private-publication-draft', documentId: 'private-doc', requestId: 'private-request',
    flowId: 'flow-a', expectedVersionId: 'a2', sourceDocumentFingerprint: 'private-revision',
    title: '내 공개 초안 제목', summary: '', category: '', situationsText: '', sourceKind: 'simulated-example',
    sourceLabel: '', sourceUrl: '', derivedFrom: { flowId: 'flow-other', versionId: 'other1' }, rows: [], updatedAt: new Date(now).toISOString() });
  const source = new Map([[owner, { revision: 1, account: { space: ownSpace } }], [other, { revision: 1, account: { space: otherSpace } }]]);
  const backend = new TuMemoryBackend([], () => now);
  const social: MigrationPublicSource = { identities, repository };
  const open = (data: MigrationPublicSource = social) => new MemoryMigration(backend, source, () => now, data);
  return { identities, repository, source, backend, social, open };
}

function value<T>(result: MigrationResponse<unknown>): T {
  assert(result.ok, result.ok ? '' : result.reason);
  return result.value as T;
}
async function prepare(memory: MemoryMigration, account: string) {
  const repo = memory.repo(account);
  const run = (req: MigrationRequest) => runMigration(req, repo);
  const source = value<MigrationSource>(await run({ kind: 'source' }));
  const preview = previewSource(source, {}, []);
  assert.equal(preview.status, 'preview');
  const request: Extract<MigrationRequest, { kind: 'commit' }> = {
    kind: 'commit', id: randomUUID(), expectedRevision: source.revision, previewDigest: preview.previewDigest,
    sourceToken: source.sourceToken, answers: {}, deviceLines: [],
  };
  return { run, request };
}

test('M-17 freezes the owner’s public Flow/version pairs, keeps private draft links, and leaves both sources intact', async () => {
  const f = fixture(), memory = f.open(), { run, request } = await prepare(memory, owner);
  const beforePrivate = structuredClone(f.source), beforePublic = structuredClone(f.repository), beforeOther = f.backend.inspectMigration(other);
  value(await run(request));
  const frozen = memory.inspectFrozenSource(owner, request.id);
  assert(frozen);
  assert.deepEqual(frozen.publishedFlows, ownRefs);
  assert.deepEqual(frozen.account, beforePrivate.get(owner)!.account);
  const [publication] = frozen.account.space.publications;
  const draft = frozen.account.space.publicationDrafts.find(row => row.documentId === publication.documentId && row.flowId === publication.flowId);
  assert(draft && draft.id === 'private-publication-draft');
  assert(frozen.publishedFlows.some(row => row.flowId === publication.flowId && row.versionId === draft.expectedVersionId));
  assert(!frozen.publishedFlows.some(row => row.flowId === draft.derivedFrom?.flowId));
  assert.equal(memory.inspectFrozenSource(other, request.id), null);
  const moved = f.backend.inspectMigration(owner);
  const accountViews = [frozen, moved, value(await run({ kind: 'source' })), value(await run({ kind: 'archive' })),
    value(await run({ kind: 'changes' }))];
  for (const view of accountViews) {
    assert(!JSON.stringify(view).includes(publicText));
    assert(!JSON.stringify(view).includes(otherText));
  }
  value(await run(request));
  assert.deepEqual(f.backend.inspectMigration(owner), moved);
  const changes = value<MigrationChanges>(await run({ kind: 'changes' }));
  value(await run({ kind: 'return', id: request.id, expectedCursor: changes.cursor, exportDigest: changes.digest }));
  assert.deepEqual(memory.inspectFrozenSource(owner, request.id), frozen);
  assert.deepEqual(f.backend.inspectMigration(other), beforeOther);
  assert.deepEqual(f.source, beforePrivate);
  assert.deepEqual(f.repository, beforePublic);
});

test('M-17 resolves ownership from the trusted alias and accepts an account with no published Flow', () => {
  const f = fixture();
  assert.deepEqual(publishedFlowRefs(f.social, other), [{ flowId: 'flow-other', versionId: 'other1' }]);
  assert.deepEqual(publishedFlowRefs(f.social, ownAlias), []);
  f.identities.delete(owner);
  f.repository.flows.push(flow('raw-account-id', owner, 's1'));
  f.repository.versions.push(version('s1', 'raw-account-id', owner));
  assert.deepEqual(publishedFlowRefs(f.social, owner), []);
});

test('M-17 rejects a missing public repository or a current version belonging to another Flow before any writes', async () => {
  for (const invalid of ['missing-repository', 'crossed-version']) {
    const f = fixture();
    f.repository.flows[2].currentVersionId = 'other1';
    const memory = f.open(invalid === 'missing-repository' ? { identities: f.identities, repository: null } : f.social);
    const { run, request } = await prepare(memory, owner), before = f.backend.inspectMigration(owner);
    assert.deepEqual(await run(request), { ok: false, reason: 'migration-check' });
    assert.deepEqual(f.backend.inspectMigration(owner), before);
    assert.equal(memory.inspectFrozenSource(owner, request.id), null);
  }
});

test('M-17 detects a new owned version during the commit comparison and keeps the account on the old screen', async () => {
  const f = fixture();
  let reads = 0;
  const memory = f.open({ identities: f.identities, get repository() {
    if (++reads === 2) return { ...f.repository, versions: [...f.repository.versions, version('z2', 'flow-z', ownAlias)] };
    return f.repository;
  } });
  const { run, request } = await prepare(memory, owner), before = f.backend.inspectMigration(owner);
  assert.deepEqual(await run(request), { ok: false, reason: 'source-changed' });
  assert.deepEqual(f.backend.inspectMigration(owner), before);
  assert.equal(memory.inspectFrozenSource(owner, request.id), null);
  value(await run(request));
  assert.deepEqual(memory.inspectFrozenSource(owner, request.id)?.publishedFlows, ownRefs);
});
