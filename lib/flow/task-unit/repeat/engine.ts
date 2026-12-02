import { addDays, daysBetween, endOfMonth, isTuDate, periodEnd, startOfWeek, weekday } from '../compute/dates';
import type { TuOccurrence,TuRepeat,TuRepeatRule } from '../model/types';
import { isLunarRule,lunarDaysBetween } from './lunar';

type Schedule=Pick<TuRepeat,'rule'|'start_date'|'ends'|'stopped_on'|'deleted_at'>;
const min=(a:string,b:string)=>a<b?a:b;
const max=(a:string,b:string)=>a>b?a:b;
export const repeatUnit=(rule:TuRepeatRule):'day'|'week'|'month'=>rule.period_only && rule.freq==='weekly'?'week':
  rule.period_only && rule.freq==='monthly'?'month':'day';
/**
 * A "매주 안에" / "매달 안에" series (period_only) has its round on the week's Monday or the month's 1st, so it starts with
 * the week or month that holds its chosen first day: that week or month is its first round (started on a Wednesday, it
 * is due this week, not from next Monday). The same rule as flow/plan-ops movedSeries. Other rules start on the day.
 */
export function periodOnlyStart(rule:TuRepeatRule,day:string){
  return rule.period_only?(rule.freq==='monthly'?day.slice(0,8)+'01':startOfWeek(day)):day;
}
/** Under 시작하는 날 in the rule editor: "11/23(월) 주부터" / "11월부터" for a period series (the round it starts with). */
export function periodStartLabel(rule:TuRepeatRule,day:string,today?:string):string|null{
  if(!rule.period_only || !isTuDate(day))return null;
  const start=periodOnlyStart(rule,day);
  if(rule.freq==='monthly')return (today && today.slice(0,4)!==start.slice(0,4)?Number(start.slice(0,4))+'년 ':'')+Number(start.slice(5,7))+'월부터';
  return Number(start.slice(5,7))+'/'+Number(start.slice(8))+'(월) 주부터';
}
const days=(rule:TuRepeatRule)=>rule.freq==='daily'?[1,2,3,4,5,6,7]:rule.freq==='weekdays'?[1,2,3,4,5]:
  rule.period_only?[1]:[...new Set(rule.weekdays??[])].sort((a,b)=>a-b);
const monthIndex=(day:string)=>(Number(day.slice(0,4))-1)*12+Number(day.slice(5,7))-1;
const monthStart=(i:number)=>String(Math.floor(i/12)+1).padStart(4,'0')+'-'+String(i%12+1).padStart(2,'0')+'-01';
function monthLength(index:number){
  const month=index%12+1,year=Math.floor(index/12)+1;
  if(month===2)return year%4===0 && (year%100!==0 || year%400===0)?29:28;
  return [4,6,9,11].includes(month)?30:31;
}
// A legacy interval lands on the previous round's day. Once 31 falls to 28 it stays 28.
function rollingMonthDay(start:string,target:number,step:number){
  const first=monthIndex(start);
  let n=Number(start.slice(8)),sawFebruary=false;
  for(let i=first+step;i<=target && n>28;i+=step){
    n=Math.min(n,monthLength(i));sawFebruary ||= i%12===1;
    if(((i-first)%12===0 && !sawFebruary) || (i-first)%4800===0)break;
  }
  return n;
}

/**
 * A migrated interval starts anew at the actual completion day. Old migrated history predates start_date.
 * 묶음 v1.4 D2: a rule with from:'plan' (정해진 날부터) keeps its start_date grid whatever day a round was finished.
 */
export function intervalSchedule(repeat:TuRepeat,occurrences:Iterable<TuOccurrence>):TuRepeat{
  const step=repeat.rule.interval;
  if(!step || repeat.rule.from==='plan')return repeat;
  let last:TuOccurrence|undefined,finished=0;
  for(const row of occurrences){
    if(row.repeat_id!==repeat.id || row.deleted_at || row.status!=='done' || row.day<repeat.start_date)continue;
    finished++;
    if(!last || row.day>last.day)last=row;
  }
  if(!last)return repeat;
  const anchor=last.done_on??last.day;
  let next:string;
  if(repeat.rule.freq==='monthly'){
    const month=monthIndex(anchor)+step;
    if(month>=9999*12)return {...repeat,ends:{kind:'count',count:0}};
    next=monthStart(month).slice(0,8)+String(Math.min(Number(anchor.slice(8)),monthLength(month))).padStart(2,'0');
  }else{
    const days=step*(repeat.rule.freq==='weekly'?7:1);
    if(days>daysBetween(anchor,'9999-12-31'))return {...repeat,ends:{kind:'count',count:0}};
    next=addDays(anchor,days);
  }
  return {...repeat,start_date:next,ends:repeat.ends.kind==='count'
    ?{kind:'count',count:Math.max(0,repeat.ends.count-finished)}:repeat.ends};
}

