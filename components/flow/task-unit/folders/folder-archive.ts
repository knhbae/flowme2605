// 폴더 보관 (묶음 v1.4, mockup M1): folder.set {closed_on} (model/ops TuFolderPatch.closed_on; the server takes it only with
// FLOWME_TU_DATES_WRITE on and read level 3, SQL tu_folder_stage2 from 20261204100000). Kept apart from FolderV2Detail so
// the folder list does not load the v1.4 folder screen to read one field.
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';

export function isFolderArchived(folder: Pick<TuFolder, 'closed_on'>): boolean {
  return Boolean(folder.closed_on);
}

/** Put the folder away on `closedOn` (null opens it again). */
export function archiveFolderOp(
  folder: Pick<TuFolder, 'id' | 'seq'>,
  closedOn: string | null,
  at = Date.now(),
): Extract<TuOp, { kind: 'folder.set' }> {
  return { kind: 'folder.set', id: folder.id, opId: newOpId(), at, base: folder.seq, value: { closed_on: closedOn } };
}
