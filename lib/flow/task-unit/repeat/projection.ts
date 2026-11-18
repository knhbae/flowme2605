import { localToday, periodEnd } from '../compute/dates';
import type { TuRepeat,TuOccurrence } from '../model/types';
import { lastOccurrence, occurrenceCountThrough, occurrencesBetween, repeatUnit } from './engine';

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
export function projectRepeats(repeats:readonly TuRepeat[],occurrences:readonly TuOccurrence[],from:string,to:string,today=localToday()){
  const byRule=new Map<string,Map<string,TuOccurrence>>();
  for(const o of occurrences){
    if(o.day<from || o.day>to || o.deleted_at)continue;
    let group=byRule.get(o.repeat_id);if(!group){group=new Map();byRule.set(o.repeat_id,group);}group.set(o.day,o);
  }
  const result:ReturnType<typeof describeOccurrence>[]=[];
  for(const repeat of repeats){
    const touched=byRule.get(repeat.id);
    const dates=new Set(occurrencesBetween(repeat,from,to));
    for(const [day,record] of touched??[]){
      if(repeat.stopped_on && day>=repeat.stopped_on || repeat.deleted_at && (day>today || day===today && record.status!=='done'))continue;
      dates.add(day);
    }
    const latest=from<today?lastOccurrence(repeat,today):null;
    for(const day of dates){const o=touched?.get(day);if(o?.status==='detached')continue;
      result.push(describeOccurrence(repeat,day,o,today,latest));}
  }
  return result.sort((a,b)=>a.day.localeCompare(b.day) || (a.time??'24').localeCompare(b.time??'24') || a.repeat.id.localeCompare(b.repeat.id));
}
