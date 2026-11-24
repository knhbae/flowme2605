'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isTuDate, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { periodStartLabel,repeatUnit,ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import styles from './Repeat.module.css';

export const weekdays=['월','화','수','목','금','토','일'];
const weeks=['첫째','둘째','셋째','넷째','다섯째','마지막'];
const frequencies=[['daily','매일'],['weekdays','평일'],['weekly','매주'],['monthly','매달'],['yearly','매년']] as const;
export function RepeatDialog({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
  const box=useRef<HTMLDialogElement>(null),onClose=useRef(close);onClose.current=close;
  useEffect(()=>{
    const el=box.current;if(!el)return;
    el.showModal();
    return ()=>el.close();
  },[]);
  return <dialog ref={box} className={styles.dialog} aria-label={title} onCancel={e=>{e.preventDefault();onClose.current();}}>
    <header><h3>{title}</h3><button type="button" aria-label="닫기" onClick={close}>×</button></header>{children}
  </dialog>;
}
export function RuleEditor({draft,minDay,save,close}:{draft:TuRepeatDraft;minDay:string;save:(row:TuRepeatDraft)=>Promise<void>;close:()=>void}){
  const [rule,setRule]=useState<TuRepeatRule>(draft.rule),[ends,setEnds]=useState<TuRepeatEnd>(draft.ends);
  const [start,setStart]=useState(draft.start_date),[time,setTime]=useState(draft.time?.slice(0,5)??'');
  const [items,setItems]=useState(draft.checklist??[]),[notifyOff,setNotifyOff]=useState(draft.notify_off??false);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const currentDay=isTuDate(start)?start:minDay;
  function frequency(freq:TuRepeatRule['freq']){
    const n=Number(currentDay.slice(8));
    setRule(freq==='weekly'?{freq,weekdays:[weekday(currentDay)]}:freq==='monthly'?{freq,month_day:n}:
      freq==='yearly'?{freq,month:Number(currentDay.slice(5,7)),month_day:n}:{freq});
  }
  function toggleDay(d:number){
    const selected=new Set(rule.weekdays??[]);if(selected.has(d))selected.delete(d);else selected.add(d);
    setRule(selected.size?{freq:'weekly',weekdays:[...selected].sort((a,b)=>a-b)}:{freq:'weekly',period_only:true});
  }
  async function submit(e:FormEvent){
    e.preventDefault();if(busy)return;
    if(!isTuDate(start) || start<minDay){setError('시작할 날짜를 확인해 주세요.');return;}
    if(ends.kind==='until' && (!isTuDate(ends.date)||ends.date<start)){setError('마지막 날은 시작하는 날부터 고를 수 있습니다.');return;}
    if(ends.kind==='count' && (!Number.isSafeInteger(ends.count)||ends.count<1)){setError('반복 횟수를 확인해 주세요.');return;}
    setBusy(true);setError('');
    try{await save({...draft,rule,ends,start_date:start,time:repeatUnit(rule)==='day'?time||null:null,
      notify_off:notifyOff,checklist:items.filter(item=>item.title.trim())});close();}
    catch(e){setError(e instanceof Error?e.message:'반복을 저장하지 못했습니다.');setBusy(false);}
  }
  const monthMode=rule.period_only?'period':rule.nth?'nth':'day';
  return <RepeatDialog title="반복" close={()=>{if(!busy)close();}}><form onSubmit={submit}>
    <p className={styles.source}>{draft.title}</p><div className={styles.choices} role="group" aria-label="반복 종류">
      {draft.rule.interval && <button type="button" aria-pressed={!!rule.interval} onClick={()=>setRule(draft.rule)}>끝낸 날부터 {ruleLabel(draft.rule)}</button>}
      {frequencies.map(([freq,label])=><button key={freq} type="button" aria-pressed={!rule.interval && rule.freq===freq} onClick={()=>frequency(freq)}>{label}</button>)}
    </div>
    {rule.freq==='weekly' && !rule.interval && <fieldset><legend>요일</legend><div className={styles.choices}>{weekdays.map((name,i)=>
      <button type="button" key={name} aria-label={name+'요일'} aria-pressed={Boolean(rule.weekdays?.includes(i+1))} onClick={()=>toggleDay(i+1)}>{name}</button>)}</div>
      {rule.period_only && <small>요일 없이 그 주 안에</small>}</fieldset>}
    {rule.freq==='monthly' && !rule.interval && <label>매달 하는 때<select value={monthMode} onChange={e=>setRule(e.target.value==='period'?{freq:'monthly',period_only:true}:
      e.target.value==='nth'?{freq:'monthly',nth:{week:1,weekday:weekday(currentDay)}}:{freq:'monthly',month_day:Number(currentDay.slice(8))})}>
      <option value="day">날짜</option><option value="nth">몇째 요일</option><option value="period">날짜 없이 그 달 안에</option></select></label>}
    {rule.freq==='yearly' && <label>월<select value={rule.month} onChange={e=>setRule({...rule,month:Number(e.target.value)})}>
      {Array.from({length:12},(_,i)=><option key={i} value={i+1}>{i+1}월</option>)}</select></label>}
    {(rule.freq==='monthly' && !rule.interval && monthMode==='day' || rule.freq==='yearly') && <label>일<select aria-label="반복 날짜" value={rule.month_day} onChange={e=>setRule({...rule,month_day:Number(e.target.value)})}>
      {Array.from({length:31},(_,i)=><option key={i} value={i+1}>{i+1}일</option>)}</select></label>}
    {rule.freq==='monthly' && rule.nth && <div className={styles.choices}><label>순서<select value={rule.nth.week} onChange={e=>setRule({...rule,nth:{week:Number(e.target.value),weekday:rule.nth!.weekday}})}>
      {weeks.map((n,i)=><option key={n} value={i===5?-1:i+1}>{n}</option>)}</select></label>
      <label>요일<select value={rule.nth.weekday} onChange={e=>setRule({...rule,nth:{week:rule.nth!.week,weekday:Number(e.target.value)}})}>{weekdays.map((n,i)=>
        <option key={n} value={i+1}>{n}요일</option>)}</select></label></div>}
    <label>시작하는 날<input type="date" required value={start} min={minDay} onChange={e=>setStart(e.target.value)}/></label>
    {periodStartLabel(rule,start,minDay) && <small data-tu-period-start="">{periodStartLabel(rule,start,minDay)}</small>}
    {repeatUnit(rule)==='day' && <label>시간<input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>}
    <label>끝<select value={ends.kind} onChange={e=>setEnds(e.target.value==='until'?{kind:'until',date:currentDay}:e.target.value==='count'?{kind:'count',count:1}:{kind:'none'})}>
      <option value="none">없음</option><option value="until">날짜까지</option><option value="count">횟수</option></select></label>
    {ends.kind==='until' && <label>마지막 날<input type="date" required value={ends.date} min={start} onChange={e=>setEnds({kind:'until',date:e.target.value})}/></label>}
    {ends.kind==='count' && <label>몇 번<input type="number" min="1" step="1" required value={ends.count||''} onChange={e=>setEnds({kind:'count',count:Number(e.target.value)})}/></label>}
    <details><summary>하위 할 일 · 알림</summary>
      {items.map((item,i)=><label key={item.id}>하위 {i+1}<input aria-label={'하위 할 일 '+(i+1)} value={item.title} onChange={e=>setItems(items.map(v=>v.id===item.id?{...v,title:e.target.value}:v))}/></label>)}
      <button type="button" onClick={()=>setItems([...items,{id:newTaskId(),title:''}])}>하위 할 일 추가</button>
      <label><input type="checkbox" checked={notifyOff} onChange={e=>setNotifyOff(e.target.checked)}/>이 반복은 알림 끄기</label>
    </details>
    {error && <p role="alert">{error}</p>}<footer><button type="button" disabled={busy} onClick={close}>취소</button><button type="submit" disabled={busy}>저장</button></footer>
  </form></RepeatDialog>;
}
