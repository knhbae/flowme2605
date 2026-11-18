import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { decide, type TuMoveEffect } from '../model/conflict';
import type { ProgressEffect } from '../model/progress';
import type { ResolutionEffect } from '../model/resolution';
import type { TuBatch, TuOpResult, TuRejectReason } from '../model/ops';
import type { TuConflict, TuDayRecord, TuFolder, TuRows, TuTask } from '../model/types';
import type { TuApplyResult, TuLookupResult, TuOpenResult, TuOpenValue, TuPullResult, TuPullValue, TuRequest } from '../model/wire';
import type { TuServerOp } from './validate-batch';

type Receipt = {
  payload: string; batchId: string; seq: number; answer: TuOpResult; entity: string;
  effect?: TuMoveEffect;
  progressEffect?:ProgressEffect;device?:string;undone?:boolean;
  resolutionEffect?:ResolutionEffect;
};
type Account = {
  seq: number; tasks: Map<string, TuTask>; folders: Map<string, TuFolder>;
  records: Map<string, TuDayRecord>; conflicts: Map<string, TuConflict>; ops: Map<string, Receipt>;
};
const epoch = 1;
const recordKey = (id: string, day: string) => JSON.stringify([id, day]);
const textOrder = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const fixtures = ['000000000001', '000000000002'].map(suffix => '00000000-0000-4000-8000-' + suffix);
const ok = <T>(value: T) => ({ ok: true as const, value });
const openConflicts = (a: Account) => [...a.conflicts.values()].filter(c => c.resolved_at === null)
  .sort((x, y) => x.seq - y.seq || textOrder(x.id, y.id));
function copy(a: Account): Account {
  // decide returns replacement rows; shared row objects are never mutated.
  return { seq: a.seq, tasks: new Map(a.tasks), folders: new Map(a.folders), records: new Map(a.records),
    conflicts: new Map(a.conflicts), ops: new Map(a.ops) };
}
function changes(a: Account, cursor: number): TuRows {
  const included = (row: {seq: number}) => row.seq > cursor && row.seq <= a.seq;
  const ordered = (x: TuTask | TuFolder, y: TuTask | TuFolder) => x.seq - y.seq || textOrder(x.id,y.id);
  return { tasks: [...a.tasks.values()].filter(included).sort(ordered), folders: [...a.folders.values()].filter(included).sort(ordered),
    dayRecords: [...a.records.values()].filter(included).sort((x,y) => x.seq - y.seq || textOrder(x.task_id,y.task_id) || textOrder(x.day,y.day)) };
}
function operation(a: Account, op: TuServerOp, batch: TuBatch<TuServerOp>, now: number): TuOpResult {
  const payload = canonicalJson(op);
  const prior = a.ops.get(op.opId);
  if (prior) return prior.payload === payload ? prior.answer : { opId: op.opId, result: 'rejected', reason: 'idempotency-conflict' };
  if (op.kind === 'invalid') return {opId: op.opId, result: 'rejected', reason: 'shape'};
  const group = op.kind === 'task.move' ? 'when' : op.kind === 'task.set' ? op.group : undefined;
  const conflict = op.kind === 'conflict.resolve' ? a.conflicts.get(op.id) : group ?
    [...a.conflicts.values()].find(c => c.entity_id === op.id && c.grp === group && c.resolved_at === null) : undefined;
  const decision = decide(a.tasks.get(op.kind === 'conflict.resolve' && conflict ? conflict.entity_id : op.id),
    op, batch.deviceId, now, conflict, {
      seq: ++a.seq, taskCount: a.tasks.size, folderCount: a.folders.size,
      getTask: id => a.tasks.get(id), getFolder: id => a.folders.get(id), getRecord: (id, day) => a.records.get(recordKey(id, day)),
      folders:()=>a.folders.values(),tasks:()=>a.tasks.values(),
      getConflict:id=>a.conflicts.get(id),getOpenConflict:(id,grp)=>openConflicts(a).find(c=>c.entity_id===id && c.grp===grp),
      getResolution:id=>{const p=a.ops.get(id);return p?.resolutionEffect?{effect:p.resolutionEffect,undone:p.undone}:undefined;},
      getProgress:id=>{
        const r=a.ops.get(id);
        return r?.progressEffect && r.device ? {id:r.entity,device:r.device,effect:r.progressEffect,undone:r.undone}:undefined;
      },
      getMove: id => {
        const r = a.ops.get(id);
        return r?.effect ? { id: r.entity, result: r.answer.result, effect: r.effect,device:r.device } : undefined;
      },
    });
  const answer: TuOpResult = { opId: op.opId, result: decision.result, ...(decision.reason ? {reason: decision.reason} : {}),
    ...(decision.conflictId ? {conflictId: decision.conflictId} : {}) };
  if (decision.result === 'rejected') return answer;
  if (decision.row) a.tasks.set(decision.row.id, decision.row);
  const related=decision.ancestors??[];
  if(op.kind==='folder.delete'||op.kind==='folder.restore'||op.kind==='folder.set'){
    for(const member of related.slice().sort((x,y)=>textOrder(x.id,y.id)))a.tasks.set(member.id,{...member,seq:++a.seq});
  } else for (const parent of related) a.tasks.set(parent.id,parent);
  if (decision.folder) a.folders.set(decision.folder.id, decision.folder);
  if (decision.record) a.records.set(recordKey(decision.record.task_id, decision.record.day), decision.record);
  if (decision.conflict) a.conflicts.set(decision.conflict.id, decision.conflict);
  if (decision.undoneOpId) {
    const original = a.ops.get(decision.undoneOpId)!;
    a.ops.set(decision.undoneOpId, { ...original, effect: {...original.effect!, undone_by: op.opId} });
  }
  const undone=decision.undoneProgress??decision.undoneResolution;
  if(undone){
    const prior=a.ops.get(undone)!;
    a.ops.set(undone,{...prior,undone:true});
  }
  a.ops.set(op.opId, {payload,batchId:batch.batchId,seq:a.seq,answer,entity:op.id,effect:decision.effect,
    progressEffect:decision.progressEffect,resolutionEffect:decision.resolutionEffect,device:batch.deviceId});
  return answer;
}

