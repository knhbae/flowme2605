'use client';
import { CHUNK_RELOAD_BUTTON, CHUNK_RELOAD_TEXT, type ChunkFailed } from '@/lib/flow/integrated-poc/chunk-reload';

/**
 * Chunk reload (12/10): a screen whose code failed to load (a lazy part after a deploy) reloads the page by itself once per
 * tab; any later failure in that tab shows one line. Any other error goes on to Next's own handling, as before this boundary existed.
 */
export default function AlphaError({ error }: { error: Error & { digest?: string } }) {
  const failed = typeof window === 'undefined' ? undefined : (window as { __flowmeChunkFailed?: ChunkFailed }).__flowmeChunkFailed;
  const decision = failed ? failed(error, true) : null;
  if (!decision) throw error;
  if (decision === 'reload') return null;
  return <div role="alert" data-chunk-notice="" style={{ minHeight: '100dvh', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center',
    gap: 8, padding: 16, background: '#fbfaf7', color: '#141417', fontSize: 16, textAlign: 'center' }}>
    <span>{CHUNK_RELOAD_TEXT}</span>
    <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: '0 12px', border: '1px solid #c8c8cc',
      borderRadius: 8, background: '#fff', color: '#2f5d50', font: 'inherit' }}>{CHUNK_RELOAD_BUTTON}</button>
  </div>;
}
