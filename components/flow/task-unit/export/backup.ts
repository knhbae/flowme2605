export type RequestBackup=(signal:AbortSignal)=>Promise<unknown>;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

/** The owner-checked transport is supplied by the signed-in workspace. Save only a complete server response. */
export async function receiveBackupDocument(request:RequestBackup,signal:AbortSignal,owner:string){
  const reply=await request(signal);
  if(signal.aborted)throw Error('session-changed');
  if(!object(reply)||reply.ok!==true)throw Error(object(reply)&&typeof reply.reason==='string'?reply.reason:'invalid-response');
  const {isBackupDocument}=await import('../../../../lib/flow/task-unit/server/backup-format');
  if(signal.aborted)throw Error('session-changed');
  if(!isBackupDocument(reply.value,owner))throw Error('invalid-response');
  return reply.value;
}
export async function receiveBackup(request:RequestBackup,signal:AbortSignal,owner:string){
  return JSON.stringify(await receiveBackupDocument(request,signal,owner),null,2)+'\n';
}
