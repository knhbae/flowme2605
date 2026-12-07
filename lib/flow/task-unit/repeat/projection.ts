import { localToday, periodEnd } from '../compute/dates';
import type { TuRepeat,TuOccurrence } from '../model/types';
import { occurrenceHasRecord, recordVersion } from '../model/version';
import { intervalSchedule,lastOccurrence, latestMissed, occurrenceCountThrough, occurrencesBetween, repeatUnit } from './engine';
import { roundMemos } from './memo';

export function describeOccurrence(repeat:TuRepeat,day:string,occurrence?:TuOccurrence,today=localToday(),latest?:string|null){
  const unit=repeatUnit(repeat.rule);
  const past=(periodEnd(unit,day)??day)<today;
  const finalDay=latest===undefined && past?lastOccurrence(repeat,today):latest;
  const expired=past && ((finalDay && finalDay>day) || repeat.deleted_at || repeat.stopped_on && repeat.stopped_on<=today ||
    repeat.ends.kind==='until' && repeat.ends.date<today ||
    repeat.ends.kind==='count' && occurrenceCountThrough(repeat,today)>=repeat.ends.count);
  return {repeat,day,unit,occurrence,title:occurrence?.title_snapshot??repeat.title,time:occurrence?occurrence.time:repeat.time,
    status:occurrence?.status && occurrence.status!=='open'?occurrence.status:expired?'missed' as const:'open' as const,
    percent:occurrence?.percent??0,doneIds:occurrence?.done_item_ids??[]};
}

const occOrderSeq=(occ:TuOccurrence)=>Number.isFinite(occ.seq) && occ.seq>0?occ.seq:Infinity;

const clock=(time:string|null|undefined)=>(time??'').slice(0,5);
/**
 * next14d 1 (Codex 재현 12/6 22:08): a row a split left on its day under the earlier repeat. On 12/1 only the title and time
 * were changed (the row A has 12/1 for), then 앞으로 모두에 적용 split A at 12/1 into B with that title and time. That row holds
 * nothing of its own: no record (open, 0%, no number, timer, ending or checked items), record version 0 (never written as a
 * record; a row of the old format, with no recVer, reads its seq and stays), no memo but the series' own, no 이번만 values,
 * and a title and time that are B's (carried forward) or A's (never changed). Such a row does not own the day: `range`, the
 * repeat whose own dates hold it, does — so the list, 자세히 and the record sheet read and write B's row for 12/1, as on a day
 * where A had no row. Anything A really holds there keeps A as the owner, as before.
 */
function leftBySplit(occ:TuOccurrence,member:TuRepeat|undefined,successor:TuRepeat){
  if(!member || successor.start_date>occ.day || occurrenceHasRecord(occ) || recordVersion(occ)!==0)return false;
  const own=occ.ext?.own_values;
  if(own && typeof own==='object' && Object.keys(own).length)return false;
  // 시각 알림 r3 (Codex r2 P1-3): '이번 차례만 알리지 않기' is the round's own choice, like its 이번만 values: a muted row owns
  // its day (01 tu_alarm_rounds_v1 left_rows reads the same), so the mute is never dropped without a word. r5 원칙 6: v1
  // writes no round mute; a stored one (none expected) is still read the same way.
  if(occ.ext?.notify_off===true)return false;
  if(roundMemos(member,occ).once!==null && roundMemos(successor,occ).once!==null)return false;
  return (occ.title_snapshot===successor.title || occ.title_snapshot===member.title) && (clock(occ.time)===clock(successor.time) || clock(occ.time)===clock(member.time));
}

function isLaterOccurrence(candidate:TuOccurrence,current:TuOccurrence,candidateDepth:number,currentDepth:number){
  const aSeq=occOrderSeq(candidate),bSeq=occOrderSeq(current);
  if(aSeq!==bSeq)return aSeq>bSeq;
  if(candidate.updated_at!==current.updated_at){
    const a=Date.parse(candidate.updated_at),b=Date.parse(current.updated_at);
    if(Number.isFinite(a) && Number.isFinite(b) && a!==b)return a>b;
    return candidate.updated_at>current.updated_at;
  }
  if(candidateDepth!==currentDepth)return candidateDepth>currentDepth;
  return candidate.repeat_id>current.repeat_id;
}

