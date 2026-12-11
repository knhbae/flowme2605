// 일정 줄 2a (시안 core-row v3.3 3절 '오늘 화면'): where 일정 sit on a day's list.
// - A timed 일정 goes to the top of its folder (or of the unfiled lines), in time order, its own 하위 줄 with it.
// - An all-day 일정 on today, with nothing under it, leaves the list for the purple band at the top of today; a 여러 날 일정
//   running through today is in the band too ('2/4일째'), even though its row sits on its first day.
// Pure; reads only the screen flag's marker (model/event-read), so with no 일정 stored every list is as before.
import { eventDayOf, isEvent, rowShow } from '../model/event-read';
import { compareOrder } from '../model/sort-key';
import type { TuTask } from '../model/types';
import type { TuDayBlock, TuTaskLine } from './today-window';
import { addDays } from './dates';
import { ownDatedSubtasks } from './subtask-own';

/**
 * Codex 4차 (2–4): the one answer to "which 일정 show on day D" — every live 일정 whose span (its day … its end) overlaps
 * the days asked, across a year's end too, in the folder asked (rowShow: a 하위 일정 is in its task's folder; null: all).
 * Only 일정, never a 할 일: the month and year cells, the day list and its head, and the band all read it, and count 할 일
 * apart from it.
 */
export function eventsOn(tasks: readonly TuTask[], from: string, to = from, folderId: string | null = null): Map<string, TuTask[]> {
  const out = new Map<string, TuTask[]>(), byId = new Map(tasks.map(t => [t.id, t]));
  for (const t of tasks) {
    const days = isEvent(t) ? rowShow(t).days : null;
    if (!days || days[0] > to || days[1] < from || (folderId !== null && rowShow(t, id => byId.get(id)).folderId !== folderId)) continue;
    for (let d = days[0] < from ? from : days[0], n = 0; d <= days[1] && d <= to && n <= 400; d = addDays(d, 1), n++) {
      const list = out.get(d);
      if (list) list.push(t); else out.set(d, [t]);
    }
  }
  // sort_key in code point order (compareOrder), as the folder: localeCompare reorders printable-ASCII keys (sim-loopa P0 1).
  for (const list of out.values()) list.sort((a, b) => String(a.do_date).localeCompare(String(b.do_date)) || compareOrder(a, b));
  return out;
}

const timedEvent = (t: TuTask) => isEvent(t) && t.do_unit === 'day' && !!t.do_time;
/** Root trees (a depth-0 line and the deeper lines after it), timed 일정 trees first by time; the rest keep their order. */
export function eventsFirst(lines: readonly TuTaskLine[]): TuTaskLine[] {
  const trees: TuTaskLine[][] = [];
  for (const l of lines) {
    if (!l.depth || !trees.length) trees.push([l]);
    else trees[trees.length - 1].push(l);
  }
  const ev = trees.filter(t => !t[0].depth && timedEvent(t[0].task));
  if (!ev.length) return lines as TuTaskLine[];
  ev.sort((a, b) => String(a[0].task.do_time).localeCompare(String(b[0].task.do_time)));
  const rest = trees.filter(t => !ev.includes(t));
  return [...ev, ...rest].flat();
}
export type TodayBandItem = { id: string; title: string; folderId: string | null; tail: string | null };
/**
 * The band for a day block (today, or a day the calendar shows): the day's 일정 (eventsOn) that are not kept in its list. One
 * stays in the list only when the list draws it and it needs the list — a time (it leads its folder) or live 하위 줄 shown with
 * it; every other 일정 of the day is in the band, and the list leaves it out (an ID shows once on a screen, Codex 4차 3).
 * Pass the block and the folder filter; the lines it draws are the block's and its own-dated 하위 할 일 (SubDayRows).
 */
export function dayEventBand(tasks: readonly TuTask[], block: TuDayBlock, folderId: string | null = null): TodayBandItem[] {
  const day = block.date;
  if (!day) return [];
  const hasKids = new Set<string>(), byId = new Map<string, TuTask>();
  for (const t of tasks) { byId.set(t.id, t); if (!t.deleted_at && t.parent_id) hasKids.add(t.parent_id); }
  const lines = [...block.unfiled, ...block.folders.flatMap(g => g.lines)], drawn = new Set(lines.map(l => l.task.id));
  for (const s of ownDatedSubtasks(tasks)) if (s.task.do_unit === 'day' && s.task.do_date === day && !drawn.has(s.parent.id)) drawn.add(s.task.id);
  return (eventsOn(tasks, day, day, folderId).get(day) ?? [])
    .filter(t => !(drawn.has(t.id) && (t.do_time || hasKids.has(t.id))))
    .map(t => ({ id: t.id, title: t.title.trim() || '제목 없음', folderId: rowShow(t, id => byId.get(id)).folderId, tail: eventDayOf(t, day) }));
}
/** Today's block without the lines the band shows, and with timed 일정 first in every group. */
export function todayBlockWithEvents(block: TuDayBlock, bandIds: ReadonlySet<string>): TuDayBlock {
  // Any depth (Codex 4차 3): a band 일정 kept in no list has no 하위 줄 drawn under it, so nothing is left hanging.
  const keep = (lines: TuTaskLine[]) => eventsFirst(bandIds.size ? lines.filter(l => !bandIds.has(l.task.id)) : lines);
  const unfiled = keep(block.unfiled);
  const folders = block.folders.flatMap(g => {
    // A group the band emptied goes; one that had no lines (a Flow folder with only repeat rounds) stays.
    const lines = keep(g.lines);
    return g.lines.length && !lines.length ? [] : [lines === g.lines ? g : { ...g, lines }];
  });
  // No 일정 on the day: the very same block, so nothing below re-renders for it.
  if (unfiled === block.unfiled && folders.length === block.folders.length && folders.every((g, i) => g === block.folders[i])) return block;
  return { ...block, unfiled, folders };
}
