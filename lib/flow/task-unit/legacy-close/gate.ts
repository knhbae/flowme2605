import { readAlphaAuthConfig } from '../../integrated-poc/alpha-auth/config';
import { localFixtureOrigin } from '../server/tasks-handler';

type Env=Record<string,string|undefined>;
type Incoming=Pick<Headers,'get'>;
export const FIXTURE_GATE='approved-expired-reference';
export const fixturePin={owner:'00000000-0000-4000-8000-000000000071',migration:'synthetic-reference',
  movedAt:'2000-01-01T00:00:00.000Z',returnUntil:'2000-01-15T00:00:00.000Z',approvedAt:'2000-01-16T00:00:00.000Z'} as const;
export const closeRequested=(env:Env)=>env.FLOWME_ALPHA_TU==='enabled'&&env.FLOWME_ALPHA_TU_LEGACY_CLOSE==='approved';

function loopback(env:Env,source:Incoming){
  const host=source.get('host');
  if(!host||!/^(localhost|127\.0\.0\.1)(?::\d+)?$/.test(host))return false;
  const url=new URL('http://'+host+'/alpha'),headers=new Headers({host});
  for(const name of ['origin','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto']){
    const value=source.get(name);if(value!==null)headers.set(name,value);
  }
  return localFixtureOrigin(env,url,new Request(url,{headers}));
}
export async function legacyCloseActive(env:Env,incoming:Incoming,fetcher:typeof fetch=fetch,now=Date.now()):Promise<boolean>{
  if(!closeRequested(env))return false;
  if(env.FLOWME_ALPHA_TU_BACKEND==='memory'){
    return env.FLOWME_TU_FIXTURE_LEGACY_CLOSE===FIXTURE_GATE&&loopback(env,incoming)&&now>=Date.parse(fixturePin.approvedAt);
  }
  const config=readAlphaAuthConfig(env);if(!config)return false;
  try{
    // This fixed RPC exposes one global Boolean. Never send a session, owner id or migration pin on a page read.
    const res=await fetcher(config.url+'/rest/v1/rpc/flowme_tu_legacy_closed_v1',{method:'POST',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(5000),headers:{apikey:config.publishableKey,'Content-Type':'application/json'},body:'{}'});
    return res.ok&&(await res.json())===true;
  }catch{return false;}
}
