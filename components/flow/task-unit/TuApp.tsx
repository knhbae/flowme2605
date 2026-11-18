'use client';
import { useEffect, useRef, useState } from 'react';
import { getAlphaBrowserClient } from '../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type { AlphaAuthConfig } from '../../../lib/flow/integrated-poc/alpha-auth/config';
import { isTuOpenResult, type TuRequest } from '../../../lib/flow/task-unit/model/wire';
import { createTuStore, type TuActiveStore } from '../../../lib/flow/task-unit/store/create-store';
import { TuToday } from './today/TuToday';
import styles from './today/TuToday.module.css';

type Screen = {owner: string; kind:'loading'|'closed'|'failed'|'signed-out'} | {owner:string;kind:'ready';store:TuActiveStore};
class CannotReachServer extends Error {}

export function TuApp({config}: {config:AlphaAuthConfig|null}) {
  const [owner,setOwner] = useState<string|null|undefined>(undefined);
  const auth = useRef<{owner:string; token:string}|null>(null);
  const [screen,setScreen] = useState<Screen>({owner:'',kind:'loading'});
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!config) { setOwner(null); return; }
    let subscription: {unsubscribe():void} | undefined;
    try {
      const client = getAlphaBrowserClient(config);
      subscription = client.auth.onAuthStateChange((_event, session) => {
        const id = session?.user.id;
        auth.current = id && session?.access_token && !session.user.is_anonymous ? {owner:id, token:session.access_token} : null;
        setOwner(auth.current?.owner ?? null);
      }).data.subscription;
    } catch { auth.current = null; setOwner(null); }
    return () => { subscription?.unsubscribe(); auth.current = null; };
  }, [config]);

  useEffect(() => {
    if (!owner) return;
    const id = owner;
    const controller = new AbortController();
    let active: TuActiveStore|undefined;
    const canceled = () => controller.signal.aborted || auth.current?.owner !== id;
    const transport = async (request: TuRequest): Promise<unknown> => {
      const session = auth.current;
      if (!session || session.owner !== id || controller.signal.aborted) throw new Error('session-changed');
      let response: Response;
      try {
        response = await fetch('/api/alpha/tasks', {
          method:'POST', cache:'no-store', credentials:'same-origin', redirect:'manual', signal:controller.signal,
          headers:{'Content-Type':'application/json',Authorization:'Bearer ' + session.token}, body:JSON.stringify(request),
        });
      } catch (error) { if (canceled()) throw error; throw new CannotReachServer(); }
      // Explicit application decisions always take precedence over an offline cache.
      if (response.type === 'opaqueredirect' || response.status === 401) return {ok:false,reason:'unauthenticated'};
      let result:unknown;
      try { result = await response.json(); }
      catch {
        if (response.status >= 500) throw new CannotReachServer();
        if (response.status === 403) return {ok:false,reason:'unauthenticated'};
        throw new Error('invalid-response');
      }
      if (response.status >= 500 && isTuOpenResult(result) && !result.ok && result.reason === 'unavailable')
        throw new CannotReachServer();
      return result;
    };
    async function start() {
      setScreen({owner:id,kind:'loading'});
      let store:TuActiveStore;
      try {
        const result = await transport({kind:'open'});
        if (canceled()) return;
        if (!isTuOpenResult(result)) throw new Error('invalid-open');
        if (!result.ok) {
          if (result.reason === 'unavailable') throw new CannotReachServer();
          setScreen({owner:id,kind:result.reason === 'unauthenticated' ? 'signed-out' : result.reason === 'not-enabled' ? 'closed' : 'failed'});
          return;
        }
        if (!result.value.exists || result.value.state !== 'moved') {
          // Cache this explicit state so a later offline start cannot reuse older eligibility.
          const saved = await createTuStore({owner:id,open:result.value,autoSync:false});
          saved.close();
          if (!canceled()) setScreen({owner:id,kind:'closed'});
          return;
        }
        store = await createTuStore({owner:id,open:result.value,transport});
      } catch (error) {
        if (canceled()) return;
        if (!(error instanceof CannotReachServer)) throw error;
        store = await createTuStore({owner:id,transport});
      }
      if (canceled()) { store.close(); return; }
      if (store.account.state !== 'moved' || store.account.epoch < 1) {
        store.close(); setScreen({owner:id,kind:'failed'}); return;
      }
      active = store; setScreen({owner:id,kind:'ready',store});
    }
    void start().catch(() => { if (!canceled()) setScreen({owner:id,kind:'failed'}); });
    return () => { controller.abort(); active?.close(); };
  }, [owner,retry]);
  if (owner === null || (screen.owner === owner && screen.kind === 'signed-out'))
    return <main className={styles.gate}><a href="/alpha">FlowMe로 돌아가기</a></main>;
  if (!owner || screen.owner !== owner || screen.kind === 'loading') return <main className={styles.gate} role="status">할 일을 열고 있습니다.</main>;
  if (screen.kind === 'ready') return <TuToday key={owner} store={screen.store} />;
  return <main className={styles.gate}><p>{screen.kind === 'closed' ? '이 계정은 새 화면을 쓰지 않습니다.' : '할 일을 열지 못했습니다.'}</p>
    {screen.kind === 'failed' && <button type="button" onClick={() => setRetry(n => n + 1)}>다시 시도</button>}
    <a href="/alpha">FlowMe로 돌아가기</a>
  </main>;
}
