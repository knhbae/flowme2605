import {receiveBackupDocument,type RequestBackup} from '../export/backup';

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

export async function personalAuthoringOriginal(request:RequestBackup,signal:AbortSignal,owner:string,archiveId:string) {
  const backup=await receiveBackupDocument(request,signal,owner);
  const activeId=backup.tables.tu_accounts_v1[0]?.migration_id;
  if(typeof activeId!=='string'||activeId.replaceAll(backup.ownerRef,owner)!==archiveId)throw Error('migration-changed');
  const frame=backup.tables.tu_migrations_v1.find(row=>row.id===activeId);
  const expectedStatus=backup.state==='moved'?'committed':backup.state==='returned'?'returned':null;
  if(!expectedStatus||!frame||frame.status!==expectedStatus)throw Error('migration-changed');
  const snapshot=frame.snapshot;
  if(!object(snapshot)||!object(snapshot.account)||!object(snapshot.account.space))throw Error('invalid-response');
  if(Object.hasOwn(snapshot.account,'ownerId')&&snapshot.account.ownerId!==backup.ownerRef)throw Error('session-changed');
  const space=snapshot.account.space;
  if(!Object.hasOwn(space,'personalAuthoring'))return null;
  if(!object(space.personalAuthoring))throw Error('invalid-response');
  // Restore the portable file's owner marker only in the selected private value, including its map keys.
  return JSON.stringify(space.personalAuthoring,null,2).replaceAll(backup.ownerRef,owner)+'\n';
}
