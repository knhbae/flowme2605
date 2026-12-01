import {createContext,useContext} from 'react';
import type {FlowImport,FlowState,FlowRequest,FlowReply,FlowWrite,OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import type {FlowDraft} from '../../../../lib/flow/task-unit/flow/types';
import type {TuTask,TuWhen} from '../../../../lib/flow/task-unit/model/types';
import type {PlanPut,PlanPutResult} from '../../../../lib/flow/task-unit/flow/plan-ops';
type Strip<T>=T extends unknown?Omit<T,'requestId'|'epoch'>:never;
export type FlowCommand=Strip<FlowWrite>;
export type FlowTransport=(body:FlowRequest,signal:AbortSignal)=>Promise<FlowReply>;
export type ShareBase='/f'|'/alpha/f';
export function publicFlowPath(base:ShareBase,flowId:string){return base+'/'+encodeURIComponent(flowId);}
export type FlowAccess={base:ShareBase;state:FlowState|null;imports:readonly FlowImport[];setFoldersVisible:(visible:boolean)=>void;openLibrary:()=>void;startDraft:(folderId:string)=>void;
  openRun:(folderId:string,action?:'anchor'|'copy')=>void;limit:(task:TuTask)=>string|null;move:(task:TuTask,when:TuWhen)=>boolean;
  /** "내 달력에 넣기" for an unpublished plan (개발-C): one new folder with the plan placed like an import, saved as ordinary
   * edits (lib/flow/task-unit/flow/plan-ops.ts). Rejects with PlanPutError: invalid | folder-name | empty | limit. */
  putPlan:(request:PlanPut)=>Promise<PlanPutResult>;
  /** 폴더 탭 여정판 1단계: save or create a folder's private Flow draft directly (uses tu_flow_versions_v1 draft). */
  saveDraft?:(folderId:string,draft:FlowDraft,owned?:Pick<OwnedFlow,'id'|'seq'|'draft'>,onError?:(reason:string)=>void)=>Promise<FlowState|null>;
  /** Flow 흐름 v1 (12/1): false while public Flow pages are closed for this account (only private drafts). */
  publishing?:boolean;
  /** 공개 전 확인's [확인하고 공개하기]: the existing flow.publish of the Flow's draft. message: what to tell the person. */
  publish?:(flowId:string)=>Promise<FlowResult>;
  /** 밀린 일 '전체 미루기': the existing import.anchor of the imported folder's Flow (its steps follow the new anchor). */
  shiftAnchor?:(folderId:string,anchor:string,today:string)=>Promise<FlowResult>};
export type FlowResult={ok:true;clamped:number}|{ok:false;message:string};
export const FlowContext=createContext<FlowAccess|null>(null);
export const useFlows=()=>useContext(FlowContext);
export type SendCommand=(body:FlowCommand)=>Promise<FlowState|null>;

