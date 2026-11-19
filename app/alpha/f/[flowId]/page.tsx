import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import { readPublishedFlow } from '@/lib/flow/task-unit/server/flow-public';
import { PublicFlowPage } from '@/components/flow/task-unit/flow-public/PublicFlowPage';
import { allowsPublicFixture,anonymousRequest,publicRoute,type TakeParams } from '@/components/flow/task-unit/flow-public/route';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'공개 Flow · FlowMe',robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function FlowPage({params,searchParams}:{params:Promise<{flowId:string}>;searchParams:Promise<TakeParams>}){
  if(!allowsPublicFixture(process.env))notFound();
  const {flowId}=await params,query=await searchParams,route=publicRoute(flowId,query);
  if(!route)notFound();
  const request=anonymousRequest(route,await headers());
  if(!request)notFound();
  const flow=await readPublishedFlow(flowId,request,typeof query.version==='string'?query.version:undefined);
  if(!flow)notFound();
  return <PublicFlowPage key={flow.versionId} flow={flow} config={readAlphaAuthConfig(process.env)} take={query.take==='1'} again={query.again==='1'}/>;
}
