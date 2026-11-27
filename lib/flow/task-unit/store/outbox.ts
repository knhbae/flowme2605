import { redirectedOps } from './folder-recovery';
import { organizeHeldNotes } from './held-notes';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import { TU_BATCH_TARGET_BYTES, TU_REQUEST_MAX_BYTES } from '../model/limits';
import type { TuBatch, TuCommand, TuOp, TuOpResult } from '../model/ops';
import { type TuRepeat } from '../model/stage3';
import { activeHeldOps } from '../model/store-port';
import { gateRecordOpForSend, legacyRecordNote, PROGRESS_NOTES_WRITE } from '../model/record-extra';
import { gateCommandOpsForSend, REPEAT_EXTRAS_WRITE } from '../model/task-extra';
import type { TuTask } from '../model/types';
import { isTuOp } from '../model/wire';
import { rowKey, type Held, type Queued, type Snapshot } from './idb';

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
// These reject a new task's fields or placement. An identity collision is a separate failure.
const createDraftReasons = new Set(['shape','id','parent-missing','parent-cycle','folder-missing','date','limit']);

function createdRepeatIds(ops: readonly TuOp[], into: Set<string>) {
  for (const op of ops) {
    if (op.kind === 'repeat.split') into.add(op.newId);
    else if (op.kind === 'repeat.put') into.add(op.id);
  }
}

function serverRepeat(s: Snapshot, id: string): TuRepeat | undefined {
  const stored = s.rows.get(rowKey('repeat', id));
  if (!stored || stored.kind !== 'repeat') return undefined;
  const row = (stored.local ? stored.local.server : stored.value) as TuRepeat | null;
  return row && row.seq > 0 ? row : undefined;
}

export function enqueue(s:Snapshot, ops:readonly TuOp[], now:number, merge = true): Queued {
  if (!ops.length || ops.length > 500) throw new RangeError('command size');
  const {ops:placed,unfiled}=redirectedOps(ops,s.meta.folderRedirects);
  const op=placed[0];
  if (merge && ops.length === 1 && op.kind === 'task.set') {
    const previous = [...s.outbox.values()].reverse().find(cmd=>cmd.ops.some(o=>o.id===op.id));
    const old = previous?.ops[0];
    if (previous && !previous.batchId && previous.ops.length===1 && old?.kind==='task.set' && old.group===op.group) {
      const combined = {...previous,unfiled,ops:[{...op,base:old.base}]};
      s.outbox.set(previous.key,combined);
      return combined;
    }
  }
  // Link follow-up repeat.split ops whose target series is still unconfirmed to the earlier queued creator,
  // or immediately bind the confirmed server seq if our device's split already landed.
  let finalOps = placed;
  const pendingBaseOps: string[] = [];
  if (placed.some(o => o.kind === 'repeat.split' && o.base === 0)) {
    const queuedCreates = new Set<string>();
    for (const prev of s.outbox.values()) createdRepeatIds(prev.ops, queuedCreates);
    finalOps = placed.map(item => {
      if (item.kind !== 'repeat.split' || item.base !== 0) return item;
      if (queuedCreates.has(item.id)) {
        pendingBaseOps.push(item.opId);
        return item;
      }
      const confirmed = serverRepeat(s, item.id);
      if (confirmed && confirmed.groups.change?.d === s.meta.deviceId) {
        return { ...item, base: confirmed.seq };
      }
      pendingBaseOps.push(item.opId);
      return item;
    });
  }
  const q: Queued = {
    key: ++s.meta.serial, cmdId: newCmdId(), ops: finalOps, createdAt: now,
    ...(unfiled ? { unfiled } : {}),
    ...(pendingBaseOps.length ? { pendingBaseOps } : {}),
  };
  s.outbox.set(q.key,q);
  return q;
}

/**
 * Resolves queued repeat.split ops whose base depended on an earlier unconfirmed repeat creation.
 * Once the creator is acknowledged and rebuilt, binds the confirmed server seq; if the creator failed
 * or another device modified the series first, holds the dependent command instead of sending base=0.
 */
