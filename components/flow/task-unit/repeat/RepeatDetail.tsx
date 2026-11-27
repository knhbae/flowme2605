'use client';
// repeat-edit v1.1 + detail-unify (11/26, preview accounts only, loaded via v4-detail-parts):
// RepeatDetail delegates to the unified TaskDetail component so normal and repeat detail share one component,
// one field order, and identical controls/spacing/fonts.
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { RepeatDetailTarget } from '../today/preview-context';
import { TaskDetail } from '../today/TaskDetail';
export { RepeatDetailHost } from './RepeatDetailHost';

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
