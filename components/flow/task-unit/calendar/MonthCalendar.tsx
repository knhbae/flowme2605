import { useMemo, useRef } from 'react';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { HOLIDAY_RANGE_LABEL, holidayName } from '../../../../lib/flow/task-unit/calendar/holidays-kr';
import { calendarIndex, groupTitle, isLate, monthGrid, shiftMonth } from '../../../../lib/flow/task-unit/compute/workspace';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { TuRepeat, TuOccurrence } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from '../today/TuToday.module.css';
import { calendarDots } from '../../../../lib/flow/task-unit/compute/tabs-v4';
import { folderPeriodInMonth } from '../../../../lib/flow/task-unit/compute/wide-layout';

type Props={hiddenFolders?:ReadonlySet<string>;day:string; today:string; tasks:readonly TuTask[]; folder?:TuFolder; small?:boolean; repeats?:readonly TuRepeat[]; occurrences?:readonly TuOccurrence[];
  select:(day:string)=>void; write?:(day:string)=>void;
  /** today-v4 wide screens: a day click (month and arrow-key moves keep using select). */
  pick?:(day:string)=>void;
  /** today-v4 (V11-4): up to three dots, teal while anything is left that day, grey once all is finished. */
  v4Dots?:boolean;
  /** today-v4 PC folder page (V12-D5): only this folder's tasks; "이 폴더 기간으로" goes to this day, an empty month says so. */
  folderHome?:string};
