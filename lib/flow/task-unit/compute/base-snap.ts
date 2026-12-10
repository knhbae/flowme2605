// 끝이 있는 폴더 v1.2 (12/10 사용자 "추천대로 ㄱ", planning basedate-event/ROLES-v1.md A′, folder-finite/FOLDER-FINITE-v1.md
// v1.2): one rule — a task can be set to a 일정, and when that 일정 moves the task follows. The 일정 a task is set to is a
// 기준 날 (own_values.milestone, model/event-read isBaseDay); being set to it is the v1.4 link own_values.base {id, gap}
// (compute/linked-dates moves the followers in every commit). This file is the screen-side choice, pure:
// - snap: picking a day for a task in a folder holding 기준 날 sets it to the nearest 기준 날 on or after that day (all of
//   them past: the last one); [날짜 고정] takes the link off again.
// - head: the folder head counts to the next 기준 날 ("계약일 D-5 · 그다음 이삿날 1월 3일 (일)").
// - unlinks: a hand move that dropped a link to a 기준 날 ("이삿날 따라가기를 풀었어요 [되돌리기]").
// No server change: own_values.base is the v1.4 field the server already takes (same folder, no loop).
import { daysBetween, isTuDate } from './dates';
import { isBaseDay, isEventRow } from '../model/event-read';
import { applyGap, readBase, type TuGap, type TuTaskBase } from '../model/task-base';
import { readExtra, type TuExtraValues } from '../model/task-extra';
import { ongoingReturnTo } from '../model/ongoing-wire';
import type { TuOp } from '../model/ops';
import type { TuTask } from '../model/types';

/** At most this many 기준 날 in one folder (a received Flow carries up to 3 too). */
export const MAX_BASE_DAYS = 3;

type Row = Pick<TuTask, 'id' | 'title' | 'folder_id' | 'parent_id' | 'deleted_at' | 'do_unit' | 'do_date' | 'own_values'>;
export type BaseDayRow = Row & { date: string | null };

/** A folder's live 기준 날 (top-level rows), dated ones first by day, then the undated ones. */
export function folderBaseDays<T extends Row>(tasks: readonly T[], folderId: string | null): (T & { date: string | null })[] {
  if (!folderId) return [];
  return tasks
    .filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folderId && isBaseDay(t))
    .map(t => ({ ...t, date: t.do_unit === 'day' && isTuDate(t.do_date) ? t.do_date : null }))
    .sort((a, b) => (a.date ?? '9999-99-99').localeCompare(b.date ?? '9999-99-99') || a.id.localeCompare(b.id));
}

/** Whether one more 기준 날 can be set in this folder. */
export const canAddBaseDay = (tasks: readonly Row[], folderId: string | null) => folderBaseDays(tasks, folderId).length < MAX_BASE_DAYS;

/** The 기준 날 a task picked for `day` is set to: the nearest one on or after that day, else the last one (null: none dated). */
export function snapTarget<T extends { date: string | null }>(baseDays: readonly T[], day: string): T | null {
  const dated = baseDays.filter(b => b.date);
  if (!dated.length || !isTuDate(day)) return null;
  return dated.find(b => b.date! >= day) ?? dated[dated.length - 1];
}

/** "이삿날 7일 전" / "이삿날 당일" / "이삿날 3일 뒤" (days only: a snap is counted in days). */
export function gapWords(title: string, gap: TuGap): string {
  const name = title.trim() || '기준 날';
  if (gap.months) {
    const m = Math.abs(gap.months), unit = m % 12 === 0 ? m / 12 + '년' : m + '개월';
    const rest = gap.days ? ' ' + Math.abs(gap.days) + '일' : '';
    return `${name} ${unit}${rest} ${gap.months < 0 ? '전' : '뒤'}`;
  }
  if (!gap.days) return `${name} 당일`;
  return `${name} ${Math.abs(gap.days)}일 ${gap.days < 0 ? '전' : '뒤'}`;
}

export type Snap = { base: TuTaskBase; title: string; words: string };

/**
 * The link a task gets when its day is picked as `day` (null: nothing to set to — no dated 기준 날 in its folder, a 하위 할 일,
 * an 일정 or a 기준 날 itself, or a day the gap cannot hold).
 */
export function snapFor(tasks: readonly Row[], task: Row & { ext?: unknown }, folderId: string | null, day: string): Snap | null {
  if (task.parent_id || isBaseDay(task) || isEventRow(task as never)) return null;
  const target = snapTarget(folderBaseDays(tasks, folderId), day);
  if (!target || target.id === task.id) return null;
  const gap: TuGap = { months: 0, days: daysBetween(target.date!, day) };
  if (Math.abs(gap.days) > 36500 || applyGap(target.date!, gap) !== day) return null;
  return { base: { id: target.id, gap }, title: target.title, words: gapWords(target.title, gap) };
}

/** own_values with the link set (null: unchanged keys kept, link replaced). */
export function withBase(own: unknown, base: TuTaskBase | null): TuExtraValues | null {
  const next: TuExtraValues = { ...readExtra(own) };
  if (base) next.base = base; else delete next.base;
  return Object.keys(next).length ? next : null;
}

/** The 기준 날 a task follows now (its own date link to a live 기준 날 in its folder), with the words for the 언제 창. */
export function followed(tasks: readonly Row[], task: Row): Snap | null {
  const link = readBase(task.own_values);
  if (!link) return null;
  const base = tasks.find(t => t.id === link.id && !t.deleted_at);
  if (!base || !isBaseDay(base) || (base.folder_id ?? null) !== (task.folder_id ?? null)) return null;
  return { base: link, title: base.title, words: gapWords(base.title, link.gap) };
}

