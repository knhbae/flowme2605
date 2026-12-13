import {addDays} from '../compute/dates';
import {randomUUID} from 'node:crypto';
import type {FlowWrite} from '../flow/api';
import {isV14Draft,type FlowDraft,type FlowDraftV14,type FlowPublic,type TakeChoiceV14} from '../flow/types';
import {blankRows,demand,draftOf,linkVersion,nextExt,withdrawnHead,type FlowHead,type Plan,type Snapshot,type Version} from './flow-state';
import {createImport,editImport} from './flow-import';
import {cleanSource,isSourceKind} from '../flow/source';
import {choiceFitsDraft,validDraft,validDraftV14} from './flow-wire';
import {askUntil,seoulDay} from '../flow/ask';
import {LINK_SAME_ADDRESS,linkPending,sameStepIds} from '../flow/link-update';
/** 부탁 링크: the one step's 마감 (a full day), when it has one. */
const askDue=(d:FlowDraft|FlowDraftV14)=>{const due=(d.steps[0] as {dueDate?:unknown}|undefined)?.dueDate;return typeof due==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(due)?due:null;};

/**
 * 묶음 v1.4 D4' (only reachable with the dates gate open: flow-wire validFlowRequest `v14`):
 * - a take choice with `anchors`/`sections` must fit the version it takes (choiceFitsDraft); a published Flow reads with its
 *   이정표 and 묶음 (flow-state publicVersion, flow-handler: lenientPublicV14);
 * - Flow 보내기 F3 (12/4): a draft with the D4' keys (FlowDraftV14, F1 folderToFlowV14) is checked by validDraftV14 and saved
 *   as a private draft: its steps as they are, its 이정표 and 묶음 in the version's ext (flow-state nextExt). The import
 *   places it by the v1.4 rules (flow-import createImport → flow/take-v14).
 */
const choiceV14=(c:object)=>'anchors' in c||'sections' in c||'years' in c;
/** The public projection keeps 40 characters of a 이정표 or 묶음 key (tu_flow_project_v1, 20261204100000): a longer key is
 *  refused on save, so a published version reads back as it was saved (F1 writes 'm1', 's1'). */
const V14_KEY_MAX=40;
function v14KeysFit(d:FlowDraftV14):boolean{
  const fit=(k:unknown)=>k===undefined||k===null||typeof k==='string'&&k.length<=V14_KEY_MAX;
  return (d.anchors??[]).every(a=>fit(a.key)&&fit(a.base?.key))&&(d.sections??[]).every(c=>fit(c.key)&&fit(c.anchorKey))
    &&d.steps.every(s=>fit(s.anchorKey)&&fit(s.sectionKey));
}
const fits=(c:TakeChoiceV14,flow:FlowPublic)=>!choiceV14(c)||choiceFitsDraft(c,flow as FlowDraftV14);
/** Codex next1 r1 FIX 4: a draft saved over a v1.4 version (its draft, or the published one a new 판 starts from) stays a v1.4
 *  draft and keeps 이정표 or 묶음 when it had them. The older editors send a plain draft (pickDraft drops anchors and
 *  sections): refused ('v14-draft') instead of saved without them. */
function keepsV14(was:Version|undefined,d:FlowDraft|FlowDraftV14):boolean{
  if(!was)return true;
  const old=draftOf(was) as unknown as FlowDraftV14;
  if(!isV14Draft(old))return true;
  const defs=(x:FlowDraftV14)=>!!(x.anchors?.length||x.sections?.length);
  return isV14Draft(d)&&(!defs(old)||defs(d as FlowDraftV14));
}

/** What a draft passes before it goes public (flow.publish checks a stored draft the same way). */
function publishable(d:FlowDraft|FlowDraftV14):boolean{
  return isSourceKind(d.source?.kind)&&!!d.title.trim()&&d.steps.length>0&&d.steps.every(s=>!!s.title.trim())
    &&(d.source.kind==='mine'||!!d.source.label.trim()&&!!d.source.url.trim());
}
const liveLink=(s:Snapshot,h:FlowHead)=>!h.archived&&linkVersion(s.versions.find(v=>v.flow_id===h.id&&v.id===h.current_version_id));
/**
 * Flow 링크로 보내기 1단계 (12/5; FLOW-WRITE-SEND-PLAN-v2 §2-2 원칙 3·4, §6-2 DB-1): the send sheet's draft becomes a new
 * Flow, published at once and unlisted (ext.visibility, never in the public projection). Fixed as sent: later edits of the
 * folder never reach it and no new 판 goes on it ('link-fixed'). One live link per folder or task ('link-exists': the sheet
 * shows that one and its [링크 끄기]); once it is off, a new link is a new Flow with a new address.
 */