export function MonthCalendar({day,today,tasks,folder,small=false,repeats,occurrences,select,write,pick,hiddenFolders,v4Dots=false,folderHome}:Props) {
  const calendar=useRef<HTMLDivElement>(null);
  const index=useMemo(()=>calendarIndex(tasks,today,folder?.id??null),[tasks,today,folder]);
  const grid=useMemo(()=>monthGrid(day),[day]);
  const marks=useMemo(()=>{
    const days=new Map<string,Array<{id:string;title:string;status:string;late:boolean;repeat?:boolean;sub?:boolean}>>();
    for(const [date,rows] of index.days)days.set(date,rows.map(row=>({
      id:row.id,
      title:row.parent_id ? '↳ ' + (row.title.trim() || '제목 없음') : row.title,
      status:row.status,
      late:isLate(row,today),
      sub:!!row.parent_id,
    })));
    if(repeats && occurrences)for(const row of projectRepeats(repeats,occurrences,grid[0],grid[grid.length-1],today)){
      if(row.status==='open'&&row.repeat.folder_id&&hiddenFolders?.has(row.repeat.folder_id))continue;
      if(row.unit!=='day'||(folder&&row.repeat.folder_id!==folder.id))continue;
      const rows=days.get(row.day)??[];
      rows.push({id:row.repeat.id,title:row.title,status:row.status,late:row.status==='open'&&row.day<today,repeat:true});days.set(row.day,rows);
    }
    return days;
  },[index,repeats,occurrences,grid,folder,today,hiddenFolders]);
  const start=folder?.source && tasks.filter(task=>task.folder_id===folder.id && !task.deleted_at && task.do_date)
    .reduce<string|null>((min,task)=>!min || task.do_date!<min?task.do_date:min,null);
  function key(event:React.KeyboardEvent<HTMLButtonElement>,date:string) {
    const offsets:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
    if (event.key==='Enter' && write) { event.preventDefault(); write(date); return; }
    const next=event.key in offsets?addDays(date,offsets[event.key]):
      event.key==='PageUp'?shiftMonth(date,-1):event.key==='PageDown'?shiftMonth(date,1):null;
    if (!next) return;
    event.preventDefault(); select(next);
    requestAnimationFrame(()=>calendar.current?.querySelector<HTMLButtonElement>('[data-tu-calendar-date="'+next+'"]')?.focus());
  }
  const selectedHoliday=holidayName(day);
  return <div ref={calendar} className={styles.monthCalendar} data-tu-calendar={small?'small':'month'}>
    <div className={styles.monthHead}>
      <h2>{day.slice(0,4)}년 {Number(day.slice(5,7))}월</h2>
      <span className={styles.monthNav}>
        <button type="button" className={styles.monthTodayBtn + ' ' + styles.monthNavBtn} onClick={()=>select(today)}>오늘</button>
        <button type="button" className={styles.monthNavBtn} aria-label="지난달" onClick={()=>select(shiftMonth(day,-1))}>‹</button>
        <button type="button" className={styles.monthNavBtn} aria-label="다음 달" onClick={()=>select(shiftMonth(day,1))}>›</button>
      </span>
    </div>
    {folder && folderHome && <div data-v4-folder-cal=""><span>이 폴더의 할 일만</span>
      <button type="button" onClick={()=>select(folderHome)}>이 폴더 기간으로</button></div>}
    <div className={styles.monthGrid}>
      {'월화수목금토일'.split('').map((label,i)=><span key={label} className={styles.weekday} data-weekday={i+1} data-day-tone={i===5?'sat':i===6?'sun':undefined}>{label}</span>)}
      {grid.map(date=>{
        const rows=marks.get(date)??[];
        const other=date.slice(0,7)!==day.slice(0,7);
        const wd=weekday(date);
        const holiday=other?null:holidayName(date);
        const tone=other?undefined:holiday?'hol':wd===7?'sun':wd===6?'sat':undefined;
        return <button type="button" key={date} data-tu-calendar-date={date} data-tu-place="" data-tu-date={date} data-tu-unit="day"
          data-tu-folder-id={folder?.id} data-weekday={wd} data-other-month={other} data-day-tone={tone} data-holiday={holiday?'true':undefined}
          data-flow-span={!!(start && typeof start==='string' && folder?.end_date && date>=start && date<=folder.end_date)}
          aria-label={groupTitle('day',date)+(holiday?' · '+holiday:'')+(rows.length?' · 할 일 '+rows.length+'개':'')+(index.due.has(date)?' · 마감일':'')}
          aria-current={date===today?'date':undefined} aria-pressed={day===date} tabIndex={day===date?0:-1}
          onClick={()=>(pick??select)(date)} onKeyDown={event=>key(event,date)}>
          <span className={styles.number} data-due={index.due.has(date)}>{Number(date.slice(8))}</span>
          {holiday && <span className={styles.holidayName} data-month-holiday-name="" title={holiday}>{holiday}</span>}
          {/* today-v4 D (11/23): repeats are a faint dot / faint title (not listed after today). */}
          {v4Dots?<span className={styles.dots} aria-hidden="true" data-v4-dots={calendarDots(rows.filter(r=>!r.repeat))?.tone}>{Array.from({length:calendarDots(rows.filter(r=>!r.repeat))?.count??0},(_,i)=><i key={i}/>)}
            {rows.some(r=>r.repeat && r.status==='open' && !r.late) && <i data-v4-repeat-dot=""/>}</span>:
          <span className={styles.dots} aria-hidden="true">{rows.slice(0,3).map(row=><i key={row.id} data-status={row.status} data-late={row.late} />)}
            {rows.length>3 && <small>+{rows.length-3}</small>}</span>}
          {!small && <span className={styles.calendarTitles} aria-hidden="true">{rows.slice(0,rows.length>3?2:3).map(row=><span key={row.id} title={row.title} data-repeat={row.repeat?'':undefined} data-sub={row.sub?'':undefined}>{row.title}</span>)}
            {rows.length>3 && <small>+{rows.length-2}</small>}</span>}
        </button>;
      })}
    </div>
    {selectedHoliday && <div className={styles.monthHolidayBar} data-month-holiday-chip="">
      <span>{Number(day.slice(8))} {'월화수목금토일'[weekday(day)-1]}</span>
      <span className={styles.monthHolidayChip}>{selectedHoliday}</span>
    </div>}
    <p className={styles.holidayFoot} data-month-holiday-foot="">{HOLIDAY_RANGE_LABEL}</p>
    {folder && folderHome && ![...marks].some(([date,rows])=>rows.length>0 && date.slice(0,7)===day.slice(0,7)) && !folderPeriodInMonth(tasks,folder.id,day) &&
      <p data-v4-folder-empty="">이 폴더의 {Number(day.slice(5,7))}월 할 일 없음</p>}</div>;
}
