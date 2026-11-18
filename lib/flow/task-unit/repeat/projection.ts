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

/** The first version of a series with a saved record for a past/current day owns that day's actions. */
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
  function owner(repeat:TuRepeat,day:string){
    let result=repeat,current=repeat;
    if(day<=today && repeat.prev_repeat_id){
      const visited=new Set([repeat.id]);
      while(current.prev_repeat_id){
        const previous=byId.get(current.prev_repeat_id);
        if(!previous || visited.has(previous.id))break;
        if(byRule.get(previous.id)?.has(day))result=previous;
        visited.add(previous.id);current=previous;
      }
    }
    return {repeat:result,day,occurrence:byRule.get(result.id)?.get(day)};
  }
  const schedule=(repeat:TuRepeat)=>intervalSchedule(repeat,completed.get(repeat.id)??[]);
  return {byRule,owner,schedule};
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
