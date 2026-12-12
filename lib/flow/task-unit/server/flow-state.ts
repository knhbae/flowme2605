import type {FlowAnchorDef,FlowDraft,FlowDraftV14,FlowPage,FlowPublic,FlowSectionDef} from '../flow/types';
import type {FlowImport,FlowItem,FlowOutcome,FlowState} from '../flow/api';
import type {TuDayMemo,TuDayRecord,TuFolder,TuOccurrence,TuRepeat,TuTask} from '../model/types';
import {lenientPublicV14,validPublic,validPublicV14} from './flow-wire';
import {planAnchorName} from '../flow/anchor-fixed';
import {placesAsProjection} from '../flow/place-v14';
import {seoulDay} from '../flow/ask';
import {sameStepIds} from '../flow/link-update';

export type FlowHead={id:string;source_folder_id:string;current_version_id:string|null;archived:boolean;derived_from:null;seq:number;created_at:string;updated_at:string};
export type Version={id:string;flow_id:string;number:number;status:'draft'|'published';title:string;summary:string;
  anchor:FlowDraft['anchor'];steps:FlowDraftV14['steps'];source:FlowDraft['source'];author_label:string;ext:VersionExt;seq:number;created_at:string;published_at:string|null};
/** A version's ext (tu_flow_versions_v1.ext): {} before 20261124100000; since then the plan text and page words when the
 *  draft has them; since Flow 보내기 F3 (12/4) also a v1.4 draft's 이정표 (`anchors`) and 묶음 (`sections`). The public
 *  projection (flowme_private.tu_flow_project_v1, 20261204100000) names these four keys and nothing else. */
export type VersionExt={planText?:string;page?:FlowPage;anchors?:FlowAnchorDef[];sections?:FlowSectionDef[];
  /** Flow 링크로 보내기 1단계 (12/5, 20261205120000): a version made by link.create. Never part of the draft (versionExt
   *  leaves it out) and never in the public projection (it names the four keys above). */
  visibility?:'unlisted';
  /** 부탁 링크 (ASK-LINK v1.1): a link.create with `ask`. Its last day (Seoul): 7 days after the step's 마감, or 30 days from
   *  the day it was made. Read by the [했어요] functions (20261210120000); never part of the draft, never in the projection. */
  ask?:{until:string}};
/** A head whose current version was sent as a link: its 판 is fixed. */
export const linkVersion=(v:Pick<Version,'ext'>|undefined)=>v?.ext?.visibility==='unlisted';
/** A Flow taken down (flow.withdraw). Only a link's stays down for good (fixedHeadRefusal); a public Flow taken down takes
 *  a new 판 on the same Flow as before (next7, Codex next8 r1 FIX 1). */
export const withdrawnHead=(h:Pick<FlowHead,'archived'|'current_version_id'>|undefined)=>!!h&&h.archived&&!!h.current_version_id;
/**
 * The one rule the database keeps too (flowme_private.tu_flow_publish_v1, 20261205120000), for links only (the head's
 * current version is unlisted): a plan may not reopen a link turned off or move its current version ('withdrawn'), and may
 * not move the current version of a live link ('link-fixed'). Other Flows as before. null: the plan keeps both.
 */
export function fixedHeadRefusal(heads:readonly FlowHead[],versions:readonly Version[],next:readonly FlowHead[],
  update?:{kind:string;versions:readonly Version[]}):'withdrawn'|'link-fixed'|null{
  for(const r of next){
    const h=heads.find(h=>h.id===r.id);
    const cur=versions.find(v=>v.flow_id===h?.id&&v.id===h?.current_version_id);
    if(!h||!linkVersion(cur))continue;
    if(withdrawnHead(h)&&(!r.archived||r.current_version_id!==h.current_version_id))return 'withdrawn';
    // 첫 판 2 (runbooks/mvp-first-db-delta/link-update): a link.update may move a live link to a new unlisted 판 of the same
    // Flow whose steps have the same ids in the same order.
    const moved=update?.kind==='link.update'&&!h.archived&&!r.archived?update.versions.find(v=>v.id===r.current_version_id):undefined;
    // Never an ask link, before or after (Fable P2-3, as the database: ext->'ask' is null on both).
    if(moved&&moved.flow_id===h.id&&moved.status==='published'&&linkVersion(moved)&&!cur!.ext?.ask&&!moved.ext?.ask&&sameStepIds(cur!.steps,moved.steps))continue;
    if(r.current_version_id!==h.current_version_id)return 'link-fixed';
  }
  return null;
}
type ExtSource=Pick<FlowDraft,'planText'|'page'>&{anchors?:unknown;sections?:unknown};
// Allowlist, key by key (the request was checked by validDraftV14): an 이정표 is {key, label, base?}, a 묶음
// {key, label, anchorKey}; nothing else of them is stored.
const anchorsOf=(x:unknown):FlowAnchorDef[]|null=>Array.isArray(x)&&x.length?(x as FlowAnchorDef[]).map(a=>({key:a.key,label:a.label,
  ...(a.base?{base:{key:a.base.key,months:a.base.months,days:a.base.days}}:{})})):null;