export type BaseHead =
  | { kind: 'next'; id: string; title: string; date: string; n: number; label: string; then: { title: string; date: string } | null }
  | { kind: 'past'; id: string; title: string; date: string; n: number; label: string }
  | { kind: 'undated'; id: string; title: string; label: string };

/** The folder head line: the next 기준 날 counted from today (그다음 날 after it), else the last one "n일 지남". */
export function baseHead(baseDays: readonly { id: string; title: string; date: string | null }[], today: string): BaseHead | null {
  if (!baseDays.length) return null;
  const dated = baseDays.filter(b => b.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const name = (t: string) => t.trim() || '기준 날';
  if (!dated.length) return { kind: 'undated', id: baseDays[0].id, title: name(baseDays[0].title), label: name(baseDays[0].title) + ' · 아직 안 정했어요' };
  const i = dated.findIndex(b => b.date! >= today);
  if (i < 0) {
    const last = dated[dated.length - 1], n = daysBetween(last.date!, today);
    return { kind: 'past', id: last.id, title: name(last.title), date: last.date!, n, label: `${name(last.title)} ${n}일 지남` };
  }
  const next = dated[i], n = daysBetween(today, next.date!), after = dated.slice(i + 1).find(b => b.date! > next.date!) ?? null;
  return { kind: 'next', id: next.id, title: name(next.title), date: next.date!, n, label: n === 0 ? `오늘이 ${name(next.title)}` : `${name(next.title)} D-${n}`,
    then: after ? { title: name(after.title), date: after.date! } : null };
}

/**
 * 끝이 있는 폴더 §3: the short mark on a folder card — "D-24", "오늘" on the day, "3일 지남" after the last; none for a folder
 * without a dated 기준 날. Never red (정한 것 10).
 */
export function baseBadge(baseDays: readonly { id: string; title: string; date: string | null }[], today: string): string | null {
  const h = baseHead(baseDays, today);
  if (!h || h.kind === 'undated') return null;
  if (h.kind === 'past') return h.n + '일 지남';
  return h.n === 0 ? '오늘' : 'D-' + h.n;
}

/** baseBadge for every folder at once (one pass over the tasks). */
export function baseBadges(tasks: readonly Row[], today: string): Map<string, string> {
  const byFolder = new Map<string, (Row & { date: string | null })[]>();
  for (const t of tasks) {
    if (t.deleted_at || t.parent_id || !t.folder_id || !isBaseDay(t)) continue;
    const list = byFolder.get(t.folder_id) ?? [];
    list.push({ ...t, date: t.do_unit === 'day' && isTuDate(t.do_date) ? t.do_date : null });
    byFolder.set(t.folder_id, list);
  }
  const out = new Map<string, string>();
  for (const [id, days] of byFolder) { const b = baseBadge(days, today); if (b) out.set(id, b); }
  return out;
}

type GetRow = (id: string) => (Pick<TuTask, 'id' | 'title' | 'folder_id' | 'deleted_at' | 'own_values'>) | undefined;
/**
 * The 기준 날 whose followers a command took off by the link rule (a hand move of a task set to one): one entry per task.
 * `asked`: the screen's ops; `added`: the rule's (store commit). A screen that wrote the link itself ([날짜 고정], a snap)
 * is not here: its own task.set 'extra' decides, so the rule adds no drop for it.
 */
export function baseUnlinks(asked: readonly TuOp[], added: readonly TuOp[], get: GetRow): { taskId: string; baseTitle: string }[] {
  const moved = new Set(asked.filter(op => op.kind === 'task.move' || ongoingReturnTo(op)).map(op => op.id));
  const out: { taskId: string; baseTitle: string }[] = [];
  for (const op of added) {
    if (op.kind !== 'task.set' || op.group !== 'extra' || !moved.has(op.id)) continue;
    const row = get(op.id), link = row ? readBase(row.own_values) : null;
    if (!link || readBase((op.value as { own_values?: unknown }).own_values)) continue;
    const base = get(link.id);
    if (!base || base.deleted_at || !isBaseDay(base)) continue;
    out.push({ taskId: op.id, baseTitle: base.title.trim() || '기준 날' });
  }
  return out;
}
/** The notice for those: "이삿날 따라가기를 풀었어요" (more than one task: "· 할 일 3개"). */
export function unlinkText(unlinks: readonly { baseTitle: string }[]): string | null {
  if (!unlinks.length) return null;
  const titles = [...new Set(unlinks.map(u => u.baseTitle))];
  return `${titles.join('·')} 따라가기를 풀었어요` + (unlinks.length > 1 ? ` · 할 일 ${unlinks.length}개` : '');
}

/**
 * A new 기준 날 in a folder (폴더 ⋯ '기준 날 정하기'): the row, its milestone mark, and with the write switch on its 일정 marker,
 * in one command — the same ops a received Flow's 이정표 gets (flow/put-v14). `kind`: baseDayWrite() (off: milestone only).
 */
export function baseDayPutOps(id: string, folderId: string, title: string, date: string | null, sortKey: string,
  head: () => { opId: string; at: number }, kind: boolean): TuOp[] {
  return [
    { ...head(), id, kind: 'task.put', row: { title, folder_id: folderId, parent_id: null, do_unit: date ? 'day' : 'none',
      do_date: date, do_time: null, sort_key: sortKey } },
    { ...head(), id, kind: 'task.set', group: 'extra', base: 0, value: { own_values: { milestone: true } } },
    ...(kind ? [{ ...head(), id, kind: 'task.kind', base: 0, action: 'set', to: 'event' }] : []),
  ] as TuOp[];
}
