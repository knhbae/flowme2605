import { isAccountForOwner } from '../../integrated-poc/alpha-auth/account-access';
import { canonicalJson,parseAlphaJson } from '../../integrated-poc/alpha-persistence/json';
import { alphaRecoveryKey,validateAlphaRecovery } from '../../integrated-poc/alpha-persistence/local-recovery';
import { decodeRecoveryStorage } from '../../integrated-poc/alpha-persistence/recovery-codec';
import { ALPHA_SYNC_PREFIX } from '../../integrated-poc/alpha-sync/recovery';
import { ALPHA_UI_RECOVERY_PREFIX,alphaUiRecoveryKey,validateAlphaUiRecovery,type AlphaUiDraft } from '../../integrated-poc/alpha-ui-recovery';
import { ALPHA_UI_RECOVERY_KEEP_PREFIX,validateAlphaUiRecoveryKeep,type AlphaUiRecoveryKeepRecord } from '../../integrated-poc/alpha-ui-recovery-keep';
import { programIdentifier } from '../../integrated-poc/program-data';
import { recoveryDraftIdentity } from '../../integrated-poc/saved-input-notice';
import { sha256Sync } from '../../integrated-poc/sha256-sync';
import type { DeviceLine } from './session';

type Document={id:string;title:string;lines:readonly {id:string;text:string}[]};
type ReadStorage=Pick<Storage,'getItem'|'length'|'key'>;
export type DeviceLeavings={ok:true;lines:DeviceLine[]}|{ok:false;lines:DeviceLine[];reason:'invalid'|'unavailable'};
const tabSlot='flow:poc:personal-workspace:v1:alpha-m3:tab';
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;

function counts(lines:readonly {text:string}[]){
  const result=new Map<string,number>();
  for(const {text} of lines)result.set(text,(result.get(text)??0)+1);
  return result;
}

// V3 supersession and explicit release cover only preceding generations of the same page instance.
function remainingDrafts(group:AlphaUiRecoveryKeepRecord[]){
  const through=new Map<string,number>(),released=new Map<string,number>();
  for(const record of group){
    for(const item of record.supersedes)through.set(item.documentId,Math.max(through.get(item.documentId)??0,item.throughSeq));
    for(const item of record.released){
      const key=recoveryDraftIdentity(item);
      released.set(key,Math.max(released.get(key)??0,record.seq-1));
    }
  }
  return group.flatMap(record=>record.drafts.filter(item=>record.seq>
    (item.documentId?through.get(item.documentId)??0:released.get(recoveryDraftIdentity(item))??0)));
}

