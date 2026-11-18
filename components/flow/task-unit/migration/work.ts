import type { TuExportSource } from '../../../../lib/flow/task-unit/export/types';
import type { buildCalendar } from '../../../../lib/flow/task-unit/export/calendar';
import type { buildTaskText } from '../../../../lib/flow/task-unit/export/text';
import type { DeviceDocument,DeviceLeavings } from '../../../../lib/flow/task-unit/migration/device-leavings';
import type { DeviceLine,MigrationArchive,MigrationSource,previewSource } from '../../../../lib/flow/task-unit/migration/session';
import type { Answers } from '../../../../lib/flow/task-unit/migration/types';

export type StorageSnapshot={local:[string,string][]|null;session:[string,string][]|null;complete:boolean};
export type ExportJob={kind:'export';owner:string;source:TuExportSource;format:'text'|'ics';omit:boolean};
export type ExportResult=({format:'text'}&ReturnType<typeof buildTaskText>)|({format:'ics'}&ReturnType<typeof buildCalendar>);
export type LegacyDeviceResult={complete:boolean;drafts:DeviceDocument[]};
export type WorkerInput=ExportJob|{kind:'preview';owner:string;source:MigrationSource;answers:Answers;lines:DeviceLine[]}
  |{kind:'legacy-device';owner:string;documents:MigrationArchive['documents'];stores:StorageSnapshot}
  |{kind:'device';owner:string;documents:MigrationArchive['documents'];stores:StorageSnapshot};
export type PreviewResult=ReturnType<typeof previewSource>;
export type WorkerReply={owner:string;kind:'preview';value:PreviewResult}|{owner:string;kind:'device';value:DeviceLeavings}|{owner:string;kind:'legacy-device';value:LegacyDeviceResult}|{owner:string;kind:'export';value:ExportResult}|{owner:string;kind:'failed'};
type Port=Pick<Worker,'postMessage'|'terminate'|'onerror'|'onmessage'|'onmessageerror'>;

// asset/resource supplies the Next public path. Reconstructing it with new URL would
// install Webpack's relative-URL polyfill in the runtime shared by every page.
const workerAsset=():string=>require('./migration.worker.ts?tu-standalone');

/** Each calculation has its own owner and port; finishing or abandoning it releases its source. */
export function runMigrationWork(input:Extract<WorkerInput,{kind:'preview'}>,signal?:AbortSignal,factory?:()=>Port):Promise<PreviewResult>;
export function runMigrationWork(input:Extract<WorkerInput,{kind:'device'}>,signal?:AbortSignal,factory?:()=>Port):Promise<DeviceLeavings>;
export function runMigrationWork(input:Extract<WorkerInput,{kind:'legacy-device'}>,signal?:AbortSignal,factory?:()=>Port):Promise<LegacyDeviceResult>;
export function runMigrationWork(input:ExportJob,signal?:AbortSignal,factory?:()=>Port):Promise<ExportResult>;
export function runMigrationWork(input:WorkerInput,signal?:AbortSignal,
  factory:()=>Port=()=>new Worker(workerAsset(),{type:'module'})):Promise<PreviewResult|DeviceLeavings|LegacyDeviceResult|ExportResult>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('session-changed'));return;}
    const worker=factory();
    function close(){signal?.removeEventListener('abort',abort);worker.onerror=null;worker.onmessageerror=null;worker.onmessage=null;worker.terminate();}
    function fail(reason:string){close();reject(Error(reason));}
    function abort(){fail('session-changed');}
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=worker.onmessageerror=()=>fail('worker-failed');
    worker.onmessage=(e:MessageEvent<WorkerReply>)=>{
      const reply=e.data;
      if(reply?.owner!==input.owner||reply.kind!==input.kind||signal?.aborted){fail('worker-failed');return;}
      if(input.kind==='export'&&reply.kind==='export'&&input.format!==reply.value?.format){fail('worker-failed');return;}
      close();resolve(reply.value);
    };
    try{worker.postMessage(input);}catch{fail('worker-failed');}
  });
}
export const previewInWorker=(owner:string,source:MigrationSource,answers:Answers,lines:DeviceLine[],signal?:AbortSignal)=>
  runMigrationWork({kind:'preview',owner,source,answers,lines},signal);

export function sourceDocuments(source:MigrationSource):MigrationArchive['documents']{
  const {text}=source.account.space;
  return [...text.documents,...text.flows];
}