function planLink(s:Snapshot,p:Plan,r:Extract<FlowWrite,{kind:'link.create'}>,stamp:string,cut:boolean):Plan{
  demand(validDraft(r.draft)||validDraftV14(r.draft)&&v14KeysFit(r.draft),'invalid');
  demand(s.folders.some(f=>f.id===r.sourceId&&!f.deleted_at)||s.tasks.some(t=>t.id===r.sourceId&&!t.deleted_at),'folder-missing');
  demand(publishable(r.draft),'source-required');
  demand(!s.heads.some(h=>h.source_folder_id===r.sourceId&&liveLink(s,h)),'link-exists');
  const d=r.draft,flowId='flow-'+randomUUID(),versionId='fver-'+randomUUID();
  p.rows.versions.push({id:versionId,flow_id:flowId,number:1,status:'published',title:d.title,summary:d.summary,anchor:d.anchor,
    source:cleanSource(d.source,cut),author_label:d.authorLabel,steps:d.steps,
    ext:{...nextExt(undefined,d),visibility:'unlisted',...(r.ask?{ask:{until:askUntil(askDue(d),seoulDay(stamp))}}:{})},
    seq:++p.to,created_at:stamp,published_at:stamp});
  p.rows.heads.push({id:flowId,source_folder_id:r.sourceId,current_version_id:versionId,archived:false,derived_from:null,
    seq:++p.to,created_at:stamp,updated_at:stamp});
  p.outcome.flowId=flowId;p.outcome.versionId=versionId;
  return p;
}

/**
 * 첫 판 2 · 같은 링크로 고치기 (REQ v1.3 V5): a live link (not an ask link, not turned off) takes a new 판 on the same address
 * when its steps are the same steps (same ids, same order, none moved: flow/link-update). Published at once and unlisted
 * like link.create; the head moves to it. Imports keep the copy they took (flow_ref), so nobody's schedule changes.
 */
function planLinkUpdate(s:Snapshot,p:Plan,r:Extract<FlowWrite,{kind:'link.update'}>,stamp:string):Plan{
  const h0=s.heads.find(h=>h.id===r.flowId);
  demand(h0,'not-found');demand(h0.seq===r.base,'stale');
  const cur=s.versions.find(v=>v.flow_id===h0.id&&v.id===h0.current_version_id);
  demand(cur&&linkVersion(cur)&&cur.status==='published','not-found');
  demand(!withdrawnHead(h0)&&!h0.archived,'withdrawn');
  demand(!cur.ext?.ask,'link-fixed');
  demand(validDraft(r.draft)||validDraftV14(r.draft)&&v14KeysFit(r.draft),'invalid');
  demand(publishable(r.draft),'source-required');
  demand(keepsV14(cur,r.draft),'v14-draft');
  // Enforce the same ID order and field allowlist on direct writes. Keep the original refusal code for older clients.
  demand(sameStepIds(cur.steps,r.draft.steps),'steps-changed');
  const pending=linkPending(draftOf(cur),r.draft);
  demand(pending,'unchanged');
  demand(!pending.unsupportedChange,'text-only');
  demand(!pending.stepsChanged,'steps-changed');
  const d=r.draft,versionId='fver-'+randomUUID();
  const number=1+Math.max(0,...s.versions.filter(v=>v.flow_id===h0.id).map(v=>v.number));
  p.rows.versions.push({id:versionId,flow_id:h0.id,number,status:'published',title:d.title,summary:d.summary,anchor:d.anchor,
    source:cur.source,author_label:d.authorLabel,steps:d.steps,ext:{...nextExt(undefined,d),visibility:'unlisted'},
    seq:++p.to,created_at:stamp,published_at:stamp});
  p.rows.heads.push({...h0,current_version_id:versionId,seq:++p.to,updated_at:stamp});
  p.outcome.flowId=h0.id;p.outcome.versionId=versionId;
  return p;
}

