import type { TuBatch, TuOpResult } from '../model/ops';
import { recoverFolderCommands } from './folder-recovery';
import type { TuFolder,TuRows } from '../model/types';
import { isTuApplyResult, isTuLookupResult, isTuOpenResult, isTuPullResult, type TuOpenValue, type TuRequest } from '../model/wire';
import type { Held,Queued,Snapshot, WriteKind } from './idb';
import { canReplayBatch, completeReceipt, heldDraft, holdRejected, keepPending, nextBatch, resolveQueuedRepeatBases, supersedeHeld } from './outbox';
import {noteDraft,organizeHeldNotes} from './held-notes';
import { putValue,rebuild } from './memory-store';
import {withDeadline,CannotReachServer} from './deadline';

export type TuTransport = (request:TuRequest,signal?:AbortSignal)=>Promise<unknown>;
type Port = {read:()=>Promise<Snapshot>; write:(kind:WriteKind,edit:(s:Snapshot)=>void)=>Promise<Snapshot>;
  lead:(work:()=>Promise<void>)=>Promise<void>; online:()=>boolean; now:()=>number;
  wait:(ms:number)=>Promise<void>; transport:TuTransport; network:(state:'ready'|'offline'|'auth')=>void;
  writeExtras?:boolean; writeNotes?:boolean; requestTimeoutMs?:number};
