// 휴지통 복구 (12/8 Codex QA P2-1): tasks deleted together (one deleteBatch: one paste's 되돌리기, one delete of several) come
// back together. 복구 of one sends every task of its batch listed in 휴지통 (each brings its own sub-tasks of that batch, as
// task.restore does), and says 'N개 함께 복구했어요'.
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

/** The tasks 복구 of task `id` sends: it first, then the others of its deleteBatch listed in 휴지통 (`listed`). */
export function restoreTogether(listed: readonly { id: string; kind: string }[], row: (id: string) => TuTask | undefined, id: string): string[] {
  const batch = row(id)?.delete_batch;
  if (!batch) return [id];
  return [id, ...listed.filter(item => item.kind === 'task' && item.id !== id && row(item.id)?.delete_batch === batch).map(item => item.id)];
}
