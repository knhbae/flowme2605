import { buildTaskText } from '../../../../lib/flow/task-unit/export/text';
import { buildCalendar } from '../../../../lib/flow/task-unit/export/calendar';
import { previewSource } from '../../../../lib/flow/task-unit/migration/session';
import { readDeviceLeavings,type DeviceDocument } from '../../../../lib/flow/task-unit/migration/device-leavings';
import type { WorkerInput,WorkerReply } from './work';

function storage(entries:[string,string][]|null){
  if(entries===null)return null;
  const records=new Map(entries),keys=[...records.keys()];
  return {length:keys.length,key:(i:number)=>keys[i]??null,getItem:(key:string)=>records.get(key)??null};
}
export function calculateMigration(input:WorkerInput):WorkerReply{
  try{
    if(input.kind==='export'){
      const value=input.format==='ics'?{format:'ics' as const,...buildCalendar(input.source,{omitPeriodGroups:input.omit})}:
        {format:'text' as const,...buildTaskText(input.source)};
      return {kind:'export',owner:input.owner,value};
    }
    if(input.kind==='preview')return {kind:'preview',owner:input.owner,value:previewSource(input.source,input.answers,input.lines)};
    const stores={local:storage(input.stores.local),session:storage(input.stores.session)};
    if(input.kind==='legacy-device'){
      const drafts=new Map<string,DeviceDocument>();
      const found=readDeviceLeavings(input.owner,input.documents,stores,draft=>drafts.set(JSON.stringify(draft),draft));
      return {kind:input.kind,owner:input.owner,value:{complete:input.stores.complete&&found.ok,drafts:[...drafts.values()]}};
    }
    const scan=readDeviceLeavings(input.owner,input.documents,stores);
    return {kind:'device',owner:input.owner,value:input.stores.complete?scan:{ok:false,reason:'unavailable',lines:scan.lines}};
  }catch{return {kind:'failed',owner:input.owner};}
}
const scope=globalThis as unknown as {document?:unknown;onmessage:((e:MessageEvent<WorkerInput>)=>void)|null;postMessage?:(reply:WorkerReply)=>void};
if(typeof scope.document==='undefined'&&typeof scope.postMessage==='function')
  scope.onmessage=e=>scope.postMessage!(calculateMigration(e.data));
