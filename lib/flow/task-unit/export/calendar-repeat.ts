import { addDays, endOfMonth, startOfWeek, weekday } from '../compute/dates';
import type { TuOccurrence, TuRepeat, TuRepeatRule } from '../model/types';
import { nextOccurrence, occurrenceCountThrough, occurrencesBetween, repeatUnit, ruleLabel } from '../repeat/engine';
import { dateValue, type CalendarEvent } from './calendar-format';

type Schedule = Pick<TuRepeat,'start_date'|'rule'|'ends'|'stopped_on'|'deleted_at'>;
type Range = {from:string;to:string};
const names=['','MO','TU','WE','TH','FR','SA','SU'];
const maxDate='9999-12-31';
const before=(r:Schedule,day:string)=>day<=r.start_date?0:occurrenceCountThrough(r,addDays(day,-1));
const inRule=(r:Schedule,day:string)=>occurrenceCountThrough(r,day)>before(r,day);

function selectors(rule:TuRepeatRule,start:string) {
  if(rule.freq==='weekdays')return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  const parts=['FREQ='+rule.freq.toUpperCase()];
  if(rule.interval && rule.interval!==1)parts.push('INTERVAL='+rule.interval);
  if(rule.freq==='weekly'){
    const days=rule.interval?[weekday(start)]:rule.period_only?[1]:[...(rule.weekdays??[])].sort((a,b)=>a-b);
    parts.push('BYDAY='+days.map(d=>names[d]).join(','));
  }
  if(rule.freq==='monthly' || rule.freq==='yearly'){
    if(rule.freq==='yearly')parts.push('BYMONTH='+(rule.months?.length?rule.months.join(','):rule.month));
    if(rule.nth)parts.push('BYDAY='+rule.nth.week+names[rule.nth.weekday]);
    else{
      const n=rule.period_only?1:rule.interval?Number(start.slice(-2)):rule.month_day??Number(start.slice(-2));
      parts.push(n===31?'BYMONTHDAY=-1':n>=29?'BYMONTHDAY='+n+',-1;BYSETPOS=1':'BYMONTHDAY='+n);
    }
  }
  return parts.join(';');
}

// A migrated January 31 series can go through 29 before settling on 28. The prefix is
// explicit; the continuing RRULE begins where the engine's rolling day stops changing.
function stableIntervalStart(r:Schedule,first:string,limit:string) {
  if(r.rule.freq!=='monthly' || !r.rule.interval || Number(first.slice(-2))<=28)return first;
  const step=r.rule.interval,startIndex=Number(first.slice(0,4))*12+Number(first.slice(5,7))-1;
  let n=Number(first.slice(-2)),anchor=first;
  for(let index=startIndex+step;index<=startIndex+4800 && n>28;index+=step){
    const y=Math.floor(index/12),m=index%12+1;
    if(y>9999)break;
    const head=String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-';
    if(head+'01'>limit)break;
    const length=Number(endOfMonth(head+'01').slice(-2));
    if(length<n){
      const date=head+String(length);
      if(date>limit || !inRule(r,date))break;
      n=length;anchor=date;
    }
    if(index%12===startIndex%12 && (m-2)%gcd(step,12)!==0)break;
  }
  return anchor;
}
function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}

