import { firstCut } from '@/lib/flow/task-unit/server/first-cut';
import { PublicFlow } from '@/components/flow/AppClient';
import { toContentDisplayTitle } from '@/lib/flow/display-title';
import {
  getPublicFlowIndexingPolicy,
  NON_INDEXABLE_ROUTE_ROBOTS,
} from '@/lib/flow/route-indexing-policy';
import {
  getSourceBackedMyFlowMapForBundle,
  isSourceBackedFlowMapExecutable,
  mergeSourceBackedMyFlowBundles,
} from '@/lib/flow/source-backed-my-flow';
import { cloneSeedBundles } from '@/lib/flow/storage';
import { resolveCanonicalFlowAlias } from '@/lib/flow/canonical-flow-registry';
import { isP35Q3CopyEnabled } from '@/lib/flow/p35-round2-flags';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { cache } from 'react';
import type { FlowPublic, FlowPublicV14 } from '@/lib/flow/task-unit/flow/types';

// 바깥 연결 1단계 (STAGE1-v1 5절): the link preview and the page share one approved public read per request, so the
// per-Flow preview adds no second RPC. Only the approved reader's fixed request goes through the cache; the local
// fixture keeps its own request.
const readApprovedPublic = cache(async (flowId: string, version: string | undefined) => {
  const { readPublishedFlow } = await import('@/lib/flow/task-unit/server/flow-public');
  return readPublishedFlow(flowId, new Request('https://public.invalid/f/' + flowId), version);
});
async function sharedPublicRead(flowId: string, request: Request, version?: string): Promise<FlowPublic | FlowPublicV14 | null> {
  if (request.url === 'https://public.invalid/f/' + flowId) return readApprovedPublic(flowId, version);
  const { readPublishedFlow } = await import('@/lib/flow/task-unit/server/flow-public');
  return readPublishedFlow(flowId, request, version);
}

type PublicFlowSearchParams = Record<string, string | string[] | undefined>;

function buildSearchString(searchParams: PublicFlowSearchParams): string {
  const query = new URLSearchParams();
  Object.entries(searchParams).forEach(([key, value]) => {
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else if (value !== undefined) query.set(key, value);
  });
  return query.toString();
}

function decodeSlug(slug: string) {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

function findPublicFlow(slug: string) {
  const bundle = mergeSourceBackedMyFlowBundles(cloneSeedBundles()).find(
    (bundle) => bundle.flow.slug === decodeSlug(slug),
  );
  if (!bundle || !getPublicFlowIndexingPolicy(bundle).indexable) return undefined;
  const sourceBackedMap = getSourceBackedMyFlowMapForBundle(bundle);
  return sourceBackedMap && !isSourceBackedFlowMapExecutable(sourceBackedMap) ? undefined : bundle;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<PublicFlowSearchParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const q3CopyEnabled = isP35Q3CopyEnabled(buildSearchString(searchParams ? await searchParams : {}));
  const decodedSlug = decodeSlug(slug);
  const canonical = resolveCanonicalFlowAlias('public_slug', decodedSlug)?.entry;
  const bundle = findPublicFlow(canonical?.canonicalPublicSlug ?? decodedSlug);
  if (!bundle) {
    if(process.env.FLOWME_ALPHA_TU_PUBLIC==='enabled'){
      const {approvedPublicRoute,publicFlowId}=await import('@/components/flow/task-unit/flow-public/route');
      if(publicFlowId.test(decodedSlug)&&approvedPublicRoute(process.env)){
        const {publicFlowMetadata}=await import('@/components/flow/task-unit/flow-public/og-metadata');
        return publicFlowMetadata(decodedSlug,searchParams?await searchParams:{},process.env,sharedPublicRead);
      }
    }
    return {
      title: q3CopyEnabled ? '계획을 찾을 수 없습니다 | FlowMe' : 'Flow를 찾을 수 없습니다 | FlowMe',
      robots: NON_INDEXABLE_ROUTE_ROBOTS,
    };
  }

  const publicTitle = toContentDisplayTitle(bundle.flow.title);
  return {
    title: `${publicTitle} | FlowMe`,
    description: bundle.flow.description,
    robots: { index: true, follow: true },
    alternates: { canonical: canonical?.canonicalRoute ?? `/f/${bundle.flow.slug}` },
  };
}

export default async function P({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams:Promise<PublicFlowSearchParams> }) {
  const { slug } = await params;
  const decodedSlug = decodeSlug(slug);
  const canonical = resolveCanonicalFlowAlias('public_slug', decodedSlug)?.entry;
  if (canonical && canonical.canonicalPublicSlug !== decodedSlug) redirect(canonical.canonicalRoute);
  if (!findPublicFlow(decodedSlug)) {
    if(decodedSlug.startsWith('flow-')&&process.env.FLOWME_ALPHA_TU_PUBLIC==='enabled') {
      const {canonicalPublic}=await import('@/components/flow/task-unit/flow-public/canonical');
      const {headers}=await import('next/headers');
      const {readFlowImporters}=await import('@/lib/flow/task-unit/server/flow-public');
      const query=await searchParams,resolved=await canonicalPublic(decodedSlug,query,process.env,headers,sharedPublicRead);
      if(resolved?.kind==='redirect')redirect(resolved.path);
      // 부탁 링크: off, missing or past its last day shows "끈 부탁이에요" and nothing of it.
      const {AskOffPage,askPageState}=await import('@/components/flow/task-unit/flow-public/AskOff');
      const ask=askPageState(query,resolved?.kind==='page'?resolved.flow:null);
      if(ask==='off')return <AskOffPage/>;
      if(resolved?.kind==='page'){
        const {PublicFlowPage}=await import('@/components/flow/task-unit/flow-public/PublicFlowPage');
        const {readAlphaAuthConfig}=await import('@/lib/flow/integrated-poc/alpha-auth/config');
        // 해 본 사람 (v4.2 page only): the approved public RPC, null below 3.
        const tried=resolved.flow.planText?await readFlowImporters(resolved.flow.flowId,new Request('https://public.invalid/f/'+resolved.flow.flowId)):null;
        const cut = await firstCut(process.env, fetch, '', resolved.flow.flowId);
        return <PublicFlowPage visitor={cut.visitor} key={resolved.flow.versionId} flow={resolved.flow} config={readAlphaAuthConfig(process.env)}
          take={query.take==='1'} again={query.again==='1'} tried={tried} ask={ask==='live'}/>;
      }
    }
    notFound();
  }
  return <PublicFlow slug={decodedSlug} />;
}
