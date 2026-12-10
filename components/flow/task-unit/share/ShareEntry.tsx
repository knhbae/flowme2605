'use client';
import { lazy, Suspense, useEffect, useState } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { keepShareWorker } from './share-inbox';

const ShareArrival = lazy(() => import('./ShareArrival'));

/**
 * 공유 입구 (SHARE_TARGET_ON only; TuToday loads this lazily): keeps the worker registered in the installed app, and when
 * FlowMe was opened by a share (/alpha?from=share…) shows the 선택 시트. Everything else loads only for a share.
 */
export default function ShareEntry({ store }: { store: TuStore }) {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    keepShareWorker();
    if (/[?&]from=share(&|$)/.test(location.search)) setArrived(true);
  }, []);
  if (!arrived) return null;
  return <Suspense fallback={null}><ShareArrival store={store} today={localToday()} onDone={() => setArrived(false)} /></Suspense>;
}
