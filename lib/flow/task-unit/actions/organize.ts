// 정리 v1 (11/24, brief dev-c-organize-v1; mockup organize-v2.html, 총괄 결정): the folder tab's 정리 mode. What a choice of
// folders or tasks can do, and the one command each change sends. Existing operations only, no DB change:
// - 폴더 합치기: the tasks (끝낸 일 included) go to the folder that stays (task.set folder), the other folders go to the
//   trash (folder.delete withTasks=false), the name that stays is set last (folder.set title). A folder with repeats or
//   with folders under it cannot be the one that goes: no operation moves a repeat with its past days or a folder's
//   parent (v2, with the server change). Imported Flow and published folders are not merged at all.
// - 다른 폴더로 · 다른 할 일 아래로 (one level; the date and folder follow the task above) · 위로 빼기 (commands.detachTask).
// One command per change, so store.undo({firstOpId}) takes back exactly that command and only what it changed.
// Loaded with the 정리 mode only (preview accounts), not with the first load.
import { localToday } from '../compute/dates';
import { newCmdId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { compareOrder } from '../model/sort-key';
import type { TuStore } from '../model/store-port';
import { blocksLeftByMove, type TuTimeBlock } from '../model/time-blocks';
import type { TuFolder, TuGroup, TuMark, TuTask, TuWhen } from '../model/types';
import { between, checkCommand, children, detachTask, effective, transferTasks } from './commands';
import { ownDated } from '../compute/subtask-date';
import { keptUnder } from '../compute/subtask-own';

export const ORGANIZE_UNDO_KEPT_OTHER = '다른 기기에서 바뀌어서 되돌리지 않았어요';

export type OrganizeData = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'getRepeats' | 'deviceId'> & Partial<Pick<TuStore, 'getTimeBlocks'>>;
export type OrganizePick = { kind: 'folder' | 'task'; id: string };
export type MergeBlock = 'flow' | 'published' | 'repeats' | 'children';
export const MERGE_BLOCK_TEXT: Record<MergeBlock, string> = {
  flow: '가져온 Flow 폴더는 합칠 수 없어요.',
  published: '공개 중인 폴더는 합칠 수 없어요.',
  repeats: '반복이 있는 폴더는 아직 합칠 수 없어요.',
  children: '하위 폴더가 있는 폴더는 아직 합칠 수 없어요.',
};
const head = (id: string) => ({ id, opId: newOpId(), at: Date.now() });
const live = (row: { deleted_at: string | null }) => !row.deleted_at;

export const liveFolder = (data: OrganizeData, id: string): TuFolder | undefined => data.getFolders().find(f => f.id === id && live(f));
/** A folder's own tasks (끝낸 일 included; a sub-task follows its task and has no folder of its own). */
export function folderTasks(data: OrganizeData, folderId: string): TuTask[] {
  return data.getTasks().filter(t => live(t) && !t.parent_id && t.folder_id === folderId).sort(compareOrder);
}
export const folderRepeats = (data: OrganizeData, folderId: string) => data.getRepeats().filter(r => live(r) && r.folder_id === folderId);
const childFolders = (data: OrganizeData, folderId: string) => data.getFolders().filter(f => live(f) && f.parent_id === folderId);
const isImported = (folder: TuFolder) => !!folder.source;

/**
 * Why a folder cannot take part in a merge, or null. The folder that stays (target) may hold repeats and sub-folders;
 * the one that goes (source) may not (총괄 11/24: 1번).
 */
export function mergeBlock(data: OrganizeData, folderId: string, published: ReadonlySet<string>, as: 'source' | 'target'): MergeBlock | null {
  const folder = liveFolder(data, folderId);
  if (!folder) return 'flow';
  if (isImported(folder)) return 'flow';
  if (published.has(folderId)) return 'published';
  if (as === 'target') return null;
  if (folderRepeats(data, folderId).length) return 'repeats';
  if (childFolders(data, folderId).length) return 'children';
  return null;
}

/** "하나로 합치기" with several folders: the one that stays is the one that cannot go (a repeat, a sub-folder), else the first. */
export function mergeGroup(data: OrganizeData, ids: readonly string[], published: ReadonlySet<string>):
  { target: string; sources: string[] } | { block: MergeBlock } {
  for (const id of ids) { const b = mergeBlock(data, id, published, 'target'); if (b) return { block: b }; }
  const staying = ids.filter(id => mergeBlock(data, id, published, 'source') !== null);
  if (staying.length > 1) return { block: mergeBlock(data, staying[1], published, 'source')! };
  const target = staying[0] ?? ids[0];
  return { target, sources: ids.filter(id => id !== target) };
}

export type OrganizeBar =
  | { kind: 'empty' }
  | { kind: 'mixed'; count: number }
  | { kind: 'folders'; ids: string[]; block: MergeBlock | null }
  | { kind: 'tasks'; ids: string[]; sub: boolean };
/** The bottom bar for what is chosen (mockup orgBar, without dragging, folder-under-folder or task merging: v2). */
export function organizeBar(data: OrganizeData, picks: readonly OrganizePick[], published: ReadonlySet<string>): OrganizeBar {
  if (!picks.length) return { kind: 'empty' };
  const kinds = new Set(picks.map(p => p.kind));
  if (kinds.size > 1) return { kind: 'mixed', count: picks.length };
  const ids = picks.map(p => p.id);
  if (kinds.has('folder')) {
    if (ids.length === 1) return { kind: 'folders', ids, block: mergeBlock(data, ids[0], published, 'source') };
    const group = mergeGroup(data, ids, published);
    return { kind: 'folders', ids, block: 'block' in group ? group.block : null };
  }
  return { kind: 'tasks', ids, sub: ids.length === 1 && !!data.getTask(ids[0])?.parent_id };
}

/** What a merge moves, for the confirmation: the tasks (끝낸 일 included) of the folders that go. */
export function mergeCounts(data: OrganizeData, sources: readonly string[]): { tasks: number; done: number } {
  const rows = sources.flatMap(id => folderTasks(data, id));
  return { tasks: rows.length, done: rows.filter(t => t.status !== 'open').length };
}
/**
 * 폴더 합치기 as one command: every task of the folders that go moves to the one that stays (its order kept), those
 * folders go to the trash, and the name chosen is set on the one that stays (after they went, so the name is free).
 */
export function mergeFoldersOps(data: OrganizeData, sources: readonly string[], target: string, keepName: string,
  published: ReadonlySet<string> = new Set()): TuOp[] {
  const stay = liveFolder(data, target);
  if (!stay || mergeBlock(data, target, published, 'target')) throw new RangeError('남길 폴더를 찾을 수 없어요.');
  const ops: TuOp[] = [];
  for (const id of sources) {
    if (id === target) continue;
    const block = mergeBlock(data, id, published, 'source');
    if (block) throw new RangeError(MERGE_BLOCK_TEXT[block]);
    for (const row of folderTasks(data, id)) ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'folder', value: { folder_id: target } });
  }
  for (const id of sources) {
    const folder = liveFolder(data, id);
    if (folder && id !== target) ops.push({ ...head(id), kind: 'folder.delete', base: folder.seq, withTasks: false, deleteBatch: newCmdId() });
  }
  const name = keepName.trim();
  if (name && name !== stay.title) ops.push({ ...head(target), kind: 'folder.set', base: stay.seq, value: { title: name } });
  return checkCommand(ops);
}

