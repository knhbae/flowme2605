import { addDays,daysBetween,isTuDate,periodEnd,startOfWeek } from '../compute/dates';
import { periodStart } from '../compute/workspace';
import type {TuUnit} from '../model/types';
import type { PublicCalendarSource,PublicCalendarStep } from '../export/calendar';
import { nextOccurrence,occurrenceCountThrough,periodOnlyStart,ruleLabel } from '../repeat/engine';
import { placeFollowDates,type FollowDateMode } from './follow-dates';
import type { FlowDraft,FlowMonthOffset,FlowOffset,FlowPublic,FlowSelection,FlowStep,FlowUnit,ResolvedFlowStep,TakeChoice } from './types';

/** The task unit a step's day makes: a 'monthday' step is a one-day task (flow/types FlowUnit). */
export function flowTaskUnit(unit:FlowUnit):Exclude<TuUnit,'year'>{return unit==='monthday'?'day':unit;}

/** The same day of the month `months` away, or that month's last day (11/27 + 2 → 1/27; 1/31 + 1 → 2/28; 8/31 − 6 → 2/28). */
export function addMonthsClamped(date:string,months:number):string{
  const total=Number(date.slice(0,4))*12+Number(date.slice(5,7))-1+months,year=Math.floor(total/12),month=total-year*12+1;
  if(!(year>=1&&year<=9999))throw RangeError('month out of range');
  const last=new Date(Date.UTC(year,month,0)).getUTCDate(),day=Math.min(Number(date.slice(8,10)),last);
  return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}

export function stepDate(step:Pick<FlowStep,'when'>,anchor:string|null):string|null {
  const {unit,offset}=step.when;
  if(anchor===null||unit==='none')return null;
  if(!isTuDate(anchor)||!Number.isSafeInteger(offset))throw RangeError('invalid relative date');
  if(unit==='day')return addDays(anchor,offset);
  if(unit==='week')return addDays(startOfWeek(anchor),offset*7);
  if(unit==='monthday')return addMonthsClamped(anchor,offset);
  const month=new Date(anchor.slice(0,7)+'-01T12:00:00Z');
  month.setUTCMonth(month.getUTCMonth()+offset);
  if(!(month.getUTCFullYear()>=1&&month.getUTCFullYear()<=9999))throw RangeError('month out of range');
  return month.toISOString().slice(0,10);
}

/** The day an offset names from `anchor`: days, or months by the same-day rule (flow/types FlowMonthOffset). */
export function offsetDate(anchor:string,off:FlowOffset):string{
  if(typeof off==='number')return addDays(anchor,off);
  return addDays(addMonthsClamped(off.first?anchor.slice(0,8)+'01':anchor,off.months),off.days);
}
/**
 * `date` as months and days from `base` (its own day, or with `first` the 1st of its month), the months chosen so the days
 * are fewest: 2/26 from 11/27 is {3,-1}, 12/27 is {1,0}. offsetDate(base, monthOffsetOf(base, d)) is d.
 */
export function monthOffsetOf(base:string,date:string,first=false):FlowMonthOffset{
  const origin=first?base.slice(0,8)+'01':base;
  const guess=(Number(date.slice(0,4))-Number(origin.slice(0,4)))*12+Number(date.slice(5,7))-Number(origin.slice(5,7));
  let best={months:guess,days:daysBetween(addMonthsClamped(origin,guess),date)};
  for(const m of [guess-1,guess+1]){const days=daysBetween(addMonthsClamped(origin,m),date);if(Math.abs(days)<Math.abs(best.days))best={months:m,days};}
  return first?{...best,first:true}:best;
}
/**
 * 12/1 flow-dates r5: the Mondays of the weeks a "주 N회" without days runs in over `start` ~ `end`. Each 7-day stretch,
 * counted from the first day, is the Monday–Sunday week holding most of it (authoring/plan-dates periodWeekStarts, the
 * same rule; that twin keeps the authoring chunk apart).
 */
export function periodWeekStarts(start:string,end:string):string[]{
  const out:string[]=[];
  for(let s=start;s<=end;s=addDays(s,7)){
    const e=addDays(s,6)<end?addDays(s,6):end,monday=startOfWeek(addDays(s,Math.floor(daysBetween(s,e)/2)));
    if(out[out.length-1]!==monday)out.push(monday);
  }
  return out;
}
/**
 * 12/1 flow-dates r5: a "매주 안에" series stored as its span — its first day (days or months from the anchor) and its last
 * (untilOffset) — runs in the weeks that span holds where the Flow is taken (6주 달리기 1~2주차: 2 weeks; 생후 2개월에 주 2회:
 * 4 or 5, by the month). Their Mondays; null for any other step (a {week} step with a count, as a folder makes, is not one).
 */
