// today-v4 preview: repeats on the v12 screens (QA repeat gap check, 11/22 decisions).
export type RepeatRowLike = { day: string; repeat: { id: string }; status: string };

/**
 * Past view: repeat occurrences before today, by day (done, skipped and missed alike). Only the latest missed occurrence
 * of a repeat is 밀림 (the 11/18 rule; `late` holds "repeatId|day" keys from missedRepeats).
 */
export function pastRepeatDays<T extends RepeatRowLike>(rows: readonly T[], late: ReadonlySet<string>, today: string) {
  const days = new Map<string, { row: T; late: boolean }[]>();
  for (const row of rows) {
    if (row.day >= today) continue;
    const list = days.get(row.day) ?? [];
    list.push({ row, late: late.has(row.repeat.id + '|' + row.day) });
    days.set(row.day, list);
  }
  return days;
}
/** Done repeat occurrences before today (they count in "어제까지 끝낸 일" like tasks). */
export function pastRepeatDone(rows: readonly RepeatRowLike[], today: string): number {
  return rows.filter(r => r.day < today && r.status === 'done').length;
}
/**
 * Folder page: the occurrence a repeat's card shows. Never a detached one; in the preview, not a finished one either,
 * so after a tick the card moves on to the next open occurrence.
 */
export function folderRepeatUsable(status: string | undefined, skipFinished: boolean): boolean {
  return status !== 'detached' && !(skipFinished && (status === 'done' || status === 'skipped'));
}
/**
 * Past view (Codex QA P2 on 74549ac3): repeat history reaches as far back as tasks do, so no fixed window. The earliest day
 * any repeat (or a recorded occurrence of one) could show; null when there is nothing before today.
 */
export function pastRepeatFrom(repeats: readonly { start_date: string }[], occurrences: readonly { day: string }[], today: string): string | null {
  let from: string | null = null;
  for (const d of [...repeats.map(r => r.start_date), ...occurrences.map(o => o.day)]) if (d && d < today && (!from || d < from)) from = d;
  return from;
}
