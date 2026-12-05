// 이어진 일 · 다음 할 일 (DETAIL-MOVE-v1.md 7행, 사용자 승인): the pure part of the '다음 할 일' sheet and the 자세히 picker.
// A new task is an ordinary task.put (no own_values on a put row), then a task.set group 'extra' naming the task it follows,
// in one command (the same two-step shape as detachOps in repeat/commands.ts). Off while AFTER_WRITE is false.
import { addDays, isTuDate } from '../compute/dates';
import { newOpId, newTaskId } from '../model/ids';
import type { TuOp } from '../model/ops';
import { compareOrder, keyBetween } from '../model/sort-key';
import type { TuStore } from '../model/store-port';
import type { TuTask } from '../model/types';
import { AFTER_WRITE, followersOf, isAfterId, readAfter } from '../model/task-after';
import { readSection } from '../model/task-base';
import { checkCommand } from './commands';
import { writeTitle } from './mobile-timetable-commands';

/** Where the next task goes: a day (and a time on it, 다음 할 일 v1), or no date. */
export type NextWhen = { kind: 'day'; date: string; time?: string | null } | { kind: 'none' };
export type NextChoice = { key: string; label: string; when: NextWhen | null; pick?: true };
type Data = Pick<TuStore, 'getTasks' | 'deviceId'> & Partial<Pick<TuStore, 'getFolders'>>;

/** The task's own day (a day task with a valid date), else null. */
const ownDay = (from: Pick<TuTask, 'do_unit' | 'do_date'>) => (from.do_unit === 'day' && from.do_date && isTuDate(from.do_date) ? from.do_date : null);

/** The earlier first choice: the task's own day when it is today or later, else today. */
export function nextTaskDefaultWhen(from: Pick<TuTask, 'do_unit' | 'do_date'>, today: string): NextWhen {
  const day = ownDay(from);
  return day && day >= today ? { kind: 'day', date: day } : { kind: 'day', date: today };
}

/**
 * 다음 할 일 v1 (mockup next-task-link-v1 ③) — the sheet's first date: [같은 날] when the previous task is on today or has a
 * time (a past day is never chosen for you: today then); [내일] when it has no day (no date, a week, a month); otherwise the
 * earlier default (its own later day, else today).
 */
export function nextSheetDefaultWhen(from: Pick<TuTask, 'do_unit' | 'do_date' | 'do_time'>, today: string): NextWhen {
  const day = ownDay(from);
  if (!day) return { kind: 'day', date: addDays(today, 1) };
  if (day >= today && (day === today || from.do_time)) return { kind: 'day', date: day };
  return nextTaskDefaultWhen(from, today);
}

/** The date chips: [같은 날] (only when the previous task has a day) · 내일 · 3일 뒤 · 7일 뒤 · 고르기 · 날짜 없음. Two chips on the
 * same date show once, the first (a previous task on 12/8 seen on 12/5: 같은 날, not 3일 뒤 too). */
export function nextSheetChoices(from: Pick<TuTask, 'do_unit' | 'do_date'>, today: string): NextChoice[] {
  const day = ownDay(from);
  const all: NextChoice[] = [
    ...(day ? [{ key: 'same', label: '같은 날', when: { kind: 'day', date: day } } as NextChoice] : []),
    { key: 'in-1d', label: '내일', when: { kind: 'day', date: addDays(today, 1) } },
    { key: 'in-3d', label: '3일 뒤', when: { kind: 'day', date: addDays(today, 3) } },
    { key: 'in-7d', label: '7일 뒤', when: { kind: 'day', date: addDays(today, 7) } },
    { key: 'pick', label: '고르기', when: null, pick: true },
    { key: 'none', label: '날짜 없음', when: { kind: 'none' } },
  ];
  return all.filter((c, i) => !c.when || !all.slice(0, i).some(x => x.when && sameNextWhen(x.when, c.when!)));
}

/** Same date (the time is not compared: the time row is apart from the date chips). */
export const sameNextWhen = (a: NextWhen, b: NextWhen) => a.kind === b.kind && (a.kind === 'none' || a.date === (b as { date: string }).date);

/** The one pressed chip for `when`: the first chip on that date, else 고르기 (a date no chip names). */
export function nextSheetChosen(choices: readonly NextChoice[], when: NextWhen): string | null {
  const hit = choices.find(c => c.when && sameNextWhen(c.when, when));
  return hit ? hit.key : when.kind === 'day' ? choices.find(c => c.pick)?.key ?? null : null;
}

/** A time the sheet can save ('HH:MM'), or null. */
export function nextTaskTime(value: unknown): string | null {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.slice(0, 5)) ? value.slice(0, 5) : null;
}

/** The finished task's folder, or none when that folder is gone (no task.put names a removed folder). */
export function nextTaskFolder(data: Partial<Pick<TuStore, 'getFolders'>>, from: Pick<TuTask, 'folder_id'>): string | null {
  if (!from.folder_id) return null;
  if (!data.getFolders) return from.folder_id;
  return data.getFolders().some(f => f.id === from.folder_id && !f.deleted_at) ? from.folder_id : null;
}

