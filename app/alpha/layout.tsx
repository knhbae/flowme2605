import type { ReactNode } from 'react';
import { CHUNK_RELOAD_SCRIPT } from '@/lib/flow/integrated-poc/chunk-reload';

// Chunk reload (12/10): an inline script before the app's chunks, so a chunk that fails to load (an old tab after a
// deploy) reloads the page once instead of Next's bare "Application error" (lib/flow/integrated-poc/chunk-reload).
export default function AlphaLayout({ children }: { children: ReactNode }) {
  return <><script dangerouslySetInnerHTML={{ __html: CHUNK_RELOAD_SCRIPT }} />{children}</>;
}