export function weekSpan(step:Pick<FlowStep,'when'|'repeat'>,anchor:string|null):string[]|null{
  const r=step.repeat;
  if(anchor===null||!r||!r.rule.period_only||r.rule.freq!=='weekly'||typeof r.untilOffset!=='object'||r.untilOffset===null||step.when.unit==='week'||step.when.unit==='none')return null;
  const first=stepDate(step,anchor);
  return first===null?null:periodWeekStarts(first,offsetDate(anchor,r.untilOffset));
}
/**
 * 12/1 flow-dates r6 (원칙: 반복은 자기 구간 밖에 생기지 않는다): a series with no day of its rule from its own day to its
 * last day where it is taken (매주 일 in 1/25 ~ 1/30). No series is made: it goes in as one task with no date, as the plan
 * text itself gives from that date (to-flow-draft: a repeat with no dates is a dateless step).
 */
export function emptySeries(step:Pick<FlowStep,'when'|'repeat'>,anchor:string|null):boolean{
  const r=step.repeat;
  if(anchor===null||!r||r.untilOffset===null)return false;
  const weeks=weekSpan(step,anchor);
  if(weeks)return weeks.length===0;
  const day=stepDate(step,anchor);
  if(day===null)return false;
  const until=offsetDate(anchor,r.untilOffset);
  // A "매주 안에" / "매달 안에" round is the week or month holding its day (repeat/engine periodOnlyStart).
  return until<day||occurrenceCountThrough({rule:r.rule,start_date:periodOnlyStart(r.rule,day),ends:{kind:'until',date:until},stopped_on:null,deleted_at:null},until)===0;
}
/** The memo of a series that goes in as a task with no date: its time of day joins the note, as the plan text puts it. */
export function datelessMemo(step:Pick<FlowStep,'description'|'time'>):string{
  if(!step.time||/^시각: /m.test(step.description))return step.description;
  return (step.description?step.description+'\n':'')+'시각: '+step.time;
}
/**
 * The day a step is placed on: stepDate (null for a series with no day in its span, emptySeries); for a span from the plan text (flow/types FlowOffset), its first day on the rule
 * from there (12/1 r5: a "매주 월·목" series is stored from its span's first day, so from another anchor the rule still finds
 * the first Monday or Thursday in it), or for a "매주 안에" span the Monday of its first week.
 */
export function stepStart(step:Pick<FlowStep,'when'|'repeat'>,anchor:string|null):string|null{
  if(emptySeries(step,anchor))return null;
  const weeks=weekSpan(step,anchor);
  if(weeks?.length)return weeks[0];
  const day=stepDate(step,anchor),r=step.repeat;
  if(day===null||!r||r.rule.period_only||typeof r.untilOffset!=='object'||r.untilOffset===null)return day;
  return nextOccurrence({rule:r.rule,start_date:day,ends:{kind:'none'},stopped_on:null,deleted_at:null},day)??day;
}

/** A step's due date: dueOffset from the anchor (days, or months by the same-day rule). */
export function stepDue(step:Pick<FlowStep,'dueOffset'>,anchor:string):string|null{
  return step.dueOffset===null?null:offsetDate(anchor,step.dueOffset);
}

function stepStatus(step:FlowStep,anchor:string|null,today:string){
  const span=weekSpan(step,anchor)?.length,date=stepStart(step,anchor),end=periodEnd(span?'week':flowTaskUnit(step.when.unit),date);
  const due=anchor?stepDue(step,anchor):null;
  const startPast=end!==null&&end<today;
  return {date,startPast,past:startPast&&!(date!==null&&due!==null&&due>=date&&due>=today)};
}

export function stepPlacement(step:FlowStep,anchor:string|null,today:string){
  const {date,past}=stepStatus(step,anchor,today);
  return {date,past};
}

export function shiftedPlacement(unit:TuUnit,current:string,delta:number,limit:string|null){
  const shifted=addDays(current,delta);
  const clamped=limit!==null&&shifted>limit;
  const day=clamped?limit:shifted;
  return {date:unit==='week'||unit==='month'||unit==='year'?periodStart(unit,day):day,clamped};
}

