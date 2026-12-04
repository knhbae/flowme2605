'use client';
// repeat-edit v1.1 + detail-unify (11/26, preview accounts only, loaded via v4-detail-parts):
// RepeatDetail delegates to the unified TaskDetail component so normal and repeat detail share one component,
// one field order, and identical controls/spacing/fonts.
// 반복 기록 보기 (12/5): two tabs under the head, 설정 | 기록. 설정 is that TaskDetail exactly as before (it opens first, and
// stays mounted while 기록 shows so nothing typed in it is lost); 기록 is RepeatHistory. `historyDay` (놓친 반복 시트's
// 기록에서 보기 ›) opens on 기록 with that day chosen.
// 기록 loads on first open (Codex next7 r1: it was in the preview account's first load through v4-parts).
import { lazy, Suspense, useEffect, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { RepeatDetailTarget } from '../today/preview-context';
import { TaskDetail } from '../today/TaskDetail';
import h from './RepeatHistory.module.css';
const RepeatHistory = lazy(() => import('./RepeatHistory').then((m) => ({ default: m.RepeatHistory })));
export { RepeatDetailHost } from './RepeatDetailHost';

export type RepeatDetailTab = 'settings' | 'history';

/** pane: inside the wide screens' right column, using the exact same unified component as TaskDetail. */
export function RepeatDetail({
  store, repeatId, day, today, backLabel = '오늘', pane = false, close, onRetarget, repeatExtrasWrite, historyDay = null,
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
  /** Open on 기록 with this past day chosen. */
  historyDay?: string | null;
}) {
  const [tab, setTab] = useState<RepeatDetailTab>(historyDay ? 'history' : 'settings');
  useEffect(() => {
    if (historyDay) setTab('history');
  }, [historyDay]);

  const tabs = (
    <div className={h.tabs} role="tablist" aria-label="반복 자세히" data-v4-repeat-tabs="">
      {([['settings', '설정'], ['history', '기록']] as const).map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} className={h.tab + (tab === key ? ' ' + h.tabOn : '')}
          data-v4-repeat-tab={key} onClick={() => setTab(key)}>{label}</button>
      ))}
    </div>
  );

  return (
    <>
      <div style={{ display: tab === 'settings' ? 'contents' : 'none' }} data-v4-repeat-tabpanel="settings">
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
          topSlot={tabs}
        />
      </div>
      {tab === 'history' && (
        <Suspense fallback={null}>
          <RepeatHistory store={store} repeatId={repeatId} today={today} backLabel={backLabel} pane={pane} close={close} tabs={tabs} pick={historyDay} />
        </Suspense>
      )}
    </>
  );
}