const sectionsOf=(x:unknown):FlowSectionDef[]|null=>Array.isArray(x)&&x.length?(x as FlowSectionDef[]).map(c=>({key:c.key,label:c.label,anchorKey:c.anchorKey})):null;
export function versionExt(d:ExtSource):VersionExt{
  const anchors=anchorsOf(d.anchors),sections=sectionsOf(d.sections);
  return {...(typeof d.planText==='string'?{planText:d.planText}:{}),...(d.page&&typeof d.page==='object'?{page:d.page}:{}),
    ...(anchors?{anchors}:{}),...(sections?{sections}:{})};
}
/** A save's ext (Codex review 11/24 P1): a value sets the key, null removes it, a key left out keeps what the version had
 *  (so an editor that does not know them, like the older one, never drops them). 이정표 and 묶음 are the draft's own: its
 *  steps name them (anchorKey, sectionKey), so they always follow the draft saved (left out = none). */
export function nextExt(prev:VersionExt|undefined,d:ExtSource):VersionExt{
  const {anchors:_a,sections:_s,...out}=versionExt(prev??{});
  if(d.planText===null)delete out.planText;else if(typeof d.planText==='string')out.planText=d.planText;
  if(d.page===null)delete out.page;else if(d.page)out.page=d.page;
  const anchors=anchorsOf(d.anchors),sections=sectionsOf(d.sections);
  return {...out,...(anchors?{anchors}:{}),...(sections?{sections}:{})};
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
  dayMemos:TuDayMemo[];dayRecords:TuDayRecord[];tasks:TuTask[];folders:TuFolder[];repeats:TuRepeat[];occurrences:TuOccurrence[];
  /** 날짜 미정 일정 보관 (flowme_tu_flow_read_v2): the account's series; absent from the v1 read. */
  anchorSeries?:import('../model/anchor-series').TuAnchorSeries[];
  /** The task and repeat ids a live record note or time block is written on (v2 read): 가져오기 되돌리기 keeps them. */
  recordHolders?:string[]};
export type Rows=Pick<Snapshot,'heads'|'versions'|'imports'|'tasks'|'folders'|'repeats'|'occurrences'|'dayRecords'>&{
  /** 날짜 미정 일정 보관: series an import keeps (tu_flow_publish_v2 data_rows.anchorSeries, 20261207130000). */
  anchorSeries?:import('../model/anchor-series').TuAnchorSeries[]};
export type Plan={rows:Rows;removedDrafts:string[];from:number;to:number;epoch:number;outcome:FlowOutcome;publication:{id:string;version:string|null}|null;
  /** r6 (Codex r5): an import request's read (its base, the import row's seq): 빼기 keeps what was written after it (rule A). */
  read?:number};
export function blankRows():Rows{return {heads:[],versions:[],imports:[],tasks:[],folders:[],repeats:[],occurrences:[],dayRecords:[]};}
/** A version as a draft: plain, or with the v1.4 keys when its steps or ext hold them (FlowDraftV14). Typed as the plain
 *  draft for the screens that list drafts; nothing in F3 opens an editor on a v1.4 one. */
