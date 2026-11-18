import { useId } from 'react';
import type { TuDayBlock, TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict, TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { TuLineList, type LineGroup } from '../line/TuLineList';
import styles from './TuToday.module.css';

export type BlockOptions = {
  heading?: string; folderId?:string|null; showBlank?:boolean; flat?:boolean; showGroupMove?:boolean;
  history?:readonly {title:string;record:TuDayRecord}[];
};
export type RenderBlock = (block:TuDayBlock,options?:BlockOptions)=>React.ReactNode;
type Props = BlockOptions & {
  block: TuDayBlock; today: string; store: TuStore; menu: (id:string,blockId:string) => void; menuBlock:string|null; childOf: string | null; memoId: string | null;
  onMemoClose: (id:string) => void; editing: (id:string|null, group:LineGroup) => void;
  heldIds: ReadonlySet<string>; conflicts: ReadonlyMap<string,TuConflict[]>; showHeld: () => void; choose: (id:string) => void;
  moveGroup:(ids:readonly string[])=>void;
};
export function DayBlock({block, today, store, menu, menuBlock, childOf, memoId, onMemoClose, editing, heldIds,
  conflicts, showHeld, choose, heading, folderId:scope=null, showBlank=true, flat=false, showGroupMove=false, moveGroup,history}: Props) {
  const {date} = block;
  const unit=block.unit ?? (date?'day':'none');
  const instance=useId();
  const common = {store, onMenu:(id:string)=>menu(id,instance), memoTaskId:menuBlock===instance?memoId:null, onMemoClose};
  function notice(id: string) {
    const issues = conflicts.get(id);
    const task=store.getTask(id);
    const records=store.getDayRecords(id).filter(record=>!record.deleted_at && record.day<(task?.do_date ?? today) && record.percent!==null)
      .sort((a,b)=>a.day.localeCompare(b.day));
    const prior=records.at(-1);
    if (!heldIds.has(id) && !issues?.length && !task?.due_date && !prior) return null;
    return <div className={styles.issues}>
      {task?.due_date && <span>{'마감일 '+(task.due_date===today?'오늘':groupTitle('day',task.due_date))}</span>}
      {prior && <span>{records.length+1}일째, 지난번 {prior.percent}%</span>}
      {heldIds.has(id) && <button type="button" className={styles.failed} onClick={showHeld}>저장 못 함</button>}
      {issues?.map(c => <button type="button" key={c.id} onClick={() => choose(c.id)}>두 기기에서 고침</button>)}
    </div>;
  }
  function group(lines: TuTaskLine[], folderId: string|null, beforeBlank?: React.ReactNode) {
    const place = {do_unit:unit,do_date:date, folder_id:folderId, parent_id:null};
    const roots: string[] = [];
    const children = new Map<string,string[]>();
    for (const {task,depth} of lines) {
      if (!depth) roots.push(task.id);
      else if (depth === 1 && task.parent_id) {
        const siblings = children.get(task.parent_id);
        if (siblings) siblings.push(task.id); else children.set(task.parent_id,[task.id]);
      }
    }
    return <div data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={folderId??''} data-tu-parent-id="">
      <TuLineList {...common} ids={roots} place={place} showBlank={showBlank}
      beforeBlank={beforeBlank} onEditing={id => editing(id, place)} renderAfter={id => {
        const childIds = children.get(id) ?? [];
        const adding = menuBlock===instance && childOf===id;
        const childPlace = {...place, parent_id:id};
        return <>{notice(id)}
          {(childIds.length > 0 || adding) && <div className={styles.children} data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={folderId??''} data-tu-parent-id={id}>
            <TuLineList {...common} ids={childIds} place={childPlace} showBlank={adding} focusBlank={adding}
              onEditing={childId => editing(childId, childPlace)} renderAfter={notice} />
          </div>}
        </>;
      }} /></div>;
  }
  const groups = block.folders.map(({folder,lines}) => <section key={folder.id} className={styles.folder} data-tu-folder={folder.id}>
    <div className={styles.groupHead} data-tu-folder-target={folder.id}><h3>{folder.title}</h3>
      {showGroupMove && !store.readOnly && <button type="button" aria-label={folder.title+' 묶음 옮기기'} onClick={()=>moveGroup(lines.filter(line=>!line.depth).map(line=>line.task.id))}>묶음 옮기기</button>}</div>{group(lines, folder.id)}
  </section>);
  const dayName=heading ?? groupTitle(unit,date);
  return <section className={styles.day} data-tu-day={unit==='day' ? date : unit==='none'?'none':undefined} data-tu-block={unit} aria-label={dayName}>
    {!flat && <h2 data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={scope??undefined}
      aria-current={unit==='day' && date === today ? 'date' : undefined}>{unit==='day' && date===today && !heading?'오늘 · ':''}{dayName}</h2>}
    {group(block.unfiled, scope, groups)}
    {history?.map(({title,record})=><p className={styles.history} key={record.task_id+'-'+record.day}>→ {title}{record.percent!==null?' · '+record.percent+'%까지 함':''}{record.memo?' · '+record.memo:''}</p>)}
  </section>;
}