/** 다른 폴더로: tasks keep their dates; a chosen 하위 할 일 comes out of its task into the folder, on that task's date (one with its own date keeps it). */
export function moveToFolderOps(data: OrganizeData, ids: readonly string[], folderId: string, today = localToday()): TuOp[] {
  if (!liveFolder(data, folderId)) throw new RangeError('옮길 폴더를 찾을 수 없어요.');
  const chosen = new Set(ids);
  const rows = ids.map(id => data.getTask(id)).filter((r): r is TuTask => !!r && live(r));
  const tops = rows.filter(r => !r.parent_id).map(r => r.id);
  const ops: TuOp[] = tops.length ? [...transferTasks(data, tops, { folderId }, 'move', today)] : [];
  for (const row of rows) {
    if (!row.parent_id || chosen.has(row.parent_id)) continue;
    // Out of its task first (its task's date), then into the folder.
    const out = detachTask(data, row, today).filter(op => !(op.kind === 'task.set' && op.group === 'folder'));
    ops.push(...out, { ...head(row.id), kind: 'task.set', base: row.seq, group: 'folder', value: { folder_id: folderId } });
  }
  return checkCommand(ops);
}

/** A task the chosen ones can go under: a top-level task that is not one of them. */
export function canNestUnder(data: OrganizeData, ids: readonly string[], targetId: string): boolean {
  const target = data.getTask(targetId);
  return !!target && live(target) && !target.parent_id && !ids.includes(targetId);
}
/**
 * 다른 할 일 아래로: each chosen task becomes a 하위 할 일 of the target, after its last one. A sub-task is one level and
 * follows its task (no date, no folder of its own), so a chosen task's own 하위 할 일 come along, one level, right after it.
 */
