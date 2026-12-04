import { checkCommand } from '../actions/commands';
import { inheritedPlacement } from '../actions/placement';
import { addDays, isTuDate, localToday, periodEnd, weekday } from '../compute/dates';
import { eunNeun } from '../compute/today-d4';
import type { TuGoal } from '../model/goal';
import { newBatchId,newOpId,newRepeatId,newTaskId } from '../model/ids';
import { TU_TITLE_LIMIT,clipTuText } from '../model/limits';
import type { TuOp } from '../model/ops';
import type { TuConsumedInput, TuPlace, TuStore } from '../model/store-port';
import type { TuOccurrence,TuRepeat,TuRepeatDraft,TuRepeatEnd,TuRepeatRule,TuWhen } from '../model/types';
import { compareOrder,keyBetween,rekey } from '../model/sort-key';
import { PROGRESS_NOTES_WRITE, noteAt, noteFields } from '../model/record-extra';
import { isRepeatOwnValues, readGoal, readOwnValues, REPEAT_EXTRAS_WRITE, resolveRepeatExtras, withoutTaskOnlyKeys, type TuOwnValues } from '../model/task-extra';
import { resolveRepeatLinks } from '../model/task-links';
import { isItemMemo, itemMemoText, resolveItemMemos } from '../model/item-memo';
import { PROGRESS_STAGE } from '../model/progress-stage';
import { detachedMemo } from './memo';
import { activeSeriesFor, intervalSchedule, nextOccurrence, occurrenceCountThrough, occurrencesBetween, pauseMaxEndDate, periodOnlyStart, repeatUnit } from './engine';

