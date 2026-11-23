import {eraseArchivedSources} from './account-source';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { newBatchId,newCmdId,newDeviceId,newMemoId,newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { MigrationAccount, MigrationPlan } from '../migration/types';
import { digest,freezeDocuments,type DeviceLine,type MigrationArchive,type MigrationInfo,type MigrationRequest,type VerifiedCommit } from '../migration/session';
import { migrationRows } from '../migration/materialize';
import { localTuBackend,TuMemoryBackend } from './memory-backend';
import type { MigrationRepository } from './migration-service';
import { publishedFlowRefs,type MigrationPublicSource,type PublishedFlowRef } from './migration-public-refs';

type Frame={id:string;sourceToken:string;requestHash:string;source:{account:MigrationAccount;publishedFlows:PublishedFlowRef[]};plan:MigrationPlan;
  input:Pick<VerifiedCommit,'answers'|'checks'|'expectedRevision'|'previewDigest'>;committedAt:string;returnedAt?:string;returnFence?:unknown;
  firstImportSeq:number;
  reviewVersions:Map<string,{seq:number;created_at:string;resolved_at:string|null}>;
  archive:MigrationArchive;seqAtCommit:number;until:number;changedReviews:Set<string>;discarded?:unknown};
const ok=<T>(value:T)=>({ok:true as const,value});
const fail=(reason:string)=>({ok:false as const,reason});
function appendDevice(frame:Frame,lines:DeviceLine[]){
  for(const line of lines){
    const id='device-'+digest([frame.id,line.doc_id,line.line_index,line.raw]);
    if(frame.archive.reviews.some(r=>r.id===id))continue;
    frame.archive.reviews.push({...line,id,line_id:id,reason:'device-leftover',state:'open',source:'device',resolution:null});
  }
}
export class MemoryMigration {
  private history=new Map<string,Frame[]>();
  constructor(readonly backend:TuMemoryBackend,readonly source:Map<string,{account:MigrationAccount;revision:number}>,private now=Date.now,
    private social:MigrationPublicSource={identities:new Map(),repository:{flows:[],versions:[]}}){
    // These owners have an old-screen account, so a new-account start leaves them to the move (as flowme_tu_start_v1 does).
    for(const owner of source.keys())backend.noteLegacy(owner);
  }
  accountLegacy(owner:string){
    const raw=this.source.get(owner),refs=publishedFlowRefs(this.social,owner),alias=this.social.identities.get(owner),repo=this.social.repository;
    const heads=(repo?.flows??[]).filter(f=>f.ownerId===alias),ids=new Set(heads.map(f=>f.id));
    const versions=(repo?.versions??[]).filter(v=>ids.has(v.flowId)),references=new Set([...ids,...versions.map(v=>v.id)]);
    const remaining=repo?{...repo,flows:repo.flows.filter(f=>!ids.has(f.id)),versions:repo.versions.filter(v=>!ids.has(v.flowId))}:null;
    const shared=JSON.stringify(remaining),referencesAny=(text:string)=>[...references].some(id=>text.includes(id));
    const otherRaw=[...this.source].some(([other,v])=>other!==owner&&referencesAny(JSON.stringify(v.account)));
    const otherFrame=[...this.history].some(([other,frames])=>other!==owner&&referencesAny(JSON.stringify(frames)));
    const held=refs===null||!repo||versions.some(v=>!('createdBy' in v)||v.createdBy!==alias)||shared.includes(owner)||!!alias&&shared.includes(alias)
      ||referencesAny(shared)||otherRaw||otherFrame;
    return {revision:raw?.revision??-1,documents:raw?.account.space.text.documents.length??0,held,remaining,count:heads.length,
      sourceFence:digest([alias??null,heads,versions])};
  }
  eraseFixtureAccount(owner:string,stamp:string){
    const legacy=this.accountLegacy(owner);
    if(legacy.held)throw Error('data-hold');
    const ids=new Set(this.backend.flowSnapshot(owner).heads.map(h=>h.id));
    const changes:{peer:string;f:Frame;value:unknown}[]=[];
    for(const [peer,history] of this.history)if(peer!==owner)for(const f of history){
      const redacted=eraseArchivedSources(f.discarded,ids);
      if(f.discarded!==redacted)changes.push({peer,f,value:redacted});
    }
    if(changes.some(c=>this.backend.migrationHead(c.peer).epoch<1))throw Error('data-hold');
    this.backend.eraseFixtureAccount(owner,stamp);
    for(const {f,value} of changes)f.discarded=value;
    for(const peer of new Set(changes.map(c=>c.peer)))this.backend.advanceMigration(peer);
    this.history.delete(owner);this.source.delete(owner);
    this.social={...this.social,repository:legacy.remaining,identities:new Map([...this.social.identities].filter(([id])=>id!==owner))};
  }
  inspectFrozenSource(owner:string,id:string){
    const frame=this.history.get(owner)?.find(item=>item.id===id);
    return frame?structuredClone(frame.source):null;
  }
  inspectBackup(owner:string){
    const frames=this.history.get(owner)??[],current=frames.at(-1);
    const migrationRows=frames.map(f=>({id:f.id,status:f===current?(f.returnedAt?'returned':'committed'):'replaced',rules_version:1,
      source_revision:f.input.expectedRevision,source_token:f.sourceToken,request_hash:f.requestHash,preview_digest:f.input.previewDigest,
      snapshot:f.source,answers:f.input.answers,counts:f.plan.counts,checks:f.input.checks,retained_repeat_days:f.plan.retainedRepeatDays,
      seq_at_commit:f.seqAtCommit,discarded:f.discarded??null,committed_at:f.committedAt,returned_at:f.returnedAt??null,return_fence:f.returnFence??null}));
    return {current:current?{migration_id:current.id,moved_at:current.committedAt,return_until:new Date(current.until).toISOString()}:null,
      migrations:migrationRows,ledger:frames.flatMap(f=>f.plan.ledger.map(l=>({...l,migration_id:f.id,dest_field:l.dest_field??null,note:l.note??null}))),
      reviews:frames.flatMap(f=>f.archive.reviews.map(r=>({...r,migration_id:f.id,...f.reviewVersions.get(r.id)}))),
      imports:current?current.plan.imports.map((i,n)=>({...i,paused_at:null,push_choice:null,seq:current.firstImportSeq+n,
        created_at:current.committedAt,updated_at:current.committedAt})):[]};
  }
  repo(owner:string,legacyClosed=false):MigrationRepository {
    const backend=this.backend,source=()=>this.source.get(owner);
    const liveImports=()=>[...backend.flowSnapshot(owner).imports,...backend.erasedImportRows(owner)];
    const current=()=>this.history.get(owner)?.at(-1);
    const info=():MigrationInfo=>{
      const f=current(),live=backend.migrationHead(owner);
      return {id:f?.id??null,state:live.state,epoch:live.epoch,cursor:live.seq,counts:f?.plan.counts??null,
        movedCount:f?f.plan.counts.tasks+f.plan.counts.folders+f.plan.counts.dayMemos:0,
        openReviews:f?.archive.reviews.filter(r=>r.state==='open').length??0,returnUntil:f?new Date(f.until).toISOString():null,legacyClosed,
        canReturn:!legacyClosed&&!!f&&live.state==='moved'&&this.now()<f.until};
    };
    const changes=(f:Frame)=>{
      const live=backend.inspectMigration(owner);
      const changed=Object.fromEntries(Object.entries(live.rows).map(([name,rows])=>[name,rows.filter((r:{seq:number})=>r.seq>f.seqAtCommit)]));
      const imports=liveImports().filter(row=>typeof row.seq==='number'&&row.seq>f.seqAtCommit);
      const lines=live.rows.tasks.filter(r=>r.seq>f.seqAtCommit).map(r=>[r.deleted_at?'[지움]':r.status==='done'?'[끝냄]':'[할 일]',r.title,r.do_date??'',r.memo??''].filter(Boolean).join(' '));
      const text=['새 화면에서 바꾼 내용',...lines,'','전체 기록',JSON.stringify({format:'flowme-tu-return/1',migrationId:f.id,changes:{...changed,imports},
        reviews:f.archive.reviews.filter(row=>f.changedReviews.has(row.id)),operations:live.operations.filter(r=>r.seq>f.seqAtCommit)},null,2)].join('\n');
      return {id:f.id,cursor:live.seq,text,digest:digest(text)};
    };
    function resolve(f:Frame,req:Extract<MigrationRequest,{kind:'review'}>,now:number){
      const row=f.archive.reviews.find(r=>r.id===req.reviewId);
      if(!row)return fail('review-missing');
      if(row.source==='device'&&req.decision.kind==='memo')return fail('invalid');
      if(row.state!=='open'){
        if(digest(row.resolution)===digest(req.decision))return ok(info());
        if(row.state!=='kept')return fail('review-changed');
      }
      const d=req.decision;
      if(d.kind!=='keep'){
        const live=backend.inspectMigration(owner);
        const dest=row.source==='migration'?f.plan.ledger.find(l=>l.doc_id===row.doc_id&&l.line_index===row.line_index
          &&l.line_id===row.line_id&&l.raw===row.raw&&['task','subtask','task-memo','field'].includes(l.dest))?.dest_id:undefined;
        if(d.kind==='folder'&&!live.rows.folders.some(folder=>folder.id===d.folderId&&!folder.deleted_at))return fail('review-changed');
        const neighbours=live.rows.tasks.filter(t=>!t.deleted_at&&t.origin&&typeof t.origin==='object'&&!Array.isArray(t.origin)&&
          t.origin.legacy&&typeof t.origin.legacy==='object'&&!Array.isArray(t.origin.legacy)&&t.origin.legacy.doc_id===row.doc_id);
        const pos=(t:typeof neighbours[number])=>Number((t.origin as {legacy:{line_index:number}}).legacy.line_index);
        const previous=neighbours.filter(t=>pos(t)<=row.line_index).sort((a,b)=>pos(b)-pos(a))[0];
        const next=neighbours.filter(t=>pos(t)>row.line_index).sort((a,b)=>pos(a)-pos(b))[0];
        const exact=live.rows.tasks.find(t=>!t.deleted_at&&t.id===dest);
        const task=d.kind==='memo'?(previous??next):exact;
        const head={id:task?.id??newMemoId(),at:now,opId:newOpId()};let op:TuOp;
        if(d.kind==='memo'&&task)op={...head,kind:'task.set',base:task.seq,group:'memo',value:{memo:[task.memo,row.raw].filter(v=>v!==null).join('\n')}};
        else if(d.kind==='folder'&&task)op={...head,kind:'task.set',base:task.seq,group:'folder',value:{folder_id:d.folderId}};
        else if(d.kind==='day'&&task)op={...head,kind:'task.move',base:task.seq,to:{do_unit:'day',do_date:d.day,do_time:task.do_time},today:new Date(now+9*3600000).toISOString().slice(0,10),sort_key:task.sort_key};
        else op={...head,kind:'memo.put',row:{body:row.raw,day:d.kind==='day'?d.day:null,folder_id:d.kind==='folder'?d.folderId:null}};
        const result=backend.handle(owner,{kind:'apply',batch:{schema:'flowme-tu-batch/1',epoch:live.epoch,cursor:live.seq,
          batchId:newBatchId(),deviceId:newDeviceId(),commands:[{cmdId:newCmdId(),ops:[op]}]}});
        if(!result.ok || !('results' in (result.value??{})) || !(result.value as {results:{result:string}[]}).results.every(v=>v.result==='applied'||v.result==='noop'))return fail('review-changed');
      }
      row.state=d.kind==='keep'?'kept':'resolved';row.resolution=structuredClone(d);f.changedReviews.add(row.id);
      f.reviewVersions.set(row.id,{created_at:f.reviewVersions.get(row.id)!.created_at,seq:backend.advanceMigration(owner),resolved_at:new Date(now).toISOString()});
      return ok(info());
    }
    return {
      read:async kind=>{
        if(backend.accountErased(owner))return fail('unauthenticated');
        const s=source(),f=current();if(kind==='info')return ok(info());
        if(kind==='source')return s?ok({account:structuredClone(s.account),revision:s.revision,sourceToken:digest(s.account)}):fail('no-source');
        if(!f)return fail('no-archive');
        return kind==='archive'?ok({...structuredClone(f.archive),folders:backend.inspectMigration(owner).rows.folders.filter(r=>!r.deleted_at).map(({id,title})=>({id,title}))}):ok(changes(f));
      },
      commit:async(input:VerifiedCommit)=>{
        if(backend.accountErased(owner))return fail('unauthenticated');
        const s=source(),prior=current(),live=backend.inspectMigration(owner);
        if(!s||s.revision!==input.expectedRevision||digest(s.account)!==input.sourceToken)return fail('source-changed');
        const requestHash=digest(input);
        if(prior?.id===input.id)return prior.requestHash===requestHash&&live.state==='moved'?ok(info()):fail('request-mismatch');
        if(live.state==='moved'||this.history.get(owner)?.some(f=>f.id===input.id))return fail('already-moved');
        if(Object.values(input.checks).some(t=>!t))return fail('migration-check');
        const publishedFlows=publishedFlowRefs(this.social,owner);
        if(!publishedFlows)return fail('migration-check');
        const now=this.now(),projection=migrationRows(input.plan,live.seq,new Date(now).toISOString()),rows=projection.rows;
        let seq=projection.seq+input.plan.imports.length;
        const p=input.plan;
        if(rows.tasks.length!==p.counts.tasks||rows.folders.length!==p.counts.folders||p.ledger.length!==p.counts.lines||
          rows.dayRecords.length!==p.counts.dayRecords||rows.dayMemos?.length!==p.counts.dayMemos||p.reviews.length!==p.counts.review)return fail('migration-check');
        const f:Frame={id:input.id,sourceToken:input.sourceToken,source:{account:structuredClone(s.account),publishedFlows},requestHash,plan:structuredClone(p),changedReviews:new Set(),seqAtCommit:seq,until:now+14*86400000,
          input:structuredClone({answers:input.answers,checks:input.checks,expectedRevision:input.expectedRevision,previewDigest:input.previewDigest}),
          committedAt:new Date(now).toISOString(),firstImportSeq:projection.seq+1,reviewVersions:new Map(),
          archive:{id:input.id,documents:freezeDocuments(s.account),folders:[],ledger:structuredClone(p.ledger),
            reviews:p.reviews.map(r=>({...r,state:'open',source:'migration',resolution:null}))}};
        appendDevice(f,input.deviceLines);
        for(const review of f.archive.reviews)f.reviewVersions.set(review.id,{seq:++seq,created_at:f.committedAt,resolved_at:null});
        f.seqAtCommit=seq=Math.max(seq,live.seq+1);
        if(digest(publishedFlowRefs(this.social,owner))!==digest(publishedFlows))return fail('source-changed');
        const list=this.history.get(owner)??[];
        if(prior){
          const old=backend.inspectBackup(owner),frames=this.inspectBackup(owner);
          prior.discarded=structuredClone({account:{...old.account,...frames.current},rows:{...old.rows,conflicts:old.conflicts,operations:old.operations,
            imports:[...frames.imports,...liveImports()],reviews:frames.reviews.filter(r=>r.migration_id===prior.id)}});
        }
        backend.installMigration(owner,rows,seq,live.epoch+1);list.push(f);this.history.set(owner,list);
        return ok(info());
      },
      action:async req=>{
        if(backend.accountErased(owner))return fail('unauthenticated');
        const f=current(),live=info();
        if(req.kind==='return'&&legacyClosed)return fail('return-closed');
        if(!f||f.id!==req.id||live.state!=='moved')return fail('not-moved');
        if(req.kind==='return'){
          if(!live.canReturn)return fail('return-expired');
          const output=changes(f);if(output.cursor!==req.expectedCursor||output.digest!==req.exportDigest)return fail('export-changed');
          f.returnedAt=new Date(this.now()).toISOString();f.returnFence={cursor:output.cursor,digest:output.digest};
          backend.returnMigration(owner);return ok(info());
        }
        if(req.kind==='device'){
          const before=f.archive.reviews.length;appendDevice(f,req.lines);
          for(const item of f.archive.reviews.slice(before))f.changedReviews.add(item.id);
          if(f.archive.reviews.length!==before){
            const created_at=new Date(this.now()).toISOString();
            for(const row of f.archive.reviews.slice(before))f.reviewVersions.set(row.id,{seq:backend.advanceMigration(owner),created_at,resolved_at:null});
          }
          return ok(info());
        }
        return resolve(f,req,this.now());
      }
    };
  }
}
// Isolated, explicitly enabled local synthetic owners only. Nothing is provisioned in a live database.
function fixtures():MemoryMigration{
  const a=createProgramPrivateSpace();
  const folder='folder-example';a.text.folders.push({id:folder,title:'합성 폴더',parentId:null});
  const documents=['옮겨 볼 합성 글','비교할 합성 글'];
  documents.forEach((title,n)=>{
    const id='s4-migration-'+n;
    const lines=['합성 참고 문장','[2099-01-05]','- /합성 폴더','- [ ] 합성 할 일','  - 메모: 남길 글'].map((text,i)=>({id:id+'-'+i,text}));
    a.text.documents.push({id,title,folder:'미분류',folderId:'folder-unfiled',lines});
    a.text.itemScopes[id+'-3']=a.text.taskScopes[id+'-3']='folder-unfiled';
  });
  return new MemoryMigration(localTuBackend,new Map([['00000000-0000-4000-8000-000000000004',{revision:3,account:{space:a}}]]));
}
const cache=globalThis as typeof globalThis & {flowmeTuLocalMigrations?:MemoryMigration};
export function localMigrationMemory(){return cache.flowmeTuLocalMigrations??=fixtures();}
export function localMigrationRepository(owner:string,legacyClosed=false){return localMigrationMemory().repo(owner,legacyClosed);}
