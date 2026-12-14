import { changedDates, dateCheck, inverseCheck, staleDates } from './date-guard';
import type { DateGuard } from '../model/store-port';
import { isStage3, occurrenceKey } from '../model/stage3';
import { droppedOwnKeys } from '../model/task-extra';
import { LINK_RULE_RETRY_TEXT, linkNoticeNow, linkRuleNow, loadLinkRule, preloadLinkRule, snapGuardNow, touchesLinkRow, writesDateLink } from './link-rule';
import { onLunarLoaded, preloadLunar } from '../repeat/lunar-loader';
import { folderRepeatOps } from '../repeat/stop-day';
import { endsMilestone, touchesDateLink, TU_COMMAND_OPS } from '../model/task-base';
import { localToday } from '../compute/dates';
import { blockSeen, finishFreedOps, isTimeBlockOp, TIME_BLOCKS_WRITE } from '../model/time-blocks';
import { isSeriesOp } from '../model/anchor-series';
import { loadSeriesRule, seriesFirst, seriesRuleNow, touchesSeries } from './series-rule';
import { ONGOING_WRITE } from '../model/ongoing-read';
import { EVENT_ROW_WRITE } from '../model/event-read';
import { endsEvent, KIND_STALE_TEXT } from '../model/event-read';
import {isValidRecordValues} from '../model/record-extra';
import {checkNoteCapacity,hasPendingHeldNote,noteDraft,organizeHeldNotes,savedNote} from './held-notes';
import type { TuDayMemo } from '../model/stage3';
import { groupValue } from '../model/groups';
import { newCmdId, newDeviceId, newOpId, newTaskId } from '../model/ids';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../model/limits';
import { keyBetween } from '../model/sort-key';
import type { TuOp, TuPutOp, TuPutRow } from '../model/ops';
import { activeHeldOps, heldRetryable, type TuHeldNoteState, type TuSendState, type TuWaitingNote, type TuConsumedInput, type TuDayMemoEdit, type TuHeldCommand, type TuJournalEntry, type TuSaveStatus, type TuStore } from '../model/store-port';
import type { TuDayRecord, TuFolder, TuOccurrence, TuRepeat, TuTask, TuWhen } from '../model/types';
import type { TuOpenValue } from '../model/wire';
import { memoryDatabase, openTuDb, rowKey, type Inverse, type Snapshot, type TuDatabase, type WriteKind } from './idb';
import { journalKey, LineJournal, type TuStorage } from './line-journal';
import { DayMemoDrafts } from './day-memo-drafts';
import { MemoryRows, reapplyPending, value } from './memory-store';
import { dropUnsentSides, enqueue, enqueueDate, freshOps, holdRejected, keepOthers, splitBlockSide, takesBackOf } from './outbox';
import { retryOps } from './held-retry';
import { acceptOpen, isSendStop } from './sync-state';
import { folderHasUnsent } from './folder-unsent';
import { Sender, type TuTransport } from './sender';
import { saveStatus } from './status';
import { coordinate, type TabOptions } from './tabs';
import { applyLocal,commandUndoIndex,forgetOldSettingsUndo,forgetRejectedUndo,rejectedOpIds } from './undo';
import { localOpText,readOwnerStagedDetailOps,type LocalText } from './returned-recovery';

