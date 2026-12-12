import { addDays, endOfMonth, isTuDate, startOfWeek } from '../compute/dates';
import { readTaskDuration } from '../compute/line-time';
import { readRepeatDuration } from '../compute/time-grid';
import { eventEnd, isEventRow } from '../model/event-read';
import { inQuietHours, notificationDefaults, notificationPreferences, type NotificationPreferences } from '../compute/notification-plan';
import type { TuOccurrence, TuRepeatEnd, TuRepeatRule, TuTask, TuUnit } from '../model/types';
import { repeatHistory } from '../repeat/projection';
import { isMigratedRepeatSource } from '../repeat/source';
import { calendarFile, uidPart, utcTime, type CalendarEvent } from './calendar-format';
import { calendarSeries } from './calendar-repeat';
import { linkExportLine, readLinks, resolveRepeatLinks } from '../model/task-links';
import type { TuExportScope, TuExportSource } from './types';

type Options = {omitPeriodGroups?: boolean};
type Range = Extract<TuExportScope,{kind:'range'}>;
type Item = {
  uid:string; dueUid:string; url?:string; title:string; description:string; unit:TuUnit; day:string|null; time:string|null; due:string|null;
  folderId:string|null; folderTitle:string; seq:number; updated:string; notify:boolean; sort:string;
  /** 일정 줄 2a (Codex FIX 16): the last day of a 여러 날 일정 (null otherwise). */
  end?:string|null;
  durationMinutes?:number;
};
const textOrder=(a:string,b:string)=>a<b?-1:a>b?1:0;
const overlaps=(start:string,end:string,range:Range|null)=>!range || (end>=range.from && start<=range.to);
function span(unit:TuUnit,date:string){
  if(unit==='month')return {first:date.slice(0,8)+'01',last:endOfMonth(date)};
  if(unit==='week'){
    const first=startOfWeek(date),last=first>'9999-12-25'?'9999-12-31':addDays(first,6);
    return {first,last};
  }
  if(unit==='year')return {first:date.slice(0,4)+'-01-01',last:date.slice(0,4)+'-12-31'};
  return {first:date,last:date};
}
function timedAlarm(time:string|null,enabled:boolean,prefs:NotificationPreferences){
  if(!time || !enabled || !prefs.timed)return;
  const lead=(Number(time.slice(0,2))*60+Number(time.slice(3,5))-prefs.leadMinutes+1440)%1440;
  const clock=String(Math.floor(lead/60)).padStart(2,'0')+':'+String(lead%60).padStart(2,'0');
  if(!inQuietHours(clock,prefs))return 'TRIGGER:'+(prefs.leadMinutes?'-PT'+prefs.leadMinutes+'M':'PT0M');
}

function taskEvents(items:Item[],range:Range|null,opts:Options,prefs:NotificationPreferences,
  groupUid:(row:Item,first:string)=>string,groupRevision?:{seq:number;updated_at:string},
  includePublicSpan?:(id:string,title:string,from:string,to:string)=>boolean){
  const events:CalendarEvent[]=[],groups=new Map<string,{first:string;last:string;items:Item[]}>();
  let omittedUndated=0;
  for(const item of items){
    if(item.due && overlaps(item.due,item.due,range)){
      const alarm=item.notify && prefs.evening && !inQuietHours(prefs.eveningTime,prefs) && item.due>'0001-01-01'?
        'TRIGGER;VALUE=DATE-TIME:'+utcTime(addDays(item.due,-1),prefs.eveningTime):undefined;
      events.push({uid:item.dueUid,title:'마감: '+item.title,description:item.description,url:item.url,day:item.due,time:null,
        updated:item.updated,seq:item.seq,alarm});
    }
    if(!item.day || item.unit==='none'){
      if(!item.due && !range)omittedUndated++;
      continue;
    }
    const {first,last:own}=span(item.unit,item.day);
    // A 여러 날 일정 runs to its last day: an all-day span (DTEND = the day after), like the today band shows it.
    const last=item.end && item.unit==='day' && item.end>own?item.end:own;
    if(!overlaps(first,last,range))continue;
    if(item.unit==='month' || item.unit==='week'){
      const key=groupUid(item,first),group=groups.get(key)??{first,last,items:[]};
      group.items.push(item);groups.set(key,group);
    }else{
      const time=item.unit==='day' && last===own?item.time:null;
      events.push({uid:item.uid,title:item.title,description:item.description,url:item.url,day:first,lastDay:last,time,
        ...(time && item.durationMinutes?{durationMinutes:item.durationMinutes}:{}),updated:item.updated,seq:item.seq,
        alarm:timedAlarm(time,item.notify,prefs)});
    }
  }
  if(!opts.omitPeriodGroups||includePublicSpan)for(const [uid,group] of groups){
    group.items.sort((a,b)=>textOrder(a.sort,b.sort)||textOrder(a.uid,b.uid));
    const row=group.items[0],single=group.items.length===1;
    const title=single?row.title:row.folderTitle+' · 이번 '+(row.unit==='week'?'주':'달')+' 안에 할 일 '+group.items.length+'개';
    if(includePublicSpan&&!includePublicSpan(row.unit+':'+group.first,title,group.first,group.last)||opts.omitPeriodGroups)continue;
    const description=single?row.description:group.items.map(entry=>['- '+entry.title,entry.description].filter(Boolean).join('\n')).join('\n');
    const seq=group.items.reduce((max,item)=>Math.max(max,item.seq),0),updated=group.items.reduce((max,i)=>i.updated>max?i.updated:max,row.updated);
    events.push({uid,title,description,url:row.url,day:group.first,lastDay:group.last,time:null,
      seq:groupRevision?.seq??seq,updated:groupRevision?.updated_at??updated});
  }
  return {events,omittedUndated,periodGroups:groups.size};
}