export function resolveQueuedRepeatBases(s: Snapshot, now = Date.now()) {
  const pendingCreated = new Set<string>();
  const ordered = [...s.outbox.values()].sort((a, b) => a.key - b.key);
  for (const q of ordered) {
    if (q.batchId) {
      createdRepeatIds(q.ops, pendingCreated);
      continue;
    }
    const linked = q.pendingBaseOps?.length ? new Set(q.pendingBaseOps) : null;
    const needsCheck = q.ops.some(op => op.kind === 'repeat.split' && (op.base === 0 || linked?.has(op.opId)));
    if (!needsCheck) {
      createdRepeatIds(q.ops, pendingCreated);
      continue;
    }
    let holdReason: 'exists' | 'missing' | null = null;
    let changed = false;
    const stillPending: string[] = [];
    const nextOps: TuOp[] = [];
    for (const op of q.ops) {
      if (op.kind !== 'repeat.split' || (op.base !== 0 && !linked?.has(op.opId)) || op.base > 0) {
        nextOps.push(op);
        continue;
      }
      if (pendingCreated.has(op.id)) {
        stillPending.push(op.opId);
        nextOps.push(op);
        continue;
      }
      const confirmed = serverRepeat(s, op.id);
      if (confirmed) {
        if (confirmed.groups.change?.d === s.meta.deviceId) {
          changed = true;
          nextOps.push({ ...op, base: confirmed.seq });
        } else {
          holdReason = holdReason ?? 'exists';
          nextOps.push(op);
        }
      } else {
        holdReason = holdReason ?? 'missing';
        nextOps.push(op);
      }
    }
    if (holdReason) {
      holdRejected(s, q, holdReason, now);
      continue;
    }
    const prevPending = q.pendingBaseOps ?? [];
    const pendingChanged = prevPending.length !== stillPending.length || prevPending.some((id, i) => id !== stillPending[i]);
    if (changed || pendingChanged) {
      const updated: Queued = { ...q, ops: nextOps };
      if (stillPending.length) updated.pendingBaseOps = stillPending;
      else delete updated.pendingBaseOps;
      s.outbox.set(q.key, updated);
      createdRepeatIds(nextOps, pendingCreated);
    } else {
      createdRepeatIds(q.ops, pendingCreated);
    }
  }
}
export function heldDraft(q:Queued,reason:string,now:number):Held {
  const previousNote = q.undoContext?.s3?.flatMap(effect => effect.effect.entries).find(entry => entry.kind === 'recordNote')?.before;
  return {cmdId:q.cmdId,key:q.key,ops:q.ops,reason,heldAt:now,
    ...(q.trackReceipt ? {trackReceipt:true,undoContext:q.undoContext} : {}),
    ...(previousNote && 'fields' in previousNote ? {recoveryNote:previousNote.fields.note ?? ''} : {})};
}
export function holdRejected(s:Snapshot, q:Queued, reason:string, now:number, organize=true) {
  let latest = heldDraft(q,reason,now);
  const edit = q.ops[0];
  if (q.ops.length === 1 && reason === 'missing' && edit?.kind === 'task.set' && edit.group === 'title') {
    // The title was queued while its create was in flight. Both now have a definitive rejection.
    const previous = [...s.held.values()].filter(h => !h.previousEpoch && h.key < q.key &&
      activeHeldOps(h).some(op => op?.id === edit.id)).sort((a,b)=>b.key-a.key)[0];
    const create = previous?.ops[0];
    if (previous?.ops.length === 1 && !previous.superseded?.length && createDraftReasons.has(previous.reason) &&
        create?.kind === 'task.put') {
      latest = {...latest,reason:previous.reason,ops:[{...create,opId:newOpId(),at:edit.at,row:{...create.row,title:edit.value.title}}]};
    }
  }
  const put = latest.ops[0];
  // Only a standalone rejected create can replace another draft in full.
  // Other commands may contain independent edits that must remain recoverable.
  if (latest.ops.length === 1 && put?.kind === 'task.put' && typeof put.id === 'string' && put.id.trim() &&
      createDraftReasons.has(latest.reason)) {
    for (const [cmdId,held] of s.held) {
      const old = held.ops[0];
      if (held.previousEpoch || held.superseded?.length || held.reason !== latest.reason || held.ops.length !== 1 ||
          old?.kind !== 'task.put' || old.id !== put.id) continue;
      if (held.key > latest.key) latest = held;
      s.held.delete(cmdId);
    }
  }
  s.held.set(latest.cmdId,latest);
  if(organize && q.ops.some(op=>op.kind.startsWith('note.') || legacyRecordNote(op)!==undefined))organizeHeldNotes(s);
  s.outbox.delete(q.key);
}
function gateOpsForSend(ops: readonly TuOp[], writeExtras: boolean, writeNotes: boolean): TuOp[] {
  const gated = writeExtras ? ops : gateCommandOpsForSend(ops, false);
  return gated.filter(op => gateRecordOpForSend(op, writeNotes));
}
/** An incomplete server receipt may only be retried with its identical batch. */
export function canReplayBatch(batch:TuBatch, writeExtras=REPEAT_EXTRAS_WRITE, writeNotes=PROGRESS_NOTES_WRITE) {
  return batch.commands.every(({ops}) => {
    const gated = gateOpsForSend(ops, writeExtras, writeNotes);
    return gated.length === ops.length && gated.every((op,i) => op === ops[i]);
  });
}
/** True when one wire command mixes note.* ops with non-note ops (e.g. task.put + note.put in detachOps). */
function isMixedNoteCommand(ops: readonly TuOp[]): boolean {
  return ops.some(op => op.kind.startsWith('note.')) && ops.some(op => !op.kind.startsWith('note.'));
}
const hasNoteOp = (ops: readonly TuOp[]) => ops.some(op => op.kind.startsWith('note.'));
/**
 * A confirmed-unreached batch with gated notes can be repacked. Mixed commands stay whole; the usual gates apply
 * to independent commands when assigning the new batch.
 */
