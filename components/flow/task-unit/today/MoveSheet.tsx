import { DateSheet } from '../line/DateSheet';
import type { TuFolder, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { v4Part } from './preview-context';
import { SheetHead, SheetSection } from './SheetShell';
import styles from './TuToday.module.css';
// 폴더 고르기 v1 (12/1): preview accounts get the shared 칩 줄 + 찾기 창 in place of the folded list; it loads with the today-v4
// parts (this sheet is on the first load), other accounts keep the list.
const FolderChooser = v4Part('FolderChooser', <div aria-busy="true" />);
export function MoveSheet({title,when,mode,direct,choose,folders,chooseFolder,close,maxDay,onAnchor,calendar=false,store,current,preview=false,dayOnly=false}:{
  title:string;calendar?:boolean;dayOnly?:boolean;
  /** 폴더 고르기 v1: the store (최근, 새 폴더) and the folder the task is in now (✓). */
  store?:TuStore;current?:string|null;preview?:boolean;
  maxDay?:string|null;onAnchor?:()=>void;when:TuWhen & {parent_id?:string|null};mode:'move'|'copy';direct:()=>void;choose:(when:NonNullable<Destination['when']>)=>void;folders:readonly TuFolder[];
  chooseFolder:(id:string|null)=>void;close:()=>void;
}){
  // Parts rules v1.3 (2-1): the shared shell (swipe down; Esc is TaskActions'). Preview only: other accounts keep the old sheet.
  return <div className={styles.overlay} data-v4-scrim={preview?'':undefined} onClick={close}><SheetSection close={close} escape={false} className={styles.sheet} role="dialog" aria-modal="true"
    aria-label={title} data-v4-text-scale="" data-v4-sheet={preview?'box':undefined} onClick={e=>e.stopPropagation()}>{preview?<SheetHead title={title} close={close}/>:<h2>{title}</h2>}
    <button type="button" onClick={direct}>놓을 자리 직접 고르기</button>
    <DateSheet commitTimeOnly startTomorrow calendarOpen={calendar} {...{maxDay,onAnchor,dayOnly}} value={when.do_date} when={when} chooseWhen={(date,timeChanged)=>choose(timeChanged?date:{do_unit:date.do_unit,do_date:date.do_date})}/>
    {when.parent_id?<button type="button" disabled>폴더 바꾸기 <small>위 할 일과 같은 폴더를 써요</small></button>
    :preview&&store?<div data-move-folder=""><h3>{mode==='copy'?'다른 폴더에 복사하기':'다른 폴더로 옮기기'}</h3>
      <FolderChooser store={store} folders={folders} tasks={store.getTasks()} value={current??null} def={current??null} choose={chooseFolder}
        title={mode==='copy'?'어느 폴더에 복사할까요':'어느 폴더로 옮길까요'} label="폴더"/></div>:
    <details><summary>{mode==='copy'?'다른 폴더에 복사하기':'다른 폴더로 옮기기'}</summary>
      <button type="button" onClick={()=>chooseFolder(null)}>폴더 없음</button>
      {folders.filter(f=>!f.deleted_at).map(f=><button type="button" key={f.id} onClick={()=>chooseFolder(f.id)}>{f.title}</button>)}
    </details>}
    {!preview&&<button type="button" onClick={close}>닫기</button>}
  </SheetSection></div>;
}
