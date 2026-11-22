// today-v4 preview, v11 priority 4 (V11-4 ~ V11-6, Gemini 5차): the calendar tab and the folder tab.
import { periodEnd } from './dates';
import { blockKey } from './today-window';
import { isLate, todayPeriodLabel, type PeriodUnit } from './workspace';
import type { TuStatus, TuTask, TuWhen } from '../model/types';

// ---------- V11-4 calendar ----------
/**
 * A day's dots: one per task up to three. Teal while anything is left to do that day, grey once everything there is
 * finished (done or skipped). No dots for an empty day.
 */
export function calendarDots(rows: readonly { status: TuStatus | string }[]): { count: number; tone: 'open' | 'done' } | null {
  if (!rows.length) return null;
  return { count: Math.min(rows.length, 3), tone: rows.some(r => r.status === 'open') ? 'open' : 'done' };
}

// ---------- V11-5 folder list ----------
/** "오늘", "M/D", "이번 주"·"다음 주"·"N월" for a week/month/year, or "날짜 없음". */
export function whenShort(task: Pick<TuTask, 'do_unit' | 'do_date'>, today: string): string {
  if (!task.do_date || task.do_unit === 'none') return '날짜 없음';
  if (task.do_unit === 'day') return task.do_date === today ? '오늘' : Number(task.do_date.slice(5, 7)) + '/' + Number(task.do_date.slice(8));
  return todayPeriodLabel(task.do_unit as PeriodUnit, task.do_date, today, true);
}
export type FolderCard = {
  late: number; week: number;
  /** Imported Flow folders: a thin bar with "done/total" (in place of 이번 주). */
  progress: { done: number; total: number } | null;
  /** "다음 제목 (날짜)", marked 밀림 when that next task is overdue. */
  next: { title: string; when: string; late: boolean } | null;
};
/** One card from the folder summary the list already computes (open tasks come earliest date first). */
// Repeats are left out of these counts on purpose (11/22 decision): the card counts the folder's tasks only.
export function folderCard(summary: { late: number; week: number; done: number; rows: readonly unknown[]; open: readonly TuTask[] },
  imported: boolean, today: string): FolderCard {
  const next = summary.open[0];
  return {
    late: summary.late, week: summary.week,
    progress: imported ? { done: summary.done, total: summary.rows.length } : null,
    next: next ? { title: next.title, when: whenShort(next, today), late: isLate(next, today) } : null,
  };
}

// ---------- V11-6 folder page ----------
export type FolderPageRow = { kind: 'month'; key: string; month: string } | { kind: 'block'; key: string; when: TuWhen };
export type FolderPagePlan = {
  /** Blocks whose period ended before today and that hold tasks: folded into one "지난 일 N개" row. */
  past: string[]; pastCount: number; pastDone: number; pastLate: number;
  /** Today and later by date (a period holding today sits at today), month dividers between months, 날짜 없음 last. */
  rows: FolderPageRow[];
};
export function folderPagePlan(whens: readonly TuWhen[], roots: (when: TuWhen) => readonly Pick<TuTask, 'status'>[], today: string): FolderPagePlan {
  const past: string[] = [];
  let pastCount = 0, pastDone = 0, pastLate = 0;
  const live: { when: TuWhen; at: string }[] = [];
  let none: TuWhen | null = null;
  for (const when of whens) {
    if (!when.do_date || when.do_unit === 'none') { none = when; continue; }
    const end = periodEnd(when.do_unit, when.do_date) ?? when.do_date;
    const rows = roots(when);
    if (end < today) {
      if (!rows.length) continue;
      past.push(blockKey(when.do_unit, when.do_date));
      pastCount += rows.length; pastDone += rows.filter(r => r.status === 'done').length; pastLate += rows.filter(r => r.status === 'open').length;
      continue;
    }
    live.push({ when, at: when.do_date <= today ? today : when.do_date });
  }
  live.sort((a, b) => a.at.localeCompare(b.at) || Number(a.when.do_unit === 'day') - Number(b.when.do_unit === 'day') || (a.when.do_date ?? '').localeCompare(b.when.do_date ?? ''));
  const rows: FolderPageRow[] = [];
  let month = '';
  for (const { when, at } of live) {
    const m = at.slice(0, 7);
    if (month && m !== month) rows.push({ kind: 'month', key: 'month/' + m, month: m + '-01' });
    month = m;
    rows.push({ kind: 'block', key: blockKey(when.do_unit, when.do_date), when });
  }
  if (none) rows.push({ kind: 'block', key: blockKey('none', null), when: none });
  return { past, pastCount, pastDone, pastLate, rows };
}
