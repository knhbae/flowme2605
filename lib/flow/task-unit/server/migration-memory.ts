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
    private social:MigrationPublicSource={identities:new Map(),repository:{flows:[],versions:[]}}){}
  inspectFrozenSource(owner:string,id:string){
    const frame=this.history.get(owner)?.find(item=>item.id===id);
    return frame?structuredClone(frame.source):null;
  }
  repo(owner:string):MigrationRepository {
    const backend=this.backend,source=()=>this.source.get(owner);
    const current=()=>this.history.get(owner)?.at(-1);
    const info=():MigrationInfo=>{
      const f=current(),live=backend.migrationHead(owner);
      return {id:f?.id??null,state:live.state,epoch:live.epoch,cursor:live.seq,counts:f?.plan.counts??null,
        movedCount:f?f.plan.counts.tasks+f.plan.counts.folders+f.plan.counts.dayMemos:0,
        openReviews:f?.archive.reviews.filter(r=>r.state==='open').length??0,returnUntil:f?new Date(f.until).toISOString():null,canReturn:!!f&&live.state==='moved'&&this.now()<f.until};
    };
    const changes=(f:Frame)=>{
      const live=backend.inspectMigration(owner);
      const changed=Object.fromEntries(Object.entries(live.rows).map(([name,rows])=>[name,rows.filter((r:{seq:number})=>r.seq>f.seqAtCommit)]));
      const lines=live.rows.tasks.filter(r=>r.seq>f.seqAtCommit).map(r=>[r.deleted_at?'[지움]':r.status==='done'?'[끝냄]':'[할 일]',r.title,r.do_date??'',r.memo??''].filter(Boolean).join(' '));
      const text=['새 화면에서 바꾼 내용',...lines,'','전체 기록',JSON.stringify({format:'flowme-tu-return/1',migrationId:f.id,changes:changed,
        reviews:f.archive.reviews.filter(row=>f.changedReviews.has(row.id)),operations:live.operations.filter(r=>r.seq>f.seqAtCommit)},null,2)].join('\n');
      return {id:f.id,cursor:live.seq,text,digest:digest(text)};
    };
    function resolve(f:Frame,req:Extract<MigrationRequest,{kind:'review'}>,now:number){
      const row=f.archive.reviews.find(r=>r.id===req.reviewId);
      if(!row)return fail('review-missing');
      if(row.state!=='open')return digest(row.resolution)===digest(req.decision)?ok(info()):fail('review-changed');
      const d=req.decision;
      if(d.kind!=='keep'){
        const live=backend.inspectMigration(owner);
        const dest=f.plan.ledger.find(l=>l.doc_id===row.doc_id&&l.line_index===row.line_index)?.dest_id;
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
      row.state=d.kind==='keep'?'kept':'resolved';row.resolution=structuredClone(d);f.changedReviews.add(row.id);backend.advanceMigration(owner);return ok(info());
    }
    return {
      read:async kind=>{
        const s=source(),f=current();if(kind==='info')return ok(info());
        if(kind==='source')return s?ok({account:structuredClone(s.account),revision:s.revision,sourceToken:digest(s.account)}):fail('no-source');
        if(!f)return fail('no-archive');
        return kind==='archive'?ok({...structuredClone(f.archive),folders:backend.inspectMigration(owner).rows.folders.filter(r=>!r.deleted_at).map(({id,title})=>({id,title}))}):ok(changes(f));
      },
      commit:async(input:VerifiedCommit)=>{
        const s=source(),prior=current(),live=backend.inspectMigration(owner);
        if(!s||s.revision!==input.expectedRevision||digest(s.account)!==input.sourceToken)return fail('source-changed');
        const requestHash=digest(input);
        if(prior?.id===input.id)return prior.requestHash===requestHash&&live.state==='moved'?ok(info()):fail('request-mismatch');
        if(live.state==='moved'||this.history.get(owner)?.some(f=>f.id===input.id))return fail('already-moved');
        if(Object.values(input.checks).some(t=>!t))return fail('migration-check');
        const publishedFlows=publishedFlowRefs(this.social,owner);
        if(!publishedFlows)return fail('migration-check');
        const now=this.now();const {rows,seq}=migrationRows(input.plan,live.seq,new Date(now).toISOString());
        const p=input.plan;
        if(rows.tasks.length!==p.counts.tasks||rows.folders.length!==p.counts.folders||p.ledger.length!==p.counts.lines||
          rows.dayRecords.length!==p.counts.dayRecords||rows.dayMemos?.length!==p.counts.dayMemos||p.reviews.length!==p.counts.review)return fail('migration-check');
        const f:Frame={id:input.id,sourceToken:input.sourceToken,source:{account:structuredClone(s.account),publishedFlows},requestHash,plan:structuredClone(p),changedReviews:new Set(),seqAtCommit:seq,until:now+14*86400000,
          archive:{id:input.id,documents:freezeDocuments(s.account),folders:[],ledger:structuredClone(p.ledger),
            reviews:p.reviews.map(r=>({...r,state:'open',source:'migration',resolution:null}))}};
        appendDevice(f,input.deviceLines);
        if(digest(publishedFlowRefs(this.social,owner))!==digest(publishedFlows))return fail('source-changed');
        const list=this.history.get(owner)??[];
        if(prior)prior.discarded=structuredClone(live.rows);
        backend.installMigration(owner,rows,seq,live.epoch+1);list.push(f);this.history.set(owner,list);
        return ok(info());
      },
      action:async req=>{
        const f=current(),live=info();
        if(!f||f.id!==req.id||live.state!=='moved')return fail('not-moved');
        if(req.kind==='return'){
          if(!live.canReturn)return fail('return-expired');
          const output=changes(f);if(output.cursor!==req.expectedCursor||output.digest!==req.exportDigest)return fail('export-changed');
          backend.returnMigration(owner);return ok(info());
        }
        if(req.kind==='device'){
          const before=f.archive.reviews.length;appendDevice(f,req.lines);
          for(const item of f.archive.reviews.slice(before))f.changedReviews.add(item.id);
          if(f.archive.reviews.length!==before)backend.advanceMigration(owner);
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
export function localMigrationRepository(owner:string){return (cache.flowmeTuLocalMigrations??=fixtures()).repo(owner);}
