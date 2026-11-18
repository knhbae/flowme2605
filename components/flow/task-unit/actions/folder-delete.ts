import { newCmdId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuFolderUndoTarget,TuHeldCommand,TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';

export function isFolderDeletionCurrent(target:TuFolderUndoTarget,folders:readonly TuFolder[],held:readonly TuHeldCommand[]){
  return folders.some(f=>f.id===target.folderId && f.deleted_at && f.delete_batch===target.deleteBatch) &&
    !held.some(c=>c.ops.some(op=>op.kind==='folder.delete' && op.deleteBatch===target.deleteBatch));
}

export async function deleteFolderForUndo(store:TuStore,folderId:string,withTasks:boolean){
  const target={folderId,deleteBatch:newCmdId()};
  await store.deleteFolder(folderId,withTasks,target.deleteBatch);
  if(!isFolderDeletionCurrent(target,store.getFolders(),store.getHeld()))throw new Error('폴더 삭제 상태가 바뀌었습니다.');
  return target;
}
