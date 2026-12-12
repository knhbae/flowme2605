'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import type { AlphaAuthConfig } from '../../../lib/flow/integrated-poc/alpha-auth/config';
import { getAlphaBrowserClient } from '../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import { closedCut, localCut, readCut, type FirstCut } from '../../../lib/flow/task-unit/flow/first-cut';
import { FIRST_CUT_QA } from '../../../lib/flow/task-unit/flow/first-cut-qa';
import { createTuEndpointTransport } from './tu-transport';

export const FirstCutContext = createContext(localCut);
export const useFirstCut = () => useContext(FirstCutContext);

// Do not replace the workspace or its store when the switch changes. An old session's reply must never unlock a new one.
export function useRuntimeCut(config: AlphaAuthConfig | null, owner: string | null, flowId?: string, initial = false) {
  const key = flowId ? 'flow/' + flowId : owner;
  const [read, setRead] = useState<{ key: string; cut: FirstCut }>();
  useEffect(() => {
    if (!key || FIRST_CUT_QA) { setRead(undefined); return; }
    let active = true, request: AbortController | undefined;
    const refresh = async () => {
      request?.abort();
      const control = request = new AbortController();
      const timeout = setTimeout(() => control.abort(), 7000);
      let cut = closedCut;
      try {
        if (flowId) {
          const result = await fetch('/api/alpha/first-cut', { method: 'POST', cache: 'no-store', redirect: 'error',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'flow', flowId }), signal: control.signal });
          if (result.ok) cut = readCut(await result.json());
        } else if (config && owner) {
          const send = createTuEndpointTransport('/api/alpha/first-cut', getAlphaBrowserClient(config).auth, owner, control.signal, () => active);
          cut = readCut(await send({ kind: 'account' }));
        }
      } catch { /* fail closed */ }
      finally { clearTimeout(timeout); }
      if (active && request === control) setRead({ key, cut });
    };
    const resume = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = setInterval(resume, 30000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      active = false;
      request?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [config, key, owner, flowId]);
  if (FIRST_CUT_QA) return localCut;
  if (read && read.key === key) return read.cut;
  return initial && flowId ? { ...closedCut, visitor: true } : closedCut;
}
