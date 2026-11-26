import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useFlows } from '../flows/FlowContext';
import { RepeatOccurrenceRow } from '../repeat/RepeatList';
import type {projectRepeats} from '../../../../lib/flow/task-unit/repeat/projection';
import type {TuFolder} from '../../../../lib/flow/task-unit/model/types';
import { originalWhen } from '../flows/run-model';
import type { TuDayBlock, TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict, TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { DONE_SETTLE_MS, newlyDone, settlingLines, shouldFoldDone, splitDoneLines } from '../../../../lib/flow/task-unit/compute/today-v4';
import { taskRecordMetaInput } from '../../../../lib/flow/task-unit/compute/record-kind';
import { TuLineList, type LineGroup } from '../line/TuLineList';
import { usePreview, useShowDone } from './preview-context';
import { RecordMeta } from './RecordMeta';
import { movedFrom } from '../../../../lib/flow/task-unit/compute/today-d4';
import d4 from './TodayD4.module.css';
import styles from './TuToday.module.css';

export type BlockOptions = {
  heading?: string; folderId?:string|null; doTime?:string|null; showBlank?:boolean; flat?:boolean; showGroupMove?:boolean;
  before?:React.ReactNode;children?:React.ReactNode;
  /** today-v4 D: a row after the folder groups, above the write line (today's folded "반복 N"). */
  tail?:React.ReactNode; history?:readonly {title:string;record:TuDayRecord}[];
  /** today-v4 preview only: a header row that opens this block's write line, and done tasks folded from three on. */
  v4?:{head:React.ReactNode;headClass:string;onHead:(e:React.MouseEvent<HTMLButtonElement>)=>void;foldDone:boolean;foldClass:string;sectionClass?:string;
    /** Today Tidy v1.3 (phone only): drop the separate "오늘" day head so today starts directly with its tasks. */
    hideHead?:boolean;
    /** D (11/23), the today list only: done lines leave after the settle wait unless 끝낸 일 보기 is on (no "끝낸 일 N개" row). */
    hideDone?:boolean;
    /** 원하는 줄에 쓰기: the folder whose write line is open (shown even with nothing in it yet, as it will show once saved). */
    writeFolder?:string|null;
    /** Optional keyboard-nav attributes applied to the block header button (period write rows). */
    nav?:{stop:string;id:string;target?:string;collapsible?:string;section?:boolean}};
  /** calendar-v1 K2: a past day's write line makes its task done on that day (as the past view's list does). */
  createDone?:string;
};
export type RenderBlock = (block:TuDayBlock,options?:BlockOptions)=>React.ReactNode;
type Props = BlockOptions & {
  block: TuDayBlock; today: string; store: TuStore; menu: (id:string,blockId:string) => void; menuBlock:string|null; childOf: string | null; memoId: string | null;
  onMemoClose: (id:string) => void; editing: (id:string|null, group:LineGroup) => void;
  heldIds: ReadonlySet<string>; conflicts: ReadonlyMap<string,TuConflict[]>; showHeld: () => void; choose: (id:string) => void;
  moveGroup:(ids:readonly string[])=>void;flowHead?:boolean;flowFolders?:readonly TuFolder[];flowRepeats?:ReturnType<typeof projectRepeats>;
  /** today-v4 D (review 11/23): a folder subtitle (with a small ▾) opens its menu: N건 옮기기 (two or more open tasks), 폴더 열기. */
  folderMove?:(folder:{id:string;title:string},ids:readonly string[],day:string|null)=>void;
};
export function DayBlock({block, today, store, menu, menuBlock, childOf, memoId, onMemoClose, editing, heldIds,
  conflicts, showHeld, choose, heading, folderId:scope=null, doTime=null, showBlank=true, flat=false, showGroupMove=false, flowHead,flowFolders,flowRepeats,moveGroup,before,children,v4,createDone,folderMove,tail}: Props) {
  const flows=useFlows(),run=scope&&flows?.imports.find(i=>i.folderId===scope&&!i.undone);
  // today-v4 (V11-1): the due date is the row's own status there, so it is not repeated under the row.
  const preview=usePreview();
  // today-v4 D: done lines leave the list after the settle wait unless 끝낸 일 보기 is on (no "끝낸 일 N개" row).
  const showDone=useShowDone();
  const {date} = block;
  const unit=block.unit ?? (date?'day':'none');
  const instance=useId();
  const [doneOpen,setDoneOpen]=useState(false);
  // today-v4: a line just marked done stays in place for a moment, then the day folds ("자리 정리").
  const settleOn=!!v4?.foldDone && !flat;
  const seen=useRef(new Map<string,string>()),settleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const [settling,setSettling]=useState<ReadonlySet<string>>(()=>new Set());
  const allLines=settleOn?[...block.unfiled,...block.folders.flatMap(g=>g.lines)]:[];
  const justDone=settleOn?newlyDone(seen.current,allLines):[];
  const settleNow=justDone.length?new Set([...settling,...justDone]):settling;
  useLayoutEffect(()=>{
    if(!settleOn)return;
    seen.current=new Map(allLines.filter(l=>!l.depth).map(l=>[l.task.id,l.task.status]));
    // A line undone leaves the wait at once, so marking it done again (however soon) starts a fresh one.
    // A brief status flicker from a save confirmation can only delay the fold, never bring it forward.
    const reopened=[...settling].filter(id=>seen.current.get(id)!=='done');
    if(reopened.length)setSettling(old=>{const next=new Set(old);for(const id of reopened)next.delete(id);return next;});
    // A save confirmation can re-emit a line that is already settling; only a newly done line restarts the wait.
    if(!justDone.some(id=>!settling.has(id)))return;
    setSettling(old=>new Set([...old,...justDone]));
    clearTimeout(settleTimer.current);
    settleTimer.current=setTimeout(()=>setSettling(new Set()),DONE_SETTLE_MS);
  });
  useEffect(()=>()=>clearTimeout(settleTimer.current),[]);
  const common = {store, onMenu:(id:string)=>menu(id,instance), memoTaskId:menuBlock===instance?memoId:null, onMemoClose};
  function notice(id: string) {
    const issues = conflicts.get(id);
    const task=store.getTask(id);
    const dayRecords=store.getDayRecords(id);
    const records=dayRecords.filter(record=>!record.deleted_at && record.day<(task?.do_date ?? today) && record.percent!==null)
      .sort((a,b)=>a.day.localeCompare(b.day));
    const prior=!preview ? records.at(-1) : undefined;
    const recordMeta=preview && task ? taskRecordMetaInput(task, dayRecords, today) : null;
    const source=run&&run.items.find(i=>i.id===id&&!i.parentId),step=source&&run&&run.flow.steps.find(s=>s.id===source.stepId);
    const label=task?.ext.flow_today===today?'기준일이 바뀌어 오늘로':task?.ext.flow_capped===true?'기준일에 맞춤':null;
    const due=!preview && task?.due_date;
    // today-v4 D: a task moved out of 밀린 일 says where it came from ("11/21에서 옮김"), from the move's day record.
    const moved=preview && task?movedFrom(task,dayRecords):null;
    if (!heldIds.has(id) && !issues?.length && !due && !prior && !recordMeta && !step && !label && !moved) return null;
    return <div className={styles.issues} data-v4-meta-row={preview ? '' : undefined}>
      {recordMeta && <RecordMeta view={recordMeta.view} prior={recordMeta.prior} />}
      {moved && <span className={d4.movedFrom} data-v4-moved-from="">{moved}</span>}
      {due && task?.due_date && <span>{'마감일 '+(task.due_date===today?'오늘':groupTitle('day',task.due_date))}</span>}
      {step&&<span>원래 {originalWhen(step.when)}</span>}{label&&<span>{label}</span>}
      {prior && <span>{records.length+1}일째, 지난번 {prior.percent}%</span>}
      {heldIds.has(id) && <button type="button" className={styles.failed} onClick={showHeld}>저장 못 함</button>}
      {issues?.map(c => <button type="button" key={c.id} onClick={() => choose(c.id)}>두 기기에서 고침</button>)}
    </div>;
  }
  function group(lines: TuTaskLine[], folderId: string|null, beforeBlank?: React.ReactNode, blank=showBlank) {
    const base = {do_unit:unit,do_date:date, folder_id:folderId, parent_id:null};
    const place = unit==='day' && doTime ? {...base, do_time:doTime} : base;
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
      <TuLineList {...common} ids={roots} place={place} showBlank={blank} createDone={createDone} blankFirst={!!v4&&folderId===scope}
      beforeBlank={beforeBlank} onEditing={id => editing(id, base)} renderAfter={id => {
        const childIds = children.get(id) ?? [];
        const adding = menuBlock===instance && childOf===id;
        const childPlace = {...base, parent_id:id};
        return <>{notice(id)}
          {(childIds.length > 0 || adding) && <div className={styles.children} data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={folderId??''} data-tu-parent-id={id}>
            <TuLineList {...common} ids={childIds} place={childPlace} showBlank={adding} focusBlank={adding}
              onEditing={childId => editing(childId, childPlace)} renderAfter={notice} />
          </div>}
        </>;
      }} /></div>;
  }
  const [unfiledLines,...folderLines]=settleOn?settlingLines([block.unfiled,...block.folders.map(g=>g.lines)],settleNow):[];
  const hideDone=!!v4?.hideDone;
  const fold=settleOn && (hideDone?!showDone && [unfiledLines,...folderLines].some(ls=>ls.some(l=>!l.depth && l.task.status==='done'))
    :shouldFoldDone([unfiledLines,...folderLines]));
  const folded=fold?{unfiled:splitDoneLines(unfiledLines),folders:block.folders.map((g,i)=>({folder:g.folder,...splitDoneLines(folderLines[i])}))}:null;
  const doneCount=folded?folded.unfiled.done.filter(l=>!l.depth).length+folded.folders.reduce((n,g)=>n+g.done.filter(l=>!l.depth).length,0):0;
  const groupFolders=folded?folded.folders.filter(g=>g.open.length).map(g=>({folder:g.folder,lines:g.open})):[...block.folders];
  const repeatsByFolder=new Map<string,NonNullable<typeof flowRepeats>>();
  for(const row of flowRepeats??[]){
    const id=row.repeat.folder_id;if(!id)continue;
    if(!repeatsByFolder.has(id)&&!groupFolders.some(g=>g.folder.id===id)){const folder=flowFolders?.find(f=>f.id===id&&!f.deleted_at);if(folder)groupFolders.push({folder,lines:[]});}
    const rows=repeatsByFolder.get(id)??[];rows.push(row);repeatsByFolder.set(id,rows);
  }
  if(v4?.writeFolder&&!groupFolders.some(g=>g.folder.id===v4.writeFolder)){const folder=store.getFolders().find(f=>f.id===v4.writeFolder&&!f.deleted_at);if(folder)groupFolders.push({folder,lines:[]});}
  const groups = groupFolders.map(({folder,lines}) => <section key={folder.id} className={styles.folder} data-tu-folder={folder.id}>
    <div className={styles.groupHead} data-tu-folder-target={folder.id}>{preview && folderMove && showGroupMove && !store.readOnly
      ?<h3><button type="button" className={d4.folderHead} aria-haspopup="dialog" data-v4-folder-head="" aria-label={folder.title+' 폴더 메뉴'}
        onClick={()=>folderMove({id:folder.id,title:folder.title},lines.filter(line=>!line.depth && line.task.status==='open').map(line=>line.task.id),date)}>
        {folder.title}</button></h3>:<h3>{folder.title}</h3>}
      {flowHead&&flows?.imports.filter(i=>i.folderId===folder.id&&!i.undone).map(i=>{const ids=new Set(lines.filter(l=>!l.depth).map(l=>l.task.id));for(const r of repeatsByFolder.get(folder.id)??[])ids.add(r.repeat.id);const item=i.items.find(row=>ids.has(row.id));const index=i.flow.steps.findIndex(s=>s.id===item?.stepId);return index<0?null:<small key={i.id}> · {i.flow.steps.length}개 중 {index+1}번째</small>;})}
      {showGroupMove && lines.length>0 && !store.readOnly && !(preview && folderMove) &&
        <button type="button" aria-label={folder.title+' 묶음 옮기기'} onClick={()=>moveGroup(lines.filter(line=>!line.depth).map(line=>line.task.id))}>묶음 옮기기</button>}</div>{group(lines, folder.id,(repeatsByFolder.get(folder.id)??[]).map(r=><RepeatOccurrenceRow key={r.repeat.id+r.day} {...{store,today}} repeat={r.repeat} day={r.day} occurrence={r.occurrence} projected={r}/>),v4?v4.writeFolder===folder.id:showBlank)}
  </section>);
  const dayName=heading ?? groupTitle(unit,date);
  const headAttrs={'data-tu-place':'','data-tu-unit':unit,'data-tu-date':date??'','data-tu-folder-id':scope??undefined,
    'aria-current':unit==='day' && date === today ? 'date' as const : undefined};
  return <section className={styles.day+(v4?.sectionClass?' '+v4.sectionClass:'')} data-tu-day={unit==='day' ? date : unit==='none'?'none':undefined} data-tu-block={unit} data-v4-settling={settleOn&&settleNow.size?settleNow.size:undefined} aria-label={dayName}>
    {!flat && (v4?(v4.hideHead?null:<h2 {...headAttrs} className={v4.headClass}><button type="button" aria-label={dayName+' 할 일 쓰기'} data-v4-nav-stop={v4.nav?.stop} data-v4-nav-id={v4.nav?.id} data-v4-nav-target={v4.nav?.target} data-v4-nav-collapsible={v4.nav?.collapsible} data-v4-nav-section={v4.nav?.section?'true':undefined} onClick={v4.onHead}>{v4.head}</button></h2>):
      <h2 {...headAttrs}>{unit==='day' && date===today && !heading?'오늘 · ':''}{dayName}</h2>)}
    {before}{group(folded?folded.unfiled.open:block.unfiled, scope, tail?<>{groups}{tail}</>:groups)}
    {children}
    {folded && doneCount>0 && !hideDone && <div className={v4!.foldClass} data-open={doneOpen||undefined}>
      <button type="button" aria-expanded={doneOpen} onClick={()=>setDoneOpen(!doneOpen)}>
        <span aria-hidden="true">✓</span><span>끝낸 일 {doneCount}</span><span aria-hidden="true">{doneOpen?'접기 ▴':'▾'}</span></button>
      {doneOpen && <>{folded.unfiled.done.length>0 && group(folded.unfiled.done, scope, undefined, false)}
        {folded.folders.filter(g=>g.done.length).map(g=><div key={g.folder.id}>{group(g.done, g.folder.id, undefined, false)}</div>)}</>}
    </div>}
  </section>;
}
