import type { Metadata } from 'next';
import type { FlowPublic, FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { PUBLIC_FLOW_GENERIC_TITLE, PUBLIC_FLOW_OG_IMAGE, publicFlowOg, publicOgOrigin } from '../../../../lib/flow/task-unit/flow/public-og';
import { NON_INDEXABLE_ROUTE_ROBOTS } from '../../../../lib/flow/route-indexing-policy';
import { canonicalPublic } from './canonical';
import { askPageState } from './ask-page';
import { askCardWords, askOfFlow } from '../../../../lib/flow/task-unit/flow/ask';
import type { TakeParams } from './route';

type PublicReader = (flowId: string, request: Request, versionId?: string) => Promise<FlowPublic | FlowPublicV14 | null>;

/**
 * 바깥 연결 1단계 (STAGE1-v1 5절): the preview of /f/<id> in a messenger. It reads the Flow the same way the page does
 * (canonicalPublic: approved route, a published v1.4 Flow, the asked version), so a Flow that is off, private or missing
 * gets the generic title and nothing else. Search stays off (noindex) and the referrer policy is unchanged.
 */
export async function publicFlowMetadata(flowId: string, query: TakeParams, env: Record<string, string | undefined>,
  read: PublicReader): Promise<Metadata> {
  const resolved = await canonicalPublic(flowId, query, env, async () => new Headers(), read);
  // 부탁 링크 (ASK-LINK 5절): name, title, 마감 and why to tap; never the memo. Off or past: no title at all.
  const shown = resolved?.kind === 'page' ? resolved.flow as FlowPublicV14 : null;
  const ask = askPageState(query, shown);
  if (ask === 'off') return { title: askCardWords(null).title, robots: NON_INDEXABLE_ROUTE_ROBOTS, referrer: 'no-referrer' };
  const words = ask === 'live' && shown ? askCardWords(askOfFlow(shown)) : publicFlowOg(shown);
  const base: Metadata = { title: words.title, robots: NON_INDEXABLE_ROUTE_ROBOTS, referrer: 'no-referrer' };
  if (resolved?.kind !== 'page' || words.title === PUBLIC_FLOW_GENERIC_TITLE) return base;
  const origin = publicOgOrigin(env), image = PUBLIC_FLOW_OG_IMAGE;
  const description = words.description ?? undefined;
  return {
    ...base,
    ...(description ? { description } : {}),
    ...(origin ? { metadataBase: origin } : {}),
    openGraph: {
      type: 'website', siteName: 'FlowMe', title: words.title, ...(description ? { description } : {}),
      ...(origin ? { images: [{ url: image.path, width: image.width, height: image.height, alt: image.alt }] } : {}),
    },
    twitter: { card: origin ? 'summary_large_image' : 'summary', title: words.title, ...(description ? { description } : {}) },
  };
}