type OccValue=Extract<TuOp,{kind:'occ.put'}>['value'];
export function validateRepeatDraft(draft:TuRepeatDraft){
  if(!draft.title.trim() || /[\r\n]/.test(draft.title) || clipTuText(draft.title,TU_TITLE_LIMIT)!==draft.title)
    throw new RangeError('제목은 한 줄에 2,000자까지 적을 수 있습니다.');
  if((draft.checklist?.length??0)>500)throw new RangeError('반복 하나에는 하위 할 일을 500개까지 넣을 수 있습니다.');
  if(draft.checklist?.some(i=>!i.title.trim() || /[\r\n]/.test(i.title) || clipTuText(i.title,TU_TITLE_LIMIT)!==i.title))
    throw new RangeError('하위 할 일 제목은 한 줄에 2,000자까지 적을 수 있습니다.');
  if(draft.checklist?.some(i=>i.memo!==undefined && !isItemMemo(i.memo)))
    throw new RangeError('하위 할 일 메모는 2,000자까지 적을 수 있습니다.');
  if(draft.ends.kind==='count' && (!Number.isSafeInteger(draft.ends.count)||draft.ends.count<1||draft.ends.count>1000000))
    throw new RangeError('반복 횟수는 1번에서 1,000,000번까지 정할 수 있습니다.');
  if(draft.own_values!==undefined && !isRepeatOwnValues(draft.own_values))
    throw new RangeError('추가 항목 값을 확인해 주세요.');
}
const head=(id:string)=>({id,opId:newOpId(),at:Date.now()});
export const occurrenceOf=(store:TuStore,id:string,day:string)=>store.getOccurrences().find(o=>o.repeat_id===id && o.day===day && !o.deleted_at);
const stripDraftOwnValues=(draft:TuRepeatDraft):TuRepeatDraft=>{
  if(!Object.hasOwn(draft,'own_values'))return draft;
  const {own_values:_omit,...rest}=draft;
  return rest;
};
/** 기록 종류 v3 (Codex int-g P1) + repeat extras: an edit (이번부터 바꾸기) keeps the repeat's goal and (when enabled) own_values; empty sends none. */
export function getDraft(repeat:TuRepeat,writeExtras=REPEAT_EXTRAS_WRITE):TuRepeatDraft{
  // 링크 (20261202100000): links are carried like the texts, so an edit never drops a list another device wrote.
  const extras=writeExtras?readOwnValues(repeat.own_values):{};
  return {title:repeat.title,folder_id:repeat.folder_id,memo:repeat.memo,time:repeat.time,checklist:repeat.checklist.map(c=>({...c})),
    rule:repeat.rule,start_date:repeat.start_date,ends:repeat.ends,notify_off:repeat.notify_off,...(repeat.goal?{goal:{...repeat.goal}}:{}),
    ...(Object.keys(extras).length?{own_values:extras}:{})};
}
export function remainingEnd(repeat:TuRepeat,day:string):TuRepeatEnd{
  if(repeat.ends.kind!=='count')return repeat.ends;
  const elapsed=day>repeat.start_date?occurrenceCountThrough(repeat,addDays(day,-1)):0;
  return {kind:'count',count:Math.max(1,repeat.ends.count-elapsed)};
}
export function draftFromLine(store:TuStore,id:string,title:string,place:TuPlace,today=localToday(),writeExtras=REPEAT_EXTRAS_WRITE):TuRepeatDraft{
  if(!title.trim())throw new RangeError('먼저 할 일을 적어 주세요.');
  const row=store.getTask(id);if(row?.parent_id || place.parent_id)throw new RangeError('상위 할 일에서 반복을 정해 주세요.');
  const start=place.do_date && place.do_date>today?place.do_date:today;
  const children=store.getTasks().filter(t=>t.parent_id===id && !t.deleted_at).sort(compareOrder);
  // 기록 종류 v3 (Codex int-g P1): a task that becomes a repeat keeps its goal (하루 8잔 → 날마다 8잔). Not in the reading
  // app (PROGRESS_STAGE 1): it puts no new value on a new row; the goal stays on the task it deletes (undo brings it back).
  const goal=PROGRESS_STAGE>=2?readGoal(row?.own_values):null;
  // 이어진 일 and the v1.4 task keys (base, milestone, checks, section…) stay with the task (a repeat has none; undo of the
  // conversion brings the task back with them).
  const extras=writeExtras?withoutTaskOnlyKeys(readOwnValues(row?.own_values)):{};
  return {title,folder_id:place.folder_id,time:place.do_time??null,memo:row?.memo??null,
    checklist:children.map(t=>({id:t.id,title:t.title})),rule:{freq:'daily'},ends:{kind:'none'},
    start_date:start,notify_off:row?.notify_off??false,...(goal?{goal}:{}),
    ...(Object.keys(extras).length?{own_values:extras}:{})};
}
export function createFromLine(store:TuStore,id:string,draft:TuRepeatDraft,input?:TuConsumedInput,writeExtras=REPEAT_EXTRAS_WRITE){
  const gated=writeExtras?draft:stripDraftOwnValues(draft);
  validateRepeatDraft(gated);
  // A new 매주/매달 안에 series starts with the week or month holding the chosen day, so that week or month is its first
  // round (created on a Wednesday it is due this week; it used to start next Monday). Existing series are not touched.
  const row={...gated,start_date:periodOnlyStart(gated.rule,gated.start_date)};
  const task=store.getTask(id);
  const ops:TuOp[]=[{...head(newRepeatId()),kind:'repeat.put',row}];
  if(task && !task.deleted_at)ops.push({...head(id),kind:'task.delete',base:task.seq,deleteBatch:newBatchId()});
  return store.commitOps(checkCommand(ops),input);
}
const PERIOD_WD='월화수목금토일';
/**
 * Next period start (Monday for weekly, 1st for monthly) on or after `day` for `period_only` rules.
 * Forward-editing an existing series starts at `day` when `day` is already the period start, or at the
 * next period start otherwise, so the current period keeps its existing rule without overlap.
 */
export function periodOnlyNextStart(rule:TuRepeatRule,day:string):string{
  if(!rule.period_only || !isTuDate(day))return day;
  const start=periodOnlyStart(rule,day);
  if(start>=day)return start;
  const end=periodEnd(repeatUnit(rule),start);
  return end && end<'9999-12-31'?addDays(end,1):day;
}
/**
 * Chooses the `repeat.split` cut day when a forward edit defers a `period_only` rule to the next period start.
 * If the old series is scheduled on that boundary, cuts there so the current period's remaining occurrences stay intact.
 */
