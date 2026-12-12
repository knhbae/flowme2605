import { addDays, daysBetween, periodEnd } from './dates';
import { noCheckStored } from '../model/event-read';
import { periodStart } from './workspace';
import type { TuFolder, TuTask, TuUnit, TuWhen } from '../model/types';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import { newOpId } from '../model/ids';
import { isOpenOngoing } from '../model/ongoing-read';
import { blocksLeftByMove, plannedAheadIds, type TuTimeBlock } from '../model/time-blocks';
import { isMilestone } from '../model/task-base';
import { followParentOp, liveParentAndRoot, ownDated, ownDateOp } from './subtask-own';

export const OVERDUE_LIMITS={suggestUndatedAfterDays:7,suggestUndatedAfterMoves:3,foldAfterDays:14} as const;
export type OverdueItem={id:string;title:string;kind:'task'|'repeat';date:string|null;unit:TuUnit;deadlineLate:boolean;
  lateDays:number;age:number;postponed:number;suggestUndated:boolean;older:boolean;
  /** The row's due date (null without one). */
  due:string|null;
  /** Rule A (12/4): live parent id & title when this overdue item is a subtask. */
  parentId?:string|null;
  parentTitle?:string|null;
  /** Rule A (12/4): true when the parent is also overdue in the same list (indented right below parent, mockup 2-나). */
  groupedUnderParent?:boolean};
/**
 * 묶음 v1.4 §12 밀린 일 (BATCH-PLAN-v1.4 §12, TECH-DESIGN §2-2): with no due date a task is late once its day (week, month)
 * is over; with one, only once the due date has passed. A task whose day is over and whose due date is more than
 * DUE_SOON_DAYS away waits folded ('due-pending': '마감 남은 일 N개'); within DUE_SOON_DAYS it comes back out as 'due-soon'
 * ('곧 마감 · N일 남음'). The morning push counts the same way (SQL tu_morning_rows_internal_v1, 20261204100000).
 */
export const DUE_SOON_DAYS=3;
export type OverdueState='overdue'|'due-pending'|'due-soon';
export function overdueState(row:Pick<TuTask,'do_date'|'do_unit'|'due_date'>,today:string):OverdueState|null {
  if(row.due_date && row.due_date<today)return 'overdue';
  const end=periodEnd(row.do_unit,row.do_date);
  if(!end || end>=today)return null;
  if(!row.due_date)return 'overdue';
  return daysBetween(today,row.due_date)>DUE_SOON_DAYS?'due-pending':'due-soon';
}
/**
 * Read-build switch: false keeps the lists as before §12 (a task whose day is over stays in 밀린 일 even with its due date
 * ahead) while the screens have no '마감 남은 일' line or '곧 마감' row to show it in; overdueList still sorts those rows
 * into duePending / dueSoon. On with that UI (V14_UI, the ON build; TECH-DESIGN §2-2 'today 화면 접힌 줄').
 */
export const OVERDUE_DUE_SPLIT:boolean=true;
export function overdueItem(row:Pick<TuTask,'id'|'title'|'do_date'|'do_unit'|'due_date'|'postpone_count'>,today:string,kind:'task'|'repeat'='task',
  split=OVERDUE_DUE_SPLIT):OverdueItem|null {
  const state=overdueState(row,today);
  if(!state || split && state!=='overdue')return null;
  return lateItem(row,today,kind);
}
function lateItem(row:Pick<TuTask,'id'|'title'|'do_date'|'do_unit'|'due_date'|'postpone_count'>,today:string,kind:'task'|'repeat'):OverdueItem {
  const end=periodEnd(row.do_unit,row.do_date);
  const deadlineLate=!!row.due_date && row.due_date<today;
  const lateDays=end && end<today?daysBetween(end,today):0;
  const age=lateDays || daysBetween(row.due_date!,today);
  return {id:row.id,title:row.title,kind,date:row.do_date,unit:row.do_unit,deadlineLate,lateDays,age,postponed:row.postpone_count,
    suggestUndated:age>OVERDUE_LIMITS.suggestUndatedAfterDays || row.postpone_count>OVERDUE_LIMITS.suggestUndatedAfterMoves,
    older:!deadlineLate && age>OVERDUE_LIMITS.foldAfterDays,due:row.due_date};
}
/**
 * Rule A (12/4): when a subtask and its parent are both in the same overdue list, place the subtask right below its parent
 * with `groupedUnderParent: true` (mockup 2-나); otherwise keep it standalone (`groupedUnderParent: false`, mockup 2-가).
 */
