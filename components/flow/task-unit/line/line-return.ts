// 줄 쓰기 v2.1 (11/24 19:5x, approved): 더 보기 on the board opens 자세히 for the line's task; when it closes, the caret goes
// back to that line. Preview accounts only (LineV21 and TaskDetail, both loaded after the preview check).
import { revealLine } from '../today/reveal';

/** The line 더 보기 left, waiting for 자세히 to close. */
export const lineReturn = { id: '' };
/** Puts the caret back at the end of the line `id` on the list (not the copy inside 자세히). */
export function returnToLine(id: string) {
  if (!id || lineReturn.id !== id) return;
  lineReturn.id = '';
  requestAnimationFrame(() => {
    const field = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-title="' + CSS.escape(id) + '"]')]
      .find(el => !el.closest('[data-v4-detail-page]') && el.getClientRects().length > 0);
    if (!field) return;
    field.focus({ preventScroll: true }); field.setSelectionRange(field.value.length, field.value.length); revealLine(field);
  });
}
/**
 * 원하는 줄에 쓰기 [새 폴더] (11/24): the folder the next no-folder write line goes into, and whether it was just made for it
 * (made and left empty, it goes again: the orchestrator's choice on Gemini's 21:2x check) with the op that made it (its
 * undo takes it back without a deletion of its own: no 되돌리기 entry, Gemini review P2-7).
 */
export const pendingFolder = { id: '', created: false, opId: '', at: 0 };
