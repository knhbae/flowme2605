import type { TuSaveStatus } from '../model/store-port';
import type { Queued } from './idb';
export function saveStatus(failed: boolean, held: number, conflicts: number, online: boolean,
  queue: readonly Queued[], journalSize: number, serverUnreachable = false): TuSaveStatus {
  if (failed || held) return {state:'failed',count:held};
  if (conflicts) return {state:'conflict',count:conflicts};
  if (serverUnreachable || (!online && queue.length)) {
    const tasks = new Set(queue.flatMap(cmd=>cmd.ops.filter(op=>op.kind.startsWith('task.')).map(op=>op.id)));
    return {state:'offline',count:tasks.size};
  }
  if (queue.length || journalSize) return {state:'saving',count:queue.length};
  return {state:'saved',count:0};
}