export function canSplitUnreachedNoteBatch(batch:TuBatch, writeNotes=PROGRESS_NOTES_WRITE) {
  return !writeNotes && batch.commands.some(c => hasNoteOp(c.ops));
}
/**
 * Per-task order while notes cannot be sent (memo gate OFF, Codex r2 P1): a mixed note command that waits on this device holds
 * back only the later commands on the same entities — the ids it writes, the ops it may be undone by, and removals of the
 * folder or parent it places into. Changes of other tasks go on. A purge, which is not tied to the entities it names, never
 * passes a held command (a delay rather than a reordering).
 */
type HeldEntities = { ids: Set<string>; refs: Set<string> };
const OP_REF_KEYS = ['newId', 'undoOf', 'expected', 'deleteBatch', 'copyId'] as const;
const ROW_REF_KEYS = ['parent_id', 'folder_id', 'detached_task_id'] as const;
const CASCADING_KINDS = new Set(['task.delete', 'task.restore', 'folder.delete', 'folder.restore', 'repeat.delete', 'repeat.stop', 'memo.delete']);
function opRefs(s: Snapshot, op: TuOp): Set<string> {
  const o = op as unknown as Record<string, unknown>;
  const out = new Set<string>();
  for (const k of OP_REF_KEYS) if (typeof o[k] === 'string' && o[k]) out.add(o[k] as string);
  for (const holder of [o.row, o.value, o.to]) {
    if (!holder || typeof holder !== 'object') continue;
    for (const k of ROW_REF_KEYS) {
      const v = (holder as Record<string, unknown>)[k];
      if (typeof v === 'string' && v) out.add(v);
    }
  }
  // Deletes and restores can affect existing descendants even when the op has no placement fields.
  const visited = new Set<string>();
  const tasks = [op.id];
  for (const id of tasks) {
    if (visited.has(id)) continue;
    visited.add(id);
    const stored = s.rows.get(rowKey('task', id));
    if (!stored) continue;
    for (const task of [stored.value, stored.local?.server] as (TuTask | null | undefined)[]) {
      if (task?.folder_id) out.add(task.folder_id);
      if (task?.parent_id) {
        out.add(task.parent_id);
        tasks.push(task.parent_id);
      }
    }
  }
  return out;
}
function heldEntities(): HeldEntities { return { ids: new Set(), refs: new Set() }; }
function holdEntities(s: Snapshot, held: HeldEntities, ops: readonly TuOp[]) {
  for (const op of ops) {
    held.ids.add(op.id); held.ids.add(op.opId);
    const o = op as unknown as Record<string, unknown>;
    if (typeof o.newId === 'string' && o.newId) held.ids.add(o.newId);
    if (typeof o.deleteBatch === 'string' && o.deleteBatch) held.ids.add(o.deleteBatch);
    for (const ref of opRefs(s, op)) held.refs.add(ref);
  }
}
/** 'stop': nothing after this command may go; true: this command waits with the held ones; false: it is independent. */
function waitsOnHeld(s: Snapshot, held: HeldEntities, ops: readonly TuOp[]): boolean | 'stop' {
  if (!held.ids.size) return false;
  if (ops.some(op => op.kind === 'trash.purge')) return 'stop';
  for (const op of ops) {
    if (held.ids.has(op.id)) return true;
    for (const ref of opRefs(s, op)) if (held.ids.has(ref)) return true;
    if (CASCADING_KINDS.has(op.kind) && held.refs.has(op.id)) return true;
  }
  return false;
}
/** True when a command of `batchId` depends on a mixed note command that waits ahead of it on this device. */
function waitsBehindHeldNote(s: Snapshot, batchId: string): boolean {
  const held = heldEntities();
  let stop = false;
  for (const q of [...s.outbox.values()].sort((a,b) => a.key - b.key)) {
    if (q.batchId === batchId) {
      if (stop || waitsOnHeld(s, held, q.ops)) return true;
      continue;
    }
    if (q.batchId) continue;
    if (hasNoteOp(q.ops)) {
      if (isMixedNoteCommand(q.ops)) holdEntities(s, held, q.ops);
      continue;
    }
    const wait = waitsOnHeld(s, held, q.ops);
    if (wait === 'stop') stop = true;
    else if (wait) holdEntities(s, held, q.ops);
  }
  return false;
}
/** Returns a confirmed-unreached batch's commands to the queue unchanged (same cmdId and opIds), to be packed again. */
function releaseBatch(s: Snapshot, batchId: string) {
  for (const [key, q] of s.outbox) if (q.batchId === batchId) s.outbox.set(key, { ...q, batchId: undefined });
  clearAssignedBatch(s, batchId);
}
function clearAssignedBatch(s: Snapshot, batchId: string) {
  if (s.meta.batch?.batchId === batchId) s.meta.batch = null;
  if (s.meta.unconfirmedBatches?.length) {
    s.meta.unconfirmedBatches = s.meta.unconfirmedBatches.filter(b => b.batchId !== batchId);
  }
}
// Earlier clients parked an unanswered batch and could rotate that list on retry.
// Resume assigned batches by their durable outbox keys before assigning any new work.
export function resumeUnconfirmedBatch(s: Snapshot) {
  if (!s.meta.unconfirmedBatches?.length) return;
  const saved = new Map(s.meta.unconfirmedBatches.map(batch => [batch.batchId, batch]));
  if (s.meta.batch) saved.set(s.meta.batch.batchId, s.meta.batch);
  const ordered: TuBatch[] = [];
  for (const q of [...s.outbox.values()].sort((a,b) => a.key - b.key)) {
    const batch = q.batchId && saved.get(q.batchId);
    if (batch) {
      ordered.push(batch);
      saved.delete(batch.batchId);
    }
  }
  s.meta.unconfirmedBatches = ordered;
  s.meta.batch = ordered[0] ?? null;
}
export function nextBatch(
  s: Snapshot,
  now = Date.now(),
  writeExtras = REPEAT_EXTRAS_WRITE,
  writeNotes = PROGRESS_NOTES_WRITE,
  /** The assigned batch the server confirmed it never received (lookup found nothing). */
  unreachedBatchId?: string,
): TuBatch | null {
  if (s.meta.batch?.commands.some(c => c.ops.some(op => legacyRecordNote(op) !== undefined))) {
    const droppedId = s.meta.batch.batchId;
    for (const [key, q] of s.outbox) if (q.batchId === droppedId)
      s.outbox.set(key, { ...q, batchId: undefined });
    clearAssignedBatch(s, droppedId);
  }
  // Memo gate OFF (Codex r2 P1): an unreached batch with a note, or one that depends on a mixed note command waiting
  // ahead of it, goes back to the queue whole; the packing below keeps per-task order and lets other tasks go.
  if (s.meta.batch && !writeNotes && s.meta.batch.batchId === unreachedBatchId &&
      (canSplitUnreachedNoteBatch(s.meta.batch, writeNotes) || waitsBehindHeldNote(s, s.meta.batch.batchId))) {
    releaseBatch(s, s.meta.batch.batchId);
  }
  if (s.meta.batch) {
    // A batch whose receipt is unknown keeps a mixed note+non-note command intact until notes can be sent again,
    // so later dependent ops (e.g. task.delete) cannot overtake the command's creation/state.
    if (!writeNotes && s.meta.batch.commands.some(c => isMixedNoteCommand(c.ops))) return null;
    let changed = false;
    let droppedAny = false;
    const nextCommands: TuCommand[] = [];
    for (const cmd of s.meta.batch.commands) {
      const gated = gateOpsForSend(cmd.ops, writeExtras, writeNotes);
      if (gated.length !== cmd.ops.length) { droppedAny = true; changed = true; }
      else if (gated.some((op, i) => op !== cmd.ops[i])) changed = true;
      if (gated.length) nextCommands.push({ cmdId: cmd.cmdId, ops: gated });
    }
    if (changed) {
      if (droppedAny || !nextCommands.length) {
        const droppedId = s.meta.batch.batchId;
        for (const [key, q] of s.outbox) {
          if (q.batchId !== droppedId) continue;
          if (!writeNotes && q.ops.some(op => op.kind.startsWith('note.'))) {
            s.outbox.set(key, { ...q, batchId: undefined });
            continue;
          }
          const gated = gateOpsForSend(q.ops, writeExtras, writeNotes);
          if (!gated.length) s.outbox.delete(key);
          else s.outbox.set(key, { ...q, ops: gated, batchId: undefined });
        }
        clearAssignedBatch(s, droppedId);
      } else {
        const byCmd = new Map(nextCommands.map(c => [c.cmdId, c.ops]));
        for (const [key, q] of s.outbox) {
          const updated = byCmd.get(q.cmdId);
          if (q.batchId === s.meta.batch.batchId && updated) s.outbox.set(key, { ...q, ops: updated });
        }
        s.meta.batch = { ...s.meta.batch, commands: nextCommands };
      }
    }
    if (s.meta.batch) {
      if (bytes({kind:'apply',batch:s.meta.batch}) <= TU_REQUEST_MAX_BYTES) return s.meta.batch;
      // A legacy batch above the HTTP ceiling could never have reached apply.
      // Repack its commands with their original operation IDs.
      const droppedId = s.meta.batch.batchId;
      for (const [key,q] of s.outbox) {
        if (q.batchId === droppedId) s.outbox.set(key,{...q,batchId:undefined});
      }
      clearAssignedBatch(s, droppedId);
    }
  }
  resolveQueuedRepeatBases(s, now);
  const commands: TuCommand[] = [];
  const batchId = newBatchId();
  const batch: TuBatch = {schema:'flowme-tu-batch/1',epoch:s.meta.epoch,deviceId:s.meta.deviceId,batchId,cursor:s.meta.cursor,commands};
  const overhead = bytes({kind:'apply',batch});
  let size = overhead;
  let count = 0;
  const batchCreatedRepeats = new Set<string>();
  const parkedBatches = new Set((s.meta.unconfirmedBatches ?? []).map(b => b.batchId));
  const held = heldEntities();
  for (const q of [...s.outbox.values()].sort((a,b)=>a.key-b.key)) {
    if (commands.length >= 200) break;
    // Never steal or jump past commands belonging to a later unconfirmed batch awaiting lookup.
    if (q.batchId && parkedBatches.has(q.batchId)) break;
    if (q.ops.some(op => legacyRecordNote(op) !== undefined)) {
      holdRejected(s, q, 'legacy-note', now);
      continue;
    }
    // Leave the whole wire command intact until notes can be sent again. A mixed command (note + non-note ops) holds
    // back only the later commands on its own entities; changes of other tasks are not blocked behind it.
    if (!writeNotes && hasNoteOp(q.ops)) {
      if (isMixedNoteCommand(q.ops)) holdEntities(s, held, q.ops);
      continue;
    }
    const wait = waitsOnHeld(s, held, q.ops);
    if (wait === 'stop') break;
    if (wait) {
      holdEntities(s, held, q.ops);
      continue;
    }
    let current = q;
    const unresolved = current.ops.filter(op => op.kind === 'repeat.split' && op.base === 0);
    if (unresolved.length) {
      if (unresolved.some(op => batchCreatedRepeats.has(op.id))) break;
      holdRejected(s, current, 'missing', now);
      continue;
    }
    const gated = gateOpsForSend(current.ops, writeExtras, writeNotes);
    if (!gated.length) {
      s.outbox.delete(current.key);
      continue;
    }
    if (gated.length !== current.ops.length || gated.some((op, i) => op !== current.ops[i])) {
      current = { ...current, ops: gated };
      s.outbox.set(current.key, current);
    }
    const command = {cmdId:current.cmdId,ops:current.ops};
    const commandSize = bytes(command);
    const invalid = !current.ops.length || current.ops.length > 500 || !current.ops.every(isTuOp);
    const reason = invalid ? 'shape' : overhead + commandSize > TU_BATCH_TARGET_BYTES ? 'limit' : null;
    if (reason) {
      holdRejected(s,current,reason,now);
      continue;
    }
    const nextSize = size + commandSize + (commands.length ? 1 : 0);
    if (count + current.ops.length > 500 || nextSize > TU_BATCH_TARGET_BYTES) break;
    size = nextSize;
    count += current.ops.length;
    s.outbox.set(current.key,{...current,batchId});
    createdRepeatIds(current.ops, batchCreatedRepeats);
    commands.push(command);
  }
  if (!commands.length) return null;
  return s.meta.batch = batch;
}