function selection(flow:FlowDraft,choice:TakeChoice,today:string,opts:{mode?:FollowDateMode;ddayStepId?:string|null;followDates?:boolean}={}):{step:FlowStep;date:string|null;startPast:boolean;past:boolean}[]{
  if(!isTuDate(today)||choice.anchor!==null&&!isTuDate(choice.anchor))throw RangeError('invalid date');
  const selected=new Set(choice.selected);
  const useFollow=opts.followDates!==false&&choice.anchor!==null&&(opts.mode==='reference'||flow.anchor!=='last');
  const followById=useFollow?new Map(placeFollowDates(flow.steps,{
    date:choice.anchor,mode:opts.mode,ddayStepId:opts.ddayStepId,today,anchor:flow.anchor,
    resolveCounted:(st,a)=>stepStart(st as FlowStep,a),
  }).map(p=>[p.id,p.date])):null;
  const rows=flow.steps.filter(s=>selected.has(s.id)).map(step=>{
    const st=stepStatus(step,choice.anchor,today);
    if(followById&&(opts.mode==='reference'||st.date===null&&step.when.unit==='none')){
      const d=followById.get(step.id)??null;
      if(d!==null&&d!==st.date){
        const end=periodEnd(step.when.unit==='none'?'day':flowTaskUnit(step.when.unit),d);
        const due=choice.anchor?stepDue(step,choice.anchor):null;
        const startPast=end!==null&&end<today;
        return {step,date:d,startPast,past:startPast&&!(due!==null&&due>=d&&due>=today)};
      }
    }
    return {step,...st};
  });
  if(selected.size!==choice.selected.length||rows.length!==selected.size)throw RangeError('invalid selection');
  return rows;
}

type Slots=ReturnType<typeof selection>;
/**
 * flow-import-v1 (11/22): a past step may go to any day from today up to the anchor of a Flow counted back from it
 * (a later day than the next step is allowed; the screen says the order changes). keepOrder is for 하루씩 나누기, which
 * still lays the steps out in Flow order before the next step.
 * 12/1 flow-dates: an anchor already over (a Flow saved as counted back from a day that has passed, such as a birthday
 * published before 'first' was told apart) caps nothing: the range would end before it starts, and no day could be picked.
 */
function bounds(rows:Slots,choice:TakeChoice,index:number,today:string,limit:string|null,keepOrder=false){
  let min=today,max:string|null=limit!==null&&limit<today?null:limit;
  if(!keepOrder)return {min,max};
  for(let i=0;i<index;i++){
    const prev=rows[i],picked=choice.past[prev.step.id];
    if(prev.past&&picked?.action==='date'&&picked.day&&picked.day>min)min=picked.day;
  }
  for(const next of rows.slice(index+1)){
    if(!next.past&&next.date!==null){const before=addDays(next.date,-1);if(max===null||before<max)max=before;break;}
  }
  return {min,max};
}
const anchorLimit=(draft:FlowDraft,choice:TakeChoice)=>draft.anchor==='last'?choice.anchor:null;
export function pastDateBounds(draft:FlowDraft,choice:TakeChoice,stepId:string,today:string){
  const rows=selection(draft,choice,today),index=rows.findIndex(r=>r.step.id===stepId);
  return index>=0&&rows[index].past?bounds(rows,choice,index,today,anchorLimit(draft,choice)):null;
}
export function spreadPast(draft:FlowDraft,choice:TakeChoice,today:string):TakeChoice{
  const rows=selection(draft,choice,today),next={...choice,past:{...choice.past}};
  let day=today;
  for(const [i,row] of rows.entries()){
    if(!row.past)continue;
    const {min,max}=bounds(rows,next,i,today,anchorLimit(draft,choice),true);
    if(day<min)day=min;
    if(max!==null&&day>max)day=max;
    if(day<min||day===today)next.past[row.step.id]={action:'today'};
    else next.past[row.step.id]={action:'date',day};
    if(day<'9999-12-31')day=addDays(day,1);
  }
  return next;
}
export function resolveFlowSelection(draft:FlowDraft,choice:TakeChoice,today:string,opts:{followDates?:boolean}={}):FlowSelection{
  const rows=selection(draft,choice,today,opts);
  const result:FlowSelection={steps:[],pastIds:[],omitted:[]};
  for(const [i,{step,date,past,startPast}] of rows.entries()){
    let day=date,done=false;
    const pick=startPast?choice.past[step.id]:undefined;
    const keepOriginal=pick?.action==='date'&&date!==null&&pick.day===date;
    const applyPast=(past||pick!==undefined)&&!keepOriginal;
    if(past)result.pastIds.push(step.id);
    if(applyPast){
      if(pick?.action==='omit'){result.omitted.push(step.id);continue;}
      if(pick?.action==='done')done=true;
      else if(pick?.action==='date'){
        const {min,max}=bounds(rows,choice,i,today,anchorLimit(draft,choice));
        if(!isTuDate(pick.day)||pick.day<min||max!==null&&pick.day>max)throw RangeError('past date outside available range');
        day=pick.day;
      }else day=today;
    }
    result.steps.push({step,date:day,done,wasPast:applyPast,dueDate:choice.anchor?stepDue(step,choice.anchor):null});
  }
  return result;
}

