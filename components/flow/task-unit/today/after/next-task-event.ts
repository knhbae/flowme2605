// 이어진 일 · 다음 할 일: opens the '다음 할 일' sheet for the task it follows. Raised from the 끝낼 때 바, the done notice and
// 자세히; shown by NextTaskHost (rendered by D4Snackbar, lazy). No imports, so any chunk can raise it.
export const OPEN_NEXT_TASK_EVENT = 'flowme:v4-open-next-task';
export type NextTaskRequest = { fromId: string; date?: string; pick?: boolean };
export function openNextTask(fromId: string, opts?: { date?: string; pick?: boolean }) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<NextTaskRequest>(OPEN_NEXT_TASK_EVENT, { detail: { fromId, ...opts } }));
  }
}