export function nestUnderOps(data: OrganizeData, ids: readonly string[], targetId: string, today = localToday()): TuOp[] {
  if (!canNestUnder(data, ids, targetId)) throw new RangeError('그 할 일 아래로는 넣을 수 없어요.');
  const target = data.getTask(targetId)!;
  const chosen = new Set(ids), moving: TuTask[] = [], seen = new Set<string>();
  const add = (row: TuTask) => { if (!seen.has(row.id) && row.id !== targetId) { seen.add(row.id); moving.push(row); } };
  for (const id of ids) {
    const row = data.getTask(id);
    if (!row || !live(row) || (row.parent_id && chosen.has(row.parent_id))) continue;
    add(row);
    for (const child of children(data.getTasks(), row.id)) add(child);
  }
  if (!moving.length) return [];
  const peers = children(data.getTasks(), targetId).filter(r => !seen.has(r.id));
  const { keys, reorder } = between(data, peers, peers.at(-1), moving.length);
  const ops: TuOp[] = [...reorder];
  const blocks = data.getTimeBlocks?.();
  for (const [i, row] of moving.entries()) {
    const sort_key = keys[i];
    ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'parent', value: { parent_id: targetId, sort_key } });
    if (row.folder_id !== null) ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'folder', value: { folder_id: null } });
    // A 하위 할 일 with its own date keeps it (Codex detail-move P1 1). 12/4 rule A: a task that becomes a 하위 할 일 keeps its
    // day and time too (line-kind nestTask, keptUnder); with none, or the new task's own day and time, it follows that task.
    const kept = ownDated(row) ? { do_unit: row.do_unit, do_date: row.do_date, do_time: row.do_time }
      : row.parent_id ? null : keptUnder(row, target);
    const to: TuWhen = kept ?? { do_unit: 'none', do_date: null, do_time: null };
    if (!kept && (row.do_unit !== 'none' || row.do_date !== null || row.do_time !== null))
      ops.push({ ...head(row.id), kind: 'task.move', base: row.seq, today, to, sort_key });
    if (blocks?.length) ops.push(...blocksLeftByMove({ ...row, parent_id: targetId }, blocks, to));
  }
  return checkCommand(ops);
}
/** What the 하위로 confirmation says: the dates that go and the task they follow, and how many 하위 할 일 come along. */
export function nestSummary(data: OrganizeData, ids: readonly string[], targetId: string) {
  const target = data.getTask(targetId)!, root = effective(data, target);
  const rows = ids.map(id => data.getTask(id)).filter((r): r is TuTask => !!r && live(r));
  // 12/4 rule A: a task keeps its day and time under the new task (nestUnderOps), so no date goes any more.
  const keeps = (r: TuTask) => ownDated(r) || (!r.parent_id && !!keptUnder(r, target));
  return {
    target: target.title, dated: rows.filter(r => r.do_date && !keeps(r) && !(r.do_unit === target.do_unit && r.do_date === target.do_date)).map(r => r.do_date!), when: root.do_date,
    /** Tasks and 하위 할 일 with a date of their own under the new task: they keep it. */
    ownKept: rows.filter(keeps).length,
    folder: root.folder_id ? liveFolder(data, root.folder_id)?.title ?? null : null,
    kids: rows.filter(r => !r.parent_id).reduce((n, r) => n + children(data.getTasks(), r.id).filter(c => !ids.includes(c.id)).length, 0),
  };
}
/** One change made in 정리 mode: its command and the rows as they were just before it (for its undo). */
export type OrganizeStep = { ops: TuOp[]; label: string; tasks: Record<string, TuTask>; folders: Record<string, TuFolder>; timeBlocks?: Record<string, TuTimeBlock> };
export function organizeStep(data: OrganizeData, ops: TuOp[], label: string): OrganizeStep {
  const tasks: Record<string, TuTask> = {}, folders: Record<string, TuFolder> = {}, timeBlocks: Record<string, TuTimeBlock> = {};
  const allBlocks = data.getTimeBlocks?.() ?? [];
  for (const op of ops) {
    if (op.kind.startsWith('task.')) { const row = data.getTask(op.id); if (row) tasks[op.id] = { ...row }; }
    if (op.kind.startsWith('folder.')) { const row = data.getFolders().find(f => f.id === op.id); if (row) folders[op.id] = { ...row }; }
    if (op.kind === 'block.delete') { const blk = allBlocks.find(b => b.id === op.id && !b.deleted_at); if (blk) timeBlocks[op.id] = { ...blk }; }
  }
  return { ops, label, tasks, folders, ...(Object.keys(timeBlocks).length ? { timeBlocks } : {}) };
}
function changedByOther(mark: TuMark | undefined, base: number, deviceId: string): boolean {
  return mark !== undefined && mark.s > base && mark.d !== deviceId;
}
function taskChangedByOther(now: TuTask, before: TuTask, touched: ReadonlySet<TuGroup>, deviceId: string): boolean {
  const watch = new Set<TuGroup>(touched);
  // Moving a task in/out of a parent couples parent, folder, and when (a sub-task has no own date or folder).
  if (watch.has('parent')) { watch.add('folder'); watch.add('when'); }
  // Moving a task's folder also conflicts if another device nested it under a parent.
  if (watch.has('folder')) watch.add('parent');
  for (const g of watch) {
    if (changedByOther(now.groups[g], before.seq, deviceId)) return true;
  }
  return false;
}
export type OrganizeUndoPlan = { ops: TuOp[]; keptOther: boolean };
/**
 * The undo of one 정리 change, as its own command: the folders it put in the trash come back with the same id, then each
 * task goes back where it was. Only this change is taken back: any row whose touched (or structurally coupled) group was
 * changed by another device since the original base version is left untouched (keptOther = true). Each revert op carries
 * the pre-step base version so a racing change on the server is also kept-other instead of overwritten (Codex int-i r2 P1-2).
 */