/** The saved record for a past/current day owns that day's actions across splits; if multiple exist, the latest wins. */
export function repeatHistory(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],today:string,from?:string,to?:string){
  const byId=new Map(repeats.map(r=>[r.id,r]));
  const byRule=new Map<string,Map<string,TuOccurrence>>();
  const completed=new Map<string,TuOccurrence[]>();
  for(const row of occurrences){
    if(row.deleted_at)continue;
    if(row.status==='done' && byId.get(row.repeat_id)?.rule.interval){
      const series=completed.get(row.repeat_id)??[];series.push(row);completed.set(row.repeat_id,series);
    }
    if(from && row.day<from || to && row.day>to)continue;
    let days=byRule.get(row.repeat_id);if(!days){days=new Map();byRule.set(row.repeat_id,days);}days.set(row.day,row);
  }
  const nextByPrev=new Map<string,TuRepeat[]>();
  for(const r of repeats){
    if(r.prev_repeat_id){
      const list=nextByPrev.get(r.prev_repeat_id)??[];list.push(r);nextByPrev.set(r.prev_repeat_id,list);
    }
  }
  const lineageById=new Map<string,{memberIds:string[];depth:Map<string,number>}>();
  function lineageOf(start:TuRepeat){
    const existing=lineageById.get(start.id);
    if(existing)return existing;
    if(!start.prev_repeat_id && !nextByPrev.has(start.id))return null;
    const seen=new Set<string>([start.id]);
    const memberIds:string[]=[start.id];
    for(let i=0;i<memberIds.length;i++){
      const curId=memberIds[i];
      const cur=byId.get(curId)??(curId===start.id?start:undefined);
      if(cur?.prev_repeat_id && !seen.has(cur.prev_repeat_id)){
        seen.add(cur.prev_repeat_id);memberIds.push(cur.prev_repeat_id);
      }
      for(const nxt of nextByPrev.get(curId)??[]){
        if(!seen.has(nxt.id)){seen.add(nxt.id);memberIds.push(nxt.id);}
      }
    }
    const depth=new Map<string,number>();
    for(const id of memberIds){
      let d=0,curId:string|null|undefined=id;
      const trail=new Set<string>([id]);
      while(curId){
        const cur:TuRepeat|undefined=byId.get(curId)??(curId===start.id?start:undefined);
        const prevId:string|null|undefined=cur?.prev_repeat_id;
        if(!prevId || trail.has(prevId))break;
        trail.add(prevId);d++;curId=prevId;
      }
      depth.set(id,d);
    }
    const group={memberIds,depth};
    if(byId.has(start.id))for(const id of memberIds)lineageById.set(id,group);
    return group;
  }
  /** The live member whose own dates hold `day`: the latest start on or before it (deeper split on a tie). */
  function rangeOf(group:{memberIds:string[];depth:Map<string,number>},day:string){
    let range:TuRepeat|undefined;
    for(const id of group.memberIds){
      const r=byId.get(id);
      if(!r || r.deleted_at || r.start_date>day)continue;
      if(!range || r.start_date>range.start_date || r.start_date===range.start_date && (group.depth.get(id)??0)>(group.depth.get(range.id)??0))range=r;
    }
    return range;
  }
  function owner(repeat:TuRepeat,day:string){
    if(day<=today){
      const group=lineageOf(repeat);
      if(group){
        let bestId:string|null=null,bestOcc:TuOccurrence|undefined,bestDepth=-1,left=false;
        const range=rangeOf(group,day);
        // Follow the actual split links. Consecutive edits can share a start date and carry a different title at each split.
        const successors=new Map<string,TuRepeat>();
        for(let child=range;child?.prev_repeat_id && !successors.has(child.prev_repeat_id);child=byId.get(child.prev_repeat_id)){
          successors.set(child.prev_repeat_id,child);
        }
        for(const id of group.memberIds){
          const occ=byRule.get(id)?.get(day);
          if(!occ)continue;
          const next=successors.get(id);
          if(next && leftBySplit(occ,byId.get(id),next)){left=true;continue;}
          const d=group.depth.get(id)??0;
          if(!bestOcc || isLaterOccurrence(occ,bestOcc,d,bestDepth)){
            bestId=id;bestOcc=occ;bestDepth=d;
          }
        }
        if(bestId && bestOcc)return {repeat:byId.get(bestId)??repeat,day,occurrence:bestOcc};
        if(left && range)return {repeat:range,day,occurrence:undefined as TuOccurrence|undefined};
      }
    }
    return {repeat,day,occurrence:byRule.get(repeat.id)?.get(day)};
  }
  const schedule=(repeat:TuRepeat)=>intervalSchedule(repeat,completed.get(repeat.id)??[]);
  return {byRule,owner,schedule};
}

