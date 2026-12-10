export const publicFlowId = /^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const publicVersionId = /^fver-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type TakeParams=Record<string,string|string[]|undefined>;
export function allowsPublicFixture(env:Record<string,string|undefined>):boolean{
  return env.FLOWME_ALPHA_TU==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC==='enabled'&&env.FLOWME_ALPHA_TU_BACKEND==='memory'
    &&env.FLOWME_ALPHA_STAGE==='development'&&!env.FLOWME_ALPHA_HOSTING&&env.VERCEL_ENV!=='production';
}
export function approvedPublicRoute(env:Record<string,string|undefined>):boolean{
  return env.FLOWME_ALPHA_TU==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL==='approved'
    &&env.FLOWME_ALPHA_TU_BACKEND!=='memory';
}
/**
 * 공개 Flow v4.2 on FlowMe's own examples (11/24 총괄): /alpha/f/example/<catalog id>, only where the fixture route opens
 * (memory backend, development, not hosted). ?anchor=YYYY-MM-DD opens with that date put in; ?tried=N lays out a 해 본
 * 사람 count (there is no real count for an example). Anything else about the address is ignored.
 */
export function publicExampleRoute(env:Record<string,string|undefined>,id:string,params:TakeParams,known:(id:string)=>boolean){
  if(!allowsPublicFixture(env)||!/^[A-Za-z0-9-]{1,40}$/.test(id)||!known(id))return null;
  const anchor=typeof params.anchor==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(params.anchor)&&!Number.isNaN(Date.parse(params.anchor+'T00:00:00Z'))?params.anchor:null;
  const tried=typeof params.tried==='string'&&/^\d{1,6}$/.test(params.tried)?Number(params.tried):0;
  return {id,anchor,tried};
}
export function publicRoute(flowId:string,params:TakeParams) {
  if(!publicFlowId.test(flowId))return null;
  if(params.version!==undefined&&(typeof params.version!=='string'||!publicVersionId.test(params.version)))return null;
  const query=new URLSearchParams();
  if(params.version)query.set('version',params.version);
  if(params.take==='1')query.set('take','1');
  if(params.again==='1')query.set('again','1');
  // 부탁 링크 (ASK-LINK v1.1): the ask mark.
  if(params.ask==='1')query.set('ask','1');
  return '/alpha/f/'+flowId+(query.size?'?'+query:'');
}
export function anonymousRequest(path:string,incoming:Pick<Headers,'get'>):Request|null{
  const host=incoming.get('host');
  if(!host||!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host))return null;
  const passed=new Headers({host});
  for(const name of ['origin','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto']){
    const value=incoming.get(name);if(value!==null)passed.set(name,value);
  }
  return new Request('http://'+host+path,{headers:passed});
}