export function organizeUndoPlan(data: OrganizeData, step: OrganizeStep, deviceId: string, today = localToday()): OrganizeUndoPlan {
  const ops: TuOp[] = [];
  let keptOther = false;
  const touchedByTask = new Map<string, Set<TuGroup>>();
  for (const op of step.ops) {
    if (op.kind === 'task.move') {
      const set = touchedByTask.get(op.id) ?? new Set<TuGroup>();
      set.add('when');
      touchedByTask.set(op.id, set);
    } else if (op.kind === 'task.set') {
      const set = touchedByTask.get(op.id) ?? new Set<TuGroup>();
      set.add(op.group);
      touchedByTask.set(op.id, set);
    }
  }
  const blockedTasks = new Set<string>();
  for (const [id, touched] of touchedByTask) {
    const before = step.tasks[id], now = data.getTask(id);
    if (!before || !now || now.deleted_at) continue;
    if (taskChangedByOther(now, before, touched, deviceId)) {
      blockedTasks.add(id);
      keptOther = true;
      continue;
    }
    if (touched.has('parent') && before.parent_id) {
      const parent = data.getTask(before.parent_id);
      if (!parent || parent.deleted_at) {
        blockedTasks.add(id);
        keptOther = true;
      }
    }
  }
  for (const op of [...step.ops].reverse()) {
    if (op.kind === 'block.delete') {
      const before = step.timeBlocks?.[op.id];
      if (!before || before.target_type !== 'task' || blockedTasks.has(before.target_id)) continue;
      const targetTask = data.getTask(before.target_id);
      if (!targetTask || targetTask.deleted_at) {
        keptOther = true;
        continue;
      }
      const now = data.getTimeBlocks?.().find(b => b.id === op.id);
      if (now && now.seq > before.seq && now.device_id !== deviceId) {
        keptOther = true;
        continue;
      }
      ops.push({ ...head(op.id), kind: 'block.put', target: 'task', targetId: before.target_id, day: before.day, start: before.start_min, minutes: before.minutes });
      continue;
    }
    if (op.kind === 'folder.delete') {
      const now = data.getFolders().find(f => f.id === op.id);
      if (!now || !now.deleted_at || now.delete_batch !== op.deleteBatch) {
        keptOther = true;
        continue;
      }
      ops.push({ ...head(op.id), kind: 'folder.restore', deleteBatch: op.deleteBatch });
      continue;
    }
    if (op.kind === 'folder.set') {
      const before = step.folders[op.id], now = liveFolder(data, op.id);
      if (!before || !now || op.value.title === undefined) continue;
      if (changedByOther(now.groups.title, before.seq, deviceId) || now.title !== op.value.title) {
        keptOther = true;
        continue;
      }
      const prevAt = Math.max(0, (before.groups.title?.t ?? 1) - 1);
      ops.push({ ...head(op.id), at: prevAt, kind: 'folder.set', base: before.seq, value: { title: before.title } });
      continue;
    }
    const before = step.tasks[op.id], now = data.getTask(op.id);
    if (!before || !now || now.deleted_at || blockedTasks.has(op.id)) continue;
    if (op.kind === 'task.move') {
      // Revert against before.seq (the pre-step base), so any other device's later move becomes kept-other on the server.
      ops.push({ ...head(op.id), kind: 'task.move', base: before.seq, today, to: { do_unit: before.do_unit, do_date: before.do_date, do_time: before.do_time },
        sort_key: before.sort_key, undoOf: op.opId });
      continue;
    }
    if (op.kind !== 'task.set') continue;
    const value = op.group === 'folder' ? { folder_id: before.folder_id } : op.group === 'parent' ? { parent_id: before.parent_id, sort_key: before.sort_key }
      : op.group === 'order' ? { sort_key: before.sort_key } : null;
    const prevAt = Math.max(0, (before.groups[op.group]?.t ?? 1) - 1);
    if (value) ops.push({ ...head(op.id), at: prevAt, kind: 'task.set', base: before.seq, group: op.group, value } as TuOp);
  }
  // Folders first (a task can only go back into a folder that is there), then task.move undo before coupled task.set ops.
  const folderOps = ops.filter(o => o.kind.startsWith('folder.'));
  const taskMoves = ops.filter(o => o.kind === 'task.move');
  const taskOthers = ops.filter(o => !o.kind.startsWith('folder.') && o.kind !== 'task.move');
  return { ops: checkCommand([...folderOps, ...taskMoves, ...taskOthers]), keptOther };
}
export function organizeUndoOps(data: OrganizeData, step: OrganizeStep, deviceId: string, today = localToday()): TuOp[] {
  return organizeUndoPlan(data, step, deviceId, today).ops;
}

/** 위로 빼기: a 하위 할 일 back to a task of its own, right after its task (same date and folder). */
export const liftOps = (data: OrganizeData, id: string, today = localToday()): TuOp[] => {
  const row = data.getTask(id);
  return row && live(row) ? detachTask(data, row, today) : [];
};