/** Single shared selector for today's row, repeat detail, and the record sheet. */
export function resolveRepeatOccurrence(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],repeat:TuRepeat,day:string,today=localToday()){
  const live=repeats.find(r=>r.id===repeat.id);
  return repeatHistory(live?repeats:[...repeats,repeat],occurrences,today,day,day).owner(live??repeat,day);
}

/**
 * r5d (Codex r5c, 폴더 지우기·묶음 빼기 stop today): a day of today or later on or after the day a repeat was stopped. A split
 * (repeat.split ends the earlier repeat the day before its stop day; a later repeat names it as prev_repeat_id) is not a stop
 * here: its earlier repeat keeps the rows it holds on the split day (split-day-owner).
 */
const stoppedHere=(repeat:TuRepeat,day:string,today:string,continued:ReadonlySet<string|null>)=>!!repeat.stopped_on && day>=repeat.stopped_on &&
  day>=today && !(repeat.ends.kind==='until' && repeat.ends.date<repeat.stopped_on) && !continued.has(repeat.id);
/**
 * The rounds of `repeats` from `from` to `to`. From its stop day a stopped repeat has no round to do, so a row of today on or
 * after it holding no finished record (a memo alone) is not listed (r5d, stoppedHere); `keep` (the record history) still reads
 * it, and past rows show as before.
 */
export function projectRepeats(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],from:string,to:string,today=localToday(),keep=false){
  const history=repeatHistory(repeats,occurrences,today,from,to);
  const result:ReturnType<typeof describeOccurrence>[]=[];
  const continued=new Set(repeats.map(r=>r.prev_repeat_id));
  for(const repeat of repeats){
    const touched=history.byRule.get(repeat.id);
    const schedule=history.schedule(repeat);
    const dates=new Set(occurrencesBetween(schedule,from,to));
    for(const day of touched?.keys()??[]){
      if(day>today && (repeat.deleted_at || repeat.stopped_on && day>=repeat.stopped_on))continue;
      dates.add(day);
    }
    const latest=from<today?lastOccurrence(schedule,today):null;
    for(const day of dates){
      const row=history.owner(repeat,day);
      if(row.repeat.id!==repeat.id || row.occurrence?.status==='detached')continue;
      if(!keep && stoppedHere(repeat,day,today,continued) && (row.occurrence?.status??'open')==='open')continue;
      result.push({...describeOccurrence(schedule,day,row.occurrence,today,latest),repeat});
    }
  }
  return result.sort((a,b)=>a.day.localeCompare(b.day) || (a.time??'24').localeCompare(b.time??'24') || a.repeat.id.localeCompare(b.repeat.id));
}

export function missedRepeats(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],today:string){
  const history=repeatHistory(repeats,occurrences,today);
  const missed:ReturnType<typeof history.owner>[]=[];
  for(const repeat of repeats){
    const day=latestMissed(history.schedule(repeat),[],today);if(!day)continue;
    const row=history.owner(repeat,day);
    if(!row.occurrence || row.occurrence.status==='open')missed.push(row);
  }
  return missed;
}
