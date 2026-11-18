import type { DeviceLeavings } from '../../../../lib/flow/task-unit/migration/device-leavings';
import { snapshotDevice } from './device-snapshot';
import { runMigrationWork } from './work';
import type { MigrationArchive } from '../../../../lib/flow/task-unit/migration/session';
import { openTuDb } from '../../../../lib/flow/task-unit/store/idb';
import { journalKey } from '../../../../lib/flow/task-unit/store/line-journal';
import { activeHeldOps } from '../../../../lib/flow/task-unit/model/store-port';

function storage(key:'localStorage'|'sessionStorage'){
  try {return window[key];} catch {return null;}
}
export async function browserDeviceLines(owner:string,documents:MigrationArchive['documents'],signal?:AbortSignal):Promise<DeviceLeavings>{
  try{
    const stores=snapshotDevice(owner,storage('localStorage'),storage('sessionStorage'));
    if(!stores.local?.length&&!stores.session?.length)return stores.complete?{ok:true,lines:[]}:{ok:false,lines:[],reason:'unavailable'};
    return await runMigrationWork({kind:'device',owner,documents,stores},signal);
  }catch{return {ok:false,reason:'unavailable',lines:[]};}
}
/** Re-read durable drafts as well as the queue. Another tab can still have writes to send. */
export async function checkReturnWrites(owner:string){
  const local=storage('localStorage');
  if(!local)throw Error('local-unavailable');
  const key=journalKey(owner);
  if(Object.keys(JSON.parse(local.getItem(key)??'{}')).length)throw Error('unsent');
  for(let i=0;i<local.length;i++)if(local.key(i)?.startsWith(key+'|entry|')||local.key(i)?.startsWith('flowme:tu:day-memo:'+owner+':'))throw Error('unsent');
  const db=await openTuDb(owner,window.indexedDB);
  try{
    const state=await db.read();
    if(state.outbox.size||state.meta.batch||[...state.held.values()].some(h=>h.source||activeHeldOps(h).length))throw Error('unsent');
  }finally{db.close();}
}