export function orderOverdueWithSubtasks(list:readonly OverdueItem[]):OverdueItem[] {
  const ids=new Set(list.filter(i=>i.kind==='task').map(i=>i.id));
  const kidsByParent=new Map<string,OverdueItem[]>();
  const top:OverdueItem[]=[];
  for(const item of list){
    if(item.kind==='task' && item.parentId && ids.has(item.parentId)){
      const grouped:OverdueItem={...item,groupedUnderParent:true};
      const kids=kidsByParent.get(item.parentId);
      if(kids)kids.push(grouped);else kidsByParent.set(item.parentId,[grouped]);
    }else{
      top.push(item.groupedUnderParent?{...item,groupedUnderParent:false}:item);
    }
  }
  const out:OverdueItem[]=[];
  for(const item of top){
    out.push(item);
    if(item.kind==='task'){
      const kids=kidsByParent.get(item.id);
      if(kids)out.push(...kids);
    }
  }
  return out;
}
export function overdueList(rows:readonly TuTask[],today:string,missed:readonly OverdueItem[]=[],split=OVERDUE_DUE_SPLIT,blocks:readonly TuTimeBlock[]=[]) {
  const all:OverdueItem[]=[...missed],duePending:OverdueItem[]=[],dueSoon:OverdueItem[]=[];
  const byId=new Map(rows.map(r=>[r.id,r]));
  // B 1단계 (mockup B ③): a task with a block still ahead (today or later) is planned, not late, unless its due date passed.
  // App only: the morning summary SQL (tu_morning_rows_internal_v1) still counts it (2단계).
  const planned=blocks.length?plannedAheadIds(blocks,today):null;
  // '하는 중' 1단계: an open 하는 중 has no date to be late on and its deadline is shown on its own row, not here.
  // 묶음 v1.4 P2: an 이정표 has no check and is never late.
  // Rule A (12/4): own-dated subtasks (and subtasks with a due date) whose parent/root are alive join overdue like top-level tasks.
  for(const row of rows){
    // 일정 줄 2a: an 일정 is never late either (stored marker: no '오늘로' ever moves one).
    if(row.deleted_at || row.status!=='open' || isOpenOngoing(row) || noCheckStored(row))continue;
    let parentId:string|null|undefined,parentTitle:string|null|undefined;
    if(row.parent_id){
      if(!ownDated(row) && !row.due_date)continue;
      const anc=liveParentAndRoot(byId,row);
      if(!anc)continue;
      parentId=anc.parent.id;
      parentTitle=anc.parent.title;
    }
    const state=overdueState(row,today);
    if(!state)continue;
    if(planned?.has(row.id) && !(row.due_date && row.due_date<today))continue;
    const base=lateItem(row,today,'task');
    const item:OverdueItem=parentId?{...base,parentId,parentTitle:parentTitle??''}:base;
    if(state==='due-pending')duePending.push(item);else if(state==='due-soon')dueSoon.push(item);
    if(state==='overdue' || !split)all.push(item);
  }
  const order=(a:OverdueItem,b:OverdueItem)=>Number(b.deadlineLate)-Number(a.deadlineLate)||a.age-b.age||a.id.localeCompare(b.id);
  all.sort(order);
  const byDue=(a:OverdueItem,b:OverdueItem)=>String(a.due).localeCompare(String(b.due))||a.id.localeCompare(b.id);
  return {items:orderOverdueWithSubtasks(all.filter(row=>!row.older)),older:orderOverdueWithSubtasks(all.filter(row=>row.older)),total:all.length,
    /** §12: day over, due more than DUE_SOON_DAYS away ('마감 남은 일 N개 [펼치기]'). */
    duePending:duePending.sort(byDue),
    /** §12: day over, due within DUE_SOON_DAYS ('곧 마감'). */
    dueSoon:dueSoon.sort(byDue)};
}
/**
 * 오늘 화면 정리 2 — D4 밀린 일 세 갈래 (TODAY2-PLAN-v3 §1). One rule on signals the rows already have, no new field:
 * - 'due': its due date has passed. It stays on today's list with '마감 12/2 · 2일 지남' until it is done.
 * - 'ask': a one-off task with no due date, the day after its day (or period) ended: today's '어제 못 한 일' asks once
 *   ([오늘로] [날짜 빼기]). The ask day is the period end + 1, so lateDays is 1.
 * - 'repeat': a missed repeat occurrence. A repeat is over once its day passes, so it is not 밀린 일 at all: it leaves the
 *   count and the list and shows only on today's quiet '놓친 반복 N ›' line (MissedRepeatsBanner, mockup s1c '밀린 일 2').
 *   Which days count as missed stays planMissedRepeats' rule.
 * - 'quiet': everything else (older tasks, 2+ days past without a due date): only in '밀린 일'.
 * next14c #5 (출처와 상관없이 같은 규칙): a Flow task whose day ended yesterday is asked in '어제 못 한 일' just like a
 * personal task (and excluded from '밀린 일' on that day so there is no duplication); from the next day it stays in '밀린 일'.
 */