export function buildCalendar({rows,today,scope,notifications}:TuExportSource,options:Options={}){
  const range=scope.kind==='range'?scope:null;
  if(range && (!isTuDate(range.from)||!isTuDate(range.to)||range.from>range.to))return calendarFile([],0,0);
  const accepts=(id:string|null)=>scope.kind!=='folder'||scope.folderId===id;
  const folders=new Map(rows.folders.filter(f=>!f.deleted_at).map(f=>[f.id,f]));
  const tasks=rows.tasks.filter(t=>!t.deleted_at&&!isMigratedRepeatSource(t));
  const children=new Map<string,TuTask[]>(),childVersions=new Map<string,TuTask>();
  let groupRevision:{seq:number;updated_at:string}|undefined;
  // A move/deletion also revises the old group, even though the changed row is no longer a member.
  for(const row of [...rows.tasks,...rows.folders])if(!groupRevision || groupRevision.seq<row.seq)groupRevision=row;
  for(const t of rows.tasks)if(t.parent_id){
    const latest=childVersions.get(t.parent_id);
    if(!latest || t.seq>latest.seq)childVersions.set(t.parent_id,t);
    if(!t.deleted_at){const list=children.get(t.parent_id)??[];list.push(t);children.set(t.parent_id,list);}
  }
  const items:Item[]=tasks.filter(t=>!t.parent_id && accepts(t.folder_id)).map(t=>{
    const sub=(children.get(t.id)??[]).sort((a,b)=>textOrder(a.sort_key,b.sort_key)||textOrder(a.id,b.id));
    const status=(row:TuTask)=>(isEventRow(row)?'':row.status==='done'?'[x] ':row.status==='skipped'?'[안 함] ':'')+row.title;
    const childVersion=childVersions.get(t.id),version=childVersion && childVersion.seq>t.seq?childVersion:t;
    const dur=readTaskDuration(t.own_values);
    return {uid:'flowme-task-'+encodeURIComponent(t.id)+'@flowme',dueUid:'flowme-due-'+encodeURIComponent(t.id)+'@flowme',title:status(t),
      description:[t.memo,...sub.map(c=>'- '+status(c)),...readLinks(t.own_values).map(linkExportLine)].filter(Boolean).join('\n'),unit:t.do_unit,day:t.do_date,time:t.do_time,due:t.due_date,
      folderId:t.folder_id,folderTitle:folders.get(t.folder_id??'')?.title??'폴더 없음',seq:version.seq,updated:version.updated_at,sort:t.sort_key,notify:!t.notify_off,
      end:isEventRow(t)?eventEnd(t):null,durationMinutes:dur.kind!=='unknown' && dur.minutes>0?dur.minutes:undefined};
  });
  const prefs=notifications??notificationPreferences(rows.preferences?.[0]?.settings.notifications);
  const result=taskEvents(items,range,options,prefs,(item,first)=>'flowme-span-'+
    (item.folderId?encodeURIComponent(item.folderId):'none')+'-'+(item.unit==='week'?'w':'m')+'-'+first+'@flowme',groupRevision);
  const repeats=rows.repeats??[],allOccurrences=rows.occurrences??[],history=repeatHistory(repeats,allOccurrences,today);
  const versions=new Map<string,{seq:number;updated:string}>();
  for(const row of allOccurrences){
    const prior=versions.get(row.repeat_id);
    if(!prior || row.seq>=prior.seq)versions.set(row.repeat_id,{seq:row.seq,updated:row.updated_at});
  }
  const templates=new Map(repeats.map(r=>[r.id,r]));
  for(const repeat of repeats){
    if(repeat.deleted_at || !accepts(repeat.folder_id))continue;
    const schedule=history.schedule(repeat);
    const records:TuOccurrence[]=[];
    for(const occ of history.byRule.get(repeat.id)?.values()??[]){
      if(history.owner(repeat,occ.day).repeat.id===repeat.id && !(occ.day>today && repeat.stopped_on && occ.day>=repeat.stopped_on))records.push(occ);
    }
    // After a split, a touched day already owned by an earlier template must remain a single event.
    const suppressed=new Set<string>(),visited=new Set([repeat.id]);
    let prev=repeat.prev_repeat_id;
    while(prev && !visited.has(prev)){
      visited.add(prev);
      for(const day of history.byRule.get(prev)?.keys()??[])if(day<=today)suppressed.add(day);
      prev=templates.get(prev)?.prev_repeat_id??null;
    }
    const version=versions.get(repeat.id);
    const alarmAt=(time:string|null)=>timedAlarm(time,!repeat.notify_off,prefs);
    const repDur=readRepeatDuration(repeat.goal,repeat.memo,repeat);
    const baseDuration=repDur.kind!=='unknown' && repDur.minutes>0?repDur.minutes:undefined;
    const durationFor=(row:TuOccurrence)=>{
      const info=readRepeatDuration(repeat.goal,row.memo??repeat.memo,repeat,row);
      return info.kind!=='unknown' && info.minutes>0?info.minutes:undefined;
    };
    const base:CalendarEvent={uid:'flowme-repeat-'+encodeURIComponent(repeat.id)+'@flowme',title:repeat.title,
      description:[repeat.memo,...readLinks(repeat.own_values).map(linkExportLine)].filter(Boolean).join('\n')||undefined,day:repeat.start_date,time:repeat.time,
      ...(repeat.time && baseDuration?{durationMinutes:baseDuration}:{}),seq:Math.max(repeat.seq,version?.seq??0),
      updated:version && version.seq>repeat.seq?version.updated:repeat.updated_at,
      alarm:alarmAt(repeat.time)};
    // An occurrence reads as the series unless its memo or links differ (a 링크 override of its own, an empty one included).
    const describe=(row:TuOccurrence)=>[row.memo,...resolveRepeatLinks(repeat,row).map(linkExportLine)].filter(Boolean).join('\n')||undefined;
    for(const event of calendarSeries(base,schedule,range,records,suppressed,alarmAt,describe,durationFor))result.events.push(event);
  }
  return calendarFile(result.events,result.omittedUndated,result.periodGroups);
}

