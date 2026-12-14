import { useRef, useState } from 'react';
import { addDays, endOfMonth, localToday, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { usePreview, v4Part } from '../today/preview-context';
import styles from './PropertyBar.module.css';

// today-v5 #7 (preview accounts): '2027년 3월 ▾' opens a year/month grid, and 다음 주 · 다음 달 chips sit over the calendar.
// Both come from the v4 parts chunk, so the first load (this sheet is on it through PropertyBar and MoveSheet) does not grow.
const YearMonthGrid = v4Part('YearMonthGrid');
const DateQuickChips = v4Part('DateQuickChips');

export type DateSheetTimeState = { time: string; committed: string; changed: boolean };

export function hasSelectedDay(when: TuWhen | undefined, value: string | null, due = false): value is string {
  return !due && when?.do_unit === 'day' && !!value;
}
export function initTimeState(when?: TuWhen): DateSheetTimeState {
  const initial = when?.do_time?.slice(0, 5) ?? '';
  return { time: initial, committed: initial, changed: false };
}
export function changeTimeState(state: DateSheetTimeState, next: string): DateSheetTimeState {
  return { ...state, time: next, changed: true };
}
export function commitTimeState(
  state: DateSheetTimeState,
  when: TuWhen | undefined,
  value: string | null,
  due = false,
): { state: DateSheetTimeState; commit: { when: TuWhen; timeChanged: true } | null } {
  if (!hasSelectedDay(when, value, due) || state.time === state.committed) return { state, commit: null };
  return {
    state: { time: state.time, committed: state.time, changed: true },
    commit: { when: { do_unit: 'day', do_date: value, do_time: state.time || null }, timeChanged: true },
  };
}
export function clearTimeState(
  state: DateSheetTimeState,
  when: TuWhen | undefined,
  value: string | null,
  due = false,
): { state: DateSheetTimeState; commit: { when: TuWhen; timeChanged: true } | null } {
  if (!hasSelectedDay(when, value, due)) return { state: { ...state, time: '', changed: true }, commit: null };
  return {
    state: { time: '', committed: '', changed: true },
    commit: { when: { do_unit: 'day', do_date: value, do_time: null }, timeChanged: true },
  };
}
export function pickWhenValue(
  state: DateSheetTimeState,
  do_unit: TuWhen['do_unit'],
  do_date: string | null,
): { when: TuWhen; timeChanged: boolean } {
  return {
    when: { do_unit, do_date, do_time: do_unit === 'day' && state.time ? state.time : null },
    timeChanged: state.changed,
  };
}

export function dayLabel(day: string | null) {
  return day ? Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일' : '날짜 없음';
}
export function whenLabel(when:TuWhen){
  const day=when.do_date;
  if(!day)return '날짜 없음';
  if(when.do_unit==='week')return dayLabel(day)+'부터 '+dayLabel(addDays(day,6))+'까지';
  if(when.do_unit==='month')return Number(day.slice(5,7))+'월 안에';
  if(when.do_unit==='year')return day.slice(0,4)+'년 안에';
  return dayLabel(day)+(when.do_time?' '+when.do_time.slice(0,5):'');
}
export function DateSheet({value,when,choose,chooseWhen,due=false,startTomorrow=false,maxDay,onAnchor,calendarOpen=false,commitTimeOnly=false,dayOnly=false}:{
  startTomorrow?:boolean;calendarOpen?:boolean;dayOnly?:boolean;
  /**
   * The sheet edits a task's own day (PropertyBar, LineV21, MoveSheet): a time changed alone is saved on that day (blur,
   * 확인, 시간 없음). Off where the day is still to be chosen (이어 하기 preset to tomorrow, 밀린 일, 폴더 계획 넣기): the time
   * then waits for a day to be picked, as before.
   */
  commitTimeOnly?:boolean;
  value:string|null;maxDay?:string|null;onAnchor?:()=>void;when?:TuWhen;choose?:(day:string|null)=>void;chooseWhen?:(when:TuWhen,timeChanged:boolean)=>void;due?:boolean;
}){
  const today=localToday(),week=startOfWeek(today);
  const preview=usePreview();
  const [expanded,setExpanded]=useState(calendarOpen);
  const [ym,setYm]=useState(false);
  const [month,setMonth]=useState(()=>(value??today).slice(0,7)+'-01');
  const [timeState,setTimeState]=useState(()=>initTimeState(when));
  const timeRef=useRef(timeState);
  const sheetRef=useRef<HTMLElement>(null);
  const last=endOfMonth(month);
  const hasDay=commitTimeOnly && hasSelectedDay(when,value,due);
  const dirty=hasDay && timeState.time!==timeState.committed;
  function updateTime(next:DateSheetTimeState){timeRef.current=next;setTimeState(next);}
  function onTimeChange(next:string){updateTime(changeTimeState(timeRef.current,next));}
  function commitTime(){
    if(!hasDay)return;
    const result=commitTimeState(timeRef.current,when,value,due);
    updateTime(result.state);
    if(result.commit)chooseWhen?.(result.commit.when,result.commit.timeChanged);
  }
  function onTimeBlur(relatedTarget:EventTarget|null){
    if(typeof Node!=='undefined' && relatedTarget instanceof Node && sheetRef.current?.contains(relatedTarget))return;
    commitTime();
  }
  function clearTime(){
    if(!hasDay){updateTime({...timeRef.current,time:'',changed:true});return;}
    const result=clearTimeState(timeRef.current,when,value,due);
    updateTime(result.state);
    if(result.commit)chooseWhen?.(result.commit.when,result.commit.timeChanged);
  }
  function pick(do_unit:TuWhen['do_unit'],do_date:string|null){
    if(dayOnly && do_unit!=='day' && do_unit!=='none')return;
    if(do_date&&maxDay&&do_date>maxDay)return;
    const picked=pickWhenValue(timeRef.current,do_unit,do_date);
    chooseWhen?.(picked.when,picked.timeChanged);choose?.(do_date);
  }
  return <section ref={sheetRef} className={styles.sheet} role="group" aria-label={due?'마감일 고르기':'하는 날 고르기'}>
    <div className={styles.week}>{Array.from({length:7},(_,i)=>{
      const offset=startTomorrow?i+1:i;
      const day=addDays(today,offset);
      return <button key={day} type="button" disabled={!!maxDay&&day>maxDay} aria-pressed={day===value && (!when || when.do_unit==='day')} onClick={()=>pick('day',day)}>
        {offset===0?'오늘':offset===1?'내일':['월','화','수','목','금','토','일'][weekday(day)-1]}<small>{Number(day.slice(8))}</small></button>;
    })}</div>
    {!due && <div>
      <label>시간 <input type="time" value={timeState.time} onChange={e=>onTimeChange(e.target.value)} onBlur={e=>onTimeBlur(e.relatedTarget)}/></label>
      {dirty && <button type="button" onMouseDown={e=>e.preventDefault()} onClick={commitTime}>확인</button>}
      {!!timeState.time && <button type="button" onMouseDown={e=>e.preventDefault()} onClick={clearTime}>시간 없음</button>}
    </div>}
    {!due && !hasDay && <p>날짜를 고르면 이 시간으로 저장돼요</p>}
    <div>{startTomorrow && <button type="button" disabled={!!maxDay&&today>maxDay} aria-pressed={today===value && (!when || when.do_unit==='day')} onClick={()=>pick('day',today)}>오늘</button>}
      {!due && !dayOnly && <><button type="button" disabled={!!maxDay&&week>maxDay} onClick={()=>pick('week',week)}>이번 주 안에</button>
      <button type="button" disabled={!!maxDay&&addDays(week,7)>maxDay} onClick={()=>pick('week',addDays(week,7))}>다음 주 안에</button></>}
      <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>달력</button>
      <button type="button" onClick={()=>pick('none',null)}>{due?'마감일 없음':dayOnly?'날짜 빼기':'날짜 없음'}</button></div>
    {expanded && <>
      {preview && !dayOnly && <DateQuickChips today={today} keys={['next-week','next-month']} maxDay={maxDay} value={!when||when.do_unit==='day'?value:null}
        onPick={day=>{setMonth(day.slice(0,7)+'-01');pick('day',day);}}/>}
      <div className={styles.month}><button type="button" aria-label="지난달 보기" onClick={()=>setMonth(addDays(month,-1).slice(0,7)+'-01')}>‹</button>
        {preview?<button type="button" data-dp-ym-title="" aria-expanded={ym} aria-label={month.slice(0,4)+'년 '+Number(month.slice(5,7))+'월, 해와 달 고르기'}
          onClick={()=>setYm(!ym)}>{month.slice(0,4)}년 {Number(month.slice(5,7))}월 <span aria-hidden="true">▾</span></button>
          :<span>{month.slice(0,4)}년 {Number(month.slice(5,7))}월</span>}
        <button type="button" aria-label="다음 달 보기" onClick={()=>setMonth(addDays(last,1))}>›</button></div>
      {preview && ym ? <YearMonthGrid month={month} today={today} onPick={next=>{setMonth(next);setYm(false);}}/> : <div className={styles.calendar}>
        {Array.from({length:weekday(month)-1},(_,i)=><span key={'space'+i}/>)}
        {Array.from({length:Number(last.slice(8))},(_,i)=>{
          const day=month.slice(0,8)+String(i+1).padStart(2,'0');
          return <button key={day} type="button" disabled={!!maxDay&&day>maxDay} aria-label={dayLabel(day)} aria-pressed={day===value}
            onClick={()=>pick('day',day)}>{i+1}</button>;
        })}
      </div>}
      {!due && !dayOnly && <div><button type="button" disabled={!!maxDay&&month>maxDay} onClick={()=>pick('month',month)}>{month.slice(0,7)===today.slice(0,7)?'이번 달 안에':Number(month.slice(5,7))+'월 안에'}</button>
        <button type="button" disabled={!!maxDay&&month.slice(0,4)+'-01-01'>maxDay} onClick={()=>pick('year',month.slice(0,4)+'-01-01')}>{month.slice(0,4)===today.slice(0,4)?'올해 안에':month.slice(0,4)+'년 안에'}</button></div>}
    </>}
    {maxDay&&maxDay<'9999-12-31'&&<p>{dayLabel(addDays(maxDay,1))}부터는 기준일 뒤라 고를 수 없어요. {onAnchor&&<button type="button" onClick={onAnchor}>기준일 바꾸기 ›</button>}</p>}
  </section>;
}
