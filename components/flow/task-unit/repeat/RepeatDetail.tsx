'use client';
// repeat-edit v1.1 + detail-unify (11/26, preview accounts only, loaded via v4-parts):
// RepeatDetail delegates to the unified TaskDetail component so normal and repeat detail share one component,
// one field order, and identical controls/spacing/fonts.
// RepeatDetailHost watches held commands for stale-base repeat.split conflicts.
import { useEffect } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import {
  getWatchedPromoteSplits, handleHeldPromoteConflicts, subscribePromoteWatch,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { drainStagedDetailOps } from '../today/detail-autosave';
import { openRepeatDetail, snack, type RepeatDetailTarget } from '../today/preview-context';
import { TaskDetail } from '../today/TaskDetail';

/** pane: inside the wide screens' right column, using the exact same unified component as TaskDetail. */
export function RepeatDetail({
  store, repeatId, day, today, backLabel = '오늘', pane = false, close, onRetarget, repeatExtrasWrite,
}: {
  store: TuStore;
  repeatId: string;
  day: string;
  today: string;
  backLabel?: string;
  pane?: boolean;
  close: () => void;
  onRetarget?: (next: RepeatDetailTarget) => void;
  repeatExtrasWrite?: boolean;
}) {
  return (
    <TaskDetail
      kind="repeat"
      store={store}
      repeatId={repeatId}
      day={day}
      today={today}
      backLabel={backLabel}
      pane={pane}
      close={close}
      onRetarget={onRetarget}
      repeatExtrasWrite={repeatExtrasWrite}
    />
  );
}

/**
 * Preview-only watcher mounted once inside TuToday:
 * watches held commands for stale-base repeat.split conflicts and shows the conflict snackbar while keeping this-only values.
 * RepeatDetail itself renders in the same phone full-screen / PC right-pane container as TaskDetail inside TuToday.
 */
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
