'use client';
// Preview-only watcher mounted once inside TuToday (kept lightweight without pulling TaskDetail).
import { useEffect } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import {
  getWatchedPromoteSplits, handleHeldPromoteConflicts, subscribePromoteWatch,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { drainStagedDetailOps } from '../today/detail-autosave';
import { openRepeatDetail, snack } from '../today/preview-context';

export function RepeatDetailHost({ store }: { store: TuStore; today?: string }) {
  useEffect(() => {
    const check = () => {
      void drainStagedDetailOps(store);
      void handleHeldPromoteConflicts(store, getWatchedPromoteSplits(), info => {
        snack({
          text: info.notice,
          duration: 7000,
          action: {
            label: info.actionLabel,
            run: () => openRepeatDetail({ repeatId: info.repeatId, day: info.day }),
          },
        });
      });
    };
    check();
    const offStatus = store.subscribeStatus(check);
    const offWatch = subscribePromoteWatch(check);
    return () => {
      offStatus();
      offWatch();
    };
  }, [store]);

  return null;
}
