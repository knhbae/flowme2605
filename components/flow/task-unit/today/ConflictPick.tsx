import type { TuConflict, TuConflictValue } from '../../../../lib/flow/task-unit/model/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { useState } from 'react';
import { whenLabel } from '../line/DateSheet';
import styles from './TuToday.module.css';
import { conflictHeading, openConflictItems } from '../../../../lib/flow/task-unit/compute/conflict-list';
function label(value: TuConflictValue) {
  if ('title' in value) return value.title;
  if ('memo' in value) return value.memo || '메모 없음';
  return whenLabel(value);
}
export function ConflictPick({conflict, store, close}: {conflict: TuConflict; store: TuStore; close: () => void}) {
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  async function resolve(kind:'kept'|'other'|'both',device?:string){
    if(busy)return;
    setBusy(true);setError(false);
    try{await store.resolveConflict(conflict.id,kind,device);close();}
    catch{setError(true);setBusy(false);}
  }
  const local = conflict.other.find(other => other.d === store.deviceId);
  const choices = [{kind:'kept' as const, device:undefined, value:conflict.kept, local:!local},
    ...conflict.other.map(other => ({kind:'other' as const, device:other.d, value:other.v, local:other === local}))];
  choices.sort((a,b) => Number(b.local) - Number(a.local));
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog"
    aria-label="두 기기에서 고침" onClick={event => event.stopPropagation()}>
    <h2>두 기기에서 고침</h2>
    {openConflictItems([conflict],store.getTask,store.getFolders()).map(item=><p key={item.id} data-tu-conflict-what="">{conflictHeading(item)}</p>)}
    <div className={styles.choices}>{choices.map(choice => <div key={choice.device ?? 'kept'}>
      <p>{label(choice.value)}</p>
      <button type="button" disabled={store.readOnly || busy} onClick={()=>void resolve(choice.kind,choice.device)}>
        {choice.local ? '이 기기 것' : '다른 기기 것'}</button>
      {choice.kind==='other' && <button type="button" disabled={store.readOnly || busy}
        onClick={()=>void resolve('both',choice.device)}>둘 다 남기기</button>}
    </div>)}</div>
    {error && <p role="alert">고른 내용을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    <button type="button" onClick={close}>닫기</button>
  </section></div>;
}