export class TuMemoryBackend {
  private readonly accounts = new Map<string, Account>();
  constructor(owners: readonly string[] = fixtures, private readonly now = Date.now) {
    for (const owner of owners) this.accounts.set(owner, {
      seq: 0, tasks: new Map(), folders: new Map(), records: new Map(), conflicts: new Map(), ops: new Map(),
    });
  }

  handle(owner: string, req: TuRequest<TuServerOp>): TuOpenResult | TuPullResult | TuLookupResult | TuApplyResult {
    let account = this.accounts.get(owner);
    if (req.kind === 'open') return ok<TuOpenValue>({ exists: !!account, state: account ? 'moved' : 'legacy',
      epoch: account ? epoch : 0, seq: account?.seq ?? 0, purgeFloor: 0, schemaVersion: 1, settings: {} });
    if (req.kind === 'lookup') {
      const receipts = [...(account?.ops.values() ?? [])].filter(r => r.batchId === req.batchId)
        .sort((a,b) => a.seq - b.seq || textOrder(a.answer.opId,b.answer.opId))
        .map(({answer}) => ({opId: answer.opId, result: answer.result, ...(answer.reason ? {reason: answer.reason} : {})}));
      return ok(receipts.length ? {results: receipts} : null);
    }
    if (!account) return {ok:false, reason:'not-enabled'};
    if (req.kind === 'pull') {
      const rows = changes(account, req.cursor);
      const ordered = [...rows.tasks, ...rows.folders, ...rows.dayRecords].map(r => r.seq).sort((a,b) => a-b);
      const next = ordered[req.max - 1] ?? account.seq;
      return ok<TuPullValue>({ state: 'moved', epoch, seq: account.seq, next, done: next === account.seq, purgeFloor: 0,
        rows: { tasks: rows.tasks.filter(r => r.seq <= next), folders: rows.folders.filter(r => r.seq <= next),
          dayRecords: rows.dayRecords.filter(r => r.seq <= next) }, conflicts: openConflicts(account) });
    }
    const { batch } = req;
    if (batch.epoch !== epoch) return {ok:false, reason:'epoch-mismatch'};
    const results: TuOpResult[] = [];
    const now = this.now();
    for (const cmd of batch.commands) {
      const draft = copy(account);
      const answers: TuOpResult[] = [];
      let reason: TuRejectReason | undefined;
      for (const op of cmd.ops) {
        const answer = operation(draft, op, batch, now);
        if (answer.result === 'rejected') {
          reason = answer.reason ?? 'internal';
          break;
        }
        answers.push(answer);
      }
      if (reason) {
        for (const op of cmd.ops) {
          const answer: TuOpResult = {opId: op.opId, result:'rejected', reason};
          if (!account.ops.has(op.opId)) account.ops.set(op.opId, {
            payload: canonicalJson(op), batchId: batch.batchId, seq: account.seq, answer, entity: op.id,
          });
          results.push(answer);
        }
      } else {
        account = draft;
        results.push(...answers);
      }
    }
    this.accounts.set(owner, account);
    const rows = changes(account, batch.cursor);
    const pullNeeded = rows.tasks.length + rows.folders.length + rows.dayRecords.length > 500;
    return ok({epoch, seq: account.seq, results, changed: pullNeeded ? null : rows, pullNeeded, conflicts: openConflicts(account)});
  }
}

// This module is dynamically loaded only after the request passes the local fixture boundary.
export const localTuBackend = new TuMemoryBackend();
