import { redirectedOps } from './folder-recovery';
import { organizeHeldNotes } from './held-notes';
import { newBatchId, newCmdId, newOpId } from '../model/ids';
import { TU_BATCH_TARGET_BYTES, TU_REQUEST_MAX_BYTES } from '../model/limits';
import type { TuBatch, TuCommand, TuOp, TuOpResult } from '../model/ops';
import { type TuRepeat } from '../model/stage3';
import { activeHeldOps } from '../model/store-port';
import { gateRecordOpForSend, legacyRecordNote, PROGRESS_NOTES_WRITE } from '../model/record-extra';
import { gateCommandOpsForSend, REPEAT_EXTRAS_WRITE } from '../model/task-extra';
import { ONGOING_WRITE } from '../model/ongoing-read';
import { gateOngoingOpForSend } from '../model/ongoing-wire';
import { EVENT_ROW_WRITE, gateKindOpForSend, waitsForKind } from '../model/event-read';
import { isTuOp } from '../model/wire';
import { sameSlot, type TuBlockSeen, type TuTimeBlock } from '../model/time-blocks';
import { reapplyPending } from './memory-store';
import { rowKey, type Held, type Inverse, type Queued, type Snapshot } from './idb';
import { forgetRejectedUndo } from './undo';
import { readBase } from '../model/task-base';
import { isBaseDay } from '../model/event-read';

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

/**
 * 시간 조각 (Codex int-20261202b P1): one change that moves a task (task.move) and touches its blocks (block.put / delete,
 * and the length a promotion copies from a block, task.set 'extra') goes as two commands: the task side first, then the
 * block side once the task side is answered. The server applies a block op whatever happened to the move in the same
 * command (only repeat / occ / memo / settings / stage3 / trash commands are all-or-nothing), so a move that lost to
 * another device's change would still delete the block. 끝내기 (task.set 'done') leads the same way (B 1단계: the time it
 * empties goes only once the finish applied). Null: nothing to split.
 */
export function splitBlockSide(ops: readonly TuOp[], linkHeld?: (taskId: string) => boolean): [lead: TuOp[], blockSide: TuOp[]] | null {
  const moved = new Set(ops.flatMap(op => op.kind === 'task.move' ? [op.id] : []));
  // 끝이 있는 폴더 v1.2 (Codex a5fab5b5 FIX 3): a snap — the link a moved task gets in the same change (task.set 'extra'
  // with own_values.base) — on a task whose server row holds no link yet. The server makes such a command all or nothing
  // only when a row it holds has a link or is a 기준 날 (tu_apply_v1 phase3_compound), so a first snap could land while its
  // move lost (date 12/12, link counted for 12/11). It goes as the side: only once the move applied. A task that holds a
  // link on the server already is all or nothing there, so it stays in one command.
  const firstLink = (op: TuOp) => op.kind === 'task.set' && op.group === 'extra' && moved.has(op.id) &&
    !!readBase((op.value as { own_values?: unknown }).own_values) && !linkHeld?.(op.id);
  const blocks = ops.some(op => op.kind === 'block.put' || op.kind === 'block.delete');
  if (!blocks && moved.size && ops.some(firstLink)) {
    const lead = ops.filter(op => !firstLink(op)), side = ops.filter(firstLink);
    return lead.length ? [lead, side] : null;
  }
  // 끝내기 by a check or by a record that ends the task (fix1 P1-3: the circle, a goal reached); its emptying carries base.
  const finished = ops.some(op => op.kind === 'task.set' && op.group === 'done' || op.kind === 'record.put' || op.kind === 'block.delete' && !!op.base);
  if ((!moved.size && !finished) || !ops.some(op => op.kind === 'block.put' || op.kind === 'block.delete')) return null;
  const follows = (op: TuOp) => op.kind === 'block.put' || op.kind === 'block.delete' ||
    op.kind === 'task.set' && op.group === 'extra' && moved.has(op.id);
  const lead = ops.filter(op => !follows(op)), side = ops.filter(follows);
  return lead.length && side.length ? [lead, side] : null;
}
/** Answers that mean the task side did not take effect (the block side then never goes). */
export const taskSideFailed = (results: readonly TuOpResult[]) =>
  results.some(r => r.result === 'rejected' || r.result === 'conflict' || r.result === 'kept-other');

