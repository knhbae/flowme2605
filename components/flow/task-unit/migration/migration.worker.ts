import { previewSource } from '../../../../lib/flow/task-unit/migration/session';
import { readDeviceLeavings } from '../../../../lib/flow/task-unit/migration/device-leavings';
import type { WorkerInput,WorkerReply } from './work';

function storage(entries:[string,string][]|null){
  if(entries===null)return null;
  const records=new Map(entries),keys=[...records.keys()];
  return {length:keys.length,key:(i:number)=>keys[i]??null,getItem:(key:string)=>records.get(key)??null};
}
export function calculateMigration(input:WorkerInput):WorkerReply{
  try{
    if(input.kind==='preview')return {kind:'preview',owner:input.owner,value:previewSource(input.source,input.answers,input.lines)};
    const scan=readDeviceLeavings(input.owner,input.documents,{local:storage(input.stores.local),session:storage(input.stores.session)});
    return {kind:'device',owner:input.owner,value:input.stores.complete?scan:{ok:false,reason:'unavailable',lines:scan.lines}};
  }catch{return {kind:'failed',owner:input.owner};}
}
const scope=globalThis as unknown as {document?:unknown;onmessage:((e:MessageEvent<WorkerInput>)=>void)|null;postMessage?:(reply:WorkerReply)=>void};
if(typeof scope.document==='undefined'&&typeof scope.postMessage==='function')
  scope.onmessage=e=>scope.postMessage!(calculateMigration(e.data));