/** series: the series gate is open for this request (read-gate seriesWriteOpen); a v1.4 import then keeps series. */
export function planFlow(s:Snapshot,r:FlowWrite,published:FlowPublic|null,now=Date.now(),series=false,cut=LINK_SAME_ADDRESS):Plan{
  demand(s.state==='moved','not-enabled');demand(s.epoch===r.epoch,'epoch-mismatch');
  const stamp=new Date(now).toISOString();
  if('today' in r)demand(r.today<=addDays(stamp.slice(0,10),1),'invalid');
  const p:Plan={from:s.cursor,to:s.cursor,epoch:s.epoch,rows:blankRows(),removedDrafts:[],outcome:{},publication:null};
  if(r.kind==='import.create'){
    demand(published&&published.flowId===r.flowId&&published.versionId===r.versionId,'not-found');
    demand(fits(r.choice,published),'invalid');
    p.publication={id:r.flowId,version:r.versionId};
    createImport(s,p,published,r,stamp,undefined,series,cut);return p;
  }
  if('importId' in r){
    // r5 rule 4 (Codex r4 P0-02): 가져오기 되돌리기 is gone; an older screen's undo is refused before anything is read.
    demand(r.kind!=='import.undo','gone');
    const i=s.imports.find(i=>i.id===r.importId);
    demand(i,'not-found');demand(i.seq===r.base,'stale');
    p.read=r.base;
    if(r.kind==='import.again'){
      const flow=i.flow_ref.flow;
      demand(s.repeatableFlows.includes(flow.flowId),'not-found');
      demand(fits(r.choice,flow),'invalid');
      p.publication={id:flow.flowId,version:null};
      createImport(s,p,flow,r,stamp,undefined,series);
    }
    else editImport(s,p,i,r,stamp);
    return p;
  }
  if(r.kind==='link.create')return planLink(s,p,r,stamp,cut);
  if(r.kind==='link.update')return planLinkUpdate(s,p,r,stamp);
  const h0=s.heads.find(h=>h.id===r.flowId);
  if(r.kind!=='draft.create'||r.flowId){demand(h0,'not-found');demand(h0.seq===r.base,'stale');}
  // Flow 링크로 보내기 1단계 (12/5), for links only: a link turned off never opens again and a live link's 판 is fixed; a new
  // one is a new Flow (link.create), so it gets a new address. A public Flow, taken down or not, takes a new 판 as before.
  const fixedLink=h0&&(r.kind==='draft.create'||r.kind==='flow.publish')&&linkVersion(s.versions.find(v=>v.flow_id===h0.id&&v.id===h0.current_version_id));
  demand(!fixedLink,withdrawnHead(h0)?'withdrawn':'link-fixed');
  const h=h0?{...h0}:{id:'flow-'+randomUUID(),source_folder_id:'',current_version_id:null,archived:false,derived_from:null,
    seq:0,created_at:stamp,updated_at:stamp};
  const versions=s.versions.filter(v=>v.flow_id===h.id);
  const draft=versions.find(v=>v.status==='draft');
  // ext: the plan text and page words (20261124100000): a value sets, null removes, a key left out keeps (Codex 11/24 P1).
  const save=(d:FlowDraft|FlowDraftV14,v:Version)=>{p.rows.versions.push({...v,title:d.title,summary:d.summary,anchor:d.anchor,source:cleanSource(d.source),author_label:d.authorLabel,
    steps:d.steps,ext:nextExt(v.ext,d),seq:++p.to});p.outcome.versionId=v.id;};
  // The request was checked with the dates gate's flag (validFlowRequest); a v1.4 draft only gets here with it open.
  if(r.kind==='draft.create'||r.kind==='draft.save')demand(validDraft(r.draft)||validDraftV14(r.draft)&&v14KeysFit(r.draft),'invalid');
  if(r.kind==='draft.create'){
    demand(h0||s.folders.some(f=>f.id===r.folderId&&!f.deleted_at),'folder-missing');
    demand(!h0||h.source_folder_id===r.folderId,'folder-missing');
    demand(!draft,'draft-exists');h.source_folder_id=r.folderId;
    demand(keepsV14(h0?s.versions.find(v=>v.id===h0.current_version_id):undefined,r.draft),'v14-draft');
    const v:Version={id:'fver-'+randomUUID(),flow_id:h.id,number:1+Math.max(0,...versions.map(v=>v.number)),status:'draft',title:'',summary:'',
      anchor:r.draft.anchor,source:cleanSource(r.draft.source),author_label:'',steps:[],ext:{},seq:0,created_at:stamp,published_at:null};
    save(r.draft,v);
  }else if(r.kind==='flow.withdraw'){
    demand(h.current_version_id&&!h.archived,'not-published');h.archived=true;
  }else{
    demand(draft,'draft-missing');
    if(r.kind==='draft.discard'){p.removedDrafts.push(draft.id);if(!h.current_version_id)h.archived=true;}
    else if(r.kind==='draft.save'){demand(keepsV14(draft,r.draft),'v14-draft');save(r.draft,draft);}
    else{
      // Codex r2: a stored draft is checked like new input before it can go public; cleanSource below then drops any
      // name or address its kind does not show.
      demand(isSourceKind(draft.source?.kind),'source-required');
      demand(r.kind==='flow.publish'&&r.confirmed&&draft.title.trim()&&draft.steps.length&&draft.steps.every(s=>s.title.trim())&&
        (draft.source.kind==='mine'||draft.source.label.trim()&&draft.source.url.trim()),'source-required');
      // F3 (F1 hand-off): a repeat with no day of its own ('날짜 없이 순서만') is no longer refused ('invalid-step'). The
      // import starts it on the import day (rule e2, flow/place-v14 placesAsProjection), the preview shows the same, and
      // the database projection (tu_flow_project_v1) keeps when.unit 'none' as it is.
      // A draft saved before cleanSource existed may still carry a hidden name or address: published as the confirm shows it.
      p.rows.versions.push({...draft,source:cleanSource(draft.source),status:'published',published_at:stamp,seq:++p.to});
      h.current_version_id=draft.id;h.archived=false;p.outcome.versionId=draft.id;
    }
  }
  p.rows.heads.push({...h,seq:++p.to,updated_at:stamp});p.outcome.flowId=h.id;return p;
}