export function publicCalendarSource(flow:FlowPublic,choice:TakeChoice,today:string):PublicCalendarSource|null{
  const anchor=choice.anchor;
  if(anchor===null)return null;
  const steps:PublicCalendarStep[]=[];
  for(const {step,date,dueDate,done,wasPast} of resolveFlowSelection(flow,choice,today).steps){
    if(done)continue;
    const until=step.repeat?.untilOffset,weeks=weekSpan(step,anchor);
    const untilDate=until==null||weeks?null:offsetDate(anchor,until);
    const sourceUrl=step.sourceUrl||flow.source.url;
    const note=[step.description,step.completion,...step.subchecks.map(s=>'□ '+s.title),flow.source.label,flow.authorLabel].filter(Boolean).join('\n');
    const item:PublicCalendarStep={id:step.id,title:step.title,description:note,caution:step.caution,sourceUrl,time:step.time,
      unit:date===null?'none':wasPast||step.when.unit==='none'?'day':weeks?'week':flowTaskUnit(step.when.unit),date,dueDate};
    if(step.repeat&&date&&weeks)item.repeat={rule:step.repeat.rule,start_date:date,ends:{kind:'count',count:Math.max(1,weeks.length)}};
    else if(step.repeat&&date){
      // A finite series whose last day has already passed does not become an endless recurrence.
      if(untilDate===null||untilDate>=date)item.repeat={rule:step.repeat.rule,start_date:date,
        ends:untilDate?{kind:'until',date:untilDate}:step.repeat.count?{kind:'count',count:step.repeat.count}:{kind:'none'}};
    }
    steps.push(item);
  }
  return {flowId:flow.flowId,anchor,steps,title:flow.title,revision:flow.number,updatedAt:flow.publishedAt};
}
/** "30일", "3개월 -1일": an offset in words, for a memo with no anchor yet. */
export function offsetWords(off:FlowOffset):string{
  if(typeof off==='number')return off+'일';
  if(!off.months&&!off.first)return off.days+'일';
  return (off.first?'달 첫날부터 ':'')+off.months+'개월'+(off.days?' '+(off.days>0?'+':'')+off.days+'일':'');
}
function describeWhen({step,date,wasPast}:ResolvedFlowStep){
  if(date){
    if(!wasPast&&(step.when.unit==='week'||step.when.unit==='month'))return date+'~'+periodEnd(step.when.unit,date)+' 안에';
    return date;
  }
  if(step.when.unit==='none')return '날짜 미정';
  const {offset,unit}=step.when;
  if(!offset)return unit==='day'||unit==='monthday'?'기준일 당일':unit==='week'?'기준일이 든 주':'기준일이 든 달';
  return '기준일 '+Math.abs(offset)+({day:'일',week:'주',month:'개월',monthday:'개월',none:''}[unit])+(offset<0?' 전':' 뒤');
}
export function publicMemo(flow:FlowPublic,choice:TakeChoice,today:string):string{
  const lines=[flow.title,...[flow.summary,flow.authorLabel,flow.source.label,flow.source.url].filter(Boolean)];
  const series:string[]=[];
  for(const row of resolveFlowSelection(flow,choice,today).steps){
    const {step,done}=row;
    const target=step.repeat?series:lines;
    const label=(done?'☑ ':'□ ')+step.title+' · '+describeWhen(row)+(step.time?' '+step.time:'');
    if(step.repeat){
      const end=step.repeat.untilOffset!==null?(choice.anchor?offsetDate(choice.anchor,step.repeat.untilOffset):'기준일 '+offsetWords(step.repeat.untilOffset))+'까지':
        step.repeat.count?step.repeat.count+'회':'';
      target.push([label,ruleLabel(step.repeat.rule),end].filter(Boolean).join(' · '));
    }else target.push('',label);
    if(row.dueDate)target.push('  마감 '+row.dueDate);
    for(const child of step.subchecks)target.push('  □ '+child.title);
    for(const value of [step.description,step.completion,step.caution,step.sourceUrl])if(value)target.push('  '+value);
  }
  if(series.length)lines.push('','## 반복',...series);
  return lines.join('\n')+'\n';
}
