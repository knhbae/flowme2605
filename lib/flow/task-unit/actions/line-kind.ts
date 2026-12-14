// 줄 쓰기 v2.1: the commands that follow when a line changed by → 하위로 · ← 위로 · 메모 is left. Loaded with the
// preview write line only (components/flow/task-unit/line/LineV21.tsx), not with the first load.
import { localToday } from '../compute/dates';
import { newCmdId, newOpId } from '../model/ids';
import { TU_MEMO_LIMIT, clipTuText } from '../model/limits';
import type { TuOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuPlace, TuStore } from '../model/store-port';
import { blocksLeftByMove } from '../model/time-blocks';
import type { TuTask, TuWhen } from '../model/types';
import { followsParent, keptUnder, ownDated } from '../compute/subtask-own';
import { ownTimeText } from '../compute/subtask-date';
import { dateValue } from '../compute/line-input';
import { eulReul, eunNeun, euroRo, monthDay, subMovedText } from '../compute/today-d4';
import { between, checkCommand, children, effective, transferTasks } from './commands';
import { insertionKeys } from './insertion';
import { newTaskPlace } from './placement';

type Data = Pick<TuStore, 'getTask' | 'getTasks' | 'getFolders' | 'deviceId'> & Partial<Pick<TuStore, 'getTimeBlocks'>>;
const head = (id: string) => ({ id, opId: newOpId(), at: Date.now() });
const live = (row: TuTask) => !row.deleted_at;
const sameWhen = (a: TuWhen, b: TuWhen) => a.do_unit === b.do_unit && a.do_date === b.do_date && a.do_time === b.do_time;

/** A sub-task's place under `parentId`, after its last sub-task (dates and folder follow the parent). */
export function nestedPlace(data: Data, parentId: string): TuPlace | null {
  const parent = data.getTask(parentId);
  if (!parent || parent.deleted_at || parent.parent_id) return null;
  const last = children(data.getTasks(), parentId).at(-1), suffix = data.deviceId.slice(-2);
  const sort_key = keyBetween(last?.sort_key ?? null, null, suffix) ?? insertionKeys(1, last?.sort_key ?? null, [], suffix).keys[0];
  return { ...newTaskPlace({ parent_id: parentId, folder_id: null, do_unit: 'none', do_date: null, do_time: null, due_date: null, sort_key }), due_date: null };
}
/** A task's place right after `parentId` among its own peers (the place ← 위로 gives a sub-task). */
export function promotedPlace(data: Data, parentId: string): TuPlace | null {
  const parent = data.getTask(parentId);
  if (!parent || parent.deleted_at) return null;
  const root = effective(data, parent);
  const peers = data.getTasks().filter(item => live(item) && !item.parent_id && item.folder_id === root.folder_id &&
    item.do_unit === root.do_unit && item.do_date === root.do_date);
  const { keys: [sort_key] } = between(data, peers, root);
  return { parent_id: null, folder_id: root.folder_id, do_unit: root.do_unit, do_date: root.do_date, do_time: null, due_date: null, sort_key };
}
/**
 * → 하위로 on a written line: it becomes the last sub-task of the task above and takes its folder. Its own day and time stay
 * (12/4 rule A; it used to drop them); a line with no date or with the parent's exact date follows the parent.
 */
export function nestTask(data: Data, row: TuTask, parentId: string, today = localToday()): TuOp[] {
  if (row.parent_id === parentId) return [];
  if (parentId === row.id || children(data.getTasks(), row.id).length) throw new RangeError('하위 할 일이 있는 할 일은 하위로 옮길 수 없습니다.');
  const place = nestedPlace(data, parentId);
  if (!place) throw new RangeError('위 할 일을 찾을 수 없습니다.');
  const ops: TuOp[] = [{ ...head(row.id), kind: 'task.set', base: row.seq, group: 'parent', value: { parent_id: parentId, sort_key: place.sort_key } }];
  if (row.folder_id !== null) ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'folder', value: { folder_id: null } });
  const kept = keptUnder(row, data.getTask(parentId)!);
  const to: TuWhen = kept ?? { do_unit: 'none', do_date: null, do_time: null };
  if (!kept && (row.do_unit !== 'none' || row.do_date !== null || row.do_time !== null))
    ops.push({ ...head(row.id), kind: 'task.move', base: row.seq, today, to, sort_key: place.sort_key });
  const blocks = data.getTimeBlocks?.();
  if (blocks?.length) ops.push(...blocksLeftByMove({ ...row, parent_id: parentId }, blocks, to));
  return checkCommand(ops);
}
/**
 * What a memo line adds to the memo above: its lines (each trimmed, empty ones dropped) and, for a saved task, its own
 * memo as it is (spaces kept). The 메모 button (memoFits) and the conversion (taskToMemo, memoAppend) both count this.
 */
