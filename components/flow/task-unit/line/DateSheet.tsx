import { useState } from 'react';
import { addDays, endOfMonth, localToday, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import styles from './PropertyBar.module.css';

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
export function DateSheet({value,when,choose,chooseWhen,due=false,startTomorrow=false,maxDay,onAnchor,calendarOpen=false}:{
  startTomorrow?:boolean;calendarOpen?:boolean;
  value:string|null;maxDay?:string|null;onAnchor?:()=>void;when?:TuWhen;choose?:(day:string|null)=>void;chooseWhen?:(when:TuWhen,timeChanged:boolean)=>void;due?:boolean;
}){
  const today=localToday(),week=startOfWeek(today);
  const [expanded,setExpanded]=useState(calendarOpen);
  const [month,setMonth]=useState(()=>(value??today).slice(0,7)+'-01');
  const [time,setTime]=useState(when?.do_time?.slice(0,5)??'');
  const [timeChanged,setTimeChanged]=useState(false);
  const last=endOfMonth(month);
  function pick(do_unit:TuWhen['do_unit'],do_date:string|null){
    if(do_date&&maxDay&&do_date>maxDay)return;
    chooseWhen?.({do_unit,do_date,do_time:do_unit==='day' && time?time:null},timeChanged);choose?.(do_date);
  }
  return <section className={styles.sheet} role="group" aria-label={due?'마감일 고르기':'하는 날 고르기'}>
    <div className={styles.week}>{Array.from({length:7},(_,i)=>{
      const offset=startTomorrow?i+1:i;
      const day=addDays(today,offset);
      return <button key={day} type="button" disabled={!!maxDay&&day>maxDay} aria-pressed={day===value && (!when || when.do_unit==='day')} onClick={()=>pick('day',day)}>
        {offset===0?'오늘':offset===1?'내일':['월','화','수','목','금','토','일'][weekday(day)-1]}<small>{Number(day.slice(8))}</small></button>;
    })}</div>
    <div>{!due && <><button type="button" disabled={!!maxDay&&week>maxDay} onClick={()=>pick('week',week)}>이번 주 안에</button>
      <button type="button" disabled={!!maxDay&&addDays(week,7)>maxDay} onClick={()=>pick('week',addDays(week,7))}>다음 주 안에</button></>}
      <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>달력</button>
      <button type="button" onClick={()=>pick('none',null)}>{due?'마감일 없음':'날짜 없음'}</button></div>
    {expanded && <>
      {startTomorrow && <button type="button" disabled={!!maxDay&&today>maxDay} onClick={()=>pick('day',today)}>오늘</button>}
      <div className={styles.month}><button type="button" aria-label="지난달" onClick={()=>setMonth(addDays(month,-1).slice(0,7)+'-01')}>‹</button>
        <span>{month.slice(0,4)}년 {Number(month.slice(5,7))}월</span>
        <button type="button" aria-label="다음 달" onClick={()=>setMonth(addDays(last,1))}>›</button></div>
      {!due && <label>시간 <input type="time" value={time} onChange={e=>{setTime(e.target.value);setTimeChanged(true);}}/></label>}
      <div className={styles.calendar}>
        {Array.from({length:weekday(month)-1},(_,i)=><span key={'space'+i}/>)}
        {Array.from({length:Number(last.slice(8))},(_,i)=>{
          const day=month.slice(0,8)+String(i+1).padStart(2,'0');
          return <button key={day} type="button" disabled={!!maxDay&&day>maxDay} aria-label={dayLabel(day)} aria-pressed={day===value}
            onClick={()=>pick('day',day)}>{i+1}</button>;
        })}
      </div>
      {!due && <div><button type="button" disabled={!!maxDay&&month>maxDay} onClick={()=>pick('month',month)}>{month.slice(0,7)===today.slice(0,7)?'이번 달 안에':Number(month.slice(5,7))+'월 안에'}</button>
        <button type="button" disabled={!!maxDay&&month.slice(0,4)+'-01-01'>maxDay} onClick={()=>pick('year',month.slice(0,4)+'-01-01')}>{month.slice(0,4)===today.slice(0,4)?'올해 안에':month.slice(0,4)+'년 안에'}</button></div>}
    </>}
    {maxDay&&maxDay<'9999-12-31'&&<p>{dayLabel(addDays(maxDay,1))}부터는 기준일 뒤라 고를 수 없어요. {onAnchor&&<button type="button" onClick={onAnchor}>기준일 바꾸기 ›</button>}</p>}
  </section>;
}
