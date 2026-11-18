import type { DeviceLeavings } from '../../../../lib/flow/task-unit/migration/device-leavings';
import type { DeviceLine,MigrationArchive,MigrationSource,previewSource } from '../../../../lib/flow/task-unit/migration/session';
import type { Answers } from '../../../../lib/flow/task-unit/migration/types';

export type StorageSnapshot={local:[string,string][]|null;session:[string,string][]|null;complete:boolean};
export type WorkerInput={kind:'preview';owner:string;source:MigrationSource;answers:Answers;lines:DeviceLine[]}
  |{kind:'device';owner:string;documents:MigrationArchive['documents'];stores:StorageSnapshot};
export type PreviewResult=ReturnType<typeof previewSource>;
export type WorkerReply={owner:string;kind:'preview';value:PreviewResult}|{owner:string;kind:'device';value:DeviceLeavings}|{owner:string;kind:'failed'};
type Port=Pick<Worker,'postMessage'|'terminate'|'onerror'|'onmessage'|'onmessageerror'>;

/** Each calculation has its own owner and port; finishing or abandoning it releases its source. */
export function runMigrationWork(input:Extract<WorkerInput,{kind:'preview'}>,signal?:AbortSignal,factory?:()=>Port):Promise<PreviewResult>;
export function runMigrationWork(input:Extract<WorkerInput,{kind:'device'}>,signal?:AbortSignal,factory?:()=>Port):Promise<DeviceLeavings>;
export function runMigrationWork(input:WorkerInput,signal?:AbortSignal,
  factory:()=>Port=()=>new Worker(new URL('./migration.worker.ts',import.meta.url),{type:'module'})):Promise<PreviewResult|DeviceLeavings>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('session-changed'));return;}
    const worker=factory();
    function close(){signal?.removeEventListener('abort',abort);worker.terminate();}
    function fail(reason:string){close();reject(Error(reason));}
    function abort(){fail('session-changed');}
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=worker.onmessageerror=()=>fail('worker-failed');
    worker.onmessage=(e:MessageEvent<WorkerReply>)=>{
      const reply=e.data;
      if(reply?.owner!==input.owner||reply.kind!==input.kind||signal?.aborted){fail('worker-failed');return;}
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
