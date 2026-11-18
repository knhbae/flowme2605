import type { ProgramPublicFlow, ProgramPublicVersion } from '../../integrated-poc/contract';

export type PublishedFlowRef = { flowId: string; versionId: string };

export type MigrationPublicSource = {
  readonly identities: ReadonlyMap<string, string>;
  readonly repository: {
    readonly flows: readonly Pick<ProgramPublicFlow, 'id' | 'ownerId' | 'currentVersionId'>[];
    readonly versions: readonly Pick<ProgramPublicVersion, 'id' | 'flowId'>[];
  } | null;
};

export function publishedFlowRefs(source: MigrationPublicSource, owner: string): PublishedFlowRef[] | null {
  const repository = source.repository;
  if (!repository) return null;
  const alias = source.identities.get(owner);
  if (!alias) return [];

  const owned = new Map(repository.flows.filter(flow => flow.ownerId === alias)
    .map(flow => [flow.id, flow.currentVersionId]));
  const missing = new Set(owned.keys());
  const refs: PublishedFlowRef[] = [];
  for (const version of repository.versions) {
    if (!owned.has(version.flowId)) continue;
    refs.push({ flowId: version.flowId, versionId: version.id });
    if (version.id === owned.get(version.flowId)) missing.delete(version.flowId);
  }
  if (missing.size) return null;
  return refs.sort((left, right) => compareId(left.flowId, right.flowId) || compareId(left.versionId, right.versionId));
}

function compareId(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}
