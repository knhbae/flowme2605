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

/** Where the next task goes: a day, or no date. */
export type NextWhen = { kind: 'day'; date: string } | { kind: 'none' };
export type NextChoice = { key: string; label: string; when: NextWhen | null; pick?: true };
type Data = Pick<TuStore, 'getTasks' | 'deviceId'> & Partial<Pick<TuStore, 'getFolders'>>;

/** The sheet's first choice: the finished task's own day when it is today or later, else today. */
export function nextTaskDefaultWhen(from: Pick<TuTask, 'do_unit' | 'do_date'>, today: string): NextWhen {
  return from.do_unit === 'day' && from.do_date && isTuDate(from.do_date) && from.do_date >= today
    ? { kind: 'day', date: from.do_date } : { kind: 'day', date: today };
}

/** S2 quick-review chips right after finishing a task: 1일 뒤 · 3일 뒤 · 7일 뒤 · 날짜 고르기. */
export function nextTaskReviewChoices(today: string): NextChoice[] {
  return [
    { key: 'in-1d', label: '1일 뒤', when: { kind: 'day', date: addDays(today, 1) } },
    { key: 'in-3d', label: '3일 뒤', when: { kind: 'day', date: addDays(today, 3) } },
    { key: 'in-7d', label: '7일 뒤', when: { kind: 'day', date: addDays(today, 7) } },
    { key: 'pick', label: '날짜 고르기', when: null, pick: true },
  ];
}

/** The date chips: 오늘 · 1일 뒤 · 3일 뒤 · 7일 뒤 · (the finished task's own later day) · 날짜 없음 · 날짜 고르기. */
export function nextTaskChoices(from: Pick<TuTask, 'do_unit' | 'do_date'>, today: string): NextChoice[] {
  const d1 = addDays(today, 1), d3 = addDays(today, 3), d7 = addDays(today, 7);
  const def = nextTaskDefaultWhen(from, today);
  const out: NextChoice[] = [
    { key: 'today', label: '오늘', when: { kind: 'day', date: today } },
    { key: 'in-1d', label: '1일 뒤', when: { kind: 'day', date: d1 } },
    { key: 'in-3d', label: '3일 뒤', when: { kind: 'day', date: d3 } },
    { key: 'in-7d', label: '7일 뒤', when: { kind: 'day', date: d7 } },
  ];
  if (def.kind === 'day' && def.date !== today && def.date !== d1 && def.date !== d3 && def.date !== d7)
    out.push({ key: 'own', label: Number(def.date.slice(5, 7)) + '/' + Number(def.date.slice(8)), when: def });
  out.push({ key: 'none', label: '날짜 없음', when: { kind: 'none' } });
  out.push({ key: 'pick', label: '날짜 고르기', when: null, pick: true });
  return out;
}

export const sameNextWhen = (a: NextWhen, b: NextWhen) => a.kind === b.kind && (a.kind === 'none' || a.date === (b as { date: string }).date);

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

/**
 * The new task (last among that folder's top-level lines of that day, or of no date) and its `after` = from.id, as one command.
 * Empty: switch off, a blank title, `from` missing or deleted. Throws RangeError when there is no room for one more line.
 */
export function nextTaskOps(data: Data, from: TuTask | undefined, title: string, when: NextWhen, today: string, writeAfter = AFTER_WRITE): TuOp[] {
  const clean = writeTitle(title);
  if (!writeAfter || !clean || !from || from.deleted_at || !isAfterId(from.id)) return [];
  const date = when.kind === 'day' ? when.date : null;
  if (date !== null && !isTuDate(date)) return [];
  const do_unit = date ? 'day' as const : 'none' as const;
  const folder_id = nextTaskFolder(data, from);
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
      row: { title: clean, folder_id, parent_id: null, do_unit, do_date: date, do_time: null, due_date: null, sort_key } },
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