/**
 * fix1 P0-2: 끝내기's emptying (block.delete with base, the slot the device saw) on its way out. It goes only for a block
 * still where the device saw it, as far as the latest server copy here says (the finish's answer brought it). A block another
 * device moved, resized or removed since stays, quietly: the delete and its undo leave (keepOthers).
 * fix2 (Codex closure reply65): an emptying is never sent without base. Null when nothing of the command is left to send.
 */
const basedDelete = (op: TuOp): op is Extract<TuOp, { kind: 'block.delete' }> & { base: TuBlockSeen } => op.kind === 'block.delete' && !!op.base;
function serverBlock(s: Snapshot, id: string): TuTimeBlock | null | undefined {
  const r = s.rows.get(rowKey('timeBlock', id));
  return (r?.local ? r.local.server : r?.value) as TuTimeBlock | null | undefined;
}
/**
 * 끝이 있는 폴더 v1.2 (Codex a5fab5b5 FIX 4): a link to a 기준 날 is kept only inside one folder. Another device may have
 * moved the task to another folder before this one's snap is sent (the server does not check the folder: tu_own_values_valid_v1
 * has no row access). Just before sending, a link whose task and 기준 날 are no longer in one folder (as the latest server copy
 * here says) does not go: it leaves quietly with its undo, like an emptying someone else moved (keepOthers).
 */
function serverTask(s: Snapshot, id: string): { folder_id?: string | null; deleted_at?: string | null; own_values?: unknown } | null | undefined {
  const r = s.rows.get(rowKey('task', id));
  return (r?.local ? r.local.server : r?.value) as { folder_id?: string | null } | null | undefined;
}
function crossFolderLink(s: Snapshot, op: TuOp, ops: readonly TuOp[]): boolean {
  if (op.kind !== 'task.set' || op.group !== 'extra') return false;
  const link = readBase((op.value as { own_values?: unknown }).own_values);
  if (!link) return false;
  const task = serverTask(s, op.id), base = serverTask(s, link.id) ?? (s.rows.get(rowKey('task', link.id))?.value as typeof task);
  if (!task || !base || !isBaseDay(base as never)) return false;
  // A folder the same command gives either row counts (it lands with the link).
  const folderOf = (id: string, row: { folder_id?: string | null }) => {
    const set = ops.find(x => x.kind === 'task.set' && x.group === 'folder' && x.id === id);
    return set ? (((set as { value?: { folder_id?: string | null } }).value?.folder_id) ?? null) : (row.folder_id ?? null);
  };
  return folderOf(op.id, task) !== folderOf(link.id, base);
}
export function settleLinkFolder(s: Snapshot, q: Queued): Queued | null {
  if (!q.ops.some(op => crossFolderLink(s, op, q.ops))) return q;
  const kept = q.ops.filter(op => !crossFolderLink(s, op, q.ops)), dropped = q.ops.filter(op => crossFolderLink(s, op, q.ops));
  keepOthers(s, dropped);
  if (!kept.length) { s.outbox.delete(q.key); return null; }
  const next = { ...q, ops: kept };
  s.outbox.set(q.key, next);
  return next;
}
export function settleBlockSide(s: Snapshot, q: Queued): Queued | null {
  if (!q.ops.some(basedDelete)) return q;
  const kept: TuOp[] = [], dropped: TuOp[] = [];
  for (const op of q.ops) {
    const server = basedDelete(op) ? serverBlock(s, op.id) : undefined;
    if (basedDelete(op) && server && (server.deleted_at || !sameSlot(server, op.base))) dropped.push(op);
    else kept.push(op);
  }
  if (!dropped.length) return q;
  keepOthers(s, dropped);
  if (!kept.length) { s.outbox.delete(q.key); return null; }
  const next = { ...q, ops: kept };
  s.outbox.set(q.key, next);
  return next;
}
/**
 * fix2/fix3 (Codex closure reply65, reply31): a block op with base (an emptying, or a restore — the undo of one) that the
 * server cannot read (one before 20261208120000 refuses base as 'shape', the whole command, nothing changed) is not sent
 * again in any form: the block stays as the server has it, nothing is held and nothing is said. The rest of that command
 * (a restore's 끝냄 취소, say) goes again on its own, fresh. (The SQL goes out before the app; an older server only has to
 * change no block.) True when the answer was settled here.
 */
