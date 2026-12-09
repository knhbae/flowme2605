// 일정 줄 2a (시안 core-row v3.3 3절 '오늘 화면'): where 일정 sit on a day's list.
// - A timed 일정 goes to the top of its folder (or of the unfiled lines), in time order, its own 하위 줄 with it.
// - An all-day 일정 on today, with nothing under it, leaves the list for the purple band at the top of today; a 여러 날 일정
//   running through today is in the band too ('2/4일째'), even though its row sits on its first day.
// Pure; reads only the screen flag's marker (model/event-read), so with no 일정 stored every list is as before.
import { eventDayOf, eventOnDay, isEvent, rowShow } from '../model/event-read';
import type { TuTask } from '../model/types';
import type { TuDayBlock, TuTaskLine } from './today-window';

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
 * The band's 일정 for a day (today, or a day the calendar shows): live all-day 일정 (no time) on it, or a 여러 날 일정 running
 * through it (Codex 3차 FIX 6: every day of its span). One with live lines under it stays in the list instead (its 하위 줄 are
 * shown with it), so the band never hides a line. folderId: rowShow's (a 하위 일정 sits in its task's folder, 3차 FIX 4).
 */
export function todayEventBand(tasks: readonly TuTask[], today: string): TodayBandItem[] {
  const hasKids = new Set<string>(), byId = new Map<string, TuTask>();
  for (const t of tasks) { byId.set(t.id, t); if (!t.deleted_at && t.parent_id) hasKids.add(t.parent_id); }
  return tasks
    .filter(t => !t.deleted_at && !t.do_time && !hasKids.has(t.id) && eventOnDay(t, today))
    .sort((a, b) => String(a.do_date).localeCompare(String(b.do_date)) || a.sort_key.localeCompare(b.sort_key) || a.id.localeCompare(b.id))
    .map(t => ({ id: t.id, title: t.title.trim() || '제목 없음', folderId: rowShow(t, id => byId.get(id)).folderId, tail: eventDayOf(t, today) }));
}
/** Today's block without the lines the band shows, and with timed 일정 first in every group. */
export function todayBlockWithEvents(block: TuDayBlock, bandIds: ReadonlySet<string>): TuDayBlock {
  const keep = (lines: TuTaskLine[]) => eventsFirst(bandIds.size ? lines.filter(l => !(l.depth === 0 && bandIds.has(l.task.id))) : lines);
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