export function periodOnlySplitDay(
  repeat:TuRepeat,
  occurrences:readonly TuOccurrence[],
  cut:string,
  rawStart:string,
  finalStart:string,
):string{
  if(finalStart<=cut || rawStart!==cut)return cut;
  const schedule=intervalSchedule(repeat,occurrences);
  return occurrencesBetween(schedule,finalStart,finalStart).length>0?finalStart:cut;
}
/**
 * Pure: open occurrences of `repeat` between the split cut day and the day before `finalStart` that will be dropped
 * when `periodOnlySplitDay` cuts earlier than `finalStart`. Returns `[]` when splitting on `finalStart` itself, and
 * excludes occurrences that stay visible after the split: done/skipped/detached ones (they stay in history), and any
 * occurrence with a saved row (time, progress, memo) on or before `today`, which `projectRepeats` keeps showing.
 */
export function periodDroppedOccurrences(
  repeat:TuRepeat,
  occurrences:readonly TuOccurrence[],
  cut:string,
  rawStart:string,
  finalStart:string,
  today=localToday(),
):string[]{
  if(!isTuDate(cut) || !isTuDate(rawStart) || !isTuDate(finalStart))return [];
  const splitDay=periodOnlySplitDay(repeat,occurrences,cut,rawStart,finalStart);
  if(splitDay>=finalStart)return [];
  const beforeStart=addDays(finalStart,-1);
  if(beforeStart<splitDay)return [];
  const schedule=intervalSchedule(repeat,occurrences);
  const scheduled=occurrencesBetween(schedule,splitDay,beforeStart);
  if(!scheduled.length)return [];
  const closedDays=new Set<string>();
  for(const o of occurrences){
    if(
      (o.repeat_id===repeat.id || (repeat.prev_repeat_id!==null && o.repeat_id===repeat.prev_repeat_id)) &&
      !o.deleted_at &&
      (o.status==='done' || o.status==='skipped' || o.status==='detached' || o.day<=today)
    ){
      closedDays.add(o.day);
    }
  }
  return scheduled.filter(d=>!closedDays.has(d));
}
/** Formats dropped open occurrence days as "금 12/4 · 토 12/5", capping at `maxShown` (default 3) then "외 N개 더". */
export function formatDroppedDays(days:readonly string[],maxShown=3):string{
  if(!days.length)return '';
  const shown=days.slice(0,maxShown).map(d=>`${PERIOD_WD[weekday(d)-1]} ${Number(d.slice(5,7))}/${Number(d.slice(8))}`);
  const extra=days.length-shown.length;
  return extra>0?`${shown.join(' · ')} 외 ${extra}개 더`:shown.join(' · ');
}
export type PeriodDeferredNoticeOptions={
  goal?:TuGoal|null;
  droppedDays?:readonly string[];
};
/** Preview & save notice when an existing series' `period_only` edit starts from the next week or month. */
export function periodDeferredNotice(
  rule:TuRepeatRule,
  nextStart:string,
  options:PeriodDeferredNoticeOptions={},
):string{
  const md=`${Number(nextStart.slice(5,7))}/${Number(nextStart.slice(8))}`;
  const wd=PERIOD_WD[weekday(nextStart)-1];
  const monthly=rule.freq==='monthly';
  const target=monthly
    ?'매달 안에'
    :options.goal && options.goal.target>=1 && options.goal.unit==='회'
      ?`주 ${options.goal.target}회`
      :'매주 안에';
  const tail=monthly
    ?`다음 달(${md})부터 ${target}로 바뀌어요`
    :`다음 주(${md} ${wd})부터 ${target}로 바뀌어요`;
  const dropped=options.droppedDays?.length?formatDroppedDays(options.droppedDays):'';
  if(!dropped)return tail;
  const scope=monthly?'이번 달':'이번 주';
  return `${scope} 남은 ${dropped}${eunNeun(dropped)} 빠지고, ${tail}`;
}
export function splitSeries(store:TuStore,repeat:TuRepeat,cut:string,row:TuRepeatDraft,writeExtras=REPEAT_EXTRAS_WRITE){
  const gated=writeExtras?row:stripDraftOwnValues(row);
  validateRepeatDraft(gated);
  if(gated.start_date<cut)throw new RangeError('이번부터 바꿀 때는 고른 회차 이후의 날짜를 골라 주세요.');
  const start=periodOnlyNextStart(gated.rule,gated.start_date);
  const finalRow=start===gated.start_date?gated:{...gated,start_date:start};
  if(finalRow.ends.kind==='until' && finalRow.ends.date<finalRow.start_date){
    throw new RangeError('마지막 날은 시작하는 날부터 고를 수 있습니다.');
  }
  const splitDay=periodOnlySplitDay(repeat,store.getOccurrences(),cut,gated.start_date,start);
  return store.commitOps(checkCommand([{...head(repeat.id),kind:'repeat.split',base:repeat.seq,day:splitDay,newId:newRepeatId(),row:finalRow}]));
}
export function stopSeries(store:TuStore,repeat:TuRepeat,day:string,today=localToday()){
  return store.commitOps([{...head(repeat.id),kind:'repeat.stop',base:repeat.seq,day:day>today?day:today}]);
}
export function setOccurrence(store:TuStore,repeat:TuRepeat,day:string,value:OccValue,expectedBase?:number,writeExtras=REPEAT_EXTRAS_WRITE){
  const gatedValue=writeExtras||!Object.hasOwn(value,'own_values')?value:(({own_values:_omit,...rest})=>rest)(value);
  if(gatedValue.title_snapshot!==undefined && (!gatedValue.title_snapshot.trim() || /[\r\n]/.test(gatedValue.title_snapshot) ||
    clipTuText(gatedValue.title_snapshot,TU_TITLE_LIMIT)!==gatedValue.title_snapshot))throw new RangeError('제목은 한 줄에 2,000자까지 적을 수 있습니다.');
  const old=occurrenceOf(store,repeat.id,day);
  const patch=gatedValue.status==='done'?{...gatedValue,done_on:gatedValue.done_on??old?.done_on??localToday()}:
    gatedValue.status==='open'?{...gatedValue,done_on:null}:gatedValue.item?.done?{...gatedValue,done_on:localToday()}:gatedValue;
  return store.commitOps([{...head(repeat.id),kind:'occ.put',day,base:expectedBase??old?.seq??0,value:patch}]);
}
export function detachOps(store:TuStore,repeat:TuRepeat,day:string,when:TuWhen,occurrence=occurrenceOf(store,repeat.id,day),writeExtras=REPEAT_EXTRAS_WRITE,writeNotes=PROGRESS_NOTES_WRITE):TuOp[]{
  if(occurrence?.status==='detached')throw new RangeError('이미 따로 옮긴 회차입니다.');
  const id=newTaskId(),peers=store.getTasks().filter(t=>!t.deleted_at && !t.parent_id && t.folder_id===repeat.folder_id &&
    t.do_unit===when.do_unit && t.do_date===when.do_date).sort(compareOrder);
  const sort_key=keyBetween(peers.at(-1)?.sort_key??null,null,store.deviceId.slice(-2));
  if(!sort_key)throw new RangeError('그 자리에 줄을 더 넣을 수 없습니다.');
  // Codex a2a38062 FIX 2: the moved round keeps what 자세히 shows for it. Series-wide values ('모든 회차' memo, sub-task
  // '모든 회차' memos, links, 더 적기) come from the newest series on that day — after '이번부터' saves it can be newer than
  // the repeat that owns the round's occurrence row; the round's own values, checklist and records stay with that owner.
  const latest=activeSeriesFor(repeat,store.getRepeats(),store.getOccurrences(),day);
  const ops:TuOp[]=[{...head(id),kind:'task.put',row:{title:occurrence?.title_snapshot??repeat.title,memo:detachedMemo(latest,occurrence),
    folder_id:repeat.folder_id,sort_key,...when}}];
  if(repeat.notify_off)ops.push({...head(id),kind:'task.set',group:'notify',base:0,value:{notify_off:true}});
  // 기록 종류 v3 (Codex int-g P1): the moved round keeps the repeat's goal and what was recorded on it (the number, how it
  // ended, a running timer), as that task's record on the round's day (today at the latest: records are kept up to today).
  // Not in the reading app (PROGRESS_STAGE 1, Codex reader HOLD): only the percent as before; the numbers stay on the round.
  const goal=PROGRESS_STAGE>=2?repeat.goal??null:null;
  const links=writeExtras?resolveRepeatLinks(latest,occurrence):[];
  const extras:TuOwnValues=writeExtras?{...resolveRepeatExtras(latest,occurrence),...(links.length?{links}:{})}:{};
  const ownValues={...extras,...(goal?{goal}:{})};
  if(Object.keys(ownValues).length)ops.push({...head(id),kind:'task.set',group:'extra',base:0,value:{own_values:ownValues}});
  const occRecValues=writeNotes?noteFields(noteAt(store.getRecordNotes(),'repeat',repeat.id,day),occurrence?.ext):{};
  const hasRecNotes=Object.keys(occRecValues).length>0;
  const hasOccProgress=Boolean(goal && occurrence && (occurrence.amount!=null || occurrence.started_at || occurrence.done_kind));
  if(hasOccProgress){
    const today=localToday(),end=occurrence!.status==='done'?(occurrence!.done_kind==='partial'?'partial' as const:'full' as const):undefined;
    ops.push({...head(id),kind:'record.put',base:0,day:day<=today?day:today,percent:occurrence!.percent,
      ...(occurrence!.amount!=null?{amount:occurrence!.amount}:{}),...(end?{end}:{}),
      ...(occurrence!.started_at?{started:{from:null,to:occurrence!.started_at}}:{})});
  }
  if(hasRecNotes){
    const today=localToday();
    ops.push({...head(id),kind:'note.put',target:'task',expected:null,day:day<=today?day:today,values:occRecValues});
  }
  const keys=rekey(repeat.checklist.length);
  // 하위 항목 메모 (20261202100000): a moved round's sub-task keeps both memos as its own memo, the series' first.
  // An item's '모든 회차' memo is read from the newest series' item with the same id (a split keeps item ids).
  const latestItems=new Map(latest.checklist.map(item=>[item.id,item]));
  const itemMemos=resolveItemMemos({checklist:repeat.checklist.map(item=>latestItems.get(item.id)??item)},occurrence);
  for(const [index,item] of repeat.checklist.entries()){
    const child=newTaskId(),memo=itemMemoText(itemMemos[item.id]);
    ops.push({...head(child),kind:'task.put',row:{title:item.title,parent_id:id,sort_key:keys[index],...(memo?{memo}:{}),...inheritedPlacement}});
    if(occurrence?.done_item_ids.includes(item.id))ops.push({...head(child),kind:'task.set',group:'done',base:0,value:{status:'done',percent:100,done_on:null}});
  }
  if(occurrence && (occurrence.percent || occurrence.status!=='open'))ops.push({...head(id),kind:'task.set',group:'done',base:0,
    value:{status:occurrence.status==='done'?'done':occurrence.status==='skipped'?'skipped':'open',percent:occurrence.percent,done_on:occurrence.status==='done'?occurrence.done_on??day:null}});
  ops.push({...head(repeat.id),kind:'occ.put',base:occurrence?.seq??0,day,value:{status:'detached',detached_task_id:id}});
  return checkCommand(ops);
}
export function detachOccurrence(store:TuStore,repeat:TuRepeat,day:string,when:TuWhen,occurrence?:TuOccurrence,writeExtras=REPEAT_EXTRAS_WRITE,writeNotes=PROGRESS_NOTES_WRITE){
  return store.commitOps(detachOps(store,repeat,day,when,occurrence,writeExtras,writeNotes));
}
export function shiftedRule(rule:TuRepeatRule,original:string,dest:string):TuRepeatRule{
  if(rule.interval && rule.freq==='weekly')return {...rule,weekdays:[weekday(dest)]};
  if(rule.interval && rule.freq==='monthly')return {...rule,month_day:Number(dest.slice(8))};
  if(rule.freq==='weekly' && !rule.period_only){
    return {...rule,weekdays:[...new Set([...(rule.weekdays??[]).filter(d=>d!==weekday(original)),weekday(dest)])].sort((a,b)=>a-b)};
  }
  if(rule.freq==='monthly' && !rule.period_only){
    const n=Number(dest.slice(8));
    return rule.nth?{freq:'monthly',nth:{week:n>28?-1:Math.ceil(n/7),weekday:weekday(dest)}}:{freq:'monthly',month_day:n};
  }
  if(rule.freq==='yearly')return {freq:'yearly',month:Number(dest.slice(5,7)),month_day:Number(dest.slice(8))};
  return rule;
}
export function whenFor(repeat:TuRepeat,day:string,time:string|null):TuWhen{
  const do_unit=repeatUnit(repeat.rule);return {do_unit,do_date:day,do_time:do_unit==='day'?time:null};
}
export type PauseTarget={repeatId:string;day:string;base:number;percent:number};
export type PausePlan=
  | {ok:false;reason:'invalid'|'today'|'order'|'too-long';message:string;maxEnd?:string}
  | {ok:true;from:string;to:string;days:string[];targets:PauseTarget[];count:number;resumeDay:string|null};