export type OverdueWay='ask'|'due'|'repeat'|'quiet';
export function overdueWay(item:Pick<OverdueItem,'kind'|'deadlineLate'|'lateDays'|'due'>,_flowFolder=false):OverdueWay {
  if(item.kind==='repeat')return 'repeat';
  if(item.deadlineLate)return 'due';
  return !item.due && item.lateDays===1?'ask':'quiet';
}
/** The day a one-off task is asked about: the day after its day (or its week / month / year) ends; null without one. */
export function askDayOf(row:Pick<TuTask,'do_unit'|'do_date'>):string|null {
  const end=periodEnd(row.do_unit,row.do_date);
  return end?addDays(end,1):null;
}
/**
 * Where today's list already shows a row in its own place: a day from today on, or this or a later week / month / year
 * (the folded '이번 주 안에' row). The same rule TuToday's foldDue keeps ('one place only').
 */
export function ownPlaceOnList(row:Pick<TuTask,'do_unit'|'do_date'>,today:string):boolean {
  if(!row.do_date)return false;
  if(row.do_unit==='day')return row.do_date>=today;
  return (row.do_unit==='week' || row.do_unit==='month' || row.do_unit==='year') && row.do_date>=periodStart(row.do_unit,today);
}
/** '마감 12/2 · 2일 지남' (a due date before today), else null. */
export function dueLateLabel(due:string|null|undefined,today:string):string|null {
  if(!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || due>=today)return null;
  return '마감 '+Number(due.slice(5,7))+'/'+Number(due.slice(8))+' · '+daysBetween(due,today)+'일 지남';
}
/** Folders a Flow was taken into (folder.source.import_id, or a live import): their late steps stay in 밀린 일. */
export function flowFolderIds(folders:readonly Pick<TuFolder,'id'|'source'|'deleted_at'>[],importFolderIds:Iterable<string>=[]):Set<string> {
  const ids=new Set(importFolderIds);
  for(const f of folders){
    const source=f.source;
    if(!f.deleted_at && source && typeof source==='object' && !Array.isArray(source) && typeof (source as {import_id?:unknown}).import_id==='string')ids.add(f.id);
  }
  return ids;
}
/**
 * overdueList split three ways (D4): `ask` and `due` leave the 밀린 일 count (today's screen shows them), missed repeats
 * leave it for good (the '놓친 반복' line), `quiet` is what 밀린 일 keeps. `folderOf` names a task's folder (Flow folders
 * stay quiet).
 */
export function splitOverdue(list:ReturnType<typeof overdueList>,folderOf:(id:string)=>string|null,flowFolders:ReadonlySet<string>){
  const ask:OverdueItem[]=[],due:OverdueItem[]=[];
  const keep=(item:OverdueItem)=>{
    const folder=item.kind==='task'?folderOf(item.id):null;
    const way=overdueWay(item,!!folder && flowFolders.has(folder));
    if(way==='ask')ask.push(item);else if(way==='due')due.push(item);
    return way==='quiet';
  };
  const items=orderOverdueWithSubtasks(list.items.filter(keep)),older=orderOverdueWithSubtasks(list.older.filter(keep));
  return {...list,items,older,total:items.length+older.length,ask:orderOverdueWithSubtasks(ask),due:orderOverdueWithSubtasks(due)};
}
export function nextOverdueWhen(item:OverdueItem,today:string):TuWhen {
  if(item.suggestUndated)return {do_unit:'none',do_date:null,do_time:null};
  const unit=item.unit==='none'?'day':item.unit;
  return {do_unit:unit,do_date:unit==='day'?today:periodStart(unit,today),do_time:null};
}
/**
 * [오늘로] / 날짜 없이 두기: the move, then the deletes of the blocks the new day no longer allows. Commit it through
 * store.commitOps only: the block side then goes after the move and is dropped if the move did not apply (outbox
 * splitBlockSide), so a block is never deleted for a move that lost (store/overdue-move-blocks.test.ts, today2 r1).
 * Rule A (12/4): for a subtask, [오늘로] uses ownDateOp (keeps parent_id) and [날짜 빼기] uses followParentOp (none).
 */
