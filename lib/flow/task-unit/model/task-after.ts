// 이어진 일 (detail-move step2-survey 2, 사용자 12/1 승인 "ㅇㅇ 그렇게해주세요"): a task may name the one task it follows.
// Stored as `own_values.after = <task id>` on tasks only (tu_tasks_v1.own_values, written through task.set group 'extra').
// The finished side's "→ 이어짐" is not stored: it is found by looking for tasks whose `after` names it (followersOf).
// Mirrors SQL flowme_private.tu_own_values_valid_v1 after supabase/migrations/20261202100000_flowme_tu_links_v1.sql (key
// 'after', only with allow_goal, i.e. tasks). Not in EXTRA_KEYS: that registry is text-only and drives the detail rows and
// "+ chip" UI, the TXT export and the 보류함 text, none of which should show an id. Commands: actions/after-commands.ts.

/**
 * Deploy gate (same steps as LINKS_WRITE):
 * - false (read step): the app reads, keeps and validates `after` wherever a task's own_values travels, but no command
 *   writes a new or changed one (taskAfterOp answers null).
 * - true (now, 묶음 5 2단계 F4; after 20261202100000 is applied, FLOWME_TU_FIELDS_WRITE is on and the UI mockup is approved).
 */
export const AFTER_WRITE: boolean = true;

/** The same shape as every row id (wire `id`, SQL tu_text_internal_v1(v,1,160) and not blank). */
export function isAfterId(x: unknown): x is string {
  if (typeof x !== 'string' || /[\0\uD800-\uDFFF]/u.test(x) || x.length > 320 || !/\S/.test(x)) return false;
  const n = [...x].length;
  return n >= 1 && n <= 160;
}

/** The task this one follows, or null (none, or a value this build cannot read). */
export function readAfter(own: unknown): string | null {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return null;
  const v = (own as Record<string, unknown>).after;
  return isAfterId(v) ? v : null;
}

/** The live tasks that follow `id` (the finished side's "→ 이어짐"), in the order given. Found, never stored. */
export function followersOf<T extends { id: string; own_values?: unknown; deleted_at: string | null }>(tasks: readonly T[], id: string): T[] {
  return tasks.filter(t => !t.deleted_at && t.id !== id && readAfter(t.own_values) === id);
}

/** next14c #7: confirmation copy when deleting a task; warns when live following tasks are linked after it. */
export function deleteTaskConfirmText<T extends { id: string; own_values?: unknown; deleted_at: string | null }>(tasks: readonly T[], id: string): string {
  return followersOf(tasks, id).length > 0
    ? '이 할 일을 지울까요? 뒤 일은 남고 연결만 풀려요.'
    : '이 할 일을 지울까요?';
}
