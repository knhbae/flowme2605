import {addDays} from '../compute/dates';
import {randomUUID} from 'node:crypto';
import type {FlowWrite} from '../flow/api';
import type {FlowDraft,FlowDraftV14,FlowPublic,TakeChoiceV14} from '../flow/types';
import {blankRows,demand,nextExt,type Plan,type Snapshot,type Version} from './flow-state';
import {createImport,editImport} from './flow-import';
import {cleanSource,isSourceKind} from '../flow/source';
import {choiceFitsDraft,validDraft} from './flow-wire';

/**
 * 묶음 v1.4 D4' (only reachable with the dates gate open: flow-wire validFlowRequest `v14`):
 * - a take choice with `anchors`/`sections` must fit the version it takes (choiceFitsDraft). A published Flow is still read
 *   without milestones (lenientPublic), so for now only a choice naming none fits, and the import is the one it was;
 * - a draft with the D4' keys is refused ('flow-v14-pending') until the Flow editor, publish (lenientPublic) and import
 *   (flow-import) place 'fixed' steps and milestones (dev-v14-parse note): the editor would open a step it cannot draw.
 */
const choiceV14=(c:object)=>'anchors' in c||'sections' in c;
const fits=(c:TakeChoiceV14,flow:FlowPublic)=>!choiceV14(c)||choiceFitsDraft(c,flow as FlowDraftV14);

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
  const save=(d:FlowDraft,v:Version)=>{p.rows.versions.push({...v,title:d.title,summary:d.summary,anchor:d.anchor,source:cleanSource(d.source),author_label:d.authorLabel,
    steps:d.steps,ext:nextExt(v.ext,d),seq:++p.to});p.outcome.versionId=v.id;};
  if(r.kind==='draft.create'||r.kind==='draft.save')demand(validDraft(r.draft),'flow-v14-pending');
  if(r.kind==='draft.create'){
    demand(h0||s.folders.some(f=>f.id===r.folderId&&!f.deleted_at),'folder-missing');
    demand(!h0||h.source_folder_id===r.folderId,'folder-missing');
    demand(!draft,'draft-exists');h.source_folder_id=r.folderId;
    const v:Version={id:'fver-'+randomUUID(),flow_id:h.id,number:1+Math.max(0,...versions.map(v=>v.number)),status:'draft',title:'',summary:'',
      anchor:r.draft.anchor,source:cleanSource(r.draft.source),author_label:'',steps:[],ext:{},seq:0,created_at:stamp,published_at:null};
    save(r.draft,v);
  }else if(r.kind==='flow.withdraw'){
    demand(h.current_version_id&&!h.archived,'not-published');h.archived=true;
  }else{
    demand(draft,'draft-missing');
    if(r.kind==='draft.discard'){p.removedDrafts.push(draft.id);if(!h.current_version_id)h.archived=true;}
    else if(r.kind==='draft.save')save(r.draft,draft);
    else{
      // Codex r2: a stored draft is checked like new input before it can go public; cleanSource below then drops any
      // name or address its kind does not show.
      demand(isSourceKind(draft.source?.kind),'source-required');
      demand(r.kind==='flow.publish'&&r.confirmed&&draft.title.trim()&&draft.steps.length&&draft.steps.every(s=>s.title.trim())&&
        (draft.source.kind==='mine'||draft.source.label.trim()&&draft.source.url.trim()),'source-required');
      demand(draft.steps.every(step=>!step.repeat||step.when.unit!=='none'),'invalid-step');
      // A draft saved before cleanSource existed may still carry a hidden name or address: published as the confirm shows it.
      p.rows.versions.push({...draft,source:cleanSource(draft.source),status:'published',published_at:stamp,seq:++p.to});
      h.current_version_id=draft.id;h.archived=false;p.outcome.versionId=draft.id;
    }
  }
  p.rows.heads.push({...h,seq:++p.to,updated_at:stamp});p.outcome.flowId=h.id;return p;
}
