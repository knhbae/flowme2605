import type { TuConflict, TuConflictValue } from '../../../../lib/flow/task-unit/model/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { dayLabel } from '../line/DateSheet';
import styles from './TuToday.module.css';
function label(value: TuConflictValue) {
  if ('title' in value) return value.title;
  if ('memo' in value) return value.memo || '메모 없음';
  return dayLabel(value.do_date) + (value.do_time ? ' ' + value.do_time.slice(0, 5) : '');
}
export function ConflictPick({conflict, store, close}: {conflict: TuConflict; store: TuStore; close: () => void}) {
  const local = conflict.other.find(other => other.d === store.deviceId);
  const choices = [{kind:'kept' as const, device:undefined, value:conflict.kept, local:!local},
    ...conflict.other.map(other => ({kind:'other' as const, device:other.d, value:other.v, local:other === local}))];
  choices.sort((a,b) => Number(b.local) - Number(a.local));
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog"
    aria-label="두 기기에서 고침" onClick={event => event.stopPropagation()}>
    <h2>두 기기에서 고침</h2>
    <div className={styles.choices}>{choices.map(choice => <div key={choice.device ?? 'kept'}>
      <p>{label(choice.value)}</p>
      <button type="button" disabled={store.readOnly} onClick={() => {
        void store.resolveConflict(conflict.id, choice.kind, choice.device); close();
      }}>{choice.local ? '이 기기 것' : '다른 기기 것'}</button>
    </div>)}</div>
    <button type="button" onClick={close}>닫기</button>
  </section></div>;
}