function memoAddition(text: string, own?: string | null): string {
  return [...text.split('\n').map(line => line.trim()).filter(Boolean), ...(own?.trim() ? [own] : [])].join('\n');
}
/** The memo of the task above with `add` as new lines; it fits when nothing would be cut at 20,000 characters. */
const withAddition = (parent: TuTask, add: string) => parent.memo ? parent.memo + '\n' + add : add;
const fitsMemo = (memo: string) => clipTuText(memo, TU_MEMO_LIMIT) === memo;
/** The memo of the task above with `add` as new lines. It must fit whole (Codex P1: nothing is cut off). */
function grownMemo(parent: TuTask, add: string): string {
  const memo = withAddition(parent, add);
  if (!fitsMemo(memo)) throw new RangeError('위 할 일의 메모가 20,000자를 넘어 옮기지 못했어요. 할 일로 남겨 둘게요.');
  return memo;
}
/**
 * 메모 on a line: its text — and the line's own memo, when its task had one — joins the memo of the task above as new
 * lines, and the line's own task, if any, goes. When that would not fit the memo limit, nothing changes (it throws).
 */
export function taskToMemo(data: Data, row: TuTask | undefined, parentId: string, text: string): TuOp[] {
  const parent = data.getTask(parentId);
  if (!parent || parent.deleted_at) throw new RangeError('위 할 일을 찾을 수 없습니다.');
  if (row && children(data.getTasks(), row.id).length) throw new RangeError('하위 할 일이 있는 할 일은 메모로 바꿀 수 없습니다.');
  const add = memoAddition(text, row && !row.deleted_at ? row.memo : null), ops: TuOp[] = [];
  if (!add || row?.id === parentId) return [];
  ops.push({ ...head(parent.id), kind: 'task.set', base: parent.seq, group: 'memo', value: { memo: grownMemo(parent, add) } });
  if (row && !row.deleted_at) ops.push({ ...head(row.id), kind: 'task.delete', base: row.seq, deleteBatch: newCmdId() });
  return checkCommand(ops);
}
/** Enter (or pasted lines) inside a memo line: the lines before the caret join the memo of the task above. */
export function memoAppend(data: Data, parentId: string, text: string): TuOp[] {
  const parent = data.getTask(parentId);
  if (!parent || parent.deleted_at) throw new RangeError('위 할 일을 찾을 수 없습니다.');
  const add = memoAddition(text);
  return add ? checkCommand([{ ...head(parent.id), kind: 'task.set', base: parent.seq, group: 'memo', value: { memo: grownMemo(parent, add) } }]) : [];
}
/**
 * Codex P1 (r3·r4): whether a memo line may stay a memo line — its text (all its lines, and a saved task's own memo)
 * fits the memo of the task above, together at most 20,000 characters. An empty line counts as one character, so a full
 * memo takes no memo line at all. When it does not fit, the line is an ordinary task line and nothing goes to the memo.
 */
export function memoFits(data: Data, parentId: string, text: string, own?: string | null): boolean {
  const parent = data.getTask(parentId);
  if (!parent || parent.deleted_at) return false;
  // The same addition and the same grown memo as the conversion (Codex r5: trimmed own memo let the button say yes).
  return fitsMemo(withAddition(parent, memoAddition(text, own) || ' '));
}
/**
 * The task a memo line left behind when its first save was already running as the line was turned into a memo (the
 * save could not be taken back): it goes too. Only that line's own task, only when it has no sub-tasks, and only while
 * the memo still holds the text: a memo turned back (Ctrl+Z, Codex P1 24e) brings the task back and it stays.
 */
export function strayMemoTask(data: Data, id: string, text: string, parentId: string): TuOp[] {
  const row = data.getTask(id), parent = data.getTask(parentId), line = text.trim();
  if (!row || row.deleted_at || row.title.trim() !== line || children(data.getTasks(), id).length) return [];
  if (!parent || parent.deleted_at || !(parent.memo ?? '').split('\n').some(l => l.trim() === line)) return [];
  return [{ ...head(id), kind: 'task.delete', base: row.seq, deleteBatch: newCmdId() }];
}
/** A 하위 line's 날짜 panel pick: a day, with a time only when one was picked (시간, 시간 빼기, or the sheet's time changed). */
export type SubLineWhen = Omit<TuWhen, 'do_time'> & { do_time?: string | null };
/**
 * 12/4 rule A: the 날짜 panel of a 하위 line. Another day keeps it under its task with that day as its own (the same own-date
 * move as a drag, commands transferTasks); null ('위 할 일과 같이') takes its own date away, so it follows. G3 (12/8 d5): a day
 * alone keeps its time, as a task's day move does; a time given with the day is that time (null takes it away). Moved
 * onto its task's day with no time of its own it follows its task (keptUnder); E116: a time taken away on its own day
 * keeps that day (commands ownDayMove), and only null ('위 할 일과 같이') lets it follow.
 */
