// The ⋯ menus (LineMenu for the old screen, LineMenuV4 for preview accounts) are not on the first load (G-02, Codex
// combined r4). They load once, while idle after the first screen, and the loaded module is kept here so a menu draws in
// the same frame as the press: no React.lazy, no Suspense (React holds a Suspense fallback about 300 ms, Codex r5 P2).
// A press before the module is in still opens the menu, as soon as it arrives (useLineMenu loads at once while open).
import { useEffect, useState } from 'react';

export type LineMenuModule = typeof import('./LineMenu');

let loaded: LineMenuModule | null = null;
let pending: Promise<LineMenuModule> | null = null;

/** The menu module, fetched once (a failed fetch may be tried again). */
export function loadLineMenu(): Promise<LineMenuModule> {
  return pending ?? (pending = import('./LineMenu').then(m => (loaded = m), e => { pending = null; throw e; }));
}
/** The module when it is already in, else null. */
export function lineMenuReady(): LineMenuModule | null {
  return loaded;
}

type Idle = (f: () => void, o?: { timeout: number }) => number;
function whenIdle(run: () => void): () => void {
  const g = globalThis as { requestIdleCallback?: Idle; cancelIdleCallback?: (id: number) => void };
  if (g.requestIdleCallback) {
    const id = g.requestIdleCallback(run, { timeout: 2000 });
    return () => g.cancelIdleCallback?.(id);
  }
  const id = setTimeout(run, 300);
  return () => clearTimeout(id);
}

/**
 * The menu module for a component that may open a menu. Closed: fetched while idle. Open before it is in: fetched at once,
 * and tried again every second while the menu stays open, so a press is never lost.
 */
export function useLineMenu(open: boolean): LineMenuModule | null {
  const [mod, setMod] = useState<LineMenuModule | null>(loaded);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (mod) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      loadLineMenu().then(m => { if (live) setMod(m); }, () => {
        if (live && open) retry = setTimeout(() => setAttempt(n => n + 1), 1000);
      });
    };
    const cancelIdle = open ? (load(), () => {}) : whenIdle(load);
    return () => { live = false; cancelIdle(); if (retry) clearTimeout(retry); };
  }, [mod, open, attempt]);
  return mod;
}
