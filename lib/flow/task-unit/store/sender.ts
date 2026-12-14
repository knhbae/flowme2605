import { ConsentBlocked } from '../consent';
import { SaveRefused } from './deadline';
import type { TuBatch, TuOpResult } from '../model/ops';
import { recordDateResult, settleDateOps, staleCommand } from './date-guard';
import { recoverFolderCommands } from './folder-recovery';
import type { TuRows } from '../model/types';
import { isTuApplyResult, isTuLookupResult, isTuOpenResult, isTuPullResult, type TuRequest } from '../model/wire';
import type { Held,Queued,Snapshot, WriteKind } from './idb';
import { retryOps } from './held-retry';
import { newCmdId } from '../model/ids';
import { canReplayBatch, completeReceipt, dropUnsentSides, enqueue, heldDraft, holdRejected, keepOthers, keepPending, nextBatch, rebaseMoveExtras, resumeUnconfirmedBatch, resolveQueuedRepeatBases, settleBlockAnswer, supersedeHeld, taskSideFailed } from './outbox';
import { preloadLinkRule, snapGuardNow } from './link-rule';
import {noteDraft,organizeHeldNotes} from './held-notes';
import { seriesFirst, seriesRefusalNow } from './series-rule';
import { reapplyPending, rebuild, value } from './memory-store';
import { rowKey } from './idb';
import type { TuRepeat } from '../model/stage3';
import {acceptOpen,isSendStop,resetGeneration} from './sync-state';
export {acceptOpen,isSendStop,resetGeneration} from './sync-state';

export type TuTransport = (request:TuRequest,signal?:AbortSignal)=>Promise<unknown>;
type SenderPort = {read:()=>Promise<Snapshot>; write:(kind:WriteKind,edit:(s:Snapshot)=>void)=>Promise<Snapshot>;
  lead:(work:()=>Promise<void>)=>Promise<void>; online:()=>boolean; now:()=>number;
  wait:(ms:number)=>Promise<void>; transport:TuTransport; network:(state:'ready'|'offline'|'auth')=>void;
  autoSync?:boolean; writeExtras?:boolean; writeNotes?:boolean; writeOngoing?:boolean};
const EMPTY:TuRows={tasks:[],folders:[],dayRecords:[]};
/**
 * 끝이 있는 폴더 (store/snap-guard): every way rows come in (a pull page, an apply's changed rows) lays them in through here,
 * the one received-rows link check: it sees each task before and after, and a link that no longer holds what it assumed is
 * taken off. True when that queued something. The link kit is loaded first (preloadLinkRule) when the rows hold a link.
 */
