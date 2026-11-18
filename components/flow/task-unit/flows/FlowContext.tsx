import {createContext,useContext} from 'react';
import type {FlowImport,FlowState,FlowRequest,FlowReply,FlowWrite} from '../../../../lib/flow/task-unit/flow/api';
import type {TuTask,TuWhen} from '../../../../lib/flow/task-unit/model/types';
type Strip<T>=T extends unknown?Omit<T,'requestId'|'epoch'>:never;
export type FlowCommand=Strip<FlowWrite>;
export type FlowTransport=(body:FlowRequest,signal:AbortSignal)=>Promise<FlowReply>;
export type ShareBase='/f'|'/alpha/tu/f';
export function publicFlowPath(base:ShareBase,flowId:string,versionId?:string){return base+'/'+encodeURIComponent(flowId)+(versionId?'?version='+encodeURIComponent(versionId):'');}
export type FlowAccess={base:ShareBase;state:FlowState|null;imports:readonly FlowImport[];openLibrary:()=>void;startDraft:(folderId:string)=>void;
  openRun:(folderId:string,action?:'anchor')=>void;limit:(task:TuTask)=>string|null;move:(task:TuTask,when:TuWhen)=>boolean};
export const FlowContext=createContext<FlowAccess|null>(null);
export const useFlows=()=>useContext(FlowContext);
export type SendCommand=(body:FlowCommand)=>Promise<FlowState|null>;

