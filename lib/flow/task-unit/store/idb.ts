import type { S3Effect,S3Kind,S3Row } from '../model/stage3';
import type { TuBatch, TuCommand } from '../model/ops';
import type { TuAccountMode, TuConflict, TuDayRecord, TuFolder, TuTask } from '../model/types';
import type { TuHeldCommand } from '../model/store-port';
import type { TuMoveEffect } from '../model/conflict';
import type { ProgressEffect } from '../model/progress';
import type { ResolutionEffect } from '../model/resolution';
import type { CommandReceipt, TuSyncNotice } from '../model/store-port';

export type Kind = 'task' | 'folder' | 'record' | 'conflict' | S3Kind;
export type RowValue = TuTask | TuFolder | TuDayRecord | TuConflict | S3Row;
export type StoredRow = { kind: Kind; id: string; value: RowValue; local: {server: RowValue | null} | null };
export type Queued = TuCommand & {
  dateGuard?: import('./date-guard').DateCheck;
  /** A date's block side publishes one combined receipt under the lead command id. */
  dateLead?: { cmdId: string; receipt?: import('../model/store-port').DateReceipt };
  skippedDates?: string[];
  key: number; createdAt: number; batchId?: string; unfiled?:string; undoContext?:Inverse; trackReceipt?:boolean; resolvesHeld?:string; pendingBaseOps?:string[];
  /** 시간 조각 (Codex int-20261202b P1): this command carries the block side of one change whose task side is the command
   * with this cmdId. It is sent only once that command is answered, and dropped when its task side was not applied. */
  after?:string;
  /** 다시 시도 sent the held originals (same opIds): a rejection of them becomes the fresh retry, not a hold (held-retry.ts). */
  originalRetry?:boolean;
  /** 저장 믿음 (12/1): ops of earlier queued edits this command took the place of (enqueue merges a task.set). A rejection
   * of this command is theirs too, so their undo entries go with it (undo.ts forgetRejectedUndo). */
  absorbed?:string[];
  /** A 되돌리기 (store undo / undoGroup): the op it takes back → its op here (fix3: by op id). Until it is sent it loses the
   * op that would take back what the server kept for another device (outbox.ts keepOthers). */
  takesBack?:Record<string,string>};
export type Held = TuHeldCommand & {key: number; undoContext?:Inverse; trackReceipt?:boolean; absorbed?:string[];
  /** Held again after 다시 시도 sent its originals: the next 다시 시도 goes fresh (held-retry.ts). */
  originalTried?:boolean};
type MoveEntry={id:string;effect:TuMoveEffect};
export type Inverse = {dateCommand?: string; dateGuard?: import('./date-guard').DateCheck; ops: TuCommand['ops']; firstOpId?:string; edit?: string; move?: MoveEntry; moves?:MoveEntry[];
  /** fix3: each op of the command → the op here that takes it back (keepOthers removes by op id). */
  sources?:Record<string,string>;
  s3?:{opId:string;effect:S3Effect}[];
  progress?:{opId:string;id:string;device:string;effect:ProgressEffect}[];
  resolutions?:{opId:string;effect:ResolutionEffect}[];
  /** 일정 줄 (event-fix 20261215): this device's task.kind effects (its receipt undo reads them before the server answers). */
  kinds?:{opId:string;id:string;effect:import('../model/event').TuKindEffect}[];
  /** '하는 중' 1단계: this device's task.ongoing effects (its undo reads them before the server answers). */
  ongoing?:{opId:string;id:string;effect:import('../model/ongoing-read').TuOngoingEffect}[];
  /** r5d: one change split into TU_COMMAND_OPS pieces: every piece's entry has the same group (a folder delete's 되돌리기 takes all). */
  group?:string};