function received(s:Snapshot,rows:TuRows,done:boolean,now:number,lay:()=>void){
  const kit=snapGuardNow();kit?.linksBefore(s,rows.tasks);lay();
  return !!kit?.linksAfter(s,done,now,{enqueue,reapplyPending});
}
class TerminalReply extends Error {}
class AuthenticationRequired extends Error {}
/** The repeats this batch's repeat.delete ops show in the trash on this device (read before the answer's rows are applied). */
function trashedHere(s:Snapshot,batch:TuBatch):ReadonlySet<string>{
  return new Set(batch.commands.flatMap(c=>c.ops).filter(op=>op.kind==='repeat.delete' && value<TuRepeat>(s,'repeat',op.id)?.deleted_at).map(op=>op.id));
}
/** The server's row of a repeat as this device last read it (under any change of its own still on its way). */
function serverRepeat(s:Snapshot,id:string):TuRepeat|undefined{
  const entry=s.rows.get(rowKey('repeat',id)), row=entry?.local ? entry.local.server : entry?.value;
  return row ? row as TuRepeat : undefined;
}
// A command can be undone while its reply is in flight. A final refusal cancels both halves
// and their exact inverses, including an undo already in the queue.
function refusedCommand(s:Snapshot,q:Queued,now:number,rows?:TuRows){
  const dropped=[...q.ops,...dropUnsentSides(s,q.cmdId,now)];
  keepOthers(s,dropped);
  if(q.ops.some(op=>op.kind==='task.move'))rebaseMoveExtras(s,q.key,dropped,rows?.tasks);
}
function acknowledge(s:Snapshot,batch:TuBatch,results:TuOpResult[],now:number,rows?:TuRows,trashed=trashedHere(s,batch)) {
  const folders=rows?.folders;
  let index=0;
  const commandResults=new Map(batch.commands.map(cmd=>{
    const answers=results.slice(index,index+cmd.ops.length);index+=cmd.ops.length;return [cmd.cmdId,answers];
  }));
  const rejected:{q:Queued;draft:Held}[]=[];
  for(const q of s.outbox.values()) if(q.batchId===batch.batchId) {
    const answers=commandResults.get(q.cmdId)??[];
    if (q.dateGuard) {
      // A partial reply never leaves an inverse for the rows kept elsewhere. Rebuild below
      // overlays unrelated pending edits on the server copy, without replaying our failed dates.
      const lost = settleDateOps(s, q, answers);
      keepOthers(s, lost);
      if (lost.length) rebaseMoveExtras(s, q.key, lost, rows?.tasks);
      if (q.undoContext?.firstOpId) {
        s.meta.undo = s.meta.undo.filter(e => e.firstOpId !== q.undoContext!.firstOpId);
      }
      s.outbox.delete(q.key);
      continue;
    }
    // 시간 조각 (Codex int-20261202b P1): a task side that lost (another device changed it first) or was refused takes its
    // block side with it. That command is dropped unsent, so the next rebuild shows the server's blocks again.
    // A full refusal can still be repaired under a new folder. Settle it after recovery below.
    if(taskSideFailed(answers) && !answers.every(r=>r.result==='rejected')){
      const side=dropUnsentSides(s,q.cmdId,now);
      keepOthers(s,side);
      rebaseMoveExtras(s,q.key,side,rows?.tasks);
    }
    // fix1 P0-2 / fix3: a server that cannot read a block op's base refused it unchanged; it is settled quietly there (no hold).
    if(settleBlockAnswer(s,q,answers,now))continue;
    const preserve=q.trackReceipt || q.ops.some(op=>op.kind.startsWith('note.'));
    const failed=answers.find(r=>r.result==='rejected' || preserve && (r.result==='kept-other'||r.result==='conflict'));
    // 다시 시도's originals were rejected, so they were never applied: now the fresh retry goes (held-retry.ts).
    // It keeps its place in the queue (same key): what was queued after it still goes after it (Codex 11/30 r2).
    if(q.originalRetry && failed?.result==='rejected'){
      const {originalRetry:_retry,batchId:_batch,...rest}=q;
      s.outbox.set(q.key,{...rest,cmdId:newCmdId(),ops:retryOps(s,q.ops,now)});
      continue;
    }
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
      // Its undo entry stays until the end: folder recovery below may send it again; holdRejected forgets what stays held.
      // 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 규칙 10; r4 rule 2): a refused series command is read now from the answer's rows
      // and kept so (Held.series, its notice; compute/anchor-series-rule seriesRefusal, loaded before this write).
      const hold=failed.result==='rejected'?seriesRefusalNow(q.ops,s.rows.values(),rows,failed):null;
      const draft:Held={...heldDraft(q,failed.reason??failed.result,now),...(hold?{series:true as const}:{})};
      s.held.set(q.cmdId,draft);s.outbox.delete(q.key);rejected.push({q,draft});
      if(hold?.notice)s.meta.syncNotice=hold.notice;
    }
    else {
      if(q.resolvesHeld)s.held.delete(q.resolvesHeld);
      // A block another device moved stays where it is, quietly (fix1 P0-2, fix3): no notice for an emptying or a restore
      // that did not happen.
      for(const [i,answer] of answers.entries())if((answer.result==='kept-other'&&!q.ops[i]?.kind.startsWith('block.'))||answer.result==='revived'){
        // 일정 줄 (event-fix P2): a kind (an end) another device changed first says so as a refused switch does.
        if(q.ops[i]?.kind==='task.kind')s.meta.kindStale={id:answer.opId,taskId:q.ops[i].id};
        else s.meta.syncNotice={id:answer.opId,kind:answer.result,taskId:q.ops[i].id};
      }
      // 12/8 (반복 지울지 멈출지): a repeat this device took to the trash that the server stopped instead, for a record this
      // device had not read (another device wrote it): one line says so (repeat/stop-day REPEAT_KEPT_NOTICE). r2 P1-3: what
      // this device showed is read before the answer's first page (pull), and the server's row may have come on an earlier one.
      for(const [i,answer] of answers.entries()){
        const op=q.ops[i];
        if(op?.kind!=='repeat.delete' || answer.result!=='applied' && answer.result!=='noop')continue;
        const server=rows?.repeats?.find(r=>r.id===op.id) ?? serverRepeat(s,op.id);
        if(server && !server.deleted_at && server.stopped_on && trashed.has(op.id))
          s.meta.syncNotice={id:answer.opId,kind:'repeat-kept',taskId:op.id};
      }
      // fix2 (reply59): what the server kept for another device is out of reach of 되돌리기 (its undo, and a queued one).
      keepOthers(s,q.ops.filter((_,i)=>answers[i]?.result==='kept-other'));
      if(q.unfiled){
        const i=q.ops.findIndex(o=>o.id===q.unfiled && (o.kind==='task.put' || o.kind==='task.set' && o.group==='folder'));
        if(i>=0 && ['applied','noop','revived'].includes(answers[i]?.result))
          s.meta.syncNotice={id:answers[i].opId,kind:'folder-removed',taskId:q.unfiled};
      }
      supersedeHeld(s,q);s.outbox.delete(q.key);
    }
  }
  if(s.meta.batch?.batchId===batch.batchId)s.meta.batch=null;
  if(s.meta.sendRetry?.batchId===batch.batchId)s.meta.sendRetry=null;
  if(s.meta.unconfirmedBatches?.length)s.meta.unconfirmedBatches=s.meta.unconfirmedBatches.filter(b=>b.batchId!==batch.batchId);
  if(folders)recoverFolderCommands(s,folders,now);
  // Coalescing a title before repairing its task's placement could move its create past another queued edit.
  for(const {q,draft} of rejected)if(s.held.has(q.cmdId)){
    if(commandResults.get(q.cmdId)?.every(r=>r.result==='rejected'))refusedCommand(s,q,now,rows);
    if(s.held.get(q.cmdId)!==draft)continue;
    s.held.delete(q.cmdId);holdRejected(s,q,draft.reason,now,false);
    const h=s.held.get(q.cmdId);
    if(draft.series && h)s.held.set(q.cmdId,{...h,series:true});
    // 일정 줄 (event-fix 20261215, Codex P0): a refused 할 일 ↔ 일정 command (a switch, an end, or their 되돌리기) is not
    // kept for 다시 시도. The server refused it because the row changed on another device (its 마감, 끝냄 or kind); sent again
    // on the newer row it would write over that change. It is dropped (the rebuild after this shows the row as the server
    // has it) and the store says KIND_STALE_TEXT once (create-store).
    if(h && q.ops.some(op=>op.kind==='task.kind')){
      s.held.delete(q.cmdId);
      s.meta.kindStale={id:q.ops[0].opId,taskId:q.ops[0].id};
    }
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
  constructor(private p:SenderPort) {}
  private request(request:TuRequest){
    return this.p.transport(request,this.scope.signal);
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
    let deferred=false;
    try {
      do {
        this.requested=false;
        if((await this.p.read()).meta.state==='returned')return;
        await this.p.lead(async()=>{
          // The sender lock covers both the deadline check and its update. A poll, focus,
          // tab notification or reload can wake us, but cannot resend this batch early.
          const state=await this.p.read(), pending=state.meta.sendRetry;
          if(this.p.autoSync!==false && !this.recheck && !state.meta.stop && pending && pending.batchId===state.meta.batch?.batchId){
            const left=pending.at-this.p.now();
            if(left>0 && left<=60_000){
              retry=left;deferred=true;this.p.network('offline');return;
            }
          }
          try {await this.cycle(state);}
          catch(err){
            if(this.closed || err instanceof ConsentBlocked || err instanceof TerminalReply)throw err;
            if(err instanceof SaveRefused){
              await this.fail('refused');
              return;
            }
            if(this.p.autoSync!==false){
              await this.p.write('meta',s=>{
                if(!s.meta.batch || s.meta.stop || s.meta.state!=='moved')return;
                const {batchId}=s.meta.batch, last=s.meta.sendRetry;
                const delay=last?.batchId===batchId?Math.min(60_000,last.delay*2):1500;
                s.meta.sendRetry={batchId,delay,at:this.p.now()+delay};
                retry=delay;deferred=true;
              });
            }
            throw err;
          }
        });
        if(deferred){this.requested=true;break;}
      } while(this.requested && !this.closed && this.p.online());
    } catch(err) {
      // The consent UI opens a fresh store after server confirmation. Do not
      // retry, park, unassign or acknowledge the original batch in this one.
      if(err instanceof ConsentBlocked){this.close();return;}
      if(!this.closed && !(err instanceof TerminalReply)) {
        this.p.network(err instanceof AuthenticationRequired ? 'auth' : 'offline');
        this.requested=true;
        if(!deferred){retry=this.backoff;this.backoff=Math.min(60_000,this.backoff*2);}
      }
    } finally {
      this.running=undefined;
      if(this.requested && this.p.autoSync!==false)this.schedule(retry);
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
      if(reason==='invalid')s.meta.invalidApply=false;
      s.meta.stop=reason;
    });
  }
  private async pull(ack?:{batch:TuBatch;results:TuOpResult[]}):Promise<void> {
    if(ack?.results.some(r=>r.result==='rejected'))await seriesFirst(true);
    let full:{epoch:number;from:number;floor:number;next:number;pages:TuRows[]}|undefined;
    let trashed:ReadonlySet<string>|undefined;
    while(!this.closed) {
      const current=await this.p.read();
      const {cursor,epoch}=current.meta;
      if(current.meta.state==='returned')return;
      // r2 P1-3: what this device showed of its deletes, before a page of the answer replays them over the server's rows.
      if(ack && !trashed)trashed=trashedHere(current,ack.batch);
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
        recordNotes:pages.flatMap(p=>p.recordNotes??[]),timeBlocks:pages.flatMap(p=>p.timeBlocks??[]),anchorSeries:pages.flatMap(p=>p.anchorSeries??[]),dayMemos:pages.flatMap(p=>p.dayMemos??[]),preferences:pages.flatMap(p=>p.preferences??[]),
      }:v.rows;
      await preloadLinkRule(rows.tasks);
      let retry=false;
      await this.p.write(ack?'ack':'pull',s=>{
        if(s.meta.state==='returned')return;
        if(s.meta.epoch!==epoch || s.meta.cursor!==cursor || (s.meta.purgeFloor??0)>v.purgeFloor){retry=true;return;}
        if(received(s,rows,v.done,this.p.now(),()=>{
        if(pages)s.rows.clear();
        if(v.done){
          const ackId=ack?.batch.batchId;
          if(ack && (s.meta.batch?.batchId===ackId || s.meta.unconfirmedBatches?.some(b=>b.batchId===ackId)))
            acknowledge(s,ack.batch,ack.results,this.p.now(),rows,trashed);
          else if(!s.meta.batch){const count=s.outbox.size;recoverFolderCommands(s,rows.folders,this.p.now());if(s.outbox.size>count)this.requested=true;}
        }
        rebuild(s,rows,v.conflicts,this.p.now());
        }))this.requested=true;
        if(v.done)resolveQueuedRepeatBases(s,this.p.now());
        s.meta.cursor=v.next;s.meta.purgeFloor=v.purgeFloor;s.meta.state=v.state;
      });
      if(retry){full=undefined;continue;}
      if(v.done)return;
    }
  }
  private async cycle(state:Snapshot){
    if(this.closed)return;
    if(this.recheck || state.meta.stop==='unauthenticated'||state.meta.stop==='not-enabled' && state.meta.state==='moved') {
      const resume=this.recheck;
      this.recheck=false;
      const opened=await this.request({kind:'open'});
      if(this.closed)return;
      if(!isTuOpenResult(opened))throw new Error('open response');
      if(!opened.ok){await this.fail(opened.reason);return;}
      state=await this.p.write('ack',s=>acceptOpen(s,opened.value,this.p.now(),resume));
    }
    if(state.meta.state!=='moved' || !state.meta.epoch || state.meta.stop || this.closed)return;
    if((state.meta.purgeFloor??0)>state.meta.cursor){
      await this.pull();state=await this.p.read();
      if(state.meta.state!=='moved' || state.meta.stop || this.closed)return;
    }
    let needPull=true;
    // The outbox contains completed edits only. An active IME entry stays in
    // the line journal and does not block previously committed commands.
    while(!this.closed && this.p.online() && (state.outbox.size || state.meta.batch)) {
      if (state.meta.unconfirmedBatches?.length)
        state=await this.p.write('meta',resumeUnconfirmedBatch);
      const previous=state.meta.batch;
      if(previous){
        const receipt=await this.lookup(previous);
        if(this.closed)return;
        if(receipt){
          await this.pull({batch:previous,results:receipt});
          needPull=false;state=await this.p.read();
          if(state.meta.stop)return;
          continue;
        }
        if (state.meta.unconfirmedBatches?.length && !canReplayBatch(previous,this.p.writeExtras,this.p.writeNotes))
          throw new Error('waiting for original batch receipt');
      }
      let changed=false;
      const assigned=await this.p.write('meta',s=>{
        changed=s.meta.batch?.batchId!==previous?.batchId;
        if(!changed && s.meta.state==='moved' && !s.meta.stop)nextBatch(s,this.p.now(),this.p.writeExtras,this.p.writeNotes,this.p.writeOngoing);
      });
      if(changed){state=assigned;continue;}
      if(assigned.meta.state!=='moved' || assigned.meta.stop)return;
      const batch=assigned.meta.batch;
      if(!batch)break;
      const guarded = [...assigned.outbox.values()].find(q => q.batchId === batch.batchId && q.dateGuard);
      if (guarded) {
        // Also run after reconnect or a lost reply. lookup above always takes precedence:
        // never reinterpret a command that already has a receipt as a stale selection.
        await this.pull();
        if (this.closed) return;
        state = await this.p.read();
        if (state.meta.stop || state.meta.state !== 'moved') return;
        if (state.meta.batch?.batchId !== batch.batchId) continue;
        const stale = staleCommand(state, guarded);
        if (stale.length) {
          state = await this.p.write('ack', s => {
            const q = s.outbox.get(guarded.key);
            if (s.meta.batch?.batchId !== batch.batchId || !q?.dateGuard || q.batchId !== batch.batchId) return;
            const blocked = new Set(staleCommand(s, q));
            if (!blocked.size) return;
            // Never separate a link graph or its timetable from its move.
            const lost = q.ops.filter(op => q.dateGuard!.together || blocked.has(op.id));
            const rest = q.ops.filter(op => !lost.includes(op));
            if (rest.length && lost.length) {
              keepOthers(s, lost);
              s.outbox.set(q.key, {...q, batchId: undefined, ops: rest,
                dateGuard: {...q.dateGuard, seen: q.dateGuard.seen.filter(t => !blocked.has(t.id))},
                skippedDates: [...(q.skippedDates ?? []), ...blocked]});
            } else {
              refusedCommand(s, q, this.p.now());
              recordDateResult(s, q, q.dateGuard.inverse ? [] : q.ops.map(op => ({opId: op.opId, result: 'kept-other'})));
              s.outbox.delete(q.key);
            }
            s.meta.batch = null;
            reapplyPending(s, this.p.now());
          });
          continue;
        }
      }
      let receipt:TuOpResult[] | undefined;
      let raw:unknown;
      try {raw=await this.request({kind:'apply',batch});}
      catch (error) {
        if(error instanceof ConsentBlocked || error instanceof SaveRefused)throw error;
        if(this.closed)return;
        this.p.network('offline');
        for(const delay of [1500,3000]){
          await this.p.wait(delay);
          if(this.closed)return;
          try{receipt=await this.lookup(batch);}catch(e){
            if(e instanceof ConsentBlocked || e instanceof SaveRefused || e instanceof TerminalReply || e instanceof AuthenticationRequired)throw e;
          }
          if(receipt)break;
        }
        if(receipt) {await this.pull({batch,results:receipt});}
        else {
          if(this.closed || (await this.p.read()).meta.state==='returned')return;
          // Re-enter through lookup and the date check before any replay.
          if (guarded) throw new Error('date receipt pending');
          raw=await this.request({kind:'apply',batch});
        }
      }
      if(!receipt){
        if(this.closed)return;
        if(!isTuApplyResult(raw))throw new Error('apply response');
        if(!raw.ok){
          if(raw.reason==='invalid'){
            if(batch.commands.some(cmd=>cmd.ops.some(op=>op.kind==='task.move' || op.kind==='block.put' || op.kind==='block.delete'))){
              // A previous send of this batch may have reached the server. Its receipt and the current rows take
              // precedence over an envelope error. Until the read succeeds the batch stays intact for recovery.
              const saved=await this.lookup(batch,'wait');
              if(this.closed)return;
              await this.pull(saved?{batch,results:saved}:undefined);
              state=await this.p.read();
              if(this.closed || state.meta.stop)return;
              if(saved){needPull=false;continue;}
            }
            state=await this.p.write('ack',s=>{
              if(s.meta.state==='returned' || s.meta.batch?.batchId!==batch.batchId)return;
              // The envelope failed before the server could give any per-command results.
              for(const q of s.outbox.values())if(q.batchId===batch.batchId){
                refusedCommand(s,q,this.p.now());
                if (q.dateGuard) {
                  recordDateResult(s, q, []);
                  s.outbox.delete(q.key);
                } else holdRejected(s,q,'shape',this.p.now());
              }
              s.meta.batch=null;
              if (!guarded) {
                s.meta.stop='invalid';
                s.meta.invalidApply=true;
              }
              reapplyPending(s,this.p.now());
            });
            if (guarded) continue;
            return;
          }
          await this.fail(raw.reason);
          if(raw.reason==='epoch-mismatch')await this.pull();
          return;
        }
        const v=raw.value;
        if(!completeReceipt(batch,v.results,true))throw new Error('incomplete apply');
        if(v.results.some(r=>r.result==='rejected'))await seriesFirst(true);
        if(v.epoch!==batch.epoch) {await this.p.write('ack',s=>{if(s.meta.state!=='returned')resetGeneration(s,v.epoch,'epoch-mismatch',this.p.now());}); await this.pull();return;}
        if(v.changed===null){await this.pull({batch,results:v.results});}
        else{const rows=v.changed ?? EMPTY;await preloadLinkRule(rows.tasks);await this.p.write('ack',s=>{
          if(s.meta.state==='returned' || s.meta.batch?.batchId!==batch.batchId)return;
          if(received(s,rows,true,this.p.now(),()=>{
          acknowledge(s,batch,v.results,this.p.now(),v.changed ?? undefined);
          rebuild(s,rows,v.conflicts,this.p.now());
          }))this.requested=true;
          resolveQueuedRepeatBases(s,this.p.now());
          s.meta.cursor=Math.max(s.meta.cursor,v.seq);
        });}
      }
      needPull=false;
      this.p.network('ready');
      state=await this.p.read();
      if(state.meta.stop)return;
    }
    // pull detects purge floors even when the previous apply returned a full changed set.
    if(needPull && !this.closed)await this.pull();
    this.backoff=1500;this.p.network('ready');
  }
  private async lookup(batch:TuBatch,partial:'replay'|'wait'='replay'):Promise<TuOpResult[] | undefined> {
    const r=await this.request({kind:'lookup',batchId:batch.batchId});
    if(!isTuLookupResult(r))throw new Error('lookup response');
    if(!r.ok) {await this.fail(r.reason);throw new TerminalReply('lookup failed');}
    const results=r.value?.results;
    if(!r.value)return;
    if(!results || !completeReceipt(batch,results)) {
      if(partial==='replay' && canReplayBatch(batch,this.p.writeExtras,this.p.writeNotes))return;
      throw new Error('incomplete receipt');
    }
    const byId=new Map(results.map(r=>[r.opId,r]));
    return batch.commands.flatMap(cmd=>cmd.ops.map(op=>byId.get(op.opId)!));
  }
}
