import { useSyncExternalStore } from 'react';
import type { TuSaveState, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { usePreview, v4Part } from './preview-context';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';

const labels: Record<TuSaveState, string> = { saved: '저장됨', saving: '저장 중', offline: '연결 끊김', failed: '저장 못 함', conflict: '다른 기기에서 고침', 'memo-draft': '저장 안 한 하루 메모' };
const icons: Record<TuSaveState, string> = { saved: '✓', saving: '◷', offline: '↯', failed: '!', conflict: '⇄', 'memo-draft': '◷' };
const LazySaveSheet = v4Part('SaveSheet');

export function saveLabel(status: ReturnType<TuStore['getStatus']>) {
  // '하는 중' 1단계: when only 하는 중 changes wait, say so (they go once 하는 중 can be sent).
  const ongoingOnly = !!status.ongoingWaiting && !status.unconfirmed && status.state === 'saving' && status.count <= status.ongoingWaiting;
  const label = status.unconfirmed && status.state === 'saving' ? '저장 확인 못 함' : ongoingOnly ? '하는 중 변경 ' + status.ongoingWaiting + '건 대기' : labels[status.state];
  const count = status.count > 0 && status.state !== 'saved' && !ongoingOnly ? ' ' + status.count : '';
  return { label, count };
}

export function SaveBadge({ store, open, setOpen, choose, inlineSheet = true }: {
  store: TuStore; open: boolean; setOpen: (open: boolean) => void;
  /** 저장 믿음 (12/1): opens the 두 기기에서 고침 window for one open conflict. */
  choose?: (conflictId: string) => void;
  inlineSheet?: boolean;
}) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus, store.getStatus);
  const preview = usePreview();
  const held = useSyncExternalStore(store.subscribeStatus, store.getHeld, store.getHeld);
  const { label, count } = saveLabel(status);
  return <>
    <button type="button" data-tu-status={status.state} aria-label={label + count} onClick={() => setOpen(true)}>
      <span aria-hidden="true">{preview && status.state === 'saved' ? <svg className={v4.svIcon} viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M8.3 12.2l2.5 2.5 5-5.2" /></svg> : icons[status.state]}</span> <span className={styles.statusText}>{label}</span>{count}
    </button>
    {held.some(command => command.source) && <div className={styles.recoveryNotice}>
      <span role="status">2,000자를 넘긴 줄의 원문을 보관했습니다.</span>
      <button type="button" onClick={() => setOpen(true)}>원문 보기</button>
    </div>}
    {inlineSheet && open && <LazySaveSheet store={store} open={open} setOpen={setOpen} choose={choose} />}
  </>;
}
