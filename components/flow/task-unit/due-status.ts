// 마감 칩 계산 (v1.4 M5). A line on the first load (line/TuLine) reads it without the v1.4 screen code: v14-view and
// TodayV14Parts load with the lazy parts only (Codex int-v14 r1 FIX 6, G-02). v14-view re-exports both.
import { daysBetween, isTuDate, weekday } from '../../../lib/flow/task-unit/compute/dates';
import { DUE_SOON_DAYS } from '../../../lib/flow/task-unit/compute/overdue';
import type { TuTask } from '../../../lib/flow/task-unit/model/types';

const WEEKDAYS_KO = '월화수목금토일';

export function formatV14Day(date: string): string {
  if (!isTuDate(date)) return date;
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const wd = WEEKDAYS_KO[weekday(date) - 1];
  return `${m}/${d} ${wd}`;
}

export type V14DueStatus =
  | { kind: 'due-today'; daysLeft: 0; label: '오늘 마감'; dueLabel: string }
  | { kind: 'due-soon'; daysLeft: number; label: string; dueLabel: string }
  | { kind: 'due-later'; daysLeft: number; label: string; dueLabel: string }
  | { kind: 'due-late'; daysLeft: number; label: '마감 지남'; dueLabel: string };

/** The due chip: within DUE_SOON_DAYS '곧 마감 · N일 남음' (compute/task-detail rowStatus), the day itself '오늘 마감'. */
export function dueSoonStatus(
  row: Pick<TuTask, 'status' | 'due_date'>,
  today: string,
): V14DueStatus | null {
  if (row.status !== 'open' || !row.due_date || !isTuDate(row.due_date) || !isTuDate(today)) return null;
  const diff = Math.round(daysBetween(today, row.due_date));
  const dueLabel = `마감 ${formatV14Day(row.due_date)}`;
  if (diff < 0) return { kind: 'due-late', daysLeft: diff, label: '마감 지남', dueLabel };
  if (diff === 0) return { kind: 'due-today', daysLeft: 0, label: '오늘 마감', dueLabel };
  if (diff <= DUE_SOON_DAYS) {
    return { kind: 'due-soon', daysLeft: diff, label: `곧 마감 · ${diff}일 남음`, dueLabel };
  }
  return { kind: 'due-later', daysLeft: diff, label: dueLabel, dueLabel };
}
