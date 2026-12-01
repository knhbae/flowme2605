import { addDays, isTuDate, periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { addMonthsClamped,flowTaskUnit,stepDate,stepStart } from '../../../../lib/flow/task-unit/flow/projection';
import type { FlowPublic, FlowStep, PastChoice, TakeChoice } from '../../../../lib/flow/task-unit/flow/types';

type DeviceStorage = Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export const choiceKey = (flowId:string) => 'flowme:take:'+flowId;
export const resumeKey = (flowId:string) => 'flowme:take:resume:'+flowId;
const knownActions = new Set(['today','date','done','omit']);
export function freshChoice(flow:FlowPublic):TakeChoice {
  return {anchor:null,selected:flow.steps.map(s=>s.id),past:{}};
}
export function normalizeChoice(choice:TakeChoice):TakeChoice{
  const ids=new Set(choice.selected);
  return {...choice,past:Object.fromEntries(Object.entries(choice.past).filter(([id])=>ids.has(id)))};
}
export function recoverChoice(flow:FlowPublic,store:DeviceStorage):TakeChoice {
  const fresh=freshChoice(flow),raw=store.getItem(choiceKey(flow.flowId));
  if(!raw)return fresh;
  let data;
  try{data=JSON.parse(raw);}catch{return fresh;}
  if(!data || data.versionId!==flow.versionId || (data.anchor!==null&&!isTuDate(data.anchor)) || !Array.isArray(data.range))return fresh;
  const selected=flow.steps.filter(s=>data.range.includes(s.id)).map(s=>s.id);
  const past:Record<string,PastChoice>={};
  for(const id of selected){
    const entry=data.past?.[id];
    if(entry&&knownActions.has(entry.action)&&(entry.action!=='date'||isTuDate(entry.day)))past[id]=entry.action==='date'?{action:'date',day:entry.day}:{action:entry.action};
  }
  return {anchor:data.anchor,selected,past};
}
export function saveChoice(flow:FlowPublic,choice:TakeChoice,store:DeviceStorage,now=Date.now()){
  store.setItem(choiceKey(flow.flowId),JSON.stringify({versionId:flow.versionId,anchor:choice.anchor,range:choice.selected,past:choice.past,at:now}));
}
export function visibleDate(day:string,today:string):string {
  const options:Intl.DateTimeFormatOptions={timeZone:'UTC',month:'long',day:'numeric',weekday:'short'};
  if(day.slice(0,4)!==today.slice(0,4))options.year='numeric';
  return new Intl.DateTimeFormat('ko-KR',options).format(new Date(day+'T12:00:00Z'));
}
export function relative(when:FlowStep['when']):string {
  if(when.unit==='none')return '날짜 없음';
  if(when.offset===0)return when.unit==='monthday'?'기준일':when.unit==='week'?'기준일이 있는 주':when.unit==='month'?'기준일이 있는 달':'기준일';
  return Math.abs(when.offset)+({day:'일',week:'주',month:'개월',monthday:'개월'}[when.unit])+' '+(when.offset<0?'전':'후');
}
export function suggestedAnchor(flow:FlowPublic,today:string):string {
  const first=flow.steps.find(s=>s.when.unit!=='none');
  if(!first)return today;
  try{
    let candidate:string;
    if(first.when.unit==='monthday')candidate=addMonthsClamped(today,-first.when.offset);
    else if(first.when.unit==='month'){
      const d=new Date(today.slice(0,7)+'-01T12:00:00Z');
      d.setUTCMonth(d.getUTCMonth()-first.when.offset);candidate=d.toISOString().slice(0,10);
    }else candidate=addDays(today,-first.when.offset*(first.when.unit==='week'?7:1));
    const start=stepDate(first,candidate),end=periodEnd(flowTaskUnit(first.when.unit),start);
    return start&&end&&start<=today&&today<=end?candidate:today;
  }catch{return today;}
}
export function duration(flow:FlowPublic):string|null {
  // A mixed day/week/month plan has no exact fixed day count before an anchor is chosen.
  const dated=flow.steps.filter(s=>s.when.unit!=='none');
  if(!dated.length)return null;
  const first=dated[0],last=dated[dated.length-1];
  if(dated.every(s=>s.when.unit===first.when.unit)){
    const offsets=dated.map(s=>s.when.offset);
    const span=Math.max(...offsets)-Math.min(...offsets);
    if(span)return span+({day:'일',week:'주',month:'개월',monthday:'개월',none:''}[first.when.unit])+' 동안';
  }
  if(first===last||relative(first.when)===relative(last.when))return relative(first.when);
  return relative(first.when)+'부터 '+relative(last.when)+'까지';
}
export function nextFolderName(title:string,names:readonly string[]):string {
  const normalize=(name:string)=>name.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
  const occupied=new Set(names.map(normalize));
  if(!occupied.has(normalize(title)))return title;
  for(let n=2;;n++){
    const label=['','','둘째','셋째','넷째','다섯째'][n]??String(n)+'번째';
    const suffix=' ('+label+')';
    const stem=title.slice(0,100-suffix.length).replace(/[\uD800-\uDBFF]$/u,'').trimEnd();
    const candidate=stem+suffix;
    if(!occupied.has(normalize(candidate)))return candidate;
  }
}
export function datedStep(step:FlowStep,anchor:string|null):string|null {
  try{return stepStart(step,anchor);}catch{return null;}
}
export function safeSource(href:string):string|null {
  try{
    const url=new URL(href);
    return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}
