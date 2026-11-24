import { DateSheet } from '../line/DateSheet';
import type { TuFolder, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import styles from './TuToday.module.css';
export function MoveSheet({title,when,mode,direct,choose,folders,chooseFolder,close,maxDay,onAnchor,calendar=false}:{
  title:string;calendar?:boolean;
  maxDay?:string|null;onAnchor?:()=>void;when:TuWhen;mode:'move'|'copy';direct:()=>void;choose:(when:NonNullable<Destination['when']>)=>void;folders:readonly TuFolder[];
  chooseFolder:(id:string|null)=>void;close:()=>void;
}){
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog" aria-modal="true"
    aria-label={title} onClick={e=>e.stopPropagation()}><h2>{title}</h2>
    <button type="button" onClick={direct}>놓을 자리 직접 고르기</button>
    <DateSheet commitTimeOnly startTomorrow calendarOpen={calendar} {...{maxDay,onAnchor}} value={when.do_date} when={when} chooseWhen={(date,timeChanged)=>choose(timeChanged?date:{do_unit:date.do_unit,do_date:date.do_date})}/>
    <details><summary>{mode==='copy'?'다른 폴더에 복사하기':'다른 폴더로 옮기기'}</summary>
      <button type="button" onClick={()=>chooseFolder(null)}>폴더 없음</button>
      {folders.filter(f=>!f.deleted_at).map(f=><button type="button" key={f.id} onClick={()=>chooseFolder(f.id)}>{f.title}</button>)}
    </details>
    <button type="button" onClick={close}>닫기</button>
  </section></div>;
}
