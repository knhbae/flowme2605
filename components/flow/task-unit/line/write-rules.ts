// 다음 묶음 ① (12/8): two small rules of the preview write line (LineV21), kept pure for tests.
import type { LineKind } from '../../../../lib/flow/task-unit/compute/line-input';

/**
 * A② (mockup next-batch-v2 ②): a line of a 하위 할 일 list (under its task, 자세히: `nested`), a 하위 by its place and not by a
 * choice on the board, ends the writing on an Enter on the empty line (each Enter before made the next 하위 할 일). Before,
 * that Enter turned it into a task ('할 일로 나왔어요').
 */
export function nestedSubEnds(s: { nested: boolean; chosen: boolean; parent: string | null }): boolean {
  return s.nested && !s.chosen && !!s.parent;
}

/**
 * The list's own words for its empty line (A③ 자세히 '+ 하위 할 일 추가', G③ an empty folder's '독서에 첫 할 일을 써 보세요'):
 * only while the line has no task yet and is still what the list opened (`atHome`: its folder and parent, nothing chosen on
 * the board, not out of its folder). A 하위 line in a 하위 list, or the folder page's top line (`entry`). Null: the usual hint.
 */
export function listWords(s: { words?: string; rowless: boolean; chosen: boolean; left: boolean; atHome: boolean; kind: LineKind;
  nested: boolean; entry: boolean }): string | null {
  if (!s.words || !s.rowless || s.chosen || s.left || !s.atHome) return null;
  if (s.kind === 'sub') return s.nested ? s.words : null;
  return s.kind === 'task' && s.entry ? s.words : null;
}