export type DeviceDocument={id:string;title:string;raw:string};
export function readDeviceLeavings(owner:string,documents:readonly Document[],stores:{local:ReadStorage|null;session:ReadStorage|null},
  capture?:(draft:DeviceDocument)=>void):DeviceLeavings{
  if(!programIdentifier(owner)||/[\uD800-\uDFFF]/u.test(owner))return {ok:false,reason:'invalid',lines:[]};
  let reason: 'unavailable'|'invalid'|undefined;
  const invalid=()=>{reason??='invalid';};
  const get=(storage:ReadStorage,key:string)=>{
    try{return storage.getItem(key);}catch{reason='unavailable';return null;}
  };
  const frozen=new Map(documents.map(doc=>[doc.id,counts(doc.lines)]));
  const result=new Map<string,DeviceLine>();
  function consider(id:string,lines:readonly string[],previous?:Map<string,number>){
    if(/[\u0000-\u001f\uD800-\uDFFF]/u.test(id)){invalid();return;}
    const seen=new Map<string,number>(),baseline=frozen.get(id);
    for(const [index,raw] of lines.entries()){
      const nth=(seen.get(raw)??0)+1;seen.set(raw,nth);
      const present=Math.max(baseline?.get(raw)??0,previous?.get(raw)??0);
      if(nth<=present)continue;
      if(/[\u0000\uD800-\uDFFF]/u.test(raw)){invalid();continue;}
      const key=JSON.stringify([id,raw,nth-present]);
      const existing=result.get(key);
      if(!existing || index<existing.line_index)result.set(key,{doc_id:id,line_index:index,raw});
    }
  }
  function ui(draft:AlphaUiDraft){
    // A new document can have no ID. A matching title alone does not establish its identity.
    const id=draft.documentId??'device-draft-'+sha256Sync(recoveryDraftIdentity(draft));
    capture?.({id,title:draft.title,raw:draft.raw});
    if(draft.raw!=='')consider(id,draft.raw.split(/\r\n|\n|\r/));
  }
  const local=stores.local,session=stores.session;
  if(!local)reason='unavailable';
  else{
    const prefix=ALPHA_UI_RECOVERY_KEEP_PREFIX+encodeURIComponent(owner)+':';
    const groups=new Map<string,AlphaUiRecoveryKeepRecord[]>();
    try{
      const length=local.length;
      for(let i=0;i<length;i++){
        const key=local.key(i);
        if(key===null){reason='unavailable';continue;}
        if(!key.startsWith(prefix))continue;
        const raw=get(local,key);if(raw===null){reason='unavailable';continue;}
        try{
          const record=parseAlphaJson(raw);
          if(!validateAlphaUiRecoveryKeep(record,owner)||canonicalJson(record)!==raw ||
            key!==prefix+encodeURIComponent(record.pageId)+':'+record.instance+'.'+record.seq){invalid();continue;}
          const group=JSON.stringify([record.pageId,record.instance]),rows=groups.get(group)??[];
          rows.push(record);groups.set(group,rows);
        }catch{invalid();}
      }
    }catch{reason='unavailable';}
    for(const group of groups.values())for(const draft of remainingDrafts(group))ui(draft);
  }
  if(!session)reason='unavailable';
  else {
    const slot=get(session,tabSlot);
    if(slot!==null && !/^[A-Za-z0-9_-]{8,160}$/.test(slot))invalid();
    else if(slot===null)try{
      // A missing slot in a fresh tab is normal. Orphan keys cannot safely be attributed to that tab.
      const uiPrefix=ALPHA_UI_RECOVERY_PREFIX+encodeURIComponent(owner)+':';
      const m3Owner=':'+encodeURIComponent(alphaRecoveryKey(owner));
      for(let i=0;i<session.length;i++){
        const key=session.key(i);
        if(key===null){reason='unavailable';continue;}
        if(key.startsWith(uiPrefix)||key.startsWith(ALPHA_SYNC_PREFIX)&&key.endsWith(m3Owner))invalid();
      }
    }catch{reason='unavailable';}
    else if(slot){
      const raw=get(session,alphaUiRecoveryKey(owner,slot));
      if(raw!==null)try{
        const record=parseAlphaJson(raw);
        if(!validateAlphaUiRecovery(record,owner,slot)||canonicalJson(record)!==raw)invalid();
        else record.drafts.forEach(ui);
      }catch{invalid();}
      const pending=get(session,ALPHA_SYNC_PREFIX+slot+':'+encodeURIComponent(alphaRecoveryKey(owner)));
      if(pending!==null)try{
        const record=decodeRecoveryStorage(pending);
        if(!validateAlphaRecovery(record,owner,isAccountForOwner))invalid();
        else for(const command of [record.pending,record.draft]){
          if(command?.kind!=='change-private' || !command.changes.some(c=>c.field==='text' && c.present))continue;
          const confirmed=record.confirmed;
          if(!confirmed){invalid();continue;}
          // The wire command validates field names, while the account validator validates its actual text payload.
          const space:Record<string,unknown>={...confirmed.space};
          for(const change of command.changes){if(change.present)space[change.field]=change.value;else delete space[change.field];}
          const next={...confirmed,space};if(!isAccountForOwner(next,owner,record.references)){invalid();continue;}
          const prior=new Map([...confirmed.space.text.documents,...confirmed.space.text.flows].map(doc=>[doc.id,doc]));
          for(const doc of [...next.space.text.documents,...next.space.text.flows]){
            const old=prior.get(doc.id);
            if(capture&&(!old||old.title!==doc.title||old.lines.length!==doc.lines.length||
              doc.lines.some((line,i)=>old.lines[i].text!==line.text||old.lines[i].id!==line.id)))
              capture({id:doc.id,title:doc.title,raw:doc.lines.map(line=>line.text).join('\n')});
            consider(doc.id,doc.lines.map(l=>l.text),old&&counts(old.lines));
          }
        }
      }catch{invalid();}
    }
  }
  const lines=[...result.values()].sort((a,b)=>compare(a.doc_id,b.doc_id)||a.line_index-b.line_index||compare(a.raw,b.raw));
  return reason?{ok:false,reason,lines}:{ok:true,lines};
}
