import {addDays} from '../compute/dates';
import {randomUUID} from 'node:crypto';
import type {FlowWrite} from '../flow/api';
import {isV14Draft,type FlowDraft,type FlowDraftV14,type FlowPublic,type TakeChoiceV14} from '../flow/types';
import {blankRows,demand,draftOf,nextExt,type Plan,type Snapshot,type Version} from './flow-state';
import {createImport,editImport} from './flow-import';
import {cleanSource,isSourceKind} from '../flow/source';
import {choiceFitsDraft,validDraft,validDraftV14} from './flow-wire';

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

export function planFlow(s:Snapshot,r:FlowWrite,published:FlowPublic|null,now=Date.now()):Plan{
  demand(s.state==='moved','not-enabled');demand(s.epoch===r.epoch,'epoch-mismatch');
  const stamp=new Date(now).toISOString();
  if('today' in r)demand(r.today<=addDays(stamp.slice(0,10),1),'invalid');
  const p:Plan={from:s.cursor,to:s.cursor,epoch:s.epoch,rows:blankRows(),removedDrafts:[],outcome:{},publication:null};
  if(r.kind==='import.create'){
    demand(published&&published.flowId===r.flowId&&published.versionId===r.versionId,'not-found');
    demand(fits(r.choice,published),'invalid');
    p.publication={id:r.flowId,version:r.versionId};
    createImport(s,p,published,r,stamp);return p;
  }
  if('importId' in r){
    const i=s.imports.find(i=>i.id===r.importId);
    demand(i,'not-found');demand(i.seq===r.base,'stale');
    if(r.kind==='import.again'){
      const flow=i.flow_ref.flow;
      demand(s.repeatableFlows.includes(flow.flowId),'not-found');
      demand(fits(r.choice,flow),'invalid');
      p.publication={id:flow.flowId,version:null};
      createImport(s,p,flow,r,stamp);
    }
    else editImport(s,p,i,r,stamp);
    return p;
  }
  const h0=s.heads.find(h=>h.id===r.flowId);
  if(r.kind!=='draft.create'||r.flowId){demand(h0,'not-found');demand(h0.seq===r.base,'stale');}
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
