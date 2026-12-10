// 끝이 있는 폴더 v1.2 (ROLES-v1 v1.1, Gemini ②): a task set to a 기준 날 that is moved by hand stops following it (the link
// rule drops own_values.base in the same command, compute/linked-dates). That is easy to miss, so the store says it once the
// command is saved: "이삿날 따라가기를 풀었어요 [되돌리기]" — 되돌리기 takes the whole command back (the day and the link).
// Raised a moment after the screen's own notice for the move, so it is the one left on screen (one notice at a time).
import { baseUnlinks, unlinkText } from '../compute/base-snap';
import type { TuOp } from '../model/ops';

/** The workspace notice event (components/flow/task-unit/today/preview-context SNACK_EVENT). */
const SNACK_EVENT = 'flowme:v4-snack';
export const UNLINK_SUB = '손으로 옮긴 날짜는 이제 따라가지 않아요';
/** The rule refused a command past TU_COMMAND_OPS ('linked-too-many'); only a loaded rule throws it, so the words load with it. */
export const LINKED_TOO_MANY_TEXT = '한 번에 같이 옮길 수 있는 일은 500개까지예요. 아무것도 옮기지 않았어요.';

/** What the command's link rule took off (read before the command is applied), or null. */
export function unlinkNotice(asked: readonly TuOp[], added: readonly TuOp[], get: Parameters<typeof baseUnlinks>[2]): string | null {
  return added.length ? unlinkText(baseUnlinks(asked, added, get)) : null;
}

/** Shows it (a browser only). */
export function announceUnlink(text: string, firstOpId: string, delay = 40): void {
  if (typeof window === 'undefined') return;
  setTimeout(() => window.dispatchEvent(new CustomEvent(SNACK_EVENT, { detail: { text, sub: UNLINK_SUB, undo: { firstOpId } } })), delay);
}
