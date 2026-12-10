// 끝이 있는 폴더 v1.2 §4 끝 장면 · §5 영역 폴더 (planning folder-finite/FOLDER-FINITE-v1.md). Pure: what the folder head and
// the end card say. Nothing is stored: a folder is finished when it holds a 기준 날, one-time tasks, and none of them is open.
// - one-time tasks: the folder's live tasks and their 하위 할 일 (any depth), not from a repeat, not an 일정 or a 기준 날.
// - only counts of what was finished are said (정책 4-3: no rate, no bar); 안 하기 is neither open nor counted as done.
// - 영역 폴더 (no 기준 날): the head says the next task, or "다음 할 일이 없어요".
import { daysBetween, isTuDate } from './dates';
import { checkless, isEventRow } from '../model/event-read';
import type { TuTask } from '../model/types';

type Row = Pick<TuTask, 'id' | 'title' | 'folder_id' | 'parent_id' | 'deleted_at' | 'status' | 'repeat_from' | 'own_values' | 'ext'
  | 'do_unit' | 'do_date' | 'done_on' | 'created_at' | 'sort_key'>;

/** The folder's live one-time tasks with their 하위 할 일 at any depth (a 하위 할 일 belongs to the folder of its top task). */
export function folderOneTime<T extends Row>(tasks: readonly T[], folderId: string): T[] {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const topOf = (t: T): T | null => {
    let at: T | undefined = t;
    for (let i = 0; at && at.parent_id && i < 64; i++) at = byId.get(at.parent_id);
    return at && !at.parent_id ? at : null;
  };
  return tasks.filter(t => {
    if (t.deleted_at || t.repeat_from || checkless(t) || isEventRow(t)) return false;
    const top = topOf(t);
    return !!top && !top.deleted_at && top.folder_id === folderId;
  });
}

export type FolderFinish = { finished: boolean; open: number; done: number; since: string | null; lastDone: string | null };

/** null for a folder without one-time tasks. `since`: the day the first of them was made (this device's day). */
export function folderFinish(tasks: readonly Row[], folderId: string, dayOf: (iso: string) => string = iso => iso.slice(0, 10)): FolderFinish | null {
  const rows = folderOneTime(tasks, folderId);
  if (!rows.length) return null;
  const open = rows.filter(t => t.status === 'open').length;
  const doneRows = rows.filter(t => t.status === 'done');
  const days = (list: (string | null)[]) => list.filter((d): d is string => isTuDate(d)).sort();
  const made = days(rows.map(t => (t.created_at ? dayOf(t.created_at) : null)));
  const doneDays = days(doneRows.map(t => t.done_on));
  // since: the first day the folder's work shows — made, or ended earlier than made (a task written for a past day)
  const since = [made[0], doneDays[0]].filter((d): d is string => !!d).sort()[0] ?? null;
  return { finished: open === 0 && doneRows.length > 0, open, done: doneRows.length, since, lastDone: doneDays.at(-1) ?? null };
}

const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;

/** "11월 26일부터 5주 동안 할 일 41개를 끝냈어요." (under two weeks: days; all on one day: "12월 9일에 …"). */
export function finishWords(f: Pick<FolderFinish, 'done' | 'since' | 'lastDone'>): string {
  if (!f.since || !f.lastDone || f.lastDone < f.since) return `할 일 ${f.done}개를 끝냈어요.`;
  const span = daysBetween(f.since, f.lastDone) + 1;
  if (span === 1) return `${md(f.since)}에 할 일 ${f.done}개를 끝냈어요.`;
  const long = span >= 14 ? `${Math.round(span / 7)}주` : `${span}일`;
  return `${md(f.since)}부터 ${long} 동안 할 일 ${f.done}개를 끝냈어요.`;
}

/** The 기준 날 still ahead after everything is done: "이삿날(1월 3일)까지 3일 남았어요. 일정은 그날까지 폴더에 남아요." */
export function aheadWords(baseDays: readonly { title: string; date: string | null }[], today: string): string | null {
  const next = baseDays.find(b => b.date && b.date > today);
  if (!next || !next.date) return null;
  return `${next.title.trim() || '기준 날'}(${md(next.date)})까지 ${daysBetween(today, next.date)}일 남았어요. 일정은 그날까지 폴더에 남아요.`;
}

/** "다 끝냈어요 · 12월 31일" (the head after the end card). */
export function finishedHead(f: Pick<FolderFinish, 'lastDone'>): string {
  return f.lastDone ? `다 끝냈어요 · ${md(f.lastDone)}` : '다 끝냈어요';
}

/**
 * 영역 폴더 head: the next open one-time task (top level) — the earliest dated one (a late one first, it is still next), else
 * the first undated one in list order. null: nothing open ("다음 할 일이 없어요").
 */
export function nextTask<T extends Row>(tasks: readonly T[], folderId: string): T | null {
  const open = folderOneTime(tasks, folderId).filter(t => !t.parent_id && t.status === 'open');
  const dated = open.filter(t => isTuDate(t.do_date)).sort((a, b) => a.do_date!.localeCompare(b.do_date!) || (a.sort_key < b.sort_key ? -1 : 1));
  if (dated.length) return dated[0];
  return [...open].sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0))[0] ?? null;
}

/** The finished card is shown once each time the folder becomes finished, on this device (FOLDER §데이터: localStorage). */
export const FINISH_SEEN_KEY = (folderId: string) => 'flowme:folder-finish-seen:' + folderId;