export function overdueMoveOps(row:TuTask,when:TuWhen,today:string,blocks?:readonly TuTimeBlock[]):TuOp[] {
  if(row.do_unit===when.do_unit && row.do_date===when.do_date && row.do_time===when.do_time)return [];
  const at=Date.now();
  const dropped=blocks?.length?blocksLeftByMove(row,blocks,when,{now:at}):[];
  const move:TuOp=row.parent_id
    ? (when.do_unit==='none' || !when.do_date ? followParentOp(row,today,at) : ownDateOp(row,when,today,at))
    : {id:row.id,at,opId:newOpId(),base:row.seq,kind:'task.move',today,to:when,sort_key:row.sort_key};
  return [move,...dropped];
}

export const OVERDUE_SAVE_FAILED = '밀린 일을 옮기지 못했어요. 다시 시도해 주세요.';

/**
 * Watches a committed overdue command and rolls it back (`discardHeld`) if the server rejects it,
 * so the row returns to the server's date with no stale error. Offline / 503 waits stay queued.
 */
export function watchOverdueRejection(
  store: Partial<Pick<TuStore, 'readOnly' | 'getHeld' | 'discardHeld' | 'sendState' | 'localOpState' | 'isRejected' | 'subscribeStatus' | 'subscribe' | 'closeSignal'>>,
  opIds: readonly string[],
  entityIds: readonly string[],
): Promise<'settled' | 'rejected'> {
  if (!opIds.length || store.readOnly || store.closeSignal?.aborted || typeof store.discardHeld !== 'function' || typeof store.subscribeStatus !== 'function') {
    return Promise.resolve('settled');
  }
  const opIdSet = new Set(opIds);
  const matchingHeld = () => (store.getHeld?.() ?? []).filter(
    cmd => !cmd.previousEpoch && cmd.ops.some(op => opIdSet.has(op.opId)),
  );
  const discardMatches = async () => {
    for (const cmd of matchingHeld()) {
      // Recheck the full card against these IDs in the discard transaction, including any linked dates.
      try { await store.discardHeld!(cmd.cmdId, undefined, opIdSet); } catch { /* A failed write leaves the card recoverable. */ }
    }
  };
  const check = (): 'settled' | 'rejected' | null => {
    if (matchingHeld().length > 0 || store.isRejected?.(opIds)) return 'rejected';
    if (typeof store.sendState !== 'function') return 'settled';
    const st = entityIds.length ? store.sendState(entityIds) : 'sent';
    const inFlight = typeof store.localOpState === 'function'
      ? opIds.some(id => store.localOpState!(id) !== null)
      : st !== 'sent';
    if (!inFlight || st === 'sent') return 'settled';
    return null;
  };
  const immediate = check();
  if (immediate === 'rejected') return discardMatches().then(() => 'rejected' as const);
  if (immediate === 'settled') return Promise.resolve('settled');
  return new Promise<'settled' | 'rejected'>(resolve => {
    let done = false;
    let offStatus: (() => void) | undefined;
    let offStore: (() => void) | undefined;
    const finish = (outcome: 'settled' | 'rejected') => {
      if (done) return;
      done = true;
      offStatus?.();
      offStore?.();
      store.closeSignal?.removeEventListener('abort', onClose);
      if (outcome === 'rejected') void discardMatches().then(() => resolve('rejected'));
      else resolve('settled');
    };
    const onClose = () => finish('settled');
    const onUpdate = () => {
      if (done) return;
      const next = check();
      if (next) finish(next);
    };
    // The last row moving can unmount the panel before the answer. The store owns the watch until
    // settlement or close. Row callbacks run before refreshStatus publishes the new getHeld() list.
    store.closeSignal?.addEventListener('abort', onClose, { once: true });
    offStatus = store.subscribeStatus!(onUpdate);
    offStore = store.subscribe?.(() => queueMicrotask(onUpdate));
    onUpdate();
  });
}
