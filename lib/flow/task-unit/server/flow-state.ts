import type {FlowDraft,FlowPublic} from '../flow/types';
import type {FlowImport,FlowItem,FlowOutcome,FlowState} from '../flow/api';
import type {TuDayMemo,TuDayRecord,TuFolder,TuOccurrence,TuRepeat,TuTask} from '../model/types';
import {validPublic} from './flow-wire';

export type FlowHead={id:string;source_folder_id:string;current_version_id:string|null;archived:boolean;derived_from:null;seq:number;created_at:string;updated_at:string};
export type Version={id:string;flow_id:string;number:number;status:'draft'|'published';title:string;summary:string;
  anchor:FlowDraft['anchor'];steps:FlowDraft['steps'];source:FlowDraft['source'];author_label:string;ext:Record<string,never>;seq:number;created_at:string;published_at:string|null};
export type ImportRow={id:string;folder_id:string;flow_ref:{flow:FlowPublic;undone:boolean;folderSeq:number};anchor_date:string|null;items:FlowItem[];
  paused_at:string|null;push_choice:'one'|'all'|null;seq:number;created_at:string;updated_at:string};
export type Snapshot={state:string;epoch:number;cursor:number;heads:FlowHead[];versions:Version[];imports:ImportRow[];repeatableFlows:string[];
  dayMemos:TuDayMemo[];dayRecords:TuDayRecord[];tasks:TuTask[];folders:TuFolder[];repeats:TuRepeat[];occurrences:TuOccurrence[]};
export type Rows=Pick<Snapshot,'heads'|'versions'|'imports'|'tasks'|'folders'|'repeats'|'occurrences'|'dayRecords'>;
export type Plan={rows:Rows;removedDrafts:string[];from:number;to:number;epoch:number;outcome:FlowOutcome;publication:{id:string;version:string|null}|null};
export function blankRows():Rows{return {heads:[],versions:[],imports:[],tasks:[],folders:[],repeats:[],occurrences:[],dayRecords:[]};}
export function draftOf(v:Version):FlowDraft{return {title:v.title,summary:v.summary,anchor:v.anchor,steps:v.steps,source:v.source,authorLabel:v.author_label};}
export function publicVersion(v:Version|undefined):FlowPublic|null{
  if(!v||v.status!=='published'||!v.published_at)return null;
  const data={...draftOf(v),flowId:v.flow_id,versionId:v.id,number:v.number,publishedAt:v.published_at};
  return validPublic(data)?data:null;
}
export function exportState(s:Snapshot,outcome:FlowOutcome={}):FlowState{
  const flows=s.heads.map(h=>{
    const v=s.versions.find(v=>v.flow_id===h.id&&v.status==='draft');
    return {id:h.id,folderId:h.source_folder_id,seq:h.seq,archived:h.archived,published:publicVersion(s.versions.find(v=>v.id===h.current_version_id)),
      draft:v?{...draftOf(v),versionId:v.id,number:v.number}:null};
  }).filter(h=>h.draft||h.published);
  const imports:FlowImport[]=s.imports.filter(i=>validPublic(i.flow_ref.flow)).map(i=>({id:i.id,folderId:i.folder_id,flowId:i.flow_ref.flow.flowId,
    versionId:i.flow_ref.flow.versionId,flow:i.flow_ref.flow,canRepeat:s.repeatableFlows.includes(i.flow_ref.flow.flowId),undone:i.flow_ref.undone,anchor:i.anchor_date,items:i.items,pushChoice:i.push_choice,seq:i.seq,pausedAt:i.paused_at}));
  const dayCounts:Record<string,number>={};
  for(const r of s.tasks)if(!r.deleted_at&&!r.parent_id&&r.do_date)dayCounts[r.do_date]=(dayCounts[r.do_date]??0)+1;
  return {...outcome,epoch:s.epoch,cursor:s.cursor,flows,imports,folderNames:s.folders.filter(r=>!r.deleted_at&&!r.parent_id).map(r=>r.title),dayCounts};
}
export class FlowError extends Error{}
export function demand(v:unknown,reason:string):asserts v{if(!v)throw new FlowError(reason);}
export function nextRows(s:Snapshot,p:Plan):Snapshot{
  const rows=blankRows();
  for(const k of Object.keys(rows) as (keyof Rows)[]){
    const key=(r:{id?:string;repeat_id?:string;task_id?:string;day?:string})=>r.id??(r.repeat_id??r.task_id)+'|'+r.day;
    const changed=new Set(p.rows[k].map(key));
    Object.assign(rows,{[k]:[...s[k].filter(r=>!changed.has(key(r))&&(k!=='versions'||!p.removedDrafts.includes(key(r)))),...p.rows[k]]});
  }
  const repeatableFlows=new Set(s.repeatableFlows);
  if(p.publication)repeatableFlows.add(p.publication.id);
  for(const h of p.rows.heads){
    if(h.archived||!h.current_version_id)repeatableFlows.delete(h.id);
    else repeatableFlows.add(h.id);
  }
  return {...s,...rows,cursor:p.to,repeatableFlows:[...repeatableFlows]};
}
