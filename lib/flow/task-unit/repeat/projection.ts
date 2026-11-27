import { localToday, periodEnd } from '../compute/dates';
import type { TuRepeat,TuOccurrence } from '../model/types';
import { intervalSchedule,lastOccurrence, latestMissed, occurrenceCountThrough, occurrencesBetween, repeatUnit } from './engine';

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
  function owner(repeat:TuRepeat,day:string){
    if(day<=today){
      const group=lineageOf(repeat);
      if(group){
        let bestId:string|null=null,bestOcc:TuOccurrence|undefined,bestDepth=-1;
        for(const id of group.memberIds){
          const occ=byRule.get(id)?.get(day);
          if(!occ)continue;
          const d=group.depth.get(id)??0;
          if(!bestOcc || isLaterOccurrence(occ,bestOcc,d,bestDepth)){
            bestId=id;bestOcc=occ;bestDepth=d;
          }
        }
        if(bestId && bestOcc)return {repeat:byId.get(bestId)??repeat,day,occurrence:bestOcc};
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

export function projectRepeats(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],from:string,to:string,today=localToday()){
  const history=repeatHistory(repeats,occurrences,today,from,to);
  const result:ReturnType<typeof describeOccurrence>[]=[];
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
