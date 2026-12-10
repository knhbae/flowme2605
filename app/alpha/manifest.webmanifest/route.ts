import { alphaManifest } from '@/lib/flow/integrated-poc/share-target/manifest';
import { SHARE_TARGET_ON } from '@/lib/flow/integrated-poc/share-target/switch';

// Built once at build time from the share switch; served as the same static file it used to be.
export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(JSON.stringify(alphaManifest(SHARE_TARGET_ON), null, 2), {
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' },
  });
}