export function subLineDateOps(data: Data, row: TuTask, when: SubLineWhen | null, today = localToday()): TuOp[] {
  if (!row.parent_id) return [];
  // The time it has already ('09:00' is the stored '09:00:00') is no change. A null stays a time taken away (E116).
  const time = when?.do_time === undefined || (when.do_time !== null && when.do_time.slice(0, 5) === row.do_time?.slice(0, 5)) ? undefined : when.do_time;
  const day: SubLineWhen = when ? { do_unit: when.do_unit, do_date: when.do_date, ...(time !== undefined ? { do_time: time } : {}) }
    : { do_unit: 'none', do_date: null };
  return transferTasks(data, [row.id], { when: day }, 'move', today);
}
/**
 * G3: the day a 하위 line's 시간 goes on — its own day, else the day of the nearest task above with one (the day it shows on
 * under its task). Today when that is not a day from today on (a week, no date, a past day), as a task line's 시간 and the
 * ⋯ '시간 정하기' do. Clearing time (`time === null`) keeps the child's own day even after midnight so its date is not cleared
 * or shifted to today. `row` is undefined for a line not saved yet.
 */
export function subTimeDay(
  data: Pick<TuStore, 'getTask'>,
  row: Pick<TuTask, 'parent_id' | 'do_unit' | 'do_date'> | undefined,
  parentId: string,
  today: string,
  time?: string | null,
): string {
  if (time === null && row && ownDated(row) && row.do_unit === 'day' && row.do_date) return row.do_date;
  let at: Pick<TuTask, 'id' | 'parent_id' | 'do_unit' | 'do_date'> | undefined = row && ownDated(row) ? { id: '', ...row } : data.getTask(parentId);
  const seen = new Set<string>();
  while (at && at.parent_id && followsParent(at) && !seen.has(at.id)) { seen.add(at.id); at = data.getTask(at.parent_id); }
  return at && at.do_unit === 'day' && at.do_date && at.do_date >= today ? at.do_date : today;
}
/** "견적 받기를 12/5 금요일로 옮겼어요" · "짐 목록을 다음 주로 옮겼어요" · "짐 목록은 위 할 일 날짜를 따라가요". */
export function subLineDateText(title: string, when: Omit<TuWhen, 'do_time'> | null, today: string): string {
  const t = title.trim() || '제목 없음';
  if (!when || when.do_unit === 'none' || !when.do_date) return t + eunNeun(t) + ' 위 할 일 날짜를 따라가요';
  if (when.do_unit === 'day') return subMovedText(t, when.do_date);
  const where = dateValue(when, today);
  return t + eulReul(t) + ' ' + where + euroRo(where) + ' 옮겼어요';
}
/**
 * G3: the notice after a 하위 line's 날짜 panel — a time set says the day and time ("'견적 받기' 오늘 14:00에 놓았어요", the ⋯
 * '시간 정하기' words); a time taken away on its day says so ("시간을 뺐어요 · 오늘 목록에 있어요", the timetable's words);
 * anything else is the day move (subLineDateText).
 */
export function subLineNotice(title: string, row: Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'>, when: SubLineWhen | null, today: string): string {
  if (when?.do_unit === 'day' && when.do_date && typeof when.do_time === 'string') return ownTimeText(title, when.do_date, when.do_time, today);
  if (when?.do_unit === 'day' && when.do_date && when.do_time === null && row.do_time && row.do_unit === 'day' && row.do_date === when.do_date)
    return '시간을 뺐어요 · ' + (when.do_date === today ? '오늘' : monthDay(when.do_date)) + ' 목록에 있어요';
  return subLineDateText(title, when, today);
}
/** A sub-task given another day: it leaves its parent as a task on that day (in the parent's folder). Since rule A the line's 날짜 panel uses subLineDateOps instead; ⋯ 따로 떼어 내기 is detachTask. */
export function detachTo(data: Data, row: TuTask, when: TuWhen, today = localToday()): TuOp[] {
  const root = effective(data, row);
  const peers = data.getTasks().filter(item => live(item) && !item.parent_id && item.folder_id === root.folder_id &&
    item.do_unit === when.do_unit && item.do_date === when.do_date);
  const { keys: [sort_key], reorder } = between(data, peers, peers.sort(compareOrder).at(-1));
  const ops: TuOp[] = [...reorder];
  if (row.parent_id) ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'parent', value: { parent_id: null, sort_key } });
  if (row.folder_id !== root.folder_id) ops.push({ ...head(row.id), kind: 'task.set', base: row.seq, group: 'folder', value: { folder_id: root.folder_id } });
  if (!sameWhen(when, row)) {
    ops.push({ ...head(row.id), kind: 'task.move', base: row.seq, today, to: when, sort_key });
    const blocks = data.getTimeBlocks?.();
    if (blocks?.length) ops.push(...blocksLeftByMove({ ...row, parent_id: null }, blocks, when));
  }
  return ops.length ? checkCommand(ops) : [];
}
