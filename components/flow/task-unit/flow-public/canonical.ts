import type {FlowPublic,FlowPublicV14} from '../../../../lib/flow/task-unit/flow/types';
import {validPublicV14} from '../../../../lib/flow/task-unit/server/flow-wire';
import {allowsPublicFixture,anonymousRequest,approvedPublicRoute,publicRoute,type TakeParams} from './route';

type PublicReader=(flowId:string,request:Request,versionId?:string)=>Promise<FlowPublic|FlowPublicV14|null>;
type Outcome={kind:'redirect';path:string}|{kind:'page';flow:FlowPublic|FlowPublicV14}|null;
/** /f keeps the local fixture separate from the approved public reader. The production
 * reader constructs its own fixed RPC target and needs no incoming viewer headers. */
export async function canonicalPublic(flowId:string,query:TakeParams,env:Record<string,string|undefined>,
  incoming:()=>Promise<Pick<Headers,'get'>>,read:PublicReader):Promise<Outcome>{
  const path=publicRoute(flowId,query);
  if(!path)return null;
  const version=typeof query.version==='string'?query.version:undefined;
  if(allowsPublicFixture(env)){
    const request=anonymousRequest(path,await incoming());
    return request&&await read(flowId,request,version)?{kind:'redirect',path}:null;
  }
  if(!approvedPublicRoute(env))return null;
  const request=new Request('https://public.invalid/f/'+flowId);
  const flow=await read(flowId,request,version);
  return validPublicV14(flow)&&flow.flowId===flowId&&(!version||flow.versionId===version)?{kind:'page',flow}:null;
}