/** 끝이 있는 폴더 v1.2 (store/snap-guard): what a snap assumed — its task's day and folder, and the 기준 날 it counts from. */
export type SnapWatch = { opId: string; id: string; date: string; folder: string | null; base: string; baseDate: string | null; title: string };
export type Meta = {
  deviceId: string; cursor: number; purgeFloor?:number; epoch: number; state: TuAccountMode; undo: Inverse[];
  batch: TuBatch | null; serial: number; generation:number; stop: string | null; persisted: boolean | null;
  /** Only an invalid apply whose commands were moved to held can resume on discard. */
  invalidApply?: boolean;
  /** Shared across tabs and reloads. A new batch never inherits an older one's delay. */
  sendRetry?: { batchId:string; at:number; delay:number } | null;
  unconfirmedBatches?: TuBatch[];
  lease: {tab: string; until: number} | null;
  syncNotice?:TuSyncNotice;
  /** 일정 줄 (event-fix 20261215): the last 할 일 ↔ 일정 command the server refused and the store dropped (store/sender). */
  kindStale?:{id:string;taskId:string};
  snapWatch?:SnapWatch[];
  /** store/snap-guard rule 1: tasks a pull changed, checked for an old link once it is complete. */
  linkCheck?:string[];
  /** store/snap-guard retryWithRule: the opIds the link rule added to queued commands (a 다시 시도 works them out again). */
  ruleOps?:string[];
  dateReceipts?: Record<string,import('../model/store-port').DateReceipt>;
  /** I3 conflict IDs still open for review, displayed at the kept date. */
  keptDates?: string[];
  recordReceipts?:Record<string,CommandReceipt>;
  folderRedirects?:Record<string,string|null>;
};
export type Snapshot = {rows: Map<string, StoredRow>; outbox: Map<number,Queued>; held: Map<string,Held>; meta: Meta};
export const rowKey = (kind: Kind,id: string) => kind + ':' + id;
export function emptySnapshot(): Snapshot {
  return {rows:new Map(),outbox:new Map(),held:new Map(),meta:{
    deviceId:'',cursor:0,epoch:0,state:'legacy',undo:[],batch:null,serial:0,generation:0,stop:null,persisted:null,lease:null}};
}
export type WriteKind = 'local' | 'ack' | 'pull' | 'meta';
export interface TuDatabase {
  durable: boolean;
  read(): Promise<Snapshot>;
  change(kind: WriteKind, work: (state: Snapshot) => void): Promise<Snapshot>;
  close(): void;
}
const TABLES = ['rows','outbox','held','meta'] as const;
type Table = typeof TABLES[number];
function snapshot(data: Record<Table,unknown[]>): Snapshot {
  const s = emptySnapshot();
  for (const item of data.rows as (RowValue & Pick<StoredRow,'kind'|'id'|'local'>)[]) {
    const {kind,id,local,...columns}=item;
    const value=((kind==='record'||kind==='occurrence'||kind==='recordNote')?columns:{...columns,id}) as RowValue;
    s.rows.set(rowKey(kind,id),{kind,id,local,value});
  }
  for (const q of data.outbox as Queued[]) s.outbox.set(q.key,q);
  for (const h of data.held as Held[]) s.held.set(h.cmdId,h);
  for (const {key,value} of data.meta as {key:keyof Meta;value:never}[]) Object.assign(s.meta,{[key]:value});
  return s;
}
function copy(s: Snapshot): Snapshot {
  return {rows:new Map(s.rows),outbox:new Map(s.outbox),held:new Map(s.held),meta:{...s.meta}};
}
function diff<K,V>(store: IDBObjectStore, before: Map<K,V>, after: Map<K,V>, key: (k:K,v:V)=>IDBValidKey, encode:(v:V)=>unknown=v=>v) {
  for (const [k,v] of before) if (!after.has(k)) store.delete(key(k,v));
  for (const [k,v] of after) if (v !== before.get(k)) store.put(encode(v));
}
async function openDevice(owner:string,factory:IDBFactory,create:boolean) {
  const db = await new Promise<IDBDatabase>((resolve,reject) => {
    const req = factory.open('flowme-tu-'+owner,1);
    req.onupgradeneeded = () => {
      if(!create){req.transaction?.abort();return;}
      const v = req.result;
      v.createObjectStore('rows',{keyPath:['kind','id']});
      v.createObjectStore('outbox',{keyPath:'key',autoIncrement:true});
      v.createObjectStore('held',{keyPath:'cmdId'});
      v.createObjectStore('meta',{keyPath:'key'});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.onversionchange = () => db.close();
  return db;
}

/**
 * An already-running sender, including a pre-consent client, understands
 * 'not-enabled' on a moved workspace: it must open again before any upload.
 * A successful open clears that pause. Never replace a different stop, create
 * a workspace or load any personal rows just to request this recheck.
 */
export async function requestWorkspaceRecheck(owner:string,factory:IDBFactory) {
  const db=await openDevice(owner,factory,false);
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('meta','readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error??Error('workspace recheck aborted'));
      const meta=tx.objectStore('meta');
      const state=meta.get('state'),stop=meta.get('stop');
      stop.onsuccess=()=>{
        if(state.result?.value==='moved' && stop.result?.value==null)
          meta.put({key:'stop',value:'not-enabled'});
      };
    });
  }finally{db.close();}
}

export async function openTuDb(owner: string, factory: IDBFactory): Promise<TuDatabase> {
  const db=await openDevice(owner,factory,true);
  function transaction(work?: (s:Snapshot)=>void): Promise<Snapshot> {
    return new Promise((resolve,reject) => {
      const tx = db.transaction([...TABLES], work ? 'readwrite' : 'readonly');
      let state: Snapshot;
      let thrown: unknown;
      tx.onabort = () => reject(thrown ?? tx.error ?? new Error('device transaction aborted'));
      tx.onerror = () => { /* onabort reports the final transaction result */ };
      tx.oncomplete = () => resolve(state);
      const data = {} as Record<Table,unknown[]>;
      let pending = TABLES.length;
      for (const name of TABLES) {
        const req = tx.objectStore(name).getAll();
        req.onsuccess = () => {
          data[name] = req.result;
          if (--pending) return;
          try {
            state = snapshot(data);
            if (!work) return;
            const before = copy(state);
            work(state);
            diff(tx.objectStore('rows'),before.rows,state.rows,(_,v)=>[v.kind,v.id],v=>({...v.value,kind:v.kind,id:v.id,local:v.local}));
            diff(tx.objectStore('outbox'),before.outbox,state.outbox,k=>k);
            diff(tx.objectStore('held'),before.held,state.held,k=>k);
            for (const k of Object.keys(state.meta) as (keyof Meta)[]) {
              if (state.meta[k] !== before.meta[k]) tx.objectStore('meta').put({key:k,value:state.meta[k]});
            }
          } catch (err) { thrown = err; tx.abort(); }
        };
      }
    });
  }
  return {durable:true,read:()=>transaction(),change:(_kind,work)=>transaction(work),close:()=>db.close()};
}
/** Volatile fallback and injected transaction fixture. Commit publishes a private copy only at completion. */
export function memoryDatabase(options: {durable?:boolean; beforeComplete?:(kind:WriteKind)=>void | Promise<void>} = {}): TuDatabase {
  let committed = emptySnapshot();
  let tail: Promise<unknown> = Promise.resolve();
  return {durable:options.durable ?? false, read: async()=>{await tail; return structuredClone(committed);},close(){},
    change(kind,work) {
      const next = tail.then(async()=>{
        const candidate = structuredClone(committed);
        work(candidate);
        await options.beforeComplete?.(kind);
        committed = candidate;
        return structuredClone(committed);
      });
      tail = next.catch(()=>{});
      return next;
    }};
}
