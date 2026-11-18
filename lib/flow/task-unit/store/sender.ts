import type { TuBatch, TuOpResult } from '../model/ops';
import type { TuRows } from '../model/types';
import { isTuApplyResult, isTuLookupResult, isTuPullResult, type TuRequest } from '../model/wire';
import type { Snapshot, WriteKind } from './idb';
import { completeReceipt, keepPending, nextBatch } from './outbox';
import { rebuild } from './memory-store';

export type TuTransport = (request:TuRequest)=>Promise<unknown>;
type Port = {read:()=>Promise<Snapshot>; write:(kind:WriteKind,edit:(s:Snapshot)=>void)=>Promise<Snapshot>;
  lead:(work:()=>Promise<void>)=>Promise<void>; online:()=>boolean; composing:()=>boolean; now:()=>number;
  wait:(ms:number)=>Promise<void>; transport:TuTransport; network:(online:boolean)=>void};
const EMPTY:TuRows={tasks:[],folders:[],dayRecords:[]};
class TerminalReply extends Error {}
export function resetGeneration(s:Snapshot,epoch:number,reason:string,now:number) {
  keepPending(s,reason,now,true);
  for(const [id,h] of s.held) if(!h.previousEpoch)s.held.set(id,{...h,previousEpoch:true});
  s.rows.clear();s.meta.cursor=0;s.meta.epoch=epoch;s.meta.generation++;s.meta.undo=[];s.meta.stop=null;
}
function acknowledge(s:Snapshot,batch:TuBatch,results:TuOpResult[],now:number) {
  let index=0;
  const commandResults=new Map(batch.commands.map(cmd=>{
    const answers=results.slice(index,index+cmd.ops.length);index+=cmd.ops.length;return [cmd.cmdId,answers];
  }));
  for(const q of s.outbox.values()) if(q.batchId===batch.batchId) {
    const failed=commandResults.get(q.cmdId)?.find(r=>r.result==='rejected');
    if(failed) s.held.set(q.cmdId,{cmdId:q.cmdId,key:q.key,ops:q.ops,reason:failed.reason ?? 'internal',heldAt:now});
    s.outbox.delete(q.key);
  }
  s.meta.batch=null;
}
export class Sender {
  private running?:Promise<void>;
  private timer?:ReturnType<typeof setTimeout>;
  private closed=false;
  private requested=false;
  private backoff=1500;
  constructor(private p:Port) {}
  schedule(delay=400) {
    if(this.closed)return;
    if(this.running){this.requested=true;return;}
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{this.timer=undefined;void this.flush().catch(()=>{});},delay);
  }
  close(){this.closed=true;clearTimeout(this.timer);}
  flush():Promise<void> {
    if(this.running)return this.running;
    if(this.closed||!this.p.online()||this.p.composing())return Promise.resolve();
    this.requested=false;
    let retry=400;
    this.running=this.p.lead(()=>this.cycle()).catch(err=>{
      if(!this.closed && !(err instanceof TerminalReply)) {
        this.p.network(false);this.requested=true;retry=this.backoff;this.backoff=Math.min(60_000,this.backoff*2);
      }
    }).finally(()=>{this.running=undefined;if(this.requested)this.schedule(retry);});
    return this.running;
  }
  private async fail(reason:string) {
    if(reason==='unavailable')throw new Error('unavailable');
    await this.p.write('ack',s=>{
      keepPending(s,reason,this.p.now(),reason==='epoch-mismatch');
      s.meta.stop=reason;
    });
  }
  private async pull(ack?:{batch:TuBatch;results:TuOpResult[]}):Promise<void> {
    while(!this.closed) {
      const current=await this.p.read();
      const response=await this.p.transport({kind:'pull',cursor:current.meta.cursor,max:500});
      if(this.closed)return;
      if(!isTuPullResult(response))throw new Error('pull response');
      if(!response.ok){await this.fail(response.reason);return;}
      const v=response.value;
      let retry=false;
      await this.p.write(ack?'ack':'pull',s=>{
        // A new generation begins at zero. A nonzero purge floor is already known on the second page attempt.
        if(v.epoch!==s.meta.epoch || (v.purgeFloor>s.meta.cursor && !(s.meta.cursor===0 && s.rows.size===0 && !s.outbox.size))) {
          resetGeneration(s,v.epoch,'epoch-mismatch',this.p.now());retry=true;return;
        }
        if(s.meta.cursor!==current.meta.cursor){retry=true;return;}
        if(ack && v.done && s.meta.batch?.batchId===ack.batch.batchId) acknowledge(s,ack.batch,ack.results,this.p.now());
        rebuild(s,v.rows,v.conflicts,this.p.now());
        s.meta.cursor=v.next;s.meta.state=v.state;
      });
      if(retry){ack=undefined;continue;}
      if(v.done)return;
      if(v.next<=current.meta.cursor)throw new Error('cursor did not advance');
    }
  }
  private async cycle(){
    let state=await this.p.read();
    if(state.meta.state!=='moved' || !state.meta.epoch || state.meta.stop || this.closed)return;
    let needPull=true;
    while(!this.closed && !this.p.composing() && this.p.online() && (state.outbox.size || state.meta.batch)) {
      const previous=state.meta.batch;
      const assigned=await this.p.write('meta',s=>{nextBatch(s);});
      const batch=assigned.meta.batch;
      if(!batch)break;
      let receipt:TuOpResult[] | undefined;
      if(previous) receipt=await this.lookup(batch);
      if(receipt) {await this.pull({batch,results:receipt});needPull=false;}
      else {
        let raw:unknown;
        try {raw=await this.p.transport({kind:'apply',batch});}
        catch {
          this.p.network(false);
          for(const delay of [1500,3000]){
            await this.p.wait(delay);
            if(this.closed)return;
            try{receipt=await this.lookup(batch);}catch(e){if(e instanceof TerminalReply)throw e;}
            if(receipt)break;
          }
          if(receipt) {await this.pull({batch,results:receipt});}
          else {
            if(this.closed)return;
            raw=await this.p.transport({kind:'apply',batch});
          }
        }
        if(!receipt){
          if(this.closed)return;
          if(!isTuApplyResult(raw))throw new Error('apply response');
          if(!raw.ok){
            await this.fail(raw.reason);
            if(raw.reason==='epoch-mismatch')await this.pull();
            return;
          }
          const v=raw.value;
          if(!completeReceipt(batch,v.results,true))throw new Error('incomplete apply');
          if(v.epoch!==batch.epoch) {await this.p.write('ack',s=>resetGeneration(s,v.epoch,'epoch-mismatch',this.p.now())); await this.pull();return;}
          if(v.changed===null){await this.pull({batch,results:v.results});}
          else await this.p.write('ack',s=>{
            if(s.meta.batch?.batchId!==batch.batchId)return;
            acknowledge(s,batch,v.results,this.p.now());
            rebuild(s,v.changed ?? EMPTY,v.conflicts,this.p.now());
            s.meta.cursor=Math.max(s.meta.cursor,v.seq);
          });
        }
        needPull=false;
      }
      this.p.network(true);
      state=await this.p.read();
      if(state.meta.stop)return;
    }
    // pull detects purge floors even when the previous apply returned a full changed set.
    if(needPull && !this.closed)await this.pull();
    this.backoff=1500;this.p.network(true);
  }
  private async lookup(batch:TuBatch):Promise<TuOpResult[] | undefined> {
    const r=await this.p.transport({kind:'lookup',batchId:batch.batchId});
    if(!isTuLookupResult(r))throw new Error('lookup response');
    if(!r.ok) {await this.fail(r.reason);throw new TerminalReply('lookup failed');}
    const results=r.value?.results;
    if(!results || !completeReceipt(batch,results))return;
    const byId=new Map(results.map(r=>[r.opId,r]));
    return batch.commands.flatMap(cmd=>cmd.ops.map(op=>byId.get(op.opId)!));
  }
}
