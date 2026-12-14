import { lazy, Suspense, useRef, useState, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { holidayName } from '../../../../lib/flow/task-unit/calendar/holidays-kr';
import { usePreview } from '../today/preview-context';
import v4 from '../today/TuTodayV4.module.css';
import type { TuTask, TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { getBlock, periodStart, rootCount, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { RenderBlock } from '../today/DayBlock';
import { useMemo } from 'react';
import { missedRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { TuRepeat, TuOccurrence } from '../../../../lib/flow/task-unit/model/stage3';
// Codex 4차 FIX 5 (G-02): the 년 보기 loads when 년 is first opened, not with the first page.
const YearCalendar = lazy(() => import('./YearCalendar').then(m => ({ default: m.YearCalendar })));
import { MonthCalendar } from './MonthCalendar';
import styles from '../today/TuToday.module.css';
import { CalendarV12 } from './CalendarV12';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

type Props={hiddenFolders?:ReadonlySet<string>;day:string;today:string;select:(date:string)=>void;tasks:readonly TuTask[];folders:readonly TuFolder[];blocks:TaskBlocks;render:RenderBlock;repeats:readonly TuRepeat[];occurrences:readonly TuOccurrence[]};
/** today-v4 preview accounts get the calendar-v1 tab (CalendarV12); everyone else keeps this one unchanged. */
export function CalendarView(props:Props & {store?:TuStore;onLabel?:(label:string)=>void;board?:ComponentProps<typeof CalendarV12>['board']}) {
  const preview=usePreview();
  return preview && props.store?<CalendarV12 {...props} store={props.store}/>:<CalendarClassic {...props}/>;
}
function CalendarClassic({day,today,select,tasks,folders,blocks,render,repeats,occurrences,hiddenFolders}:Props) {
  const [filter,setFilter]=useState('');
  const [annual,setAnnual]=useState(false);
  const missed=useMemo(()=>annual?missedRepeats(repeats,occurrences,today).filter(r=>!r.repeat.folder_id||!hiddenFolders?.has(r.repeat.folder_id)).map(row=>({day:row.day,folderId:row.repeat.folder_id})):
    [],[annual,repeats,occurrences,today,hiddenFolders]);
  const folder=folders.find(item=>item.id===filter && !item.deleted_at);
  const editor=useRef<HTMLDivElement>(null);
  const preview=usePreview();
  // today-v4 (V11-4): the picked day as a header row with its lines and a write line at the end. Tapping an empty day
  // opens its write line under a tinted "이 날은 비어 있습니다" header; leaving it unwritten closes it again.
  const [writing,setWriting]=useState<string|null>(null);
  const dayBlock=getBlock(blocks,'day',day,folder?.id),filled=rootCount(dayBlock)>0;
  const blankOf=(date:string)=>editor.current?.querySelector<HTMLTextAreaElement>('[data-tu-day="'+date+'"] textarea[data-tu-blank="true"]');
  function pick(date:string){
    const empty=rootCount(getBlock(blocks,'day',date,folder?.id))===0;
    flushSync(()=>{select(date);setWriting(empty?date:null);});
    if(empty)blankOf(date)?.focus();
  }
  function closeIfIdle(el:HTMLElement){
    setTimeout(()=>{if(el.contains(document.activeElement))return;
      if([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t=>t.value))return;setWriting(null);},0);
  }
  function dayHead(){
    const open=dayBlock.unfiled.concat(dayBlock.folders.flatMap(g=>g.lines)).filter(l=>!l.depth && l.task.status==='open').length;
    const tag=day===today?'오늘':day===addDays(today,1)?'내일':null;
    const hol=holidayName(day);
    return <><span className={v4.dn}>{Number(day.slice(8))}</span><span className={v4.wd} data-wd={weekday(day)}>{'월화수목금토일'[weekday(day)-1]}</span>
      {hol && <span className={styles.monthHolidayChip} data-v12-holiday-chip="">{hol}</span>}
      {tag && <span className={v4.tag+(tag==='내일'?' '+v4.soft:'')}>{tag}</span>}
      {filled?<span className={v4.meta}>{day===today?'남은 일 '+open+'개':open?open+'개':'다 끝냄'}</span>:<span className={v4.tmpn}>이 날은 비어 있습니다</span>}</>;
  }
  function write(date:string) {
    select(date);
    requestAnimationFrame(()=>editor.current?.querySelector<HTMLTextAreaElement>('[data-tu-day="'+date+'"] textarea[data-tu-blank="true"]')?.focus());
  }
  return <div className={styles.calendarLayout}>
    <section className={styles.panel} data-tu-pane="" aria-label="달력">
      {folders.some(item=>!item.deleted_at) && <label className={styles.filter}>폴더 <select value={folder?.id??''} onChange={e=>setFilter(e.target.value)}>
        <option value="">전체</option>{folders.filter(item=>!item.deleted_at).map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      <div className={styles.tools} aria-label="달력 범위">
        <button type="button" aria-pressed={!annual} onClick={()=>setAnnual(false)}>달</button>
        <button type="button" aria-pressed={annual} onClick={()=>setAnnual(true)}>년</button>
      </div>
      {annual?<Suspense fallback={null}><YearCalendar day={day} tasks={tasks} folderId={folder?.id??null} missed={missed} selectYear={select}
        openMonth={date=>{select(date);setAnnual(false);}}>
        {render(getBlock(blocks,'year',periodStart('year',day),folder?.id),{folderId:folder?.id})}</YearCalendar></Suspense>:
        <MonthCalendar hiddenFolders={hiddenFolders} {...{tasks,today,day,select,folder,repeats,occurrences}} write={preview?pick:write} pick={preview?pick:undefined} v4Dots={preview}/>}
    </section>
    {!annual && preview && <div className={styles.panel+' '+v4.calday} ref={editor} data-tu-pane="" aria-label="고른 날의 할 일"
      onBlurCapture={e=>{if(writing===day)closeIfIdle(e.currentTarget);}}>
      {(filled || writing===day) && render(dayBlock,{folderId:folder?.id,showBlank:true,v4:{head:dayHead(),
        headClass:v4.dh+(day===today?' '+v4.today:'')+(filled?'':' '+v4.tmpd),onHead:()=>{if(filled)blankOf(day)?.focus();else pick(day);},
        foldDone:true,foldClass:v4.donef,sectionClass:v4.section}})}
    </div>}
    {!annual && !preview && <div className={styles.panel} ref={editor} data-tu-pane="" aria-label="고른 날의 할 일">
      {render(getBlock(blocks,'day',day,folder?.id),{folderId:folder?.id})}
      {(['month','week'] as const).map(unit=><div key={unit}>{render(getBlock(blocks,unit,periodStart(unit,day),folder?.id),{folderId:folder?.id})}</div>)}
    </div>}
  </div>;
}