export function calendarSeries(base:CalendarEvent,schedule:Schedule,range:Range|null,records:readonly TuOccurrence[],
  suppressed:ReadonlySet<string>=new Set(),alarmAt?:(time:string|null)=>string|undefined,
  describe:(row:TuOccurrence)=>string|undefined=row=>row.memo??undefined,
  durationFor?:(row:TuOccurrence)=>number|undefined):CalendarEvent[] {
  if(schedule.deleted_at)return [];
  let to=range?.to??maxDate;
  if(schedule.ends.kind==='until' && schedule.ends.date<to)to=schedule.ends.date;
  if(schedule.stopped_on && schedule.stopped_on<=to){
    to=schedule.stopped_on>'0001-01-01'?addDays(schedule.stopped_on,-1):'';
  }
  const unit=repeatUnit(schedule.rule);
  const from=range && unit==='week'?startOfWeek(range.from):range && unit==='month'?range.from.slice(0,8)+'01':range?.from??'0001-01-01';
  const rows=records.filter(o=>!o.deleted_at && o.day>=from && o.day<=(range?.to??maxDate));
  const active=rows.filter(o=>o.status!=='skipped' && o.status!=='detached');
  let first=to>=from?nextOccurrence(schedule,from):null;
  if(first && first>to)first=null;
  if(!first && !active.length)return [];
  const anchor=first?stableIntervalStart(schedule,first,to):active.map(o=>o.day).sort()[0];
  const master:CalendarEvent={...base,day:anchor,localSeries:true,extraDays:[],excludedDays:[]};
  if(first){
    const remaining=occurrenceCountThrough(schedule,to)-before(schedule,anchor);
    const end=schedule.ends.kind==='count'?';COUNT='+remaining:to!==maxDate?
      ';UNTIL='+dateValue(to,base.time,false):'';
    // D6: no RRULE spells a lunar year, so a lunar series lists its days (RDATE; at most to the lunar table's last year).
    if(schedule.rule.calendar==='lunar')master.extraDays=occurrencesBetween(schedule,addDays(anchor,1),to).filter(d=>d!==anchor);
    else{
      master.rule=selectors(schedule.rule,anchor)+end;
      if(anchor>first)master.extraDays=occurrencesBetween(schedule,first,addDays(anchor,-1));
    }
  }
  const bounded=to<maxDate || schedule.ends.kind==='count';
  if(unit==='week')master.lastDay=anchor>'9999-12-25'?maxDate:addDays(anchor,6);
  if(unit==='month'){
    master.description=[master.description,'매달 안에 할 일'].filter(Boolean).join('\n');
    if(bounded)master.lastDay=endOfMonth(anchor);
  }
  if(!master.time)master.alarm=undefined;
  master.label=anchor+(base.time?' '+base.time.slice(0,5):'')+' · '+ruleLabel(schedule.rule)+
    (schedule.ends.kind==='count'?' · '+schedule.ends.count+'회':to!==maxDate?' · '+to+'까지':'');
  const extras=new Set(master.extraDays),excluded=new Set<string>(),overrides:CalendarEvent[]=[];
  for(const day of suppressed)if(first && day>=first && day<=to && inRule(schedule,day))excluded.add(day);
  for(const row of rows){
    const generated=!!first && row.day>=first && row.day<=to && inRule(schedule,row.day);
    if(row.status==='skipped' || row.status==='detached'){
      if(generated || extras.has(row.day))excluded.add(row.day);continue;
    }
    if(!generated && row.day!==anchor)extras.add(row.day);
    const title=(row.status==='done'?'[x] ':'')+row.title_snapshot;
    const description=describe(row);
    const durationMinutes=row.time?(durationFor?durationFor(row):base.durationMinutes):undefined;
    const baseDuration=base.time?base.durationMinutes:undefined;
    if(row.time===base.time && title===base.title && (description??'')===(base.description??'') && durationMinutes===baseDuration)continue;
    const exception:CalendarEvent={...base,seq:Math.max(row.seq,base.seq),updated:row.updated_at,title,description,
      day:row.day,time:row.time,durationMinutes,localSeries:true,original:{day:row.day,time:base.time},alarm:alarmAt?alarmAt(row.time):row.time?base.alarm:undefined};
    if(unit==='week')exception.lastDay=row.day>'9999-12-25'?maxDate:addDays(row.day,6);
    if(unit==='month')exception.lastDay=endOfMonth(row.day);
    overrides.push(exception);
  }
  if(first && occurrenceCountThrough(schedule,to)-before(schedule,first)===excluded.size && !active.length)return [];
  if(first && unit==='month' && bounded){
    const revised=new Set(overrides.map(e=>e.day));
    for(const day of occurrencesBetween(schedule,first,to)){
      if(day===anchor || revised.has(day) || excluded.has(day))continue;
      const lastDay=endOfMonth(day);
      if(lastDay.slice(-2)!==master.lastDay?.slice(-2))overrides.push({...base,day,lastDay,time:null,alarm:undefined,
        description:master.description,localSeries:true,original:{day,time:base.time}});
    }
  }
  master.extraDays=[...extras].sort();master.excludedDays=[...excluded].sort();
  return [master,...overrides];
}