function cell(op: TuOp): string {
  const field = op.kind==='occ.put' ? JSON.stringify(['occurrence',op.day,Object.keys(op.value).sort(),op.value.item?.id])
    : op.kind==='record.put' ? 'progress:'+op.day
    : op.kind==='note.put' || op.kind==='note.delete' ? 'note:'+op.target+':'+op.day
    : op.kind === 'task.set' ? op.group :
    op.kind === 'task.delete' || op.kind === 'task.restore' ? 'lifecycle' : op.kind;
  return JSON.stringify([op.id,field]);
}

export function supersedeHeld(s:Snapshot, saved:Queued) {
  if (!s.held.size) return;
  const cells = new Set(saved.ops.filter(op=>op.kind!=='folder.set').map(cell));
  const folderFields=new Map<string,Set<string>>();
  for(const op of saved.ops)if(op.kind==='folder.set'){
    const fields=folderFields.get(op.id)??new Set<string>();
    for(const k of Object.keys(op.value))fields.add(k);
    folderFields.set(op.id,fields);
  }
  for (const [cmdId,held] of s.held) {
    if (held.previousEpoch || held.key >= saved.key) continue;
    const obsolete = held.ops.filter(op => cells.has(cell(op))).map(op=>op.opId);
    const supersededFields={...held.supersededFields};
    let partial=false;
    for(const op of held.ops)if(op.kind==='folder.set' && folderFields.has(op.id)){
      const names=Object.keys(op.value);
      const matched=names.filter(k=>folderFields.get(op.id)!.has(k)||supersededFields[op.opId]?.includes(k));
      if(matched.length===names.length)obsolete.push(op.opId);
      else if(matched.length){supersededFields[op.opId]=matched;partial=true;}
    }
    if (obsolete.length || partial) s.held.set(cmdId,{...held,...(partial?{supersededFields}:{}),superseded:[...new Set([...(held.superseded ?? []),...obsolete])]});
  }
}
export function completeReceipt(batch:TuBatch, results:readonly TuOpResult[],ordered=false): boolean {
  const orderedIds=batch.commands.flatMap(c=>c.ops.map(op=>op.opId));
  if(ordered)return orderedIds.length===results.length && results.every((r,i)=>r.opId===orderedIds[i]);
  const ids = new Set(orderedIds);
  const actual = new Set(results.map(r=>r.opId));
  return ids.size===orderedIds.length && ids.size===results.length && actual.size===results.length && [...ids].every(id=>actual.has(id));
}
export function keepPending(s:Snapshot,reason:string,now:number,previousEpoch=false) {
  for (const q of s.outbox.values()) s.held.set(q.cmdId,{...heldDraft(q,reason,now),previousEpoch});
  s.outbox.clear();
  s.meta.unconfirmedBatches=[];
  organizeHeldNotes(s);
  s.meta.batch=null;
}
export function freshOps(ops:readonly TuOp[], now:number): TuOp[] {
  const ids = new Map(ops.map(op=>[op.opId,newOpId()]));
  return ops.map(op=>({...op,opId:ids.get(op.opId)!,at:now,
    ...((op.kind==='task.move'||op.kind==='record.put'||op.kind==='conflict.reopen'||op.kind==='stage3.undo'||op.kind==='note.undo') && op.undoOf && ids.has(op.undoOf) ? {undoOf:ids.get(op.undoOf)!} : {}),
    ...((op.kind==='note.put' || op.kind==='note.delete') && op.expected && ids.has(op.expected) ? {expected:ids.get(op.expected)!} : {})}));
}
