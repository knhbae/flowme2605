import { addDays, daysBetween, endOfMonth, isTuDate, periodEnd, weekday } from '../compute/dates';
import type { TuOccurrence,TuRepeat,TuRepeatRule } from '../model/types';

type Schedule=Pick<TuRepeat,'rule'|'start_date'|'ends'|'stopped_on'|'deleted_at'>;
const min=(a:string,b:string)=>a<b?a:b;
const max=(a:string,b:string)=>a>b?a:b;
export const repeatUnit=(rule:TuRepeatRule):'day'|'week'|'month'=>rule.period_only && rule.freq==='weekly'?'week':
  rule.period_only && rule.freq==='monthly'?'month':'day';
const days=(rule:TuRepeatRule)=>rule.freq==='daily'?[1,2,3,4,5,6,7]:rule.freq==='weekdays'?[1,2,3,4,5]:
  rule.period_only?[1]:[...new Set(rule.weekdays??[])].sort((a,b)=>a-b);
const monthIndex=(day:string)=>(Number(day.slice(0,4))-1)*12+Number(day.slice(5,7))-1;
const monthStart=(i:number)=>String(Math.floor(i/12)+1).padStart(4,'0')+'-'+String(i%12+1).padStart(2,'0')+'-01';

function dateInMonth(rule:TuRepeatRule,start:string,first:string):string|null{
  const length=Number(endOfMonth(first).slice(8));
  let n=Math.min(rule.month_day??Number(start.slice(8)),length);
  if(rule.period_only)n=1;
  else if(rule.nth){
    const {week,weekday:wd}=rule.nth;
    n=week===-1?length-(weekday(endOfMonth(first))-wd+7)%7:1+(wd-weekday(first)+7)%7+7*(week-1);
  }
  return n>length?null:first.slice(0,8)+String(n).padStart(2,'0');
}
// Fifth weekdays can be absent. Gregorian months repeat exactly every 400 years.
const fifthPrefixes=new Map<number,number[]>();
function fifthMonthsBefore(index:number,wd:number){
  let prefix=fifthPrefixes.get(wd);
  if(!prefix){
    prefix=[0];
    for(let i=0;i<4800;i++){
      const first=new Date(Date.UTC(2001,i,1)).getUTCDay()||7,last=new Date(Date.UTC(2001,i+1,0)).getUTCDate();
      prefix.push(prefix[i]+Number(29+(wd-first+7)%7<=last));
    }
    fifthPrefixes.set(wd,prefix);
  }
  return Math.floor(index/4800)*prefix[4800]+prefix[index%4800];
}
function rawCount(repeat:Schedule,through:string){
  const start=repeat.start_date,rule=repeat.rule;
  if(through<start)return 0;
  if(rule.freq==='monthly' || rule.freq==='yearly'){
    const yearly=rule.freq==='yearly',firstMonth=monthIndex(start),lastMonth=monthIndex(through);
    const lo=yearly?Math.floor(firstMonth/12):firstMonth,hi=yearly?Math.floor(lastMonth/12):lastMonth;
    const month=rule.month??Number(start.slice(5,7));
    const candidate=(i:number)=>dateInMonth(rule,start,monthStart(yearly?i*12+month-1:i));
    let count=!yearly && rule.nth?.week===5 ? fifthMonthsBefore(hi+1,rule.nth.weekday)-fifthMonthsBefore(lo,rule.nth.weekday) : hi-lo+1;
    const first=candidate(lo),last=candidate(hi);
    if(first && first<start)count--;if(last && last>through)count--;
    return Math.max(0,count);
  }
  const chosen=days(rule),length=daysBetween(start,through)+1,startWeekday=weekday(start);
  let count=Math.floor(length/7)*chosen.length;
  for(let i=0;i<length%7;i++)if(chosen.includes((startWeekday+i-1)%7+1))count++;
  return count;
}
function lastAllowed(repeat:Schedule,to:string){
  let last=repeat.ends.kind==='until'?min(to,repeat.ends.date):to;
  if(repeat.stopped_on && repeat.stopped_on<=last){
    if(repeat.stopped_on<=repeat.start_date)return null;
    last=addDays(repeat.stopped_on,-1);
  }return last>=repeat.start_date?last:null;
}
export function occurrenceCountThrough(repeat:Schedule,day:string){
  if(repeat.deleted_at || !isTuDate(day))return 0;
  const until=lastAllowed(repeat,day);if(!until)return 0;
  const count=rawCount(repeat,until);
  return repeat.ends.kind==='count'?Math.min(count,repeat.ends.count):count;
}
export function occurrencesBetween(repeat:Schedule,from:string,to:string):string[]{
  if(repeat.deleted_at || !isTuDate(from) || !isTuDate(to) || from>to)return [];
  const first=max(from,repeat.start_date),last=lastAllowed(repeat,to);
  if(!last || first>last)return [];
  const room=repeat.ends.kind==='count'?repeat.ends.count-(first>repeat.start_date?rawCount(repeat,addDays(first,-1)):0):Infinity;
  if(room<=0)return [];
  const result:string[]=[],rule=repeat.rule;
  if(rule.freq==='monthly' || rule.freq==='yearly'){
    const month=rule.month??Number(repeat.start_date.slice(5,7));
    for(let i=monthIndex(first);i<=monthIndex(last) && result.length<room;i++){
      if(rule.freq==='yearly' && i%12+1!==month)continue;
      const candidate=dateInMonth(rule,repeat.start_date,monthStart(i));
      if(candidate && candidate>=first && candidate<=last)result.push(candidate);
    }
  }else{
    const selected=days(rule),length=daysBetween(first,last),startWeekday=weekday(first);
    for(let i=0;i<=length && result.length<room;i++){
      if(selected.includes((startWeekday+i-1)%7+1))result.push(addDays(first,i));
    }
  }return result;
}
export function lastOccurrence(repeat:Schedule,through:string):string|null{
  const total=occurrenceCountThrough(repeat,through);if(!total)return null;
  let lo=0,hi=daysBetween(repeat.start_date,through);
  while(lo<hi){const mid=Math.floor((lo+hi)/2);
    if(occurrenceCountThrough(repeat,addDays(repeat.start_date,mid))>=total)hi=mid;else lo=mid+1;}
  return addDays(repeat.start_date,lo);
}
export function nextOccurrence(repeat:Schedule,from:string):string|null{
  const start=max(from,repeat.start_date);
  const before=start>repeat.start_date?occurrenceCountThrough(repeat,addDays(start,-1)):0;
  const span=Math.min(daysBetween(start,'9999-12-31'),366);
  if(occurrenceCountThrough(repeat,addDays(start,span))<=before)return null;
  let lo=0,hi=span;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);
    if(occurrenceCountThrough(repeat,addDays(start,mid))>before)hi=mid;else lo=mid+1;}
  return addDays(start,lo);
}
export function latestMissed(repeat:TuRepeat,occurrences:readonly TuOccurrence[],today:string):string|null{
  if(repeat.stopped_on && repeat.stopped_on<=today || repeat.ends.kind==='until' && repeat.ends.date<today)return null;
  const day=lastOccurrence(repeat,today);
  if(!day || day>=today || (periodEnd(repeatUnit(repeat.rule),day)??day)>=today)return null;
  if(repeat.ends.kind==='count' && occurrenceCountThrough(repeat,today)>=repeat.ends.count)return null;
  const touched=occurrences.find(o=>o.repeat_id===repeat.id && o.day===day && !o.deleted_at);
  return !touched || touched.status==='open'?day:null;
}
const names=['월','화','수','목','금','토','일'];
export function ruleLabel(rule:TuRepeatRule){
  if(rule.freq==='daily')return '매일';if(rule.freq==='weekdays')return '평일';
  if(rule.freq==='weekly')return rule.period_only?'매주 안에':'매주 '+days(rule).map(d=>names[d-1]).join('·');
  if(rule.freq==='yearly')return '매년 '+rule.month+'월 '+rule.month_day+'일';
  if(rule.period_only)return '매달 안에';
  if(rule.nth)return '매달 '+(rule.nth.week===-1?'마지막':['첫째','둘째','셋째','넷째','다섯째'][rule.nth.week-1])+' '+names[rule.nth.weekday-1]+'요일';
  return '매달 '+rule.month_day+'일';
}
