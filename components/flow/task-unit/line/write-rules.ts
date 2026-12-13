// 다음 묶음 ① (12/8): two small rules of the preview write line (LineV21), kept pure for tests.
import type { LineKind } from '../../../../lib/flow/task-unit/compute/line-input';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { Snack } from '../today/preview-context';

/** The snackbar waits on this task. A folder pick can finish the edit before the move has landed. */
export function newTaskNotice(store: TuStore, id: string): Snack | null {
  const row = store.getTask(id);
  if (!row || row.deleted_at || row.parent_id || !row.title.trim()) return null;
  return {
    text: '보내는 중이에요', track: [id],
    settled() {
      const saved = store.getConfirmedTask ? store.getConfirmedTask(id) : store.getTask(id);
      if (!saved || saved.deleted_at || saved.parent_id) return '저장 결과를 확인하지 못했어요';
      if (!saved.folder_id) return '폴더 없이 넣었어요';
      const folder = store.getFolders().find(f => f.id === saved.folder_id && !f.deleted_at);
      return folder ? folder.title + '에 넣었어요' : '저장한 폴더를 확인하지 못했어요';
    },
  };
}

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
