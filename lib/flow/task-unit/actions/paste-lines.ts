// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html): several lines pasted into a write
// line (today's, a folder's, a 하위 할 일's) become one task per line. Blank lines and a leading '-', '•', '1.', '[ ]' go first;
// up to 10 lines go in at once with '… N개를 넣었어요 · 되돌리기', more are asked once ('할 일 N개를 넣을까요?'). One paste holds
// 50 at most (the developer's cap, NOTES A②). 되돌리기 puts the tasks it made in 휴지통 as one batch (one deleteBatch, so the
// server brings them back together) and gives a title it changed its words back.
import { newBatchId, newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';

/** Up to this many lines go in without asking. */
export const PASTE_ASK = 10;
/** One paste makes this many tasks at most. */
export const PASTE_MAX = 50;
export type PasteList = {
  /** One title per line, PASTE_MAX at most. */
  items: string[];
  /** Blank lines left out (a last line break is not one). */
  blank: number;
  /** Lines past PASTE_MAX, left out. */
  cut: number;
  /** '한 줄로 넣기': every line, joined by a space. */
  line: string;
};

// A list mark at the start of a line: '-', '*', '•' (with a checkbox after it or not), '1.' · '12)', or a checkbox alone.
const MARK = /^(?:[-*•]\s*(?:\[[ xX]?\]\s*)?|\d{1,2}[.)]\s+|\[[ xX]?\]\s*)/;
// The control characters a title never keeps (cleanInput's set, tab included).
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** The lines of a paste; null when it is one line (it is pasted as it was). */
export function pasteList(raw: string): PasteList | null {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length < 2) return null;
  if (lines.at(-1)!.trim() === '') lines.pop();
  let blank = 0;
  const all: string[] = [];
  for (const line of lines) {
    const text = line.replace(CONTROL, ' ').trim().replace(MARK, '').trim();
    if (text) all.push(text); else blank++;
  }
  return { items: all.slice(0, PASTE_MAX), blank, cut: Math.max(0, all.length - PASTE_MAX), line: all.join(' ') };
}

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

/**
 * 되돌리기 of a paste, as one command: the live tasks it made go to 휴지통 with one deleteBatch; the line's title goes back to
 * its words before the paste, only while it still reads as the paste left it (anything written since stays).
 */
export function pasteUndoOps(rows: (id: string) => TuTask | undefined, made: readonly string[],
  titled: { id: string; before: string; after: string } | null): TuOp[] {
  const deleteBatch = newBatchId(), at = Date.now(), ops: TuOp[] = [];
  const line = titled ? rows(titled.id) : undefined;
  if (titled && line && !line.deleted_at && line.title === titled.after && titled.before !== titled.after)
    ops.push({ kind: 'task.set', group: 'title', id: line.id, base: line.seq, at, opId: newOpId(), value: { title: titled.before } });
  for (const id of made) {
    const row = rows(id);
    if (row && !row.deleted_at) ops.push({ kind: 'task.delete', id, base: row.seq, deleteBatch, at, opId: newOpId() });
  }
  return ops;
}