function dateInMonth(rule:TuRepeatRule,start:string,first:string):string|null{
  const length=Number(endOfMonth(first).slice(8));
  let n=Math.min(rule.month_day??Number(start.slice(8)),length);
  if(rule.freq==='monthly' && rule.interval)n=rollingMonthDay(start,monthIndex(first),rule.interval);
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
/** The months a yearly rule lands in: D1 `months`, else its `month`, else the start's month. */
const yearlyMonths=(rule:TuRepeatRule,start:string)=>rule.months?.length?rule.months:[rule.month??Number(start.slice(5,7))];
function rawCount(repeat:Schedule,through:string){
  const start=repeat.start_date,rule=repeat.rule;
  if(through<start)return 0;
  // D6: one day per lunar year (repeat/lunar.ts); none while the lunar table is not installed.
  if(isLunarRule(rule))return lunarDaysBetween(rule,start,through).length;
  // D1 (and every yearly rule): per chosen month, the years from start's to through's, minus a first or last day outside.
  if(rule.freq==='yearly' && !rule.interval){
    const lo=Number(start.slice(0,4)),hi=Number(through.slice(0,4));
    let count=0;
    for(const m of yearlyMonths(rule,start)){
      let n=hi-lo+1;
      const first=dateInMonth(rule,start,monthStart((lo-1)*12+m-1)),last=dateInMonth(rule,start,monthStart((hi-1)*12+m-1));
      if(first && first<start)n--;if(last && last>through)n--;
      count+=Math.max(0,n);
    }
    return count;
  }
  if(rule.interval){
    if(rule.freq==='monthly'){
      const first=monthIndex(start),span=monthIndex(through)-first,step=rule.interval;
      const index=first+Math.floor(span/step)*step;
      const last=dateInMonth(rule,start,monthStart(index));
      return Math.floor(span/step)+1-Number(last!==null&&last>through);
    }
    return 1+Math.floor(daysBetween(start,through)/(rule.interval*(rule.freq==='weekly'?7:1)));
  }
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
  if(isLunarRule(rule))return lunarDaysBetween(rule,first,last).slice(0,room===Infinity?undefined:room);
  if(rule.freq==='monthly' || rule.freq==='yearly'){
    const months=new Set(yearlyMonths(rule,repeat.start_date));
    for(let i=monthIndex(first);i<=monthIndex(last) && result.length<room;i++){
      if(rule.freq==='yearly' && !months.has(i%12+1))continue;
      if(rule.interval && (i-monthIndex(repeat.start_date))%rule.interval!==0)continue;
      const candidate=dateInMonth(rule,repeat.start_date,monthStart(i));
      if(candidate && candidate>=first && candidate<=last)result.push(candidate);
    }
  }else{
    const selected=days(rule),length=daysBetween(first,last),startWeekday=weekday(first);
    if(rule.interval){
      const stride=rule.interval*(rule.freq==='weekly'?7:1),offset=daysBetween(repeat.start_date,first)%stride;
      for(let i=(stride-offset)%stride;i<=length && result.length<room;i+=stride)result.push(addDays(first,i));
    }else for(let i=0;i<=length && result.length<room;i++){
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
  // A lunar year can be 384 days long, so a lunar rule looks a little further for its next day.
  const span=Math.min(daysBetween(start,'9999-12-31'),Math.max(isLunarRule(repeat.rule)?400:366,(repeat.rule.interval??1)*31+31));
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
  if(rule.interval)return rule.interval+(rule.freq==='monthly'?'개월마다':rule.freq==='weekly'?'주마다':'일마다');
  if(rule.freq==='daily')return '매일';if(rule.freq==='weekdays')return '평일';
  if(rule.freq==='weekly')return rule.period_only?'매주 안에':'매주 '+days(rule).map(d=>names[d-1]).join('·');
  if(isLunarRule(rule))return '매년 음력 '+(rule.leap?'윤':'')+rule.month+'월 '+rule.month_day+'일';
  if(rule.freq==='yearly')return '매년 '+(rule.months?.length?rule.months.join('·'):rule.month)+'월 '+rule.month_day+'일';
  if(rule.period_only)return '매달 안에';
  if(rule.nth)return '매달 '+(rule.nth.week===-1?'마지막':['첫째','둘째','셋째','넷째','다섯째'][rule.nth.week-1])+' '+names[rule.nth.weekday-1]+'요일';
  return '매달 '+rule.month_day+'일';
}

/**
 * When a series was split on `day` after an occurrence record already existed on `day`, projection keeps the earlier
 * repeat as the owner of `day`'s occurrence row. Follow live successors covering `day` so UI diff, menu, promote and
 * 반복 자세히 operate on the active series from `day` onward.
 */
export function activeSeriesFor(
  repeat: TuRepeat,
  allRepeats: readonly TuRepeat[],
  occurrences: readonly TuOccurrence[],
  day: string,
): TuRepeat {
  let current = repeat;
  let cursor = repeat;
  const visited = new Set([cursor.id]);
  while (cursor.stopped_on && day >= cursor.stopped_on) {
    const next = allRepeats.find(r => !r.deleted_at && r.prev_repeat_id === cursor.id && !visited.has(r.id));
    if (!next) break;
    visited.add(next.id);
    cursor = next;
    if (next.stopped_on && day >= next.stopped_on) continue;
    const schedule = intervalSchedule(next, occurrences);
    if (next.start_date > day || !occurrencesBetween(schedule, day, day).length) break;
    current = next;
  }
  return current;
}