export type PublicCalendarStep = {
  id:string; title:string; unit:TuUnit; date:string|null; time?:string|null; dueDate?:string|null;
  description?:string; url?:string; sourceUrl?:string; caution?:string; repeat?:{rule:TuRepeatRule;start_date:string;ends:TuRepeatEnd};
};
export type PublicCalendarSource = {flowId:string;anchor:string;steps:readonly PublicCalendarStep[];title?:string;revision?:number;updatedAt?:string};

/** The public caller supplies resolved, selected published steps. No account rows or private metadata are consumed. */
export function buildPublicCalendar(source:PublicCalendarSource,options:Options & {omitSpans?:readonly string[]}={}){
  const spans:{id:string;title:string;from:string;to:string}[]=[];
  if(!isTuDate(source.anchor))return {...calendarFile([],0,0),spans};
  const updated=source.updatedAt??source.anchor+'T00:00:00Z',seq=source.revision??0;
  const items:Item[]=[],repeats:CalendarEvent[]=[];
  const prefix='flowme-flow-'+uidPart(source.flowId)+'-',suffix='-'+source.anchor+'@flowme';
  for(const [index,step] of source.steps.entries()){
    const uid=prefix+uidPart(step.id)+suffix,description=[step.description,step.caution,step.sourceUrl].filter(Boolean).join('\n');
    const time=step.time??null;
    if(step.repeat){
      const base:CalendarEvent={uid,title:step.title,url:step.url,day:step.repeat.start_date,time,description,seq,updated,
        alarm:timedAlarm(time,true,notificationDefaults)};
      for(const event of calendarSeries(base,{...step.repeat,stopped_on:null,deleted_at:null},null,[]))repeats.push(event);
    }
    if(!step.repeat || step.dueDate)items.push({uid,dueUid:'flowme-flow-due-'+uidPart(source.flowId)+'-'+uidPart(step.id)+suffix,
      title:step.title,description,url:step.url,unit:step.repeat?'none':step.unit,day:step.repeat?null:step.date,due:step.dueDate??null,time,
      folderId:null,folderTitle:source.title??'Flow',updated,seq,notify:true,sort:String(index).padStart(10,'0')});
  }
  const result=taskEvents(items,null,options,notificationDefaults,(i,first)=>'flowme-flow-span-'+uidPart(source.flowId)+'-'+
    (i.unit==='week'?'w':'m')+'-'+first+suffix,undefined,(id,title,from,to)=>{
      spans.push({id,title,from,to});return !options.omitSpans?.includes(id);
    });
  return {...calendarFile([...result.events,...repeats],result.omittedUndated,result.periodGroups),spans};
}
