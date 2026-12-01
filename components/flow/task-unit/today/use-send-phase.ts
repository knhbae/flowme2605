'use client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { SEND_SLOW_MS, sendPhase, shownSendPhase, type SendPhase, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

/** 저장 믿음 (12/1): where a watched change stands (lib/flow/task-unit/compute/send-watch.ts). No watch: 'sent'. */
export function useSendPhase(store: TuStore, watch: SendWatch | null | undefined): SendPhase {
  const subscribe = useCallback((fn: () => void) => {
    const status = store.subscribeStatus(fn), rows = store.subscribe(fn);
    return () => { status(); rows(); };
  }, [store]);
  const read = () => sendPhase(store, watch ?? null);
  const phase = useSyncExternalStore(subscribe, read, read);
  const [slowFor, setSlowFor] = useState<SendWatch | null>(null);
  useEffect(() => {
    if (!watch) return;
    const timer = setTimeout(() => setSlowFor(watch), SEND_SLOW_MS);
    return () => clearTimeout(timer);
  }, [watch]);
  return shownSendPhase(phase, !!watch && slowFor === watch);
}