/**
 * 쉬는 기간 (S1, 최대 6개월): plans all open (unfinished, unskipped, undetached) occurrences within `from..to`
 * and finds the next resume day after `to`. Pause periods can only start from tomorrow (`from > today`). Pure.
 */
export function planPausePeriod(
  repeat:TuRepeat,
  occurrences:readonly TuOccurrence[],
  from:string,
  to:string,
  today=localToday(),
):PausePlan{
  if(!isTuDate(from) || !isTuDate(to))return {ok:false,reason:'invalid',message:'쉬는 기간 날짜를 확인해 주세요.'};
  if(isTuDate(today) && from<=today)return {ok:false,reason:'today',message:'오늘 회차는 [이번은 안 함]으로 건너뛸 수 있어요. 쉬는 기간은 내일부터 고를 수 있어요.'};
  if(to<from)return {ok:false,reason:'order',message:'끝 날짜는 시작 날짜부터 고를 수 있어요.'};
  const maxEnd=pauseMaxEndDate(from);
  if(to>maxEnd)return {ok:false,reason:'too-long',maxEnd,message:'한 번에 최대 6개월까지 쉴 수 있어요.'};
  const schedule=intervalSchedule(repeat,occurrences);
  const scheduled=occurrencesBetween(schedule,from,to);
  const byDay=new Map<string,TuOccurrence>();
  for(const o of occurrences){
    if(o.repeat_id===repeat.id && !o.deleted_at)byDay.set(o.day,o);
  }
  const targets:PauseTarget[]=[];
  for(const day of scheduled){
    const existing=byDay.get(day);
    if(existing && (existing.status==='done' || existing.status==='skipped' || existing.status==='detached'))continue;
    targets.push({repeatId:repeat.id,day,base:existing?.seq??0,percent:existing?.percent??0});
  }
  const resumeDay=to<'9999-12-31'?nextOccurrence(schedule,addDays(to,1)):null;
  return {ok:true,from,to,days:targets.map(t=>t.day),targets,count:targets.length,resumeDay};
}
/** Builds a single atomic command of `occ.put(status:'skipped')` ops for a pause period (undoes together in one undo). */
export function pauseSeriesOps(store:Pick<TuStore,'getOccurrences'>,repeat:TuRepeat,from:string,to:string,today=localToday()):Extract<TuOp,{kind:'occ.put'}>[]{
  const plan=planPausePeriod(repeat,store.getOccurrences(),from,to,today);
  if(!plan.ok)throw new RangeError(plan.message);
  if(!plan.targets.length)return [];
  const at=Date.now();
  return checkCommand(plan.targets.map(t=>({
    id:t.repeatId,
    opId:newOpId(),
    at,
    kind:'occ.put' as const,
    day:t.day,
    base:t.base,
    value:{status:'skipped' as const,percent:t.percent},
  }))) as Extract<TuOp,{kind:'occ.put'}>[];
}
/** Commits a pause period in one command so a single undo restores every skipped occurrence. Flushes first so remote completions are excluded. */
export async function pauseSeries(store:TuStore,repeat:TuRepeat,from:string,to:string,today=localToday()){
  const initial=planPausePeriod(repeat,store.getOccurrences(),from,to,today);
  if(!initial.ok)throw new RangeError(initial.message);
  const active=store as TuStore & {flush?:()=>Promise<void>};
  if(typeof active.flush==='function'){
    try{await active.flush();}catch{/* stay resilient while offline */}
  }
  const latestRepeat=store.getRepeats().find(r=>r.id===repeat.id)??repeat;
  if(latestRepeat.deleted_at)return {count:0,firstOpId:null as string|null,days:[] as string[]};
  const ops=pauseSeriesOps(store,latestRepeat,from,to,today);
  if(!ops.length)return {count:0,firstOpId:null as string|null,days:[] as string[]};
  await store.commitOps(ops);
  return {count:ops.length,firstOpId:ops[0].opId,days:ops.map(o=>o.day)};
}
