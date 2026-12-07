// 묶음 5 (DETAIL-MOVE-v1 6번, 결정 #7): the words of '다른 할 일 아래로' and the one rule the menu checks before it opens the
// pick sheet. No imports on purpose: TaskActions (first load) reads it, the sheet itself loads with the preview parts.
export const UNDER_LABEL = '다른 할 일 아래로';
/** 다음 묶음 A① (12/8, Gemini review): the menu's short note. */
export const UNDER_SUB = '다른 할 일 안으로 옮겨요';
/** 결정 #7: a task that has subtasks is not moved under another task (subtasks are one level). */
export const UNDER_BLOCK = '하위 할 일이 있는 할 일은 다른 할 일 아래로 옮길 수 없어요. 하위를 먼저 떼어 내세요.';
export const UNDER_REPEAT_WHY = '반복 아래는 회차마다 다시 나와서, 반복 자세히에서 하위를 더해요';

type Row = { id: string; parent_id: string | null; deleted_at: string | null };
/** True when one of the tasks to move has a live subtask of its own. */
export function underBlocked(tasks: readonly Row[], ids: readonly string[]): boolean {
  const moving = new Set(ids);
  return tasks.some(t => !t.deleted_at && t.parent_id !== null && moving.has(t.parent_id));
}
