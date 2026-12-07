// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html): several lines pasted into a write
// line (today's, a folder's, a 하위 할 일's) become one task per line. Blank lines and a leading '-', '•', '1.', '[ ]' go first;
// up to 10 lines go in at once with '… N개를 넣었어요 · 되돌리기', more are asked once ('할 일 N개를 넣을까요?'). One paste holds
// 50 at most (the developer's cap, NOTES A②). 되돌리기 puts the tasks it made in 휴지통 with one deleteBatch (휴지통's 복구 of
// one of them brings back the others of that batch with it, DailyScreens TrashList) and gives a title it changed its words back;
// a task another device changed since the paste stays (12/8 Codex QA P1-7).
import { newBatchId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';
import type { PasteList } from './paste-list';

// The reading of a paste's lines (the line's input, first screen) is in paste-list.ts (fix1 G-02).
export { PASTE_MAX, pasteList, type PasteList } from './paste-list';
/** Up to this many lines go in without asking. */
export const PASTE_ASK = 10;

/** More than PASTE_ASK lines (cut ones too): asked once before they go in. */
export function pasteAsks(list: PasteList): boolean {
  return list.items.length + list.cut > PASTE_ASK;
}

/**
 * What one paste committed (splitPlan's ops for the line `id`): the tasks it made, and the line's title it changed when the
 * line had text before the paste (`before`, saved or not), which then stays the line's own task.
 */
export function pasteMade(ops: readonly TuOp[], id: string, before: string): { made: string[]; titled: { id: string; before: string; after: string } | null } {
  const puts = ops.filter((op): op is Extract<TuOp, { kind: 'task.put' }> => op.kind === 'task.put');
  if (!before) return { made: puts.map(op => op.id), titled: null };
  const own = ops.find(op => op.id === id && (op.kind === 'task.put' || op.kind === 'task.set' && op.group === 'title'));
  const after = !own ? null : own.kind === 'task.put' ? own.row.title : own.kind === 'task.set' && own.group === 'title' ? own.value.title : null;
  return { made: puts.filter(op => op.id !== id).map(op => op.id), titled: after === null ? null : { id, before, after } };
}

/** What one paste did, with each task's seq as it went in (되돌리기 compares the tasks with it). */
export type PasteDone = {
  made: { id: string; seq: number }[];
  titled: { id: string; before: string; after: string; seq: number } | null;
};
/** pasteMade, read right after the paste's commit: `seq` gives each task's seq at that moment. */
export function pasteDone(ops: readonly TuOp[], id: string, before: string, seq: (id: string) => number): PasteDone {
  const { made, titled } = pasteMade(ops, id, before);
  return { made: made.map(task => ({ id: task, seq: seq(task) })), titled: titled ? { ...titled, seq: seq(titled.id) } : null };
}
/** The tasks as 되돌리기 reads them now. `device`: this device (its own saves since the paste are not changes by others). */
export type PasteView = { row: (id: string) => TuTask | undefined; tasks: () => Iterable<TuTask>; device: string };

// The same test the server's task.delete makes (model/conflict changedByOther), against the seq the task had at the paste.
const changedByOther = (row: TuTask, base: number, device: string) =>
  Object.values(row.groups).some(mark => !!mark && mark.s > base && mark.d !== device);

/**
 * 되돌리기 of a paste, as one command (12/8 Codex QA P1-7): a live task it made goes to 휴지통 (one deleteBatch) only while no
 * other device has changed it, or a task under it, since it went in (the seq it had then); those stay and are counted
 * (`kept`: 'N개는 그사이 바뀌어서 남겼어요'). The line's title goes back to its words before the paste, on that same base, only
 * while it still reads as the paste left it (anything written since stays).
 */
export function pasteUndoOps(view: PasteView, done: PasteDone): { ops: TuOp[]; kept: number } {
  const deleteBatch = newBatchId(), at = Date.now(), ops: TuOp[] = [];
  const { titled } = done;
  const line = titled ? view.row(titled.id) : undefined;
  if (titled && line && !line.deleted_at && line.title === titled.after && titled.before !== titled.after)
    ops.push({ kind: 'task.set', group: 'title', id: line.id, base: titled.seq, at, opId: newOpId(), value: { title: titled.before } });
  const children = new Map<string, TuTask[]>();
  for (const task of view.tasks()) if (task.parent_id && !task.deleted_at) children.set(task.parent_id, [...(children.get(task.parent_id) ?? []), task]);
  let kept = 0;
  for (const { id, seq } of done.made) {
    const row = view.row(id);
    if (!row || row.deleted_at) continue;
    const family = [row];
    for (let i = 0; i < family.length && family.length < 1000; i++) family.push(...(children.get(family[i].id) ?? []));
    if (family.some(task => changedByOther(task, seq, view.device))) { kept++; continue; }
    ops.push({ kind: 'task.delete', id, base: seq, deleteBatch, at, opId: newOpId() });
  }
  return { ops, kept };
}
