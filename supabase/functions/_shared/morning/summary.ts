// FlowMe morning summary (NOTIFY-PLAN-DRAFT-20261123 §2, DECISIONS-NOW "알림"): title 1 line + body up to 2 lines,
// no guilt words. Pure: shared by the morning-push Edge Function (Deno) and the unit tests (Node). No imports.

/**
 * One account's day, as flowme_private.tu_morning_rows_internal_v1 returns it. "Task" is an open root task or, since
 * 20261205090000 (rule A), an open subtask with a date of its own; an undated subtask is never one.
 */
export type MorningDay = {
  /** Tasks on today (day unit) or due today, counted once. */
  total: number;
  /** Tasks due today. */
  due: number;
  /** Tasks that are late as the app's 밀린 일 counts them (repeats excluded); used only as "any or none". */
  overdue: number;
  /** The first task due today. */
  firstDue: string | null;
  /** The task above firstDue when it is a subtask (absent before 20261205090000). */
  firstDueParent?: string | null;
  /** The earliest task with a time today; parent when it is a subtask. */
  firstTimed: { time: string; title: string; parent?: string | null } | null;
  /** The first two titles of today's tasks, in day order. */
  titles: string[];
  /** The task above each entry of titles (null for a top-level task), same order. */
  titleParents?: (string | null)[];
};
export type MorningText = { title: string; body: string };

const short = (text: string, max = 20) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return Array.from(clean).length > max ? Array.from(clean).slice(0, max - 1).join('') + '…' : clean;
};
const hhmm = (time: string) => time.slice(0, 5);
/** Rule A: a subtask's line names the task above, as the app does (subtask-own.ts subtaskTail): ' · ↳ 위 할 일'. */
const tail = (parent: string | null | undefined, max = 10) =>
  typeof parent === 'string' ? ' · ↳ ' + (short(parent, max) || '제목 없음') : '';

/**
 * null means "send nothing": a day with no task and no due date today, including a day with only overdue tasks
 * (approved 11/23: overdue-only days are skipped).
 */
export function morningText(day: MorningDay): MorningText | null {
  const total = Math.max(0, day.total | 0), due = Math.max(0, day.due | 0), overdue = Math.max(0, day.overdue | 0);
  if (!total && !due) return null;
  // Earlier unfinished work is mentioned without a number: the app's 밀린 일 badge also counts missed repeats, which the
  // server summary does not (Codex QA a0011803 P3), so two different numbers would show.
  const title = total <= due
    ? '오늘 마감 ' + due + '개'
    : '오늘 할 일 ' + total + '개' + (due ? ' · 마감 ' + due + '개' : '');
  const lines: string[] = [];
  let shown = 0;
  if (due && day.firstDue) { lines.push('마감: ' + short(day.firstDue) + tail(day.firstDueParent)); shown = 1; }
  else if (day.firstTimed) { lines.push(hhmm(day.firstTimed.time) + ' ' + short(day.firstTimed.title) + tail(day.firstTimed.parent)); shown = 1; }
  else if (day.titles.length) {
    const two = day.titles.slice(0, 2);
    lines.push('오늘: ' + two.map((t, i) => short(t, 14) + tail(day.titleParents?.[i], 8)).join(', ')); shown = two.length;
  }
  const rest = Math.max(0, Math.max(total, due) - shown);
  if (lines[0]?.startsWith('마감: ') && day.firstTimed
    && (day.firstTimed.title !== day.firstDue || (day.firstTimed.parent ?? null) !== (day.firstDueParent ?? null))) {
    lines.push(hhmm(day.firstTimed.time) + ' ' + short(day.firstTimed.title) + tail(day.firstTimed.parent) + (rest > 1 ? ' 외 ' + (rest - 1) + '개' : ''));
  } else if (overdue && total > due) {
    lines.push('지난 일도 있어요. 열어서 천천히 골라요');
  } else if (rest > 0) {
    lines.push('그 밖에 ' + rest + '개');
  }
  return { title, body: lines.join('\n') };
}

/** 22:00–07:00 (Korea) never gets a scheduled morning summary. */
export function quietHour(now: Date): boolean {
  const hour = (now.getUTCHours() + 9) % 24;
  return hour >= 22 || hour < 7;
}
/** The Korean calendar day of an instant, YYYY-MM-DD. */
export function koreaDay(now: Date): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
