/**
 * 바깥 연결 1단계 (STAGE1-v1 5절, 12/9 밤 확정): the link preview of a public Flow (/f/<id>) in KakaoTalk and other
 * messengers. Only words the public page itself already shows go out: the Flow title, its task count and its 기준 날 name.
 * The creator's 상황 한 줄 joins the description once the draft carries it (not yet: the 입력칸 waits for the user's check).
 * A Flow that is off, private or unreadable keeps the generic words, so nothing about it leaks.
 */
import { allowlistedDraftV14, type PublicV14Input } from './public-v14';

export const PUBLIC_FLOW_GENERIC_TITLE = '공개 Flow · FlowMe';
/** The fixed picture (FlowMe name and a vertical time line), the same for every Flow in stage 1. */
export const PUBLIC_FLOW_OG_IMAGE = { path: '/alpha/flow-share.png', width: 1200, height: 630, alt: 'FlowMe' } as const;

const TITLE_MAX = 80;
const clip = (text: string, max: number) => {
  const points = [...text.replace(/\s+/g, ' ').trim()];
  return points.length > max ? points.slice(0, max - 1).join('') + '…' : points.join('');
};

export type PublicFlowOg = { title: string; description: string | null };

/** null flow (missing, off, private, not v1.4) → the generic title and no description. */
export function publicFlowOg(flow: PublicV14Input | null, situation?: string | null): PublicFlowOg {
  if (!flow) return { title: PUBLIC_FLOW_GENERIC_TITLE, description: null };
  const draft = allowlistedDraftV14(flow);
  const name = clip(draft.title, TITLE_MAX);
  if (!name) return { title: PUBLIC_FLOW_GENERIC_TITLE, description: null };
  const roots = (draft.anchors ?? []).filter(a => !a.base && a.label.trim());
  // One 기준 날 by name; two or more read as plain 날짜 (the page asks for each of them).
  const fill = roots.length === 1 ? `${clip(roots[0].label, 20)}만 넣으면 내 날짜로 바뀌어요`
    : roots.length > 1 ? '날짜만 넣으면 내 날짜로 바뀌어요' : null;
  const line = situation ? clip(situation, 40) : '';
  const description = [line, fill].filter(Boolean).join(' · ') || null;
  return { title: `${name} · 할 일 ${draft.steps.length}개`, description };
}

/** The public origin for absolute og:image URLs: the configured https tunnel origin only (alpha.wikiplans.com). */
export function publicOgOrigin(env: Record<string, string | undefined>): URL | null {
  const value = env.FLOWME_ALPHA_TUNNEL_ORIGIN;
  if (!value || !/^https:\/\/[a-z0-9.-]+$/i.test(value)) return null;
  try { return new URL(value); } catch { return null; }
}