/** '+ 다음 할 일' is offered for a live top-level task on a writable store while the switch is on. */
export function nextTaskOffered(store: Pick<TuStore, 'readOnly' | 'getTask'>, id: string | null | undefined, writeAfter = AFTER_WRITE): boolean {
  if (!writeAfter || store.readOnly || !id) return false;
  const task = store.getTask(id);
  return !!task && !task.deleted_at && task.parent_id === null && isAfterId(task.id);
}

/** A folder picked in the sheet, when it is still there (else the previous task's, as nextTaskFolder). */
function pickedFolder(data: Partial<Pick<TuStore, 'getFolders'>>, from: TuTask, folderId: string | null | undefined): string | null {
  if (folderId === undefined) return nextTaskFolder(data, from);
  if (folderId === null) return null;
  if (!data.getFolders) return folderId;
  return data.getFolders().some(f => f.id === folderId && !f.deleted_at) ? folderId : nextTaskFolder(data, from);
}

/**
 * The new task (last among that folder's top-level lines of that day, or of no date) and its `after` = from.id, as one command.
 * `when.time` (a day only) is its do_time; `place.folderId` (the sheet's 폴더 · 바꾸기) its folder, else the previous task's.
 * Empty: switch off, a blank title, `from` missing or deleted. Throws RangeError when there is no room for one more line.
 */
export function nextTaskOps(data: Data, from: TuTask | undefined, title: string, when: NextWhen, today: string, writeAfter = AFTER_WRITE,
  place: { folderId?: string | null } = {}): TuOp[] {
  const clean = writeTitle(title);
  if (!writeAfter || !clean || !from || from.deleted_at || !isAfterId(from.id)) return [];
  const date = when.kind === 'day' ? when.date : null;
  if (date !== null && !isTuDate(date)) return [];
  const do_unit = date ? 'day' as const : 'none' as const;
  const do_time = when.kind === 'day' ? nextTaskTime(when.time) : null;
  const folder_id = pickedFolder(data, from, place.folderId);
  const section = folder_id && folder_id === from.folder_id ? readSection(from.own_values) : null;
  const own_values = section ? { after: from.id, section } : { after: from.id };
  const peers = data.getTasks().filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folder_id && t.do_unit === do_unit && t.do_date === date)
    .sort(compareOrder);
  const sort_key = keyBetween(peers.at(-1)?.sort_key ?? null, null, data.deviceId.slice(-2));
  if (!sort_key) throw new RangeError('그 자리에 줄을 더 넣을 수 없습니다.');
  void today;
  const id = newTaskId(), at = Date.now();
  return checkCommand([
    { kind: 'task.put', id, opId: newOpId(), at,
      row: { title: clean, folder_id, parent_id: null, do_unit, do_date: date, do_time, due_date: null, sort_key } },
    { kind: 'task.set', group: 'extra', id, opId: newOpId(), at, base: 0, value: { own_values } } as TuOp,
  ]);
}

/** Every task that follows `id`, directly or through others (choosing one of them as the previous task would make a loop). */
export function followerChain(tasks: readonly TuTask[], id: string): Set<string> {
  const out = new Set<string>(), queue = [id];
  while (queue.length) {
    const at = queue.shift()!;
    for (const t of followersOf(tasks, at)) if (t.id !== id && !out.has(t.id)) { out.add(t.id); queue.push(t.id); }
  }
  return out;
}

/** 앞 할 일 고르기: live done top-level tasks other than itself and the ones that follow it, newest done first, 20 at most,
 * filtered by `query` in the title (spaces and case ignored at the ends and in letters). */
export function recentDoneCandidates(tasks: readonly TuTask[], self: Pick<TuTask, 'id'>, query = '', limit = 20): TuTask[] {
  const after = new Set(followerChain(tasks, self.id));
  const q = query.trim().toLocaleLowerCase();
  return tasks.filter(t => !t.deleted_at && t.status === 'done' && t.parent_id === null && t.id !== self.id && !after.has(t.id)
    && (!q || t.title.toLocaleLowerCase().includes(q)))
    .sort((a, b) => (b.done_on ?? '').localeCompare(a.done_on ?? '') || (b.updated_at ?? '').localeCompare(a.updated_at ?? '') || compareOrder(a, b))
    .slice(0, limit);
}

/** 이어진 일 has something to show: an `after`, a follower, or (switch on) a done task that can get a next one. */
export function hasAfterContent(task: TuTask, tasks: readonly TuTask[], writeAfter = AFTER_WRITE): boolean {
  return !!readAfter(task.own_values) || followersOf(tasks, task.id).length > 0 || (writeAfter && task.status === 'done');
}

/** '로' or '으로' after a word (받침 없음 · ㄹ: 로). */
export function roParticle(word: string): '로' | '으로' {
  const last = word.trim().slice(-1);
  const code = last ? last.charCodeAt(0) - 0xac00 : -1;
  if (code < 0 || code > 11171) return '로';
  const jong = code % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}