const EMPTY:TuRows={tasks:[],folders:[],dayRecords:[]};
class TerminalReply extends Error {}
class AuthenticationRequired extends Error {}
export function resetGeneration(s:Snapshot,epoch:number,reason:string,now:number) {
  keepPending(s,reason,now,true);
  for(const [id,h] of s.held) if(!h.previousEpoch)s.held.set(id,{...h,previousEpoch:true});
  s.rows.clear();s.meta.cursor=0;s.meta.epoch=epoch;s.meta.generation++;s.meta.purgeFloor=0;s.meta.folderRedirects={};s.meta.undo=[];s.meta.stop=null;
}
export function isSendStop(reason:string|null):reason is 'invalid'|'origin-denied'|'signing-config' {
  return reason==='invalid' || reason==='origin-denied' || reason==='signing-config';
}
export function acceptOpen(s:Snapshot,opened:TuOpenValue,now:number,resume=false) {
  if(opened.exists && opened.state==='returned'){
    // Another device returned this account. Its old batch and journal still belong to this device.
    s.meta.state='returned';s.meta.stop='not-enabled';return;
  }
  if ((s.meta.state==='returned' && opened.state==='moved') || (s.meta.epoch && s.meta.epoch !== opened.epoch)) {
    resetGeneration(s,opened.epoch,'epoch-mismatch',now);
  }
  s.meta.purgeFloor=opened.purgeFloor;
  if (opened.exists && opened.state === 'moved') {
    if((Object.hasOwn(opened.settings,'displayName') || Object.hasOwn(opened.settings,'notifications')) && !s.rows.has('preferences:account'))
      putValue(s,'preferences','account',{id:'account',settings:opened.settings,seq:0,updated_at:new Date(now).toISOString()},false);
    // Older candidates put authentication failures in held. Reuse the
    // original operation IDs even if the previous response was lost.
    for (const [id,h] of s.held) {
      if (h.reason !== 'unauthenticated' || h.previousEpoch) continue;
      s.outbox.set(h.key,{key:h.key,cmdId:h.cmdId,ops:h.ops,createdAt:h.heldAt,trackReceipt:h.trackReceipt,undoContext:h.undoContext});
      s.held.delete(id);
    }
    if(!isSendStop(s.meta.stop)||resume)s.meta.stop=null;
  } else if (s.outbox.size) {
    keepPending(s,'not-enabled',now,true);
    s.meta.stop='not-enabled';
  }
  s.meta.epoch=opened.epoch;
  s.meta.state=opened.exists ? opened.state : 'legacy';
}
function acknowledge(s:Snapshot,batch:TuBatch,results:TuOpResult[],now:number,folders?:readonly TuFolder[]) {
  let index=0;
  const commandResults=new Map(batch.commands.map(cmd=>{
    const answers=results.slice(index,index+cmd.ops.length);index+=cmd.ops.length;return [cmd.cmdId,answers];
  }));
  const rejected:{q:Queued;draft:Held}[]=[];
  for(const q of s.outbox.values()) if(q.batchId===batch.batchId) {
    const answers=commandResults.get(q.cmdId)??[];
    const preserve=q.trackReceipt || q.ops.some(op=>op.kind.startsWith('note.'));
    const failed=answers.find(r=>r.result==='rejected' || preserve && (r.result==='kept-other'||r.result==='conflict'));
    if(q.trackReceipt){
      const result=failed ? (failed.result==='kept-other'?'kept-other':'rejected') :
        answers.every(r=>r.result==='noop') ? 'noop' : 'applied';
      const receipts={...s.meta.recordReceipts,[q.cmdId]:result} as NonNullable<Snapshot['meta']['recordReceipts']>;
      const ids=Object.keys(receipts);
      if(ids.length>500)delete receipts[ids[0]];
      s.meta.recordReceipts=receipts;
      if(result==='applied' && q.undoContext?.firstOpId)
        s.meta.undo=s.meta.undo.filter(entry=>entry.firstOpId!==q.undoContext!.firstOpId);
    }
    if(failed){
      const draft=heldDraft(q,failed.reason??failed.result,now);
      s.held.set(q.cmdId,draft);s.outbox.delete(q.key);rejected.push({q,draft});
    }
    else {
      if(q.resolvesHeld)s.held.delete(q.resolvesHeld);
      for(const [i,answer] of answers.entries())if(answer.result==='kept-other'||answer.result==='revived'){
        s.meta.syncNotice={id:answer.opId,kind:answer.result,taskId:q.ops[i].id};
      }
      if(q.unfiled){
        const i=q.ops.findIndex(o=>o.id===q.unfiled && (o.kind==='task.put' || o.kind==='task.set' && o.group==='folder'));
        if(i>=0 && ['applied','noop','revived'].includes(answers[i]?.result))
          s.meta.syncNotice={id:answers[i].opId,kind:'folder-removed',taskId:q.unfiled};
      }
      supersedeHeld(s,q);s.outbox.delete(q.key);
    }
  }
  if(s.meta.batch?.batchId===batch.batchId)s.meta.batch=null;
  if(s.meta.unconfirmedBatches?.length)s.meta.unconfirmedBatches=s.meta.unconfirmedBatches.filter(b=>b.batchId!==batch.batchId);
  if(folders)recoverFolderCommands(s,folders,now);
  // Coalescing a title before repairing its task's placement could move its create past another queued edit.
  for(const {q,draft} of rejected)if(s.held.get(q.cmdId)===draft){
    s.held.delete(q.cmdId);holdRejected(s,q,draft.reason,now,false);
  }
  if(s.held.size && (rejected.some(({draft})=>noteDraft(draft)) || batch.commands.some(c=>c.ops.some(op=>op.kind.startsWith('note.')))))organizeHeldNotes(s);
}
export class Sender {
  private running?:Promise<void>;
  private timer?:ReturnType<typeof setTimeout>;
  private closed=false;
  private requested=false;
  private recheck=false;
  private backoff=1500;
  private scope=new AbortController();
  constructor(private p:Port) {}
  private request(request:TuRequest){
    return withDeadline(signal=>this.p.transport(request,signal),this.scope.signal,this.p.requestTimeoutMs??15000);
  }
  private park(batch:TuBatch){
    return this.p.write('ack',s=>{
      if(s.meta.batch?.batchId!==batch.batchId)return;
      s.meta.unconfirmedBatches=[...(s.meta.unconfirmedBatches??[]),batch];
      s.meta.batch=null;
      const receipts={...s.meta.recordReceipts};
      for(const q of s.outbox.values())if(q.batchId===batch.batchId && q.trackReceipt)receipts[q.cmdId]='unknown';
      s.meta.recordReceipts=receipts;
    });
  }
  private async reconcile(batch:TuBatch){
    try {
      let results=await this.lookup(batch);
      if(!results && canReplayBatch(batch,this.p.writeExtras,this.p.writeNotes)){
        const reply=await this.request({kind:'apply',batch});
        if(!isTuApplyResult(reply))return;
        if(!reply.ok){await this.fail(reply.reason);return;}
        if(reply.value.epoch===batch.epoch && completeReceipt(batch,reply.value.results,true))results=reply.value.results;
      }
      if(results && !this.closed)await this.pull({batch,results});
    } catch(e){
      if(e instanceof TerminalReply || e instanceof AuthenticationRequired)throw e;
      // Keep the identical batch for a later receipt lookup. Give other uncertain batches their turn.
    }
    if(!this.closed)await this.p.write('meta',s=>{
      const parked=s.meta.unconfirmedBatches;
      if(parked && parked.length>1 && parked[0].batchId===batch.batchId)s.meta.unconfirmedBatches=[...parked.slice(1),parked[0]];
    });
  }
  schedule(delay=400) {
    if(this.closed)return;
    if(this.running){this.requested=true;return;}
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{this.timer=undefined;void this.flush().catch(()=>{});},delay);
  }
  close(){this.closed=true;this.scope.abort();clearTimeout(this.timer);}
  retry():Promise<void> {
    this.recheck=true;
    return this.flush();
  }
  flush():Promise<void> {
    if(this.running){this.requested=true;return this.running;}
    if(this.closed||!this.p.online())return Promise.resolve();
    clearTimeout(this.timer);
    this.running=this.drain();
    return this.running;
  }
  private async drain() {
    let retry=400;
    try {
      do {
        this.requested=false;
        if((await this.p.read()).meta.state==='returned')return;
        await this.p.lead(()=>this.cycle());
      } while(this.requested && !this.closed && this.p.online());
    } catch(err) {
      if(!this.closed && !(err instanceof TerminalReply)) {
        this.p.network(err instanceof AuthenticationRequired ? 'auth' : 'offline');
        this.requested=true;retry=this.backoff;this.backoff=Math.min(60_000,this.backoff*2);
      }
    } finally {
      this.running=undefined;
      if(this.requested)this.schedule(retry);
    }
  }
  private async fail(reason:string) {
    if(reason==='unauthenticated')throw new AuthenticationRequired();
    if(reason==='unavailable')throw new Error('unavailable');
    if(reason==='not-enabled'){
      await this.p.write('ack',s=>{s.meta.stop=reason;});
      // The apply/pull denial alone cannot distinguish a returned account from a disabled service.
      const opened=await this.request({kind:'open'});
      if(!this.closed && isTuOpenResult(opened) && opened.ok && opened.value.state==='returned')
        await this.p.write('ack',s=>acceptOpen(s,opened.value,this.p.now()));
      return;
    }
    await this.p.write('ack',s=>{
      if(s.meta.state==='returned')return;
      if(!isSendStop(reason))keepPending(s,reason,this.p.now(),reason==='epoch-mismatch');
      s.meta.stop=reason;
    });
  }
  private async pull(ack?:{batch:TuBatch;results:TuOpResult[]}):Promise<void> {
    let full:{epoch:number;from:number;floor:number;next:number;pages:TuRows[]}|undefined;
    while(!this.closed) {
      const current=await this.p.read();
      const {cursor,epoch}=current.meta;
      if(current.meta.state==='returned')return;
      if(full && (full.epoch!==epoch || full.from!==cursor))full=undefined;
      if(!full && (current.meta.purgeFloor??0)>cursor) {
        full={epoch,from:cursor,floor:current.meta.purgeFloor!,next:0,pages:[]};
      }
      const pageCursor=full?.next??cursor;
      const response=await this.request({kind:'pull',cursor:pageCursor,max:500});
      if(this.closed)return;
      if(!isTuPullResult(response))throw new Error('pull response');
      if(!response.ok){await this.fail(response.reason);return;}
      const v=response.value;
      if(v.epoch!==epoch){
        await this.p.write('pull',s=>{
          if(s.meta.state==='returned'||s.meta.epoch!==epoch)return;
          resetGeneration(s,v.epoch,'epoch-mismatch',this.p.now());
          s.meta.purgeFloor=v.purgeFloor;
        });
        full=undefined;ack=undefined;continue;
      }
      if(v.purgeFloor>(full?.floor??cursor)) {
        full={epoch,from:cursor,floor:v.purgeFloor,next:0,pages:[]};
        if(pageCursor!==0)continue;
      }
      if(!v.done && v.next<=pageCursor)throw new Error('cursor did not advance');
      if(full){
        full.pages.push(v.rows);
        if(!v.done){full.next=v.next;continue;}
      }
      // A failed or interrupted full read leaves the previous cache, receipt and drafts intact.
      const pages=full?.pages;
      const rows:TuRows=pages?{
        tasks:pages.flatMap(p=>p.tasks),folders:pages.flatMap(p=>p.folders),dayRecords:pages.flatMap(p=>p.dayRecords),
        repeats:pages.flatMap(p=>p.repeats??[]),occurrences:pages.flatMap(p=>p.occurrences??[]),
        recordNotes:pages.flatMap(p=>p.recordNotes??[]),dayMemos:pages.flatMap(p=>p.dayMemos??[]),preferences:pages.flatMap(p=>p.preferences??[]),
      }:v.rows;
      let retry=false;
      await this.p.write(ack?'ack':'pull',s=>{
        if(s.meta.state==='returned')return;
        if(s.meta.epoch!==epoch || s.meta.cursor!==cursor || (s.meta.purgeFloor??0)>v.purgeFloor){retry=true;return;}
        if(pages)s.rows.clear();
        if(v.done){
          const ackId=ack?.batch.batchId;
          if(ack && (s.meta.batch?.batchId===ackId || s.meta.unconfirmedBatches?.some(b=>b.batchId===ackId)))
            acknowledge(s,ack.batch,ack.results,this.p.now(),rows.folders);
          else if(!s.meta.batch){const count=s.outbox.size;recoverFolderCommands(s,rows.folders,this.p.now());if(s.outbox.size>count)this.requested=true;}
        }
        rebuild(s,rows,v.conflicts,this.p.now());
        if(v.done)resolveQueuedRepeatBases(s,this.p.now());
        s.meta.cursor=v.next;s.meta.purgeFloor=v.purgeFloor;s.meta.state=v.state;
      });
      if(retry){full=undefined;continue;}
      if(v.done)return;
    }
  }
  private async cycle(){
    let state=await this.p.read();
    if(this.closed)return;
    if(this.recheck || state.meta.stop==='unauthenticated'||state.meta.stop==='not-enabled' && state.meta.state==='moved') {
      const opened=await this.request({kind:'open'});
      if(this.closed)return;
      if(!isTuOpenResult(opened))throw new Error('open response');
      if(!opened.ok){await this.fail(opened.reason);this.recheck=false;return;}
      state=await this.p.write('ack',s=>acceptOpen(s,opened.value,this.p.now(),this.recheck));
      this.recheck=false;
    }
    if(state.meta.state!=='moved' || !state.meta.epoch || state.meta.stop || this.closed)return;
    if((state.meta.purgeFloor??0)>state.meta.cursor){
      await this.pull();state=await this.p.read();
      if(state.meta.state!=='moved' || state.meta.stop || this.closed)return;
    }
    let needPull=true;
    const revisit=state.meta.unconfirmedBatches?.[0];
    // The outbox contains completed edits only. An active IME entry stays in
    // the line journal and does not block previously committed commands.
    while(!this.closed && this.p.online() && (state.outbox.size || state.meta.batch)) {
      const previous=state.meta.batch;
      if(previous){
        let receipt:TuOpResult[]|undefined;
        try {receipt=await this.lookup(previous);}
        catch(e){
          if(this.closed || e instanceof AuthenticationRequired || e instanceof TerminalReply)throw e;
          state=await this.park(previous);continue;
        }
        if(this.closed)return;
        if(receipt){
          try{await this.pull({batch:previous,results:receipt});}
          catch(e){
            if(this.closed || e instanceof AuthenticationRequired || e instanceof TerminalReply)throw e;
            state=await this.park(previous);continue;
          }
          needPull=false;state=await this.p.read();
          if(state.meta.stop)return;
          continue;
        }
      }
      let changed=false;
      const assigned=await this.p.write('meta',s=>{
        changed=s.meta.batch?.batchId!==previous?.batchId;
        if(!changed && s.meta.state==='moved' && !s.meta.stop)nextBatch(s,this.p.now(),this.p.writeExtras,this.p.writeNotes);
      });
      if(changed){state=assigned;continue;}
      if(assigned.meta.state!=='moved' || assigned.meta.stop)return;
      const batch=assigned.meta.batch;
      if(!batch)break;
      let receipt:TuOpResult[] | undefined;
      let raw:unknown;
      try {raw=await this.request({kind:'apply',batch});}
      catch (e) {
        if(this.closed)return;
        if(e instanceof CannotReachServer && e.message==='deadline'){state=await this.park(batch);continue;}
        this.p.network('offline');
        for(const delay of [1500,3000]){
          await this.p.wait(delay);
          if(this.closed)return;
          try{receipt=await this.lookup(batch);}catch(e){
            if(e instanceof TerminalReply || e instanceof AuthenticationRequired)throw e;
          }
          if(receipt)break;
        }
        if(receipt) {await this.pull({batch,results:receipt});}
        else {
          if(this.closed || (await this.p.read()).meta.state==='returned')return;
          try{raw=await this.request({kind:'apply',batch});}
          catch{if(this.closed)return;state=await this.park(batch);continue;}
        }
      }
      if(!receipt){
        if(this.closed)return;
        if(!isTuApplyResult(raw))throw new Error('apply response');
        if(!raw.ok){
          if(raw.reason==='invalid'){
            state=await this.p.write('ack',s=>{
              if(s.meta.state==='returned' || s.meta.batch?.batchId!==batch.batchId)return;
              // The envelope failed before the server could give any per-command results.
              for(const q of s.outbox.values())if(q.batchId===batch.batchId){
                holdRejected(s,q,'shape',this.p.now());
              }
              s.meta.batch=null;
              s.meta.stop='invalid';
            });
            return;
          }
          await this.fail(raw.reason);
          if(raw.reason==='epoch-mismatch')await this.pull();
          return;
        }
        const v=raw.value;
        if(!completeReceipt(batch,v.results,true)){state=await this.park(batch);continue;}
        if(v.epoch!==batch.epoch) {await this.p.write('ack',s=>{if(s.meta.state!=='returned')resetGeneration(s,v.epoch,'epoch-mismatch',this.p.now());}); await this.pull();return;}
        if(v.changed===null){await this.pull({batch,results:v.results});}
        else await this.p.write('ack',s=>{
          if(s.meta.state==='returned' || s.meta.batch?.batchId!==batch.batchId)return;
          acknowledge(s,batch,v.results,this.p.now(),v.changed?.folders);
          rebuild(s,v.changed ?? EMPTY,v.conflicts,this.p.now());
          resolveQueuedRepeatBases(s,this.p.now());
          s.meta.cursor=Math.max(s.meta.cursor,v.seq);
        });
      }
      needPull=false;
      this.p.network('ready');
      state=await this.p.read();
      if(state.meta.stop)return;
    }
    // pull detects purge floors even when the previous apply returned a full changed set.
    if(needPull && !this.closed)await this.pull();
    if(revisit && !this.closed){
      const current=await this.p.read();
      if(current.meta.state==='moved' && !current.meta.stop && current.meta.unconfirmedBatches?.some(b=>b.batchId===revisit.batchId))await this.reconcile(revisit);
    }
    this.backoff=1500;this.p.network('ready');
  }
  private async lookup(batch:TuBatch):Promise<TuOpResult[] | undefined> {
    const r=await this.request({kind:'lookup',batchId:batch.batchId});
    if(!isTuLookupResult(r))throw new Error('lookup response');
    if(!r.ok) {await this.fail(r.reason);throw new TerminalReply('lookup failed');}
    const results=r.value?.results;
    if(!r.value)return;
    if(!results || !completeReceipt(batch,results)) {
      if(canReplayBatch(batch,this.p.writeExtras,this.p.writeNotes))return;
      throw new Error('incomplete receipt');
    }
    const byId=new Map(results.map(r=>[r.opId,r]));
    return batch.commands.flatMap(cmd=>cmd.ops.map(op=>byId.get(op.opId)!));
  }
}