const basedBlock = (op: TuOp) => (op.kind === 'block.delete' || op.kind === 'block.put') && !!op.base;
export function settleBlockAnswer(s: Snapshot, q: Queued, answers: readonly TuOpResult[], now: number): boolean {
  if (!q.ops.some(basedBlock)) return false;
  if (!answers.length || !answers.every(r => r.result === 'rejected' && r.reason === 'shape')) return false;
  keepOthers(s, q.ops.filter(basedBlock));
  const rest = q.ops.filter(op => !basedBlock(op));
  if (!rest.length) { s.outbox.delete(q.key); return true; }
  const fresh = freshOps(rest, now), ids = new Map(rest.map((op, i) => [op.opId, fresh[i].opId]));
  const { batchId: _batch, takesBack, ...left } = q;
  const back = takesBack && Object.fromEntries(Object.entries(takesBack).flatMap(([o, b]) => ids.has(b) ? [[o, ids.get(b)!]] : []));
  s.outbox.set(q.key, { ...left, cmdId: newCmdId(), ops: fresh, ...(back ? { takesBack: back } : {}) });
  return true;
}

/**
 * fix2/fix3 (Codex closure reply59, fix2 closure P1): 되돌리기 never touches what the server kept for another device. Each op
 * the server answered kept-other (or that will not go because the row moved on) is found by its op id: the op that takes it
 * back leaves the history (an entry left empty goes), and a 되돌리기 already queued and not yet sent loses it too (a command
 * left empty goes). Never another change's undo on the same row and field. The next rebuild shows the server's row.
 */
/** A 되돌리기's takesBack: the ops its history entry takes back (sources) → the fresh ops it sends for them. */
export function takesBackOf(back: Inverse, fresh: readonly TuOp[]): Record<string, string> {
  const ids = new Map(back.ops.map((op, i) => [op.opId, fresh[i]?.opId]));
  return Object.fromEntries(Object.entries(back.sources ?? {}).flatMap(([o, b]) => ids.get(b) ? [[o, ids.get(b)!]] : []));
}
export function keepOthers(s: Snapshot, ops: readonly TuOp[]) {
  if (!ops.length) return;
  const ids = new Set(ops.map(op => op.opId));
  const backs = (map: Record<string, string> | undefined) => new Set(Object.entries(map ?? {}).flatMap(([o, b]) => ids.has(o) ? [b] : []));
  s.meta.undo = s.meta.undo.flatMap(e => {
    const gone = backs(e.sources);
    if (!gone.size) return [e];
    const left = e.ops.filter(back => !gone.has(back.opId));
    return left.length ? [{ ...e, ops: left }] : [];
  });
  for (const [key, q] of s.outbox) {
    if (q.batchId) continue;
    const gone = backs(q.takesBack);
    if (!gone.size) continue;
    const left = q.ops.filter(back => !gone.has(back.opId));
    if (left.length) s.outbox.set(key, { ...q, ops: left }); else s.outbox.delete(key);
  }
}