export interface TuStoreOptions {
  owner:string; repeatScope?:TuStore['repeatScope']; transport?:TuTransport; open?:TuOpenValue; database?:TuDatabase;
  indexedDB?:IDBFactory; storage?:TuStorage; tabs?:TabOptions;
  now?:()=>number; online?:()=>boolean; wait?:(ms:number)=>Promise<void>;
  autoSync?:boolean; persist?:()=>Promise<boolean>;
  seriesWrite?:boolean;
  /** Optional test override for REPEAT_EXTRAS_WRITE at send time (defaults to REPEAT_EXTRAS_WRITE). */
  repeatExtrasWrite?:boolean;
  /** Optional test override for PROGRESS_NOTES_WRITE at send time (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?:boolean;
  /** Optional test override for ONGOING_WRITE at send time (defaults to ONGOING_WRITE). */
  ongoingWrite?:boolean;
  /** Optional test override for TIME_BLOCKS_WRITE (defaults to TIME_BLOCKS_WRITE): off, a block command is refused at commit. */
  timeBlocksWrite?:boolean;
  /** Says a refusal the store makes on its own to the person (the app's snackbar), e.g. LINK_RULE_RETRY_TEXT. */
  notify?:(say:{text:string})=>void;
}
export interface TuActiveStore extends TuStore {
  readonly account: {epoch:number;cursor:number;state:Snapshot['meta']['state']};
  sendWatchKey?(firstOpId:string):number|undefined;
  localUnsentText():LocalText[];
  flush():Promise<void>;
  hasUnsentForPublish(folderId?:string):Promise<boolean>;
  close():void;
}
const equal=(a:unknown,b:unknown)=>a===b || JSON.stringify(a)===JSON.stringify(b);
function browserStorage(): TuStorage | undefined {
  try{return globalThis.localStorage;}catch{return undefined;}
}
function holdOld(s:Snapshot,ops:readonly TuOp[],at:number){
  const cmdId=newCmdId();
  s.held.set(cmdId,{cmdId,key:++s.meta.serial,ops:[...ops],heldAt:at,reason:'epoch-mismatch',previousEpoch:true});
}
function holdJournal(s:Snapshot,entries:Map<string,TuJournalEntry>){
  for(const [key,e] of entries){
    const memo=key.startsWith('memo:'),id=memo?key.slice(5):key;
    const h={opId:newOpId(),id,at:e.at};
    const op:TuOp=memo?{...h,kind:'task.set',base:e.base,group:'memo',value:{memo:e.text}}:
      {...h,kind:'task.put',row:{...e.place,title:e.text}};
    holdOld(s,[op],e.at);
  }
}
function holdTitleSource(s:Snapshot,journalId:string,entry:TuJournalEntry){
  // The transaction can finish just before the process stops, leaving this same journal entry on disk.
  if([...s.held.values()].some(h=>!h.previousEpoch && h.heldAt===entry.at &&
    h.source?.journalId===journalId && h.source.text===entry.text))return false;
  const cmdId=newCmdId();
  s.held.set(cmdId,{cmdId,key:++s.meta.serial,reason:'title-limit',heldAt:entry.at,
    ops:[],source:{journalId,text:entry.text}});
  return true;
}
function applyTrackedCheck(
  s:Snapshot,
  chunk:readonly TuOp[],
  apply:()=>void,
):{opId:string;ids:string[]}|null{
  const candidates:Array<{kind:'task';id:string}|{kind:'occ';id:string;key:string}>=[];
  for(const op of chunk){
    if((op.kind==='task.set' && op.group==='done' && op.value.status==='done') || (op.kind==='record.put' && !op.undoOf)){
      const prev=value<TuTask>(s,'task',op.id);
      if(prev && !prev.deleted_at && prev.status!=='done')candidates.push({kind:'task',id:op.id});
    }else if(op.kind==='occ.put'){
      const prevRep=value<TuRepeat>(s,'repeat',op.id);
      const key=occurrenceKey(op.id,op.day);
      const prevOcc=value<TuOccurrence>(s,'occurrence',key);
      if(prevRep && !prevRep.deleted_at && (!prevOcc || (!prevOcc.deleted_at && prevOcc.status!=='done'))){
        candidates.push({kind:'occ',id:op.id,key});
      }
    }
  }
  apply();
  if(!candidates.length || !chunk[0]?.opId)return null;
  const checkedIds=new Set<string>();
  for(const c of candidates){
    if(c.kind==='task'){
      const next=value<TuTask>(s,'task',c.id);
      if(next && !next.deleted_at && next.status==='done')checkedIds.add(c.id);
    }else{
      const next=value<TuOccurrence>(s,'occurrence',c.key);
      if(next && !next.deleted_at && next.status==='done')checkedIds.add(c.id);
    }
  }
  return checkedIds.size>0?{opId:chunk[0].opId,ids:[...checkedIds]}:null;
}
/** Pull cadence for a visible page: every 8 s while used, about once a minute after 10 minutes without an edit. */
export const TU_ACTIVE_POLL_MS=8_000,TU_IDLE_POLL_MS=60_000,TU_IDLE_AFTER_MS=600_000;
export async function createTuStore(options:TuStoreOptions):Promise<TuActiveStore>{
  if(!options.owner.trim())throw new TypeError('owner');
  const now=options.now ?? Date.now;
  const online=options.online ?? (()=>globalThis.navigator?.onLine!==false);
  let db=options.database;
  if(!db) {try{db=await openTuDb(options.owner,options.indexedDB ?? globalThis.indexedDB);}
    catch{db=memoryDatabase();}}
  const database=db;
  const storage=options.storage ?? browserStorage();
  const journal=new LineJournal(journalKey(options.owner),storage);
  const memory=new MemoryRows();
  const opt=options.open;
  let dayDrafts!:DayMemoDrafts;
  const preserveDayDrafts=(s:Snapshot)=>{
    const drafts=dayDrafts.all();
    for(const {id,body,base} of drafts){
      holdOld(s,[{id,opId:newOpId(),at:now(),kind:'memo.set',base,value:{body}}],now());
    }
    return drafts;
  };
  let savedOld:Map<string,TuJournalEntry>|undefined,oldDayDrafts:readonly TuDayMemoEdit[]=[];
  let snapshot=await database.change('meta',s=>{
    organizeHeldNotes(s);
    // 저장 믿음 (12/1, Codex r2): a refusal held before this rule leaves the undo history too.
    const refused=[...s.held.values()].filter(h=>!h.previousEpoch);
    for(const h of refused)forgetRejectedUndo(s,h);
    // Pre-fix folder repairs kept only the replacement IDs in sources / takesBack.
    keepOthers(s,refused.flatMap(h=>h.ops));
    // fix4 (Codex fix3 closure P0, upgrade.json): history kept by a build before fix3 (next14d, fix2) has no sources, so
    // keepOthers cannot take out the op that would undo what the server kept for another device. It is not undoable: it
    // leaves the history here. Commands already queued go as they are.
    s.meta.undo=s.meta.undo.filter(e=>!!e.sources);
    forgetOldSettingsUndo(s);
    if(!s.meta.deviceId)s.meta.deviceId=newDeviceId();
    dayDrafts=new DayMemoDrafts(options.owner,s.meta.deviceId,storage,
      Array.from(s.rows.values()).flatMap(r=>r.kind==='dayMemo'?[r.id]:[]));
    if(opt){
      const generation=s.meta.generation;
      acceptOpen(s,opt,now());
      if(s.meta.generation!==generation){
        savedOld=journal.entries();holdJournal(s,savedOld);oldDayDrafts=preserveDayDrafts(s);
      }
    }
  });
  // Older builds persisted a refused move's date or a folder assignment over a deleted task.
  // Rebuilding replays unrelated edits too. Register their decisions outside the IndexedDB transaction.
  const needsReplay=(s:Snapshot)=>[...s.held.values()].some(h=>!h.previousEpoch &&
    (h.reason==='move-rejected' || h.ops.some(op=>{
      if(op.kind==='task.move')return true;
      if(op.kind!=='task.set' || op.group!=='folder')return false;
      const server=s.rows.get(rowKey('task',op.id))?.local?.server as TuTask|null|undefined;
      return !!server?.deleted_at;
    })));
  if(needsReplay(snapshot)){
    const pendingOps=[...snapshot.outbox.values(),...[...snapshot.held.values()].filter(h=>!h.previousEpoch)].flatMap(q=>q.ops);
    const ready=await Promise.all([
      pendingOps.some(o=>o.kind==='task.ongoing') && import('../model/ongoing'),
      pendingOps.some(o=>o.kind==='task.kind') && import('../model/event'),
      pendingOps.some(isSeriesOp) && loadSeriesRule(),
    ]).then(()=>true,()=>false);
    // If a lazy chunk is unavailable offline, keep the cached edits intact for the next open.
    if(ready)snapshot=await database.change('meta',s=>{if(needsReplay(s))reapplyPending(s,now());});
  }
  if(database.durable && savedOld)for(const [id,e] of savedOld)journal.clear(id,e);
  if(database.durable)for(const draft of oldDayDrafts)dayDrafts.clear(draft);
  if(database.durable && !savedOld && snapshot.meta.state==='moved')for(const draft of dayDrafts.all()){
    if(value<TuDayMemo>(snapshot,'dayMemo',draft.id)?.body===draft.body)dayDrafts.clear(draft);
  }
  memory.replace(snapshot,false);
  preloadLinkRule(memory.getTasks());
  // 날짜 미정 일정 보관 (G-02): an account with a series, or a series op waiting to go, gets its rule and decision ahead.
  const seriesQueued=(s:Snapshot)=>[...s.outbox.values(),...s.held.values()].some(q=>q.ops.some(isSeriesOp));
  void seriesFirst(memory.getAnchorSeries().length>0 || seriesQueued(snapshot));
  // 음력 반복 (S3a, G-02): the lunar table loads only for an account with a live lunar repeat; once in, the repeats are
  // published again so each lunar series shows its days.
  const offLunar=onLunarLoaded(()=>memory.republishRepeats());
  preloadLunar(memory.getRepeats());
  let closed=false,writeFailed=false,lastActivity=now(),activeEdit='',editSession='';
  const lifetime=new AbortController();
  let network:'ready'|'offline'|'auth'='ready';
  let flushing:Promise<void>|undefined;
  let sender:Sender|undefined;
  const timers=new Map<string,ReturnType<typeof setTimeout>>();
  const composing=new Set<string>(), consumed=new Map<string,TuJournalEntry>();
  const inputWrites=new Map<string,{entry:TuJournalEntry;promise:Promise<void>}>();
  const memoWrites=new Map<TuDayMemoEdit,Promise<void>>();
  const listeners=new Set<()=>void>();
  const pending=new Map<symbol,{ops:readonly TuOp[];journalCreate?:TuPutOp}>();
  let held:readonly TuHeldCommand[]=[...snapshot.held.values()];
  let heldPending='';
  let status:TuSaveStatus={state:'saved',count:0};
  const initialNotice=snapshot.meta.syncNotice?.id;
  // 일정 줄 (event-fix 20261215): a 할 일 ↔ 일정 command the server refused (store/sender dropped it) is said once, as the
  // workspace notice; one from before this store opened is not said again.
  let kindStaleSeen=snapshot.meta.kindStale?.id;
  let notice=snapshot.meta.syncNotice?.id===initialNotice?null:snapshot.meta.syncNotice??null;
  const auto=options.autoSync!==false;
  let unsent=false;
  let receiptNotice:ReturnType<typeof setTimeout>|undefined;
  let lateBatchId:string|undefined;
  let waitingCache:{snapshot:Snapshot;notes:readonly TuWaitingNote[]}|undefined;
  let lastCheck:{opId:string;ids:string[]}|null=null;
  function watchReceipt(batch:Snapshot['meta']['batch']) {
    clearTimeout(receiptNotice);
    lateBatchId=undefined;
    if(batch)receiptNotice=setTimeout(()=>{
      lateBatchId=batch.batchId;
      refreshStatus(true);
    },15000);
  }
  const heldNoteMode=():'sending'|'waiting'=>!online() || network!=='ready' || snapshot.meta.stop ? 'waiting' : 'sending';
  const refreshStatus=(draftChanged=false)=>{
    const nextHeld=[...snapshot.held.values()].sort((a,b)=>a.key-b.key);
    const changedHeld=!equal(held,nextHeld);
    if(changedHeld)held=nextHeld;
    // A later extra snapshot cannot certify that a copy-only move draft's text was saved.
    const heldCount=held.filter(h=>h.reason==='move-rejected' || h.source || activeHeldOps(h).length || noteDraft(h)).length;
    let next=saveStatus(writeFailed || network==='auth' || !database.durable || !storage || journal.failed || dayDrafts.failed || !!snapshot.meta.stop,
      heldCount,memory.getConflicts().length,online(),
      [...snapshot.outbox.values()],journal.entries().size + pending.size,network==='offline');
    if(isSendStop(snapshot.meta.stop))next.stopped=snapshot.meta.stop;
    if(snapshot.meta.unconfirmedBatches?.length)next.unconfirmed=snapshot.meta.unconfirmedBatches.reduce((n,b)=>n+b.commands.length,0);
    else if(snapshot.meta.batch && snapshot.meta.batch.batchId===lateBatchId)next.unconfirmed=snapshot.meta.batch.commands.length;
    const ongoingWaiting=[...snapshot.outbox.values()].filter(q=>!q.batchId && q.ops.some(op=>op.kind==='task.ongoing')).length;
    if(ongoingWaiting && next.state==='saving')next.ongoingWaiting=ongoingWaiting;
    if(next.state==='saved' && dayDrafts.all().length)next={state:'memo-draft',count:dayDrafts.all().length};
    const nextNotice=snapshot.meta.syncNotice?.id===initialNotice?null:snapshot.meta.syncNotice??null;
    const noticeChanged=notice?.id!==nextNotice?.id;
    const kindStale=snapshot.meta.kindStale;
    if(kindStale && kindStale.id!==kindStaleSeen){
      kindStaleSeen=kindStale.id;
      // After the screen's own notice for the change (one notice at a time: this one is left on screen).
      if(typeof window!=='undefined')setTimeout(()=>window.dispatchEvent(new CustomEvent('flowme:v4-snack',{detail:{text:KIND_STALE_TEXT}})),40);
    }
    if(noticeChanged)notice=nextNotice;
    const stagedDetailCount=readOwnerStagedDetailOps(options.owner,snapshot.meta.deviceId,storage).length;
    const nextUnsent=!!(snapshot.outbox.size||journal.entries().size||dayDrafts.all().length||pending.size||stagedDetailCount||heldCount||writeFailed||journal.failed||dayDrafts.failed);
    const changedUnsent=nextUnsent!==unsent;unsent=nextUnsent;
    const heldMode=heldNoteMode();
    const nextHeldPending=[...snapshot.outbox.values()]
      .flatMap(q=>q.resolvesHeld?[q.resolvesHeld]:[])
      .sort()
      .map(id=>id+':'+heldMode)
      .join(',');
    const changedHeldPending=nextHeldPending!==heldPending;
    if(changedHeldPending)heldPending=nextHeldPending;
    const stateChanged=!equal(status,next);
    if(stateChanged)status=next;
    if(stateChanged||changedHeld||changedHeldPending||noticeChanged||changedUnsent||draftChanged)listeners.forEach(fn=>fn());
  };
  const show=(s:Snapshot,remote:boolean,owned?:ReadonlySet<string>)=>{
    if(closed)return;
    const stateChanged=snapshot.meta.state!==s.meta.state || !equal(snapshot.meta.recordReceipts,s.meta.recordReceipts) || !equal(snapshot.meta.dateReceipts,s.meta.dateReceipts);
    if(snapshot.meta.batch?.batchId!==s.meta.batch?.batchId)watchReceipt(s.meta.batch);
    snapshot=s;
    if(pending.size){
      const projection={...s,rows:new Map(s.rows),meta:{...s.meta}};
      for(const entry of pending.values())applyLocal(projection,entry.ops,now(),false);
      memory.replace(projection,remote,owned);
    } else memory.replace(s,remote,owned);
    if(remote && !linkRuleNow())preloadLinkRule(memory.getTasks());
    if(remote)void seriesFirst(memory.getAnchorSeries().length>0);
    preloadLunar(memory.getRepeats());
    refreshStatus(stateChanged);
  };
  const tabOptions=options.tabs ?? {locks:globalThis.navigator?.locks,
    channel:typeof window!=='undefined' && typeof BroadcastChannel==='function' ? name=>new BroadcastChannel(name) : undefined};
  const tabs=await coordinate(options.owner,database,()=>{
    if(!closed)void database.read().then(s=>{show(s,true);if(auto && s.outbox.size)sender?.schedule();}).catch(()=>{writeFailed=true;refreshStatus();});
  },{...tabOptions,now});
  const writable=()=>!closed && !tabs.readOnly && snapshot.meta.state==='moved';
  async function write(kind:WriteKind,work:(s:Snapshot)=>void,localToken?:symbol,onCommitted?:()=>void):Promise<Snapshot>{
    let ids:string[]=[];
    let holdsChanged=false;
    let oldDrafts:Map<string,TuJournalEntry>|undefined;
    let oldMemos:readonly TuDayMemoEdit[]=[];
    try{
      const s=await database.change(kind,state=>{
        if(kind==='local')tabs.assertWriter(state);
        const before=new Map(state.rows);
        const heldCount=state.held.size;
        const generation=state.meta.generation;
        work(state);
        holdsChanged=state.held.size!==heldCount;
        if(state.meta.generation!==generation){oldDrafts=journal.entries();holdJournal(state,oldDrafts);oldMemos=preserveDayDrafts(state);}
        ids=[...new Set([...before.keys(),...state.rows.keys()])].filter(k=>before.get(k)!==state.rows.get(k));
      });
      if(database.durable && oldDrafts)for(const [id,e] of oldDrafts){journal.clear(id,e);stopTimer(id);composing.delete(id);}
      if(database.durable)for(const memo of oldMemos)dayDrafts.clear(memo);
      if(localToken)pending.delete(localToken);
      if(database.durable)writeFailed=false;
      onCommitted?.();
      show(s,kind!=='local',kind==='local'?new Set(ids.filter(k=>k.startsWith('task:')).map(k=>k.slice(5))):undefined);
      if(!closed && (kind!=='meta'||ids.length||holdsChanged))tabs.changed(ids);
      return s;
    }catch(e){
      // A failed local transaction (IndexedDB quota…) leaves no optimistic value behind: memory goes back to the last stored
      // snapshot plus the commits still in flight, so the same change can be made again (Codex r3, 끝낼 때 한 줄 v2).
      const failed=localToken?pending.get(localToken):undefined;
      if(localToken)pending.delete(localToken);
      if(failed)show(snapshot,false,new Set(failed.ops.map(op=>op.id)));
      if (!(e instanceof Error && e.message === 'date-changed')) writeFailed=true;
      refreshStatus();throw e;
    }
  }
  const stopTimer=(id:string)=>{clearTimeout(timers.get(id));timers.delete(id);};
  function syncAfterInput(){
    if(!auto || !sender)return;
    if(globalThis.document?.visibilityState==='hidden')background(sender.flush());
    else sender.schedule();
  }
  function losesUnknownOwnValues(op:TuOp):boolean{
    const o=op as unknown as {kind:string;id:string;group?:string;day?:string;value?:Record<string,unknown>;row?:Record<string,unknown>};
    const after=(o.kind==='task.set'&&o.group==='extra')||o.kind==='occ.put'?o.value
      :o.kind==='task.put'||o.kind==='repeat.put'||o.kind==='repeat.split'?o.row:undefined;
    if(!after||typeof after!=='object'||!Object.hasOwn(after,'own_values'))return false;
    const next=after.own_values;
    if(o.kind==='occ.put'){
      if(next===null||typeof o.day!=='string')return false; // null: back to the series' values, on purpose
      return droppedOwnKeys(value<TuOccurrence>(snapshot,'occurrence',occurrenceKey(o.id,o.day))?.ext?.own_values,next).length>0;
    }
    const prior=o.kind.startsWith('task.')?value<TuTask>(snapshot,'task',o.id)?.own_values:value<TuRepeat>(snapshot,'repeat',o.id)?.own_values;
    return droppedOwnKeys(prior,next).length>0;
  }
  async function commit(asked:readonly TuOp[],input?:TuConsumedInput,logUndo=true,edit?:string,track?:(cmdId:string)=>void,replacesHeld?:string,guard?:DateGuard){
    if(!writable())throw new Error('read-only');
    if(!asked.length)throw new RangeError('command size');
    // 묶음 v1.4 이어진 날짜 (compute/linked-dates.ts): every command passes here, so a date set by hand drops its link, a
    // moved base takes its followers along and a deleted one fixes them, in the same command (one undo entry, one send).
    // The rule loads apart (store/link-rule, G-02). Before it has loaded, only a command on a link's rows waits for it; if
    // it cannot be loaded that command alone is refused, nothing changed (Codex int-v14 r2 FIX 3). Any other command goes on
    // at once: the rule would add nothing to it.
    const observedBlocks = guard ? memory.getTimeBlocks?.() ?? [] : [];
    const today=asked.find((op):op is Extract<TuOp,{kind:'task.move'}>=>op.kind==='task.move')?.today ?? localToday();
    let rule=linkRuleNow();
    // 끝이 있는 폴더 (store/snap-guard): a snap (a link written next to a move) waits for it too: the snap check comes with it.
    if(!rule && (touchesLinkRow(asked,memory.getTasks()) || writesDateLink(asked) && asked.some(op=>op.kind==='task.move'))){
      try{rule=await loadLinkRule();}
      catch{if(options.notify)options.notify({text:LINK_RULE_RETRY_TEXT});throw new RangeError('link-rule-unavailable');}
      if(!writable())throw new Error('read-only');
    } else if(!rule && writesDateLink(asked))void loadLinkRule().catch(()=>{});
    const linked=rule ? rule(asked,memory.getTasks(),today,now()) : [];
    // 끝이 있는 폴더 v1.2: a hand move that took a task off its 기준 날 says so once saved (store/unlink-notice).
    // Codex a5fab5b5 FIX 5 (G-02): it loads with the rule (store/link-rule); a command the rule added nothing to needs none.
    const notice=linked.length?linkNoticeNow():null;
    const unlinked=notice?notice.unlinkNotice(asked,linked,id=>memory.getTask(id)):null;
    // B 1단계: 끝내기 from any screen empties that task's time still ahead, in the same command (one undo brings it back).
    // fix1 P1-3: 끝내기 is endsTask's one rule (끝냄, or a record that ends it: the circle, a goal reached, 여기까지).
    const freed=(options.timeBlocksWrite??TIME_BLOCKS_WRITE)?finishFreedOps(asked,memory.getTimeBlocks?.() ?? [],now(),
      {getTask:id=>memory.getTask(id),getDayRecords:id=>memory.getDayRecords(id)}):[];
    let planned=linked.length||freed.length?[...asked,...linked,...freed]:asked;
    // 시간 조각 T1 (read step): no block command enters the outbox while the switch is off.
    if(!(options.timeBlocksWrite??TIME_BLOCKS_WRITE) && planned.some(isTimeBlockOp))throw new RangeError('time-blocks-off');
    // 날짜 미정 일정 보관 (store/series-rule): a moved or deleted 이정표 takes its series' repeats along, in this command; a
    // command holding a series op waits for the rule too (it brings the series decision and undo, G-02). Whether a series may
    // be written is the server's switch alone (r4 rule 7): a refused command waits in 저장 못 한 변경.
    const series=memory.getAnchorSeries(), seriesOps=planned.some(isSeriesOp);
    if(series.length || seriesOps){
      let seriesRule=seriesRuleNow();
      if(!seriesRule && (seriesOps || touchesSeries(planned,series))){
        try{seriesRule=await loadSeriesRule();}
        catch{if(options.notify)options.notify({text:LINK_RULE_RETRY_TEXT});throw new RangeError('link-rule-unavailable');}
        if(!writable())throw new Error('read-only');
      }
      const more=seriesRule&&series.length?seriesRule(planned,memory,today,now()):[];
      if(more.length)planned=[...planned,...more];
    }
    // An own_values this build cannot fully read (a newer build's key) is never rewritten without that key (Codex r2 FIX 2).
    if(planned.some(losesUnknownOwnValues))throw new RangeError('unknown-fields');
    // P2: an 이정표 is never finished, from any screen, batch or record (model/task-base endsMilestone).
    if(planned.some(op=>endsMilestone(op as never,memory.getTask(op.id)?.own_values)))throw new RangeError('milestone-no-check');
    // 일정 줄 2a: an 일정 has no 끝냄 either (the stored marker, whatever the screen flag says).
    if(planned.some(op=>endsEvent(op as never,memory.getTask(op.id))))throw new RangeError('milestone-no-check');
    // Split/merge may have been planned against our newly typed row while its first write was still in flight.
    const journalCreate=input && [...pending.values()].find(p=>p.journalCreate?.id===input.id)?.journalCreate;
    // 이어진 날짜 are all or nothing on the server (model/task-base touchesDateLink): such a command is never split into
    // TU_COMMAND_OPS pieces, it is refused before anything changes. So is one holding a series op (r3 rule 2, Codex r2 #3:
    // a folder delete and its series detach go together or not at all).
    if(planned.length+(journalCreate?1:0)>TU_COMMAND_OPS && (planned.some(isSeriesOp) || touchesDateLink(planned,id=>memory.getTask(id)?.own_values)))
      throw new RangeError('linked-too-many');
    // A family delete covers children as well as its parent. Capture the observed account cursor at the gesture.
    if (guard) {
      if (planned.length > TU_COMMAND_OPS) throw new RangeError('linked-too-many');
      // An I3 date gesture must never write a stale snapshot of the task's other fields.
      if (planned.some(op => op.kind === 'task.set' && op.group === 'extra')) throw new RangeError('date-link-edit');
      planned = planned.map(op => {
        if (op.kind !== 'block.delete' || op.base) return op;
        const slot = observedBlocks.find(b => b.id === op.id && !b.deleted_at);
        if (!slot) throw new Error('date-changed');
        return {...op, base: blockSeen(slot)};
      });
      if (changedDates(guard.rows, memory.getTask).length || guard.validate?.() === false) throw new Error('date-changed');
    }
    const ops=planned.map(op=>op.kind==='task.delete'?{...op,base:snapshot.meta.cursor}:op);
    const token=Symbol();
    const generation=snapshot.meta.generation;
    if(input){stopTimer(input.id);consumed.set(input.id,input.entry);}
    if (!guard) {
      pending.set(token,{ops});
      show(snapshot,false,new Set(ops.map(op=>op.id)));
    }
    let trackedId='';
    try{
      let checkedCommand:{opId:string;ids:string[]}|null=null;
      await write('local',s=>{
        checkedCommand=null;trackedId='';
        if (guard && (s.meta.generation !== generation || guard.validate?.() === false ||
          changedDates(guard.rows, id => value<TuTask>(s, 'task', id)).length)) throw new Error('date-changed');
        if(s.meta.generation!==generation){holdOld(s,ops,now());return;}
        // next22 FIX 1d: the refused command this one carries goes in this same write (as 버리기 would: what was queued
        // behind it goes too, and the view is read again without it before this one is laid on).
        const replaced=replacesHeld?s.held.get(replacesHeld):undefined;
        if(replaced && !replaced.source && !replaced.previousEpoch){
          s.held.delete(replacesHeld!);
          dropUnsentSides(s,replacesHeld!,now());
          reapplyPending(s,now());
        }
        // What the link rule added, for a later 다시 시도 (store/snap-guard retryWithRule works it out again).
        if(linked.length)s.meta.ruleOps=[...(s.meta.ruleOps??[]),...linked.map(op=>op.opId)].slice(-5000);
        // If that first transaction aborted, restore its create as part of this structural change.
        const needsCreate=journalCreate && !value<TuTask>(s,'task',journalCreate.id) &&
          !ops.some(op=>op.id===journalCreate.id && op.kind==='task.put');
        const changes=needsCreate?[journalCreate,...ops]:ops;
        const group=changes.length>TU_COMMAND_OPS?newCmdId():undefined;
        for(let i=0;i<changes.length;i+=TU_COMMAND_OPS){
          const chunk=changes.slice(i,i+TU_COMMAND_OPS);
          checkNoteCapacity(s,chunk);
          const guardIds = guard && new Set([...guard.rows.map(t => t.id), ...chunk.filter(op => op.kind.startsWith('task.')).map(op => op.id)]);
          const before = guardIds && dateCheck(s, guardIds, chunk);
          const top=s.meta.undo.at(-1);
          const tracked=logUndo
            ? applyTrackedCheck(s,chunk,()=>applyLocal(s,chunk,now(),logUndo,edit,!!guard))
            : (applyLocal(s,chunk,now(),logUndo,edit),null);
          const entry=s.meta.undo.at(-1);
          if(group && entry && entry!==top)entry.group=group;
          if(tracked)checkedCommand=tracked;
          // One change, one undo entry and one local step; on the wire its block side follows its task side (outbox.ts).
          // A command holding a series op is never split (r4 rule 2, Codex r3 P0-03): it goes, is held or is dropped whole.
          // 끝이 있는 폴더 (store/snap-guard): a snap is watched; a first one goes after its move.
          // This device's own change of a watched task or its 기준 날 is the new premise.
          if(s.meta.snapWatch)s.meta.snapWatch=s.meta.snapWatch.filter(w=>!chunk.some(op=>op.id===w.id||op.id===w.base));
          if (before && guardIds) {
            trackedId = enqueueDate(s, chunk, now(), before);
            if (entry && entry !== top) {
              entry.dateGuard = inverseCheck(dateCheck(s, guardIds, chunk), entry.ops);
              entry.dateCommand = trackedId;
            }
            continue;
          }
          const snapSplit=rule && !chunk.some(isSeriesOp) ? snapGuardNow()?.prepareSnaps(s,chunk) : null;
          const split=chunk.some(isSeriesOp)?null:snapSplit ?? splitBlockSide(chunk);
          if(split){const lead=enqueue(s,split[0],now(),false);enqueue(s,split[1],now(),false,lead.cmdId);}
          else if(track){
            // 시각 알림 r3 규칙 4: its own receipt, kept with the command (sender.ts acknowledge), never merged into another.
            const q=enqueue(s,chunk,now(),false);
            s.outbox.set(q.key,{...q,trackReceipt:true});trackedId=q.cmdId;
          }
          else enqueue(s,chunk,now(),changes.length<=TU_COMMAND_OPS);
        }
      },token,()=>{if(checkedCommand)lastCheck=checkedCommand;});
      if(input && database.durable)journal.clear(input.id,input.entry);
    } finally {
      if(input && equal(consumed.get(input.id),input.entry))consumed.delete(input.id);
      refreshStatus();
    }
    if (guard && trackedId) guard.queued(trackedId);
    if(track && trackedId)track(trackedId);
    if(!guard && unlinked && logUndo && notice)notice.announceUnlink(unlinked,asked[0].opId);
    syncAfterInput();
  }
  const head=(id:string)=>({id,at:now(),opId:newOpId()});
  const base=(id:string)=>memory.getTask(id)?.seq ?? 0;
  function saveInput(id:string,entry:TuJournalEntry,session?:string):Promise<void>{
    const writing=inputWrites.get(id);
    if(writing && equal(writing.entry,entry))return writing.promise;
    if(!writable()||equal(consumed.get(id),entry))return Promise.resolve();
    const promise=persistInput(id,entry,session).finally(()=>{
      if(inputWrites.get(id)?.promise===promise)inputWrites.delete(id);
    });
    inputWrites.set(id,{entry,promise});
    return promise;
  }
  async function persistInput(id:string,entry:TuJournalEntry,session?:string){
    const memo=id.startsWith('memo:');
    const generation=snapshot.meta.generation;
    const taskId=memo?id.slice(5):id;
    const titles=memo?[]:entry.text.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').split('\n');
    const lines=titles.map(title=>clipTuText(title,TU_TITLE_LIMIT));
    // Expose the same pending create to Enter/Backspace that a regular commit shows synchronously.
    // The transaction below still checks the current database row before deciding whether to create it.
    const journalCreate:TuPutOp|undefined=lines.length===1 && lines[0] && entry.base===0 && !memory.getTask(id)
      ? {...head(id),kind:'task.put',at:entry.at,row:{...entry.place,title:lines[0]}} : undefined;
    const token=journalCreate?Symbol():undefined;
    consumed.set(id,entry);
    if(token && journalCreate){pending.set(token,{ops:[journalCreate],journalCreate});show(snapshot,false,new Set([id]));}
    try {
      await write('local',s=>{
        if(s.meta.generation!==generation){holdJournal(s,new Map([[id,entry]]));return;}
        const existing=value<TuTask>(s,'task',taskId);
        if(memo){
          const text=entry.text.replace(/\u0000/g,'') || null;
          if(existing && existing.memo===text)return;
          const op:TuOp={...head(taskId),kind:'task.set',base:entry.base,at:entry.at,group:'memo',value:{memo:text}};
          applyLocal(s,[op],now(),true,session);enqueue(s,[op],now());return;
        }
        if(lines.some((line,index)=>line!==titles[index])){
          const newlyRecovered=holdTitleSource(s,id,entry);
          if(!newlyRecovered)return;
        }
        if(lines.length===1 && (existing?existing.title===lines[0]:entry.base===0 && !lines[0]))return;
        const ops:TuOp[]=[];
        const isHeldCreate=existing && s.rows.get(rowKey('task',id))?.local?.server===null &&
          [...s.held.values()].some(h=>!h.previousEpoch && activeHeldOps(h).some(op=>op.kind==='task.put' && op.id===id)) &&
          ![...s.outbox.values()].some(q=>q.ops.some(op=>op.kind==='task.put' && op.id===id));
        if(isHeldCreate)ops.push({...head(id),kind:'task.put',at:entry.at,row:{...entry.place,title:lines[0],memo:existing.memo,due_date:existing.due_date}});
        else if(existing || entry.base>0)ops.push({...head(id),kind:'task.set',base:entry.base,at:entry.at,group:'title',value:{title:lines[0]}});
        else if(lines[0])ops.push(journalCreate ?? {...head(id),kind:'task.put',at:entry.at,row:{...entry.place,title:lines[0]}});
        let order=entry.place.sort_key;
        for(const title of lines.slice(1))if(title){
          order=keyBetween(order,null,s.meta.deviceId.slice(-2)) ?? order;
          ops.push({...head(newTaskId()),kind:'task.put',at:entry.at,row:{...entry.place,sort_key:order,title}});
        }
        for(let i=0;i<ops.length;i+=500) {
          const chunk=ops.slice(i,i+500);
          applyLocal(s,chunk,now(),true,session);enqueue(s,chunk,now());
        }
      },token);
      if(database.durable)journal.clear(id,entry);
    } catch(error) {
      if(token)show(snapshot,false,new Set([id]));
      throw error;
    } finally {
      if(equal(consumed.get(id),entry))consumed.delete(id);
      refreshStatus();
    }
    syncAfterInput();
  }
  async function saveSettledJournal(){
    if(writable())for(const [id,e] of journal.entries())if(!composing.has(id)){
      stopTimer(id);await saveInput(id,e,activeEdit===id?editSession:undefined);
    }
  }
  const background=(p:Promise<unknown>)=>void p.catch(()=>{writeFailed=true;refreshStatus();});
  if(options.transport && database.durable){
    // 날짜 미정 일정 보관 (G-02): a queued series op waits for its decision before the answer is read back over it.
    sender=new Sender({read:()=>database.read(),write,lead:work=>tabs.lead(async()=>{await seriesFirst(seriesQueued(snapshot));await work();}),online,
      now,autoSync:auto,wait:options.wait ?? (ms=>new Promise(resolve=>setTimeout(resolve,ms))),transport:options.transport,
      network:state=>{network=state;refreshStatus();},writeExtras:options.repeatExtrasWrite,writeNotes:options.progressNotesWrite,writeOngoing:options.ongoingWrite});
  // '하는 중' 1단계: with the switch on, its command module loads (and registers) off the initial path; until then a queued
  // one waits in the outbox.
  if(options.ongoingWrite??ONGOING_WRITE)void import('../model/ongoing').catch(()=>{});
  if(EVENT_ROW_WRITE)void import('../model/event').catch(()=>{});
  }
  function endEdit(id:string) {
    stopTimer(id);composing.delete(id);
    const e=journal.entries().get(id);
    const lastWrite=e?saveInput(id,e,activeEdit===id?editSession:undefined):undefined;
    if(lastWrite)background(lastWrite);
    if(activeEdit===id){activeEdit='';editSession='';memory.end(lastWrite);}
    if(auto)sender?.schedule();
  }
  function hasUnsent(s:Snapshot,folderId?:string){
    let unreadable=false;
    const staged=readOwnerStagedDetailOps(options.owner,s.meta.deviceId,storage,()=>{unreadable=true;});
    const lines=journal.entries();
    if(writeFailed || unreadable || journal.failed || dayDrafts.failed || dayDrafts.all().length)return true;
    if(!s.outbox.size && !s.held.size && !lines.size && !pending.size && !staged.length)return false;
    return !folderId || folderHasUnsent(folderId,s,lines,pending.values(),staged);
  }
  const api:TuActiveStore={
    owner:options.owner,closeSignal:lifetime.signal,repeatScope:options.repeatScope,seriesWrite:options.seriesWrite,
    get account(){return {epoch:snapshot.meta.epoch,cursor:snapshot.meta.cursor,state:snapshot.meta.state};},
    localUnsentText(){
      const lines:LocalText[]=[...journal.entries()].map(([id,e])=>({id:'journal:'+id,text:e.text}));
      for(const d of dayDrafts.all())lines.push({id:'memo:'+d.id,text:d.body});
      const seenOps=new Set<string>();
      const addOp=(op:TuOp)=>{
        if(seenOps.has(op.opId))return;
        seenOps.add(op.opId);
        const entry=localOpText(op);
        if(entry)lines.push(entry);
      };
      for(const q of [...snapshot.outbox.values(),...snapshot.held.values(),...pending.values()]){
        if('recoveryNote' in q && q.recoveryNote!==undefined)lines.push({id:'undo:'+q.cmdId,text:q.recoveryNote});
        if('source' in q && q.source)lines.push({id:'journal:'+q.source.journalId,text:q.source.text});
        for(const op of q.ops)addOp(op);
      }
      for(const op of readOwnerStagedDetailOps(options.owner,snapshot.meta.deviceId,storage))addOp(op);
      return lines;
    },
    get deviceId(){return snapshot.meta.deviceId;},get durable(){return database.durable;},get readOnly(){return !writable();},
    getTask:memory.getTask,getTasks:memory.getTasks,getFolders:memory.getFolders,getDayRecords:memory.getDayRecords,
    getConflicts:memory.getConflicts,subscribe:memory.subscribe,subscribeTask:memory.subscribeTask,
    getHasUnsent:folderId=>folderId?hasUnsent(snapshot,folderId):unsent,
    async hasUnsentForPublish(folderId){
      // A deferred flush need not refresh this tab, and a closing writer can miss its broadcast.
      try{
        const current=await database.read();
        return !database.durable || !storage || !writable() || current.meta.state!=='moved' ||
          current.meta.epoch!==snapshot.meta.epoch || hasUnsent(current,folderId);
      }catch{return true;}
    },
    getRepeats:memory.getRepeats,getOccurrences:memory.getOccurrences,getRecordNotes:memory.getRecordNotes,getTimeBlocks:memory.getTimeBlocks,getAnchorSeries:memory.getAnchorSeries,getDayMemos:memory.getDayMemos,getSettings:memory.getSettings,getConfirmedSettings:memory.getConfirmedSettings,
    // r6 (Codex r5 9): the server's copy of a task under this device's change (local.server), or the row as the server sent it.
    getConfirmedTask(id){
      const r=snapshot.rows.get(rowKey('task',id));
      return r?((r.local?r.local.server:r.value) as TuTask|null):null;
    },
    // r6 원칙 2 (Codex r5 2): the editor's own version, never the cursor at the moment it saves.
    updateSettings:(value,base)=>commit([{...head('account'),kind:'settings.set',base,value}]),
    settingsBase:()=>snapshot.meta.cursor,
    async updateSettingsTracked(value,base){
      let id='';
      await commit([{...head('account'),kind:'settings.set',base,value}],undefined,true,undefined,cmd=>{id=cmd;});
      if(!id)throw new Error('epoch-mismatch');
      return id;
    },
    putDayMemo:(id,row)=>commit([{...head(id),kind:'memo.put',row}]),
    getDayMemoDrafts:dayDrafts.all,
    editDayMemoDraft(id,body,base){
      if(!writable())throw new Error('읽기 전용입니다.');
      const old=dayDrafts.get(id);
      if(value<TuDayMemo>(snapshot,'dayMemo',id)?.body===body && ![...memoWrites.keys()].some(edit=>edit.id===id)){
        if(old)dayDrafts.clear(old);
      }else dayDrafts.write(id,body,base);
      refreshStatus(true);
      if(dayDrafts.failed)throw new Error('이 기기에 임시 저장하지 못했습니다. 이 화면에서 저장해 주세요.');
    },
    async saveDayMemoDraft(id){
      const sent=dayDrafts.get(id);if(!sent)return;
      if(clipTuText(sent.body,TU_MEMO_LIMIT)!==sent.body)throw new RangeError('메모를 저장하려면 20,000자 이내로 줄여 주세요.');
      if(!database.durable)throw new Error('이 기기에 저장하지 못했습니다. 입력은 이곳에 남아 있습니다.');
      const pendingSave=memoWrites.get(sent);if(pendingSave)return pendingSave;
      const write=api.updateDayMemo(id,sent.body,sent.base).then(()=>{dayDrafts.clear(sent);refreshStatus(true);})
        .finally(()=>{memoWrites.delete(sent);});
      memoWrites.set(sent,write);return write;
    },
    updateDayMemo:(id,body,expectedBase)=>commit([{...head(id),kind:'memo.set',base:expectedBase??snapshot.meta.cursor,value:{body}}]),
    deleteDayMemo:id=>commit([{...head(id),kind:'memo.delete',base:snapshot.meta.cursor,deleteBatch:newCmdId()}]),
    restoreDayMemo:id=>commit([{...head(id),kind:'memo.restore'}]),
    purgeExpired:()=>commit([{...head('account'),kind:'trash.purge'}]),
    getStatus:()=>status,getSyncNotice:()=>notice,subscribeStatus(fn){listeners.add(fn);return ()=>{listeners.delete(fn);};},
    getHeld:()=>held,
    heldNoteState(cmdId):TuHeldNoteState{
      return hasPendingHeldNote(snapshot,cmdId) ? heldNoteMode() : null;
    },
    async readHeldNoteForReview(cmdId){
      const current=await database.read();
      if(!writable() || current.meta.state!=='moved' || hasPendingHeldNote(current,cmdId))return null;
      return current.held.get(cmdId)??null;
    },
    sendState(ids):TuSendState{
      if(!options.transport)return 'sent';
      const set=new Set(ids);
      const touches=(ops:readonly TuOp[])=>ops.some(op=>set.has(op.id));
      // Read on every store change while a notice watches; the line journal (localStorage) is left out on purpose: a notice
      // follows a committed change, and text still being typed is not that change.
      if([...pending.values()].some(p=>touches(p.ops)) || ids.some(id=>inputWrites.has(id)))return 'sending';
      const lost=new Set(snapshot.meta.unconfirmedBatches?.map(b=>b.batchId) ?? []);
      if(lateBatchId)lost.add(lateBatchId);
      let queued=false,unknown=false;
      for(const q of snapshot.outbox.values())if(touches(q.ops)){
        if(q.batchId && lost.has(q.batchId))unknown=true;else queued=true;
      }
      if(queued)return network!=='ready' || !online() || snapshot.meta.stop ? 'waiting' : 'sending';
      return unknown?'unknown':'sent';
    },
    waitingNotes(){
      if(waitingCache?.snapshot===snapshot)return waitingCache.notes;
      const notes:TuWaitingNote[]=[];
      for(const q of [...snapshot.outbox.values()].sort((a,b)=>a.key-b.key))for(const op of q.ops){
        const text=op.kind==='note.put'?op.values.note:undefined;
        if(op.kind==='note.put' && typeof text==='string' && text.trim())notes.push({opId:op.opId,target:op.target,id:op.id,day:op.day,text});
      }
      waitingCache={snapshot,notes:waitingCache && equal(waitingCache.notes,notes)?waitingCache.notes:notes};
      return waitingCache.notes;
    },
    isRejected(opIds){
      const rejected=rejectedOpIds(snapshot);
      return opIds.some(id=>rejected.has(id));
    },
    commandIds(target){
      const entries=snapshot.meta.undo;
      const entry=target==='last'?entries.at(-1):entries[commandUndoIndex(snapshot,target)];
      return entry?[...new Set(entry.ops.map(op=>op.id))]:null;
    },
    sendWatchKey(firstOpId){
      for(const q of snapshot.outbox.values())
        if(q.ops.some(op=>op.opId===firstOpId) || q.absorbed?.includes(firstOpId))return q.key;
      // The panel starts its watch before commit. Never treat an older saved
      // undo left on top by a malformed move as a new command.
      if(snapshot.meta.undo.some(e=>e.firstOpId===firstOpId))return undefined;
      return snapshot.meta.serial+1;
    },
    localOpState(opId){
      for(const q of [...snapshot.outbox.values(),...snapshot.held.values()])
        if(q.ops.some(op=>op.opId===opId) || q.absorbed?.includes(opId))return 'queued';
      for(const p of pending.values())if(p.ops.some(op=>op.opId===opId))return 'pending';
      return null;
    },
    async readQueuedOpIds(){
      const s=await database.read();
      return new Set([...s.outbox.values(),...s.held.values()].flatMap(cmd=>cmd.ops.map(op=>op.opId)));
    },
    async retryHeld(cmdId){
      if(!writable())throw new Error('read-only');
      // A held command on a link is worked out again with the link kit (held-retry retryOps), so it comes first.
      await preloadLinkRule(memory.getTasks());
      await write('local',s=>{
        const old=s.held.get(cmdId);if(!old || old.source)return;
        if(!heldRetryable(old))throw new Error(old.reason==='move-rejected'?'move-rejected':'series-held');
        // Previous-generation data remains copyable. Reusing an ID in a different generation may alter a different task.
        if(old.previousEpoch || old.superseded?.length || old.reason==='legacy-note')throw new Error('superseded');
        if(old.copyBeforeDiscard || old.ops.some(op=>op.kind==='note.put'||op.kind==='note.delete'))throw Error('review-note');
        // A later edit supersedes this snapshot on receipt. Do not let a retry jump behind it meanwhile.
        if(old.ops.some(o=>o.kind==='task.move')){
          const extras=new Set(old.ops.flatMap(o=>o.kind==='task.set' && o.group==='extra'?[o.id]:[]));
          if(extras.size && [...s.outbox.values(),...s.held.values()].some(q=>q.key>old.key && !('previousEpoch' in q && q.previousEpoch) &&
            q.ops.some(o=>o.kind==='task.set' && o.group==='extra' && extras.has(o.id))))throw new Error('superseded');
        }
        s.held.delete(cmdId);
        // The originals go first, unchanged (held-retry.ts): an applied one answers from its receipt and is never applied twice.
        const original=activeHeldOps(old);
        if(!old.originalTried && original.length===old.ops.length){
          const q=enqueue(s,original,now(),false);
          s.outbox.set(q.key,{...q,originalRetry:true,...(old.trackReceipt?{trackReceipt:true,undoContext:old.undoContext}:{})});
          return;
        }
        const ops=retryOps(s,activeHeldOps(old),now());
        applyLocal(s,ops,now(),!old.undoContext && ops.some(op=>op.kind==='note.put'||op.kind==='note.delete'));
        const q=enqueue(s,ops,now(),false);
        if(old.trackReceipt)s.outbox.set(q.key,{...q,trackReceipt:true,undoContext:old.undoContext});
      });
      if(isSendStop(snapshot.meta.stop))await sender?.retry();
      else if(auto)sender?.schedule();
    },
    getSavedNote:(target,id,day)=>savedNote(snapshot,target,id,day),
    async resolveHeldNote(cmdId,edit){
      if(!writable() || !database.durable)throw Error('read-only');
      if(hasPendingHeldNote(snapshot,cmdId))throw Error('pending-note');
      await write('local',s=>{
        const h=s.held.get(cmdId),op=h?.ops[0];
        if(!h || h.previousEpoch || h.copyBeforeDiscard || h.ops.length!==1 ||
          (op?.kind!=='note.put' && op?.kind!=='note.delete'))throw Error('review-note');
        // A later save of this note already went through (outbox.ts supersedeHeld): the card is copy-only (r4).
        if(h.superseded?.length)throw Error('superseded');
        if(hasPendingHeldNote(s,cmdId))throw Error('pending-note');
        const saved=savedNote(s,op.target,op.id,op.day),text=edit.text;
        if(saved.expected!==edit.expected)throw Error('note-changed');
        if(text && !isValidRecordValues({note:text}))throw Error('note-text');
        if((!text || text===noteDraft(h)?.text) && !edit.confirmed)throw Error('confirm-note');
        const head={id:op.id,day:op.day,target:op.target,at:now(),opId:newOpId(),expected:edit.expected};
        // note.put replaces the whole row: only the text is the person's edit, every other field (feel…) stays as the
        // version they compared against (r4, Codex r3 #1). Removing the text keeps those fields too.
        const {note:_text,...kept}=saved.fields;
        const values=text?{...kept,note:text}:kept;
        const next:TuOp=Object.keys(values).length?{...head,kind:'note.put',values}:{...head,kind:'note.delete'};
        checkNoteCapacity(s,[next]);
        applyLocal(s,[next],now(),true);
        const q=enqueue(s,[next],now(),false);
        s.outbox.set(q.key,{...q,trackReceipt:true,resolvesHeld:cmdId});
      });
      syncAfterInput();
    },
    async discardHeld(cmdId,copiedText,watchedOps){
      if(!writable())throw new Error('read-only');
      if(hasPendingHeldNote(snapshot,cmdId))throw Error('pending-note');
      let resumed=false;
      await write('local',s=>{
        const item=s.held.get(cmdId);
        if(!item)return;
        // The generation or the card may have changed in another tab since the panel saw its op.
        if(watchedOps && (item.previousEpoch || item.source || item.series ||
          !item.ops.some(op=>watchedOps.has(op.opId)) ||
          item.ops.some(op=>!watchedOps.has(op.opId) && !s.meta.ruleOps?.includes(op.opId))))return;
        if(hasPendingHeldNote(s,cmdId))throw Error('pending-note');
        if(item.copyBeforeDiscard){
          const draft=noteDraft(item);
          if(!draft || copiedText!==draft.text || [...s.held.values()].some(h=>h.copyBeforeDiscard && h.key<item.key && noteDraft(h)?.key===draft.key))
            throw Error('copy-oldest-note');
        }
        s.held.delete(cmdId);
        organizeHeldNotes(s);
        // A rejected move's unsent block changes may run only if that move succeeded.
        dropUnsentSides(s,cmdId,now());
        // An invalid lookup or pull leaves the original batch assigned. Only an explicit retry can resume it.
        if(s.meta.stop==='invalid' && s.meta.invalidApply && !s.meta.batch && !s.meta.unconfirmedBatches?.length &&
          !item.previousEpoch && !item.source && ![...s.held.values()].some(h=>!h.previousEpoch && !h.source)){
          s.meta.stop=null;s.meta.invalidApply=false;resumed=true;
        }
        if(!item.source)reapplyPending(s,now());
      });
      if(auto && resumed && snapshot.outbox.size)sender?.schedule();
    },
    async retrySync(){await saveSettledJournal();await sender?.retry();},
    putTask:(id,row:TuPutRow)=>commit([{...head(id),kind:'task.put',row}]),
    setTitle:(id,title)=>commit([{...head(id),kind:'task.set',group:'title',base:base(id),value:{title}}],undefined,true,activeEdit===id?editSession:undefined),
    setMemo:(id,memo)=>commit([{...head(id),kind:'task.set',group:'memo',base:base(id),value:{memo}}]),
    setDone:(id,done,today)=>commit([{...head(id),kind:'task.set',group:'done',base:base(id),
      value:{status:done?'done':'open',percent:done?100:0,done_on:done?today:null}}]),
    setFolder:(id,folder_id)=>commit([{...head(id),kind:'task.set',group:'folder',base:base(id),value:{folder_id}}]),
    moveTask:(id,to:TuWhen,sort_key,today)=>commit([{...head(id),kind:'task.move',to,sort_key,today,base:base(id)}]),
    deleteTasks(ids){const deleteBatch=newCmdId();return commit(ids.map(id=>({...head(id),kind:'task.delete',base:base(id),deleteBatch})));},
    restoreTasks:ids=>commit(ids.map(id=>({...head(id),kind:'task.restore'}))),
    setProgress:(id,percent,day)=>commit([{...head(id),kind:'record.put',base:base(id),day,percent}]),
    putFolder:(id,title,sort_key,properties)=>commit([{...head(id),kind:'folder.put',row:{...properties,title,sort_key}}]),
    updateFolder:(id,patch)=>commit([{...head(id),kind:'folder.set',base:snapshot.meta.cursor,value:patch}]),
    async deleteFolder(id,withTasks,deleteBatch){
      if(deleteBatch && !database.durable)throw new Error('폴더 삭제를 이 기기에 저장할 수 없습니다.');
      const batch=deleteBatch??newCmdId();
      // r5c (Codex r5b browser P1 1): 할 일도 같이 지우기 takes the folder's repeats in the same command and batch, each a
      // repeat.delete: the server stops one holding a record when it applies it, else it is trashed with the folder (12/8,
      // repeat/stop-day). The folder op goes last, so its undo comes first.
      const repeats=withTasks?folderRepeatOps(memory.getRepeats(),id,batch,head):[];
      try{await commit([...repeats,{...head(id),kind:'folder.delete',base:snapshot.meta.cursor,withTasks,deleteBatch:batch}]);}
      catch(e){show(snapshot,false);throw e;}
    },
    // A repeat trashed with its folder (same batch) comes back with it, after it (a repeat restored into a deleted folder loses it).
    restoreFolder:id=>{const batch=value<TuFolder>(snapshot,'folder',id)?.delete_batch;
      return commit([{...head(id),kind:'folder.restore'},...memory.getRepeats().filter(r=>batch && r.folder_id===id && r.deleted_at && r.delete_batch===batch)
        .map(r=>({...head(r.id),kind:'repeat.restore'}) as TuOp)]);},
    resolveConflict:(id,choose,otherDevice)=>commit([{...head(id),kind:'conflict.resolve',choose,...(otherDevice?{otherDevice}:{}),
      ...(choose==='both' && memory.getConflicts().find(c=>c.id===id)?.grp!=='memo'?{copyId:newTaskId()}:{})}]),
    async keepLegacyNote(op){
      if(!database.durable)throw new Error('local-storage-unavailable');
      await write('local',s=>{
        if([...s.held.values()].some(h=>h.ops.some(saved=>saved.opId===op.opId)))return;
        holdRejected(s,enqueue(s,[op],now(),false),'legacy-note',now());
      });
    },
    async commitRecordCommands(commands){
      if(!database.durable)throw new Error('local-storage-unavailable');
      if(!writable())throw new Error('read-only');
      const generation=snapshot.meta.generation;
      const ids:string[]=[];
      // Mark these ops as in flight so staged-draft recovery waits instead of writing them a second time.
      const token=Symbol();
      pending.set(token,{ops:commands.flat()});
      let checkedCommand:{opId:string;ids:string[]}|null=null;
      await write('local',s=>{
        checkedCommand=null;
        if(s.meta.generation!==generation || s.meta.state!=='moved')throw new Error('epoch-mismatch');
        for(const ops of commands){
          checkNoteCapacity(s,ops);
          const tracked=applyTrackedCheck(s,ops,()=>applyLocal(s,ops,now(),true));
          if(tracked)checkedCommand=tracked;
          const q=enqueue(s,ops,now(),false);
          s.outbox.set(q.key,{...q,trackReceipt:true});
          ids.push(q.cmdId);
        }
      },token,()=>{if(checkedCommand)lastCheck=checkedCommand;});
      syncAfterInput();
      return ids;
    },
    getCommandReceipt:id=>snapshot.meta.recordReceipts?.[id] ?? (snapshot.held.has(id)?'rejected':
      (snapshot.meta.batch?.batchId===lateBatchId && snapshot.meta.batch?.commands.some(c=>c.cmdId===id)) ||
        snapshot.meta.unconfirmedBatches?.some(b=>b.commands.some(c=>c.cmdId===id))?'unknown':undefined),
    getDateReceipt:id=>snapshot.meta.dateReceipts?.[id],
    commitOps:(ops,input,opts)=>commit(ops,input,true,undefined,undefined,opts?.replacesHeld,opts?.i3), canUndoCommand:target=>writable() && commandUndoIndex(snapshot,target)>=0,
    peekUndo:()=>{const last=writable()?snapshot.meta.undo.at(-1):undefined;return last?{ids:[...new Set(last.ops.map(op=>op.id))],...(last.firstOpId?{firstOpId:last.firstOpId}:{}),...(last.dateGuard?{guardedDate:true}:{})}:null;},
    peekLocalCheck:()=>writable()?lastCheck:null,
    async undo(target,onQueued){
      if(!writable()){if(target)throw new Error('읽기 전용입니다.');return;}
      if(activeEdit){const e=journal.entries().get(activeEdit);if(e)await saveInput(activeEdit,e,editSession);}
      // A series op goes back on this device once its decision is in (G-02); without it the server's answer shows it.
      await seriesFirst(snapshot.meta.undo.some(e=>e.ops.some(isSeriesOp)));
      let queuedId:string|undefined;
      await write('local',s=>{
        let index=s.meta.undo.length-1;
        if(target && 'firstOpId' in target){
          index=commandUndoIndex(s,target);
          if (index < 0 && s.meta.undo.some(e => e.dateGuard && e.firstOpId === target.firstOpId)) {
            // A superseded date gesture is no longer a valid undo, even through a later shortcut.
            s.meta.undo = s.meta.undo.filter(e => !e.dateGuard || e.firstOpId !== target.firstOpId);
          }
        }else if(target){
          const {folderId,deleteBatch}=target;
          const folder=value<TuFolder>(s,'folder',folderId);
          if(!folder?.deleted_at || folder.delete_batch!==deleteBatch)return;
          if([...s.held.values()].some(c=>activeHeldOps(c).some(op=>op.kind==='folder.delete' && op.deleteBatch===deleteBatch)))return;
          index=s.meta.undo.findLastIndex(entry=>entry.ops[0]?.kind==='folder.restore' &&
            entry.ops[0].id===folderId && entry.ops[0].deleteBatch===deleteBatch);
        }
        const back=s.meta.undo[index];if(!back)return;
        if (back.dateGuard) {
          const pending = [...s.outbox.values()].some(q => q.dateGuard && (q.cmdId === back.dateCommand ||
            q.dateLead?.cmdId === back.dateCommand || q.ops.some(op => op.opId === back.firstOpId)));
          if (pending || staleDates(s, back.dateGuard, false).length) {
            s.meta.undo = s.meta.undo.filter(entry => entry !== back);
            return;
          }
        }
        // r5d (Codex r5c P1, 반복 500개): a folder delete split into TU_COMMAND_OPS pieces goes back whole, every piece (one
        // group), the folder's piece first (it holds folder.restore, so the repeats come back into a live folder).
        // The top undo button supplies no target. Only expand a grouped folder deletion, never a large paste.
        const restore=back.ops[0];
        const folderTarget=target && !('firstOpId' in target)?target:
          !target && back.group && restore?.kind==='folder.restore' && restore.deleteBatch
            ? {folderId:restore.id,deleteBatch:restore.deleteBatch}:null;
        if(folderTarget && !target){
          const folder=value<TuFolder>(s,'folder',folderTarget.folderId);
          if(!folder?.deleted_at || folder.delete_batch!==folderTarget.deleteBatch)return;
        }
        const entries=folderTarget && back.group?s.meta.undo.filter(e=>e.group===back.group).reverse():[back];
        if(entries.some(e=>e.firstOpId && [...s.outbox.values()].some(q=>q.trackReceipt && q.undoContext?.firstOpId===e.firstOpId)))return;
        for(const entry of entries){
          if (entry.dateGuard) {
            const ops = freshOps(entry.ops, now()).map(op => {
              if (op.kind !== 'task.move' || !op.undoOf) return op;
              const original = entry.moves?.find(m => m.id === op.undoOf);
              if (!original || original.effect.orderChanged) return op;
              // The v1 wire format requires a key, even for date-only inverses.
              return {...op, sort_key: value<TuTask>(s, 'task', op.id)?.sort_key ?? op.sort_key};
            });
            applyLocal(s, ops, now(), false, undefined, true);
            queuedId = enqueueDate(s, ops, now(), entry.dateGuard, entry);
            continue;
          }
          const ops=freshOps(entry.ops,now());
          applyLocal(s,ops,now(),false);
          // A 되돌리기 knows which op each of its ops takes back (fix3, by op id: outbox keepOthers takes out the one that would
          // undo what the server kept for another device).
          const q={...enqueue(s,ops,now(),false),takesBack:takesBackOf(entry,ops)};s.outbox.set(q.key,q);
          if(onQueued || entry.moves||entry.move||entry.progress||entry.resolutions||entry.s3||entry.ongoing||entry.kinds)
            s.outbox.set(q.key,{...q,undoContext:{...entry,ops:[]},...(onQueued?{trackReceipt:true}:{})});
          queuedId??=q.cmdId;
        }
        // And as 휴지통 복구 does (restoreFolder): a repeat still in the trash in this folder's batch (a piece's entry gone) comes back.
        if(folderTarget){
          const {folderId,deleteBatch}=folderTarget;
          const left=memory.getRepeats().filter(r=>r.folder_id===folderId).map(r=>value<TuRepeat>(s,'repeat',r.id))
            .filter((r):r is TuRepeat=>!!r?.deleted_at && r.delete_batch===deleteBatch);
          for(let i=0;i<left.length;i+=TU_COMMAND_OPS){
            const ops=left.slice(i,i+TU_COMMAND_OPS).map(r=>({...head(r.id),kind:'repeat.restore'}) as TuOp);
            applyLocal(s,ops,now(),false);enqueue(s,ops,now(),false);
          }
        }
        if(!onQueued || back.dateGuard)s.meta.undo=s.meta.undo.filter(e=>!entries.includes(e));
      });
      if(queuedId)onQueued?.(queuedId);
      if(target && !queuedId)throw new Error('이 작업은 되돌릴 수 없습니다.');
      if(auto)sender?.schedule();
    },
    // 기록 한곳 (12/8 D): one notice takes back every command of a record window opening, newest first, in one local
    // transaction; when one of them can no longer be undone the write throws and nothing changes. fix1 P1-1: on the wire
    // the inverses are one command (one queue item), and a command of two or more ops holding an undo is all or nothing on
    // the server (memory-backend, SQL tu_apply_v1 in 20261208120000): one that lost to another device's change refuses the
    // whole command, which is then held whole. A 날짜 되돌리기 (task.move) alone keeps its rule: a lost one is a conflict card.
    async undoGroup(targets){
      if(!writable())throw new Error('읽기 전용입니다.');
      if(!targets.length)return;
      if(activeEdit){const e=journal.entries().get(activeEdit);if(e)await saveInput(activeEdit,e,editSession);}
      await write('local',s=>{
        const order=[...targets].sort((a,b)=>s.meta.undo.findLastIndex(e=>e.firstOpId===b.firstOpId)-s.meta.undo.findLastIndex(e=>e.firstOpId===a.firstOpId));
        const all:TuOp[]=[],taken=new Set<Inverse>(),takesBack:Record<string,string>={};
        const context:Inverse={ops:[]};
        for(const target of order){
          const index=commandUndoIndex(s,target,taken),back=s.meta.undo[index];
          if(index<0 || !back || taken.has(back))throw new Error('이 작업은 되돌릴 수 없습니다.');
          if(back.firstOpId && [...s.outbox.values()].some(q=>q.trackReceipt && q.undoContext?.firstOpId===back.firstOpId))throw new Error('이 작업은 되돌릴 수 없습니다.');
          const ops=freshOps(back.ops,now());
          applyLocal(s,ops,now(),false);
          all.push(...ops);taken.add(back);Object.assign(takesBack,takesBackOf(back,ops));
          // What each undo reads before the server answers (its effects), gathered for the one command.
          if(back.move||back.moves)(context.moves??=[]).push(...(back.moves??[back.move!]));
          if(back.progress)context.progress=[...(context.progress??[]),...back.progress];
          if(back.resolutions)context.resolutions=[...(context.resolutions??[]),...back.resolutions];
          if(back.s3)context.s3=[...(context.s3??[]),...back.s3];
          if(back.ongoing)context.ongoing=[...(context.ongoing??[]),...back.ongoing];
          if(back.kinds)context.kinds=[...(context.kinds??[]),...back.kinds];
        }
        if(!all.length)return;
        // fix2 (reply71): a part the window saved more than once goes back to its first value in one op. An undo the server
        // reads as a chain (undoOf: a line, a record) goes newest first; one checked by its base (a memo, a block) keeps only
        // the oldest, which holds the first value (`all` runs newest first, so that is its last one).
        const slot=(op:TuOp)=>'undoOf' in op && op.undoOf ? null : op.kind==='task.set' ? `task:${op.id}:${op.group}`
          : op.kind==='block.put'||op.kind==='block.delete' ? `block:${op.id}` : op.kind==='folder.set' ? `folder:${op.id}` : null;
        const firstValue=all.filter((op,i)=>{const k=slot(op);return !k || !all.slice(i+1).some(o=>slot(o)===k);});
        const q={...enqueue(s,firstValue,now(),false),takesBack};
        s.outbox.set(q.key,context.moves||context.progress||context.resolutions||context.s3||context.ongoing||context.kinds?{...q,undoContext:context}:q);
        s.meta.undo=s.meta.undo.filter(entry=>!taken.has(entry));
      });
      if(auto)sender?.schedule();
    },
    beginEdit(id){lastActivity=now();if(activeEdit===id)return;if(activeEdit)endEdit(activeEdit);
      activeEdit=id;editSession=newCmdId();memory.begin(id.startsWith('memo:')?id.slice(5):id);},
    noteInput(id,entry,ime=false){
      if(!writable())return;
      lastActivity=now();journal.write(id,entry);stopTimer(id);
      const wasComposing=composing.has(id);
      if(ime)composing.add(id);else composing.delete(id);
      refreshStatus();
      if(!ime){
        const session=activeEdit===id?editSession:undefined;
        if(wasComposing && globalThis.document?.visibilityState==='hidden'){
          // Enter can consume this same input in a structural command before the event returns.
          queueMicrotask(()=>{
            if(!closed && !composing.has(id) && equal(journal.entries().get(id),entry))background(saveInput(id,entry,session));
          });
        } else timers.set(id,setTimeout(()=>{
          timers.delete(id);if(!closed)background(saveInput(id,entry,session));
        },400));
      }
    },async finishLineEdit(id){
      if(!writable())throw new Error('read-only');
      stopTimer(id);
      const entry=journal.entries().get(id);
      if(entry)await saveInput(id,entry,activeEdit===id?editSession:undefined);
      else await inputWrites.get(id)?.promise;
    },endEdit,flush(){
      if(closed)return Promise.resolve();
      if(flushing)return flushing;
      async function drain(){
        await saveSettledJournal();
        await sender?.flush();
      }
      flushing=drain().finally(()=>{flushing=undefined;});
      return flushing;
    },close(){
      if(closed)return;closed=true;lifetime.abort();clearTimeout(receiptNotice);sender?.close();for(const timer of timers.values())clearTimeout(timer);
      clearInterval(poll);tabs.close();listeners.clear();offLunar();globalThis.removeEventListener?.('online',wake);
      globalThis.removeEventListener?.('offline',offline);globalThis.removeEventListener?.('pagehide',suspend);
      globalThis.removeEventListener?.('focus',wake);globalThis.removeEventListener?.('pageshow',wake);
      globalThis.removeEventListener?.('pointerdown',touch);
      globalThis.document?.removeEventListener('visibilitychange',visible);
      database.close();
    },
  };
  // Another device's change arrives on the next pull: right away on coming back (visible, focus, pageshow, online),
  // every 8 s while this page is visible and used, about once a minute after 10 minutes without an edit, never while
  // hidden. The server is a home PC behind a tunnel, so the visible interval stays at 8 s rather than shorter.
  let lastWake=-Infinity,lastPoll=now();
  const wake=()=>{lastActivity=now();refreshStatus();if(!auto || now()-lastWake<1000)return;lastWake=now();lastPoll=now();background(api.flush());};
  const offline=()=>{refreshStatus();};
  const suspend=()=>{if(auto)background(api.flush());};
  const visible=()=>{if(globalThis.document?.visibilityState==='hidden')suspend();else wake();};
  const touch=()=>{lastActivity=now();};
  const poll=auto && sender?setInterval(()=>{
    if(globalThis.document?.visibilityState==='hidden')return;
    if(now()-lastActivity>=TU_IDLE_AFTER_MS && now()-lastPoll<TU_IDLE_POLL_MS)return;
    lastPoll=now();sender?.schedule(0);
  },TU_ACTIVE_POLL_MS):undefined;
  globalThis.addEventListener?.('online',wake);globalThis.addEventListener?.('offline',offline);
  globalThis.addEventListener?.('pagehide',suspend);globalThis.addEventListener?.('focus',wake);
  globalThis.addEventListener?.('pageshow',wake);globalThis.addEventListener?.('pointerdown',touch,{passive:true});
  globalThis.document?.addEventListener('visibilitychange',visible);
  try{await saveSettledJournal();}catch(error){api.close();throw error;}
  const persist=options.persist ?? (globalThis.navigator?.storage?.persist ? ()=>globalThis.navigator.storage.persist() : undefined);
  if(persist && snapshot.meta.persisted===null && !tabs.readOnly) {
    try{const r=await persist();snapshot=await database.change('meta',s=>{s.meta.persisted=r;});}catch{/* storage outcome is informational */}
  }
  watchReceipt(snapshot.meta.batch);
  refreshStatus();
  if(auto)sender?.schedule(0);
  return api;
}
export const createStore=createTuStore;
