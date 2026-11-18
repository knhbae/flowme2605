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
export function publicRoute(flowId:string,params:TakeParams) {
  if(!publicFlowId.test(flowId))return null;
  if(params.version!==undefined&&(typeof params.version!=='string'||!publicVersionId.test(params.version)))return null;
  const query=new URLSearchParams();
  if(params.version)query.set('version',params.version);
  if(params.take==='1')query.set('take','1');
  if(params.again==='1')query.set('again','1');
  return '/alpha/tu/f/'+flowId+(query.size?'?'+query:'');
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
