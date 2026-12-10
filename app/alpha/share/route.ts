import { readShareForm, shareFallbackHeaders, shareFallbackPage, shareStashValue } from '@/lib/flow/integrated-poc/share-target/fallback';
import { SHARE_TARGET_ON } from '@/lib/flow/integrated-poc/share-target/switch';

// 공유 입구 서버 폴백: the shared words are read, tidied and handed back to this tab only. Never stored, never logged.
export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not Found', { status: 404,
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export async function POST(request: Request): Promise<Response> {
  if (!SHARE_TARGET_ON) return notFound();
  const form = await readShareForm(request);
  const stash = shareStashValue(form);
  return new Response(shareFallbackPage(stash), { status: 200, headers: shareFallbackHeaders(stash) });
}

export function GET(): Response {
  return notFound();
}
