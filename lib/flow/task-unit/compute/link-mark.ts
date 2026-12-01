// 링크 칸 3절 (LINK-FIELD-PLAN-v1.md, 질문 3 A): a task or a repeat round with links shows '🔗' at the end of its meta line
// ("12:00 · 60% · ↻ 매일 · 🔗"). Only a mark: it is not a button, and links open from 자세히.
import { readLinks, resolveRepeatLinks } from '../model/task-links';

export const LINK_MARK = '🔗';
export const LINK_MARK_LABEL = '링크 있음';

/** True when the task's own_values hold at least one valid link. */
export function taskHasLinks(task: { own_values?: unknown } | null | undefined): boolean {
  return readLinks(task?.own_values).length > 0;
}

/** True when the repeat round shows links that day (the round's own list wins as a whole, even an empty one). */
export function occurrenceHasLinks(
  repeat: { own_values?: unknown } | null | undefined,
  occurrence?: { ext?: { own_values?: unknown } | null } | null,
): boolean {
  return resolveRepeatLinks(repeat, occurrence).length > 0;
}

/** The mark's text: '· 🔗' after other meta parts, '🔗' alone. */
export function linkMarkText(afterOthers: boolean): string {
  return afterOthers ? '· ' + LINK_MARK : LINK_MARK;
}