export function draftOf(v:Version):FlowDraft{return {title:v.title,summary:v.summary,anchor:v.anchor,steps:v.steps as FlowDraft['steps'],source:v.source,authorLabel:v.author_label,...versionExt(v.ext??{})};}
/** Read side only (F3): a published v1.4 version reads with its 이정표 and 묶음 (lenientPublicV14). The public gate is untouched. */
export function publicVersion(v:Version|undefined):FlowPublic|null{
  if(!v||v.status!=='published'||!v.published_at)return null;
  return lenientPublicV14({...draftOf(v),flowId:v.flow_id,versionId:v.id,number:v.number,publishedAt:v.published_at}) as FlowPublic|null;
}
/**
 * The public read of a version, as flowme_private.tu_flow_project_v1 since 20261210130000: an ask version (ext.ask an object)
 * also names ask:{until} ('YYYY-MM-DD' or null), and reads as gone once its until is before today in Seoul, or when until is
 * not a 'YYYY-MM-DD' text (the rule of tu_ask_live_v1, compared as text). Any other version reads exactly as publicVersion.
 */
export function askProjected(v:Version|undefined,today=seoulDay(new Date().toISOString())):FlowPublic|null{
  const flow=publicVersion(v),ask=(v?.ext as {ask?:unknown}|undefined)?.ask;
  if(!flow||!ask||typeof ask!=='object'||Array.isArray(ask))return flow;
  const raw=(ask as {until?:unknown}).until;
  if(raw===undefined||raw===null)return {...flow,ask:{until:null}} as FlowPublic;
  if(typeof raw!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(raw)||raw<today)return null;
  return {...flow,ask:{until:raw}} as FlowPublic;
}
/** An import placed by the v1.4 rules (flow-import createImport): its 이정표 are tasks of the folder, so the anchor never moves
 *  through the import (import.anchor · import.resume · import.move refuse it); the folder's own edits move it. */
export function importPlacedV14(flow:FlowPublic):boolean{return !placesAsProjection(flow as unknown as FlowDraftV14);}
export function exportState(s:Snapshot,outcome:FlowOutcome={}):FlowState{
  const flows=s.heads.map(h=>{
    const v=s.versions.find(v=>v.flow_id===h.id&&v.status==='draft'),current=s.versions.find(v=>v.id===h.current_version_id);
    return {id:h.id,folderId:h.source_folder_id,seq:h.seq,archived:h.archived,published:publicVersion(current),
      draft:v?{...draftOf(v),versionId:v.id,number:v.number,savedAt:h.updated_at||v.created_at}:null,...(linkVersion(current)?{link:true as const}:{}),
      ...(linkVersion(current)&&typeof current?.ext?.ask?.until==='string'?{ask:{until:current.ext.ask.until}}:{})};
  }).filter(h=>h.draft||h.published);
  const imports:FlowImport[]=s.imports.filter(i=>validPublic(i.flow_ref.flow)||validPublicV14(i.flow_ref.flow)).map(i=>({id:i.id,folderId:i.folder_id,flowId:i.flow_ref.flow.flowId,
    versionId:i.flow_ref.flow.versionId,flow:i.flow_ref.flow,canRepeat:s.repeatableFlows.includes(i.flow_ref.flow.flowId),undone:i.flow_ref.undone,anchor:i.anchor_date,items:i.items,pushChoice:i.push_choice,seq:i.seq,pausedAt:i.paused_at,
    ...(importPlacedV14(i.flow_ref.flow)?{v14:true as const}:{})}));
  const dayCounts:Record<string,number>={};
  for(const r of s.tasks)if(!r.deleted_at&&!r.parent_id&&r.do_date)dayCounts[r.do_date]=(dayCounts[r.do_date]??0)+1;
  return {...outcome,epoch:s.epoch,cursor:s.cursor,flows,imports,folderNames:s.folders.filter(r=>!r.deleted_at&&!r.parent_id).map(r=>r.title),dayCounts};
}
export class FlowError extends Error{}
export function demand(v:unknown,reason:string):asserts v{if(!v)throw new FlowError(reason);}
export function nextRows(s:Snapshot,p:Plan):Snapshot{
  const rows=blankRows();
  for(const k of Object.keys(rows) as Exclude<keyof Rows,'anchorSeries'>[]){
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
  const series=p.rows.anchorSeries??[];
  const anchorSeries=s.anchorSeries||series.length?[...(s.anchorSeries??[]).filter(r=>!series.some(x=>x.id===r.id)),...series]:undefined;
  return {...s,...rows,...(anchorSeries?{anchorSeries}:{}),cursor:p.to,repeatableFlows:[...repeatableFlows]};
}
