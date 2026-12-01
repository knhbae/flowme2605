import type {FlowDraft,FlowPage,FlowPublic} from '../flow/types';
import type {FlowImport,FlowItem,FlowOutcome,FlowState} from '../flow/api';
import type {TuDayMemo,TuDayRecord,TuFolder,TuOccurrence,TuRepeat,TuTask} from '../model/types';
import {lenientPublic,validPublic} from './flow-wire';
import {planAnchorName} from '../flow/anchor-fixed';

export type FlowHead={id:string;source_folder_id:string;current_version_id:string|null;archived:boolean;derived_from:null;seq:number;created_at:string;updated_at:string};
export type Version={id:string;flow_id:string;number:number;status:'draft'|'published';title:string;summary:string;
  anchor:FlowDraft['anchor'];steps:FlowDraft['steps'];source:FlowDraft['source'];author_label:string;ext:VersionExt;seq:number;created_at:string;published_at:string|null};
/** A version's ext (tu_flow_versions_v1.ext): {} before 20261124100000; since then the plan text and page words when the
 *  draft has them. The public projection (flowme_private.tu_flow_project_v1) names these two keys and nothing else. */
export type VersionExt={planText?:string;page?:FlowPage};
export function versionExt(d:Pick<FlowDraft,'planText'|'page'>):VersionExt{
  return {...(typeof d.planText==='string'?{planText:d.planText}:{}),...(d.page&&typeof d.page==='object'?{page:d.page}:{})};
}
/** A save's ext (Codex review 11/24 P1): a value sets the key, null removes it, a key left out keeps what the version had
 *  (so an editor that does not know them, like the older one, never drops them). */
export function nextExt(prev:VersionExt|undefined,d:Pick<FlowDraft,'planText'|'page'>):VersionExt{
  const out:VersionExt=versionExt(prev??{});
  if(d.planText===null)delete out.planText;else if(typeof d.planText==='string')out.planText=d.planText;
  if(d.page===null)delete out.page;else if(d.page)out.page=d.page;
  return out;
}
/** What an import keeps of the Flow it came from (flow_ref.flow): the steps it runs again, not the plan text or page words
 *  (up to 20,000 characters the import never reads; old readers see the shape they know).
 *  Codex 합친 후보 r2 FIX 1 (12/2): the plan's one 기준 날 line stays ("기준 날: 아기 생일"), so 밀린 일 still knows a
 *  birthday anchor cannot move after the import (without it the name fell back to '마지막 날' and 전체 미루기 opened). */
export function importCopy(flow:FlowPublic):FlowPublic{
  const {planText:t,page:_p,...rest}=flow;
  const name=planAnchorName(t);
  return name?{...rest,planText:'기준 날: '+name}:rest;
}
export type ImportRow={id:string;folder_id:string;flow_ref:{flow:FlowPublic;undone:boolean;folderSeq:number};anchor_date:string|null;items:FlowItem[];
  paused_at:string|null;push_choice:'one'|'all'|null;seq:number;created_at:string;updated_at:string};
export type Snapshot={state:string;epoch:number;cursor:number;heads:FlowHead[];versions:Version[];imports:ImportRow[];repeatableFlows:string[];
  dayMemos:TuDayMemo[];dayRecords:TuDayRecord[];tasks:TuTask[];folders:TuFolder[];repeats:TuRepeat[];occurrences:TuOccurrence[]};
export type Rows=Pick<Snapshot,'heads'|'versions'|'imports'|'tasks'|'folders'|'repeats'|'occurrences'|'dayRecords'>;
export type Plan={rows:Rows;removedDrafts:string[];from:number;to:number;epoch:number;outcome:FlowOutcome;publication:{id:string;version:string|null}|null};
export function blankRows():Rows{return {heads:[],versions:[],imports:[],tasks:[],folders:[],repeats:[],occurrences:[],dayRecords:[]};}
export function draftOf(v:Version):FlowDraft{return {title:v.title,summary:v.summary,anchor:v.anchor,steps:v.steps,source:v.source,authorLabel:v.author_label,...versionExt(v.ext??{})};}
export function publicVersion(v:Version|undefined):FlowPublic|null{
  if(!v||v.status!=='published'||!v.published_at)return null;
  return lenientPublic({...draftOf(v),flowId:v.flow_id,versionId:v.id,number:v.number,publishedAt:v.published_at});
}
export function exportState(s:Snapshot,outcome:FlowOutcome={}):FlowState{
  const flows=s.heads.map(h=>{
    const v=s.versions.find(v=>v.flow_id===h.id&&v.status==='draft');
    return {id:h.id,folderId:h.source_folder_id,seq:h.seq,archived:h.archived,published:publicVersion(s.versions.find(v=>v.id===h.current_version_id)),
      draft:v?{...draftOf(v),versionId:v.id,number:v.number,savedAt:h.updated_at||v.created_at}:null};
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
