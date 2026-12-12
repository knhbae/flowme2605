import { firstCut } from '@/lib/flow/task-unit/server/first-cut';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { readAlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import { readFlowImporters,readPublishedFlow } from '@/lib/flow/task-unit/server/flow-public';
import { PublicFlowPage } from '@/components/flow/task-unit/flow-public/PublicFlowPage';
import { allowsPublicFixture,anonymousRequest,publicRoute,type TakeParams } from '@/components/flow/task-unit/flow-public/route';
import { AskOffPage,askPageState } from '@/components/flow/task-unit/flow-public/AskOff';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'공개 Flow · FlowMe',robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function FlowPage({params,searchParams}:{params:Promise<{flowId:string}>;searchParams:Promise<TakeParams>}){
  if(!allowsPublicFixture(process.env))notFound();
  const {flowId}=await params,query=await searchParams,route=publicRoute(flowId,query);
  if(!route)notFound();
  const request=anonymousRequest(route,await headers());
  if(!request)notFound();
  const flow=await readPublishedFlow(flowId,request,typeof query.version==='string'?query.version:undefined);
  // 부탁 링크: off, missing or past its last day shows "끈 부탁이에요" and nothing of it.
  const ask=askPageState(query,flow);
  if(ask==='off')return <AskOffPage/>;
  if(!flow)notFound();
  // 해 본 사람 (v4.2 page only, which shows it): the same local check as the read, null below 3.
  const tried=flow.planText?await readFlowImporters(flowId,anonymousRequest(route,await headers())!):null;
  const cut = await firstCut(process.env, fetch, '', flow.flowId);
  return <PublicFlowPage visitor={cut.visitor} key={flow.versionId} flow={flow} config={readAlphaAuthConfig(process.env)} take={query.take==='1'} again={query.again==='1'} tried={tried} ask={ask==='live'}/>;
}