export function enqueue(s:Snapshot, ops:readonly TuOp[], now:number, merge = true, after?: string): Queued {
  if (!ops.length || ops.length > 500) throw new RangeError('command size');
  // r5 rule 8 (Codex r4 P1-08): a command holding a series op is not re-filed (the folder recovery skips it too). r5 rule 1:
  // its series.delete ops go first, so a rule is off before the 이정표 it points at goes (the server refuses that after).
  const {ops:placed,unfiled}=ops.some(op=>op.kind.startsWith('series.'))
    ?{ops:[...ops.filter(op=>op.kind==='series.delete'),...ops.filter(op=>op.kind!=='series.delete')],unfiled:undefined}
    :redirectedOps(ops,s.meta.folderRedirects);
  const op=placed[0];
  if (merge && ops.length === 1 && op.kind === 'task.set') {
    const previous = [...s.outbox.values()].reverse().find(cmd=>cmd.ops.some(o=>o.id===op.id));
    const old = previous?.ops[0];
    if (previous && !previous.batchId && previous.ops.length===1 && old?.kind==='task.set' && old.group===op.group) {
      // An edit taking an undo's place is the person's own: no longer a 되돌리기 (keepOthers leaves it alone).
      const { takesBack: _back, ...kept } = previous;
      const combined = {...kept,unfiled,ops:[{...op,base:old.base}],absorbed:[...(previous.absorbed ?? []),...previous.ops.map(o=>o.opId)]};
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
    ...(after ? { after } : {}),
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
  return {cmdId:q.cmdId,key:q.key,ops:q.ops,reason,heldAt:now,...(q.absorbed?.length ? {absorbed:q.absorbed} : {}),
    ...(q.trackReceipt ? {trackReceipt:true,undoContext:q.undoContext} : {}),
    ...(q.originalRetry ? {originalTried:true} : {}),
    ...(previousNote && 'fields' in previousNote ? {recoveryNote:previousNote.fields.note ?? ''} : {})};
}
export function holdRejected(s:Snapshot, q:Queued, reason:string, now:number, organize=true) {
  forgetRejectedUndo(s,q);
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
function gateOpsForSend(ops: readonly TuOp[], writeExtras: boolean, writeNotes: boolean, writeOngoing = ONGOING_WRITE, writeKind = EVENT_ROW_WRITE): TuOp[] {
  const gated = writeExtras ? ops : gateCommandOpsForSend(ops, false);
  return gated.filter(op => gateRecordOpForSend(op, writeNotes) && gateOngoingOpForSend(op, writeOngoing) && gateKindOpForSend(op, writeKind));
}
/** '하는 중' 1단계: with the switch off a command holding task.ongoing waits in the outbox, whole (never dropped). */
const waitsForOngoing = (ops: readonly TuOp[], writeOngoing: boolean) => !writeOngoing && ops.some(op => op.kind === 'task.ongoing');
/** Tasks a waiting command creates: a later command on one of them (or a child of one) waits behind it, so the order holds. */
const createdIn = (ops: readonly TuOp[]) => ops.flatMap(op => op.kind === 'task.put' ? [op.id] : []);
const needsCreated = (ops: readonly TuOp[], created: ReadonlySet<string>) =>
  created.size > 0 && ops.some(op => created.has(op.id) || (op.kind === 'task.put' && !!op.row.parent_id && created.has(op.row.parent_id)));
/**
 * 시각 알림 r3 규칙 2 (Codex r2 P1-4): commands for the same repeat round or for the account settings go in the order they
 * were made, whatever a write switch holds back; an undo goes only after the command it undoes. (r5 원칙 6: v1 sends no
 * round mute at all.) A command's cells are its round or the settings and, for an undo, the op it undoes; a waiting command
 * holds its cells and its own op ids.
 */
const orderCells = (ops: readonly TuOp[], undone: (opId: string) => readonly string[] = () => []) => ops.flatMap(op => {
  const undoOf = (op as { undoOf?: string }).undoOf;
  return [op.kind === 'occ.put' ? 'occ:' + op.id + ':' + op.day : op.kind === 'settings.set' && 'settings', undoOf,
    op.kind === 'note.undo' && op.target === 'repeat' && 'occ:' + op.id + ':' + op.day, ...(undoOf ? undone(undoOf) : [])]
    .filter(Boolean) as string[];
});
/**
 * r4 원칙 3 (Codex r3 P1-4): an undo also holds the round (or the settings) of the op it undoes, so a later write to that
 * round never passes an undo a switch holds back. note.undo names its round itself; stage3.undo's round is in this device's
 * record of what the undone op changed (its S3 effect, kept with the undo history) or in the undone op while still queued.
 */
function undoneCells(s: Snapshot): (opId: string) => readonly string[] {
  const cells = new Map<string, string[]>();
  const effects = [...s.meta.undo, ...[...s.outbox.values()].flatMap(q => q.undoContext ? [q.undoContext] : [])];
  for (const u of effects) for (const r of u.s3 ?? []) cells.set(r.opId, r.effect.entries.flatMap(e => {
    const bar = e.key.lastIndexOf('|');
    return e.kind === 'occurrence' && bar > 0 ? ['occ:' + e.key.slice(0, bar) + ':' + e.key.slice(bar + 1)] : e.kind === 'preferences' ? ['settings'] : [];
  }));
  for (const q of s.outbox.values()) for (const op of q.ops) if (!cells.has(op.opId)) cells.set(op.opId, orderCells([op]));
  return opId => cells.get(opId) ?? [];
}
/** An incomplete server receipt may only be retried with its identical batch. */
export function canReplayBatch(batch:TuBatch, writeExtras=REPEAT_EXTRAS_WRITE, writeNotes=PROGRESS_NOTES_WRITE) {
  return batch.commands.every(({ops}) => {
    // A batch already sent goes again as it was, task.ongoing included (Codex r2: the switch must not stall later writes).
    const gated = gateOpsForSend(ops, writeExtras, writeNotes, true, true);
    return gated.length === ops.length && gated.every((op,i) => op === ops[i]);
  });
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
  writeOngoing = ONGOING_WRITE,
): TuBatch | null {
  if (s.meta.batch?.commands.some(c => c.ops.some(op => legacyRecordNote(op) !== undefined))) {
    for (const [key, q] of s.outbox) if (q.batchId === s.meta.batch.batchId)
      s.outbox.set(key, { ...q, batchId: undefined });
    s.meta.batch = null;
  }
  if (s.meta.batch) {
    // An already assigned batch may have reached the server: it is resent with its original task.ongoing ops whatever
    // this build's switch says, so the same batchId and op list replay (Codex 11/30 r3: ON queue opened by an OFF build).
    const assignedOngoing = true;
    let changed = false;
    let droppedAny = false;
    const nextCommands: TuCommand[] = [];
    for (const cmd of s.meta.batch.commands) {
      const gated = gateOpsForSend(cmd.ops, writeExtras, writeNotes, assignedOngoing, assignedOngoing);
      if (gated.length !== cmd.ops.length) { droppedAny = true; changed = true; }
      else if (gated.some((op, i) => op !== cmd.ops[i])) changed = true;
      if (gated.length) nextCommands.push({ cmdId: cmd.cmdId, ops: gated });
    }
    if (changed) {
      if (droppedAny || !nextCommands.length) {
        for (const [key, q] of s.outbox) {
          if (q.batchId !== s.meta.batch.batchId) continue;
          if ((!writeNotes && q.ops.some(op => op.kind.startsWith('note.'))) || waitsForOngoing(q.ops, assignedOngoing) || waitsForKind(q.ops, assignedOngoing)) {
            s.outbox.set(key, { ...q, batchId: undefined });
            continue;
          }
          const gated = gateOpsForSend(q.ops, writeExtras, writeNotes, assignedOngoing, assignedOngoing);
          if (!gated.length) s.outbox.delete(key);
          else s.outbox.set(key, { ...q, ops: gated, batchId: undefined });
        }
        s.meta.batch = null;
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
      for (const [key,q] of s.outbox) {
        if (q.batchId === s.meta.batch.batchId) s.outbox.set(key,{...q,batchId:undefined});
      }
      s.meta.batch=null;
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
  const waitingCreates = new Set<string>();
  let settled = false;
  const waitingCells = new Set<string>();
  const undone = undoneCells(s);
  for (const listed of [...s.outbox.values()].sort((a,b)=>a.key-b.key)) {
    if (commands.length >= 200) break;
    // As the queue reads now: settling an earlier command may have changed or removed this one (fix2 keepOthers).
    const waiting = s.outbox.get(listed.key);
    if (!waiting) continue;
    // The block side waits for its task side's answer; nothing queued after it goes ahead of it.
    if (waiting.after && [...s.outbox.values()].some(other => other.cmdId === waiting.after)) break;
    // Its task side was held (refused, never applied): the block side goes nowhere either.
    if (waiting.after && s.held.has(waiting.after)) { s.outbox.delete(waiting.key); continue; }
    // fix1 P0-2: emptying a block someone else moved since does not go.
    const linkOk = settleLinkFolder(s, waiting);
    const q = linkOk && settleBlockSide(s, linkOk);
    if (q !== waiting) settled = true;
    if (!q) continue;
    if (q.ops.some(op => legacyRecordNote(op) !== undefined)) {
      holdRejected(s, q, 'legacy-note', now);
      continue;
    }
    // Leave the whole wire command intact until notes can be sent again. A command that waits keeps behind it what must
    // follow it (규칙 2): its round or the settings, and its undo.
    const cells = orderCells(q.ops, undone), behind = cells.some(cell => waitingCells.has(cell));
    if ((!writeNotes && q.ops.some(op => op.kind.startsWith('note.'))) || waitsForOngoing(q.ops, writeOngoing) || waitsForKind(q.ops) ||
        needsCreated(q.ops, waitingCreates) || behind) {
      for (const id of createdIn(q.ops)) waitingCreates.add(id);
      for (const cell of [...q.ops.map(op => op.opId), ...cells]) waitingCells.add(cell);
      continue;
    }
    let current = q;
    const unresolved = current.ops.filter(op => op.kind === 'repeat.split' && op.base === 0);
    if (unresolved.length) {
      if (unresolved.some(op => batchCreatedRepeats.has(op.id))) break;
      holdRejected(s, current, 'missing', now);
      continue;
    }
    const gated = gateOpsForSend(current.ops, writeExtras, writeNotes, writeOngoing);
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
  // A block whose emptying will not go shows the server's copy again (and its place in the timetable).
  if (settled) reapplyPending(s, now);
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

/** The note text a note.put / note.delete leaves on the server ('' when none). */
const savedNoteText = (op: TuOp) => op.kind === 'note.put' ? op.values.note ?? '' : op.kind === 'note.delete' ? '' : undefined;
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
    // r4: a held note card whose text this later save already carried (다시 시도 that went through after a reload) has
    // nothing left to recover; it goes, so it cannot be edited and sent again. Another text stays as a copy-only card.
    const note = held.ops.length === 1 ? held.ops[0] : undefined;
    if (note && obsolete.length && (note.kind === 'note.put' || note.kind === 'note.delete') &&
        saved.ops.some(op => cell(op) === cell(note) && savedNoteText(op) === savedNoteText(note))) {
      s.held.delete(cmdId);
      continue;
    }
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
  for (const q of s.outbox.values()) {forgetRejectedUndo(s,q);s.held.set(q.cmdId,{...heldDraft(q,reason,now),previousEpoch});}
  s.outbox.clear();
  s.meta.unconfirmedBatches=[];
  organizeHeldNotes(s);
  s.meta.batch=null;
}
export function freshOps(ops:readonly TuOp[], now:number): TuOp[] {
  const ids = new Map(ops.map(op=>[op.opId,newOpId()]));
  return ops.map(op=>({...op,opId:ids.get(op.opId)!,at:now,
    ...((op.kind==='task.move'||op.kind==='record.put'||op.kind==='conflict.reopen'||op.kind==='stage3.undo'||op.kind==='note.undo') && op.undoOf && ids.has(op.undoOf) ? {undoOf:ids.get(op.undoOf)!} : {}),
    ...(op.kind==='task.ongoing' && op.action==='undo' && ids.has(op.undoOf) ? {undoOf:ids.get(op.undoOf)!} : {}),
    ...((op.kind==='note.put' || op.kind==='note.delete') && op.expected && ids.has(op.expected) ? {expected:ids.get(op.expected)!} : {})}));
}
