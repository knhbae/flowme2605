import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {canonicalJson} from '../../integrated-poc/alpha-persistence/json';
import {localFixtureOrigin} from './tasks-handler';
import {readTuJson} from './validate-batch';
import {AccountError,confirmWindowMs,makeTicket,openTicket,ownerTag,receiptKey,requireAccount,rpcSignature,uuid,validBoundary} from './account-proof';
import type {MemoryErasure} from './account-memory';
type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const failure=(reason:string,status:number)=>Response.json({ok:false,reason},{status,headers});
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>keys.length===Object.keys(x).length&&keys.every(k=>Object.hasOwn(x,k));
const success=(value:object)=>Response.json({ok:true,value},{headers});
const reasons=new Set(['unauthenticated','reauth-required','data-hold','changed','approval-required','expired','invalid']);
export function createAccountHandler(env:Env,fetcher:typeof fetch=fetch,fixture?:MemoryErasure,now=Date.now){
  return async(request:Request)=>{
    if(env.FLOWME_ALPHA_TU!=='enabled')return new Response(null,{status:404,headers});
    try{
      const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
      requireAccount(request.method==='POST'&&!url.search&&request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json','invalid');
      requireAccount(memory||config,'unavailable');requireAccount(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(config!,request),'origin-denied');
      const body=await readTuJson(request,4096);requireAccount(object(body),'invalid');
      const mode=body.kind;
      if(mode==='prepare')requireAccount(exact(body,['kind','exportChoice'])&&(body.exportChoice==='downloaded'||body.exportChoice==='skip'),'invalid');
      else if(mode==='delete')requireAccount(exact(body,['kind','proof','confirmation'])&&body.confirmation==='지우기'&&typeof body.proof==='string','invalid');
      else requireAccount(mode==='status'&&exact(body,['kind','proof'])&&typeof body.proof==='string','invalid');
      requireAccount(mode==='status'||env.FLOWME_ALPHA_TU_ACCOUNT_DELETE==='enabled','approval-required');
      const local=memory?fixture??(await import('./account-memory')).localErasure():null,signing=env.FLOWME_ALPHA_M3_SIGNING_KEY;
      const key=local?.key??(signing&&/^[0-9a-f]{64}$/.test(signing)?Buffer.from(signing,'hex'):null);
      requireAccount(key,'unavailable');
      const auth=request.headers.get('authorization')??'';
      const call=async(path:string,args?:object,anonymous=false)=>{
        requireAccount(config,'unavailable');
        const result=await fetcher(config.url+path,{method:args?'POST':'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
          headers:{apikey:config.publishableKey,'Content-Type':'application/json',...(!anonymous?{Authorization:auth}:{})},...(args?{body:JSON.stringify(args)}:{})});
        requireAccount(result.ok,result.status===401||result.status===403?'unauthenticated':'unavailable');return result.json();
      };
      const rpc=async(mode:string,args:object,anonymous=false)=>{
        const reply=await call('/rest/v1/rpc/flowme_tu_account_'+mode+'_v1',args,anonymous);
        requireAccount(reply?.ok===true,reasons.has(reply?.reason)?reply.reason:'unavailable');return reply.value;
      };
      const proof=String(body.proof??''),at=now();
      if(mode==='status'){
        const claim=openTicket(proof,key,at,'status'),receipt=receiptKey(proof),raw=canonicalJson({receipt,at});
        const confirmed=local?local.confirmed(receipt):await rpc('status',{input_text:raw,signature:rpcSignature(key,'-',mode,raw)},true);
        requireAccount(typeof confirmed==='boolean','unavailable');
        return success(confirmed?{state:'deleted',ownerTag:ownerTag(claim.owner,proof)}:{state:'unconfirmed'});
      }
      requireAccount(/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(auth),'unauthenticated');
      let owner:string;
      if(local){const m=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/.exec(auth);requireAccount(m,'unauthenticated');owner=m[1];}
      else{
        requireAccount(!auth.startsWith('Bearer tu-local-fixture.'),'unauthenticated');const user=await call('/auth/v1/user');
        requireAccount(uuid(user?.id)&&user.is_anonymous===false,'unauthenticated');owner=user.id;
      }
      if(mode==='prepare'){
        const b=local?local.prepare(owner):await rpc('prepare',{});
        requireAccount(validBoundary(b)&&b.owner===owner,'unavailable');
        return success({proof:makeTicket(b,body.exportChoice as 'downloaded'|'skip',key,at),expiresAt:new Date(at+confirmWindowMs).toISOString(),epoch:b.epoch,cursor:b.cursor,counts:b.counts});
      }
      const claim=openTicket(proof,key,at,'delete'),receipt=receiptKey(proof);
      requireAccount(claim.owner===owner,'unauthenticated');
      if(local){if(!local.confirmed(receipt))local.erase(owner,claim,receipt);}
      else{
        const raw=canonicalJson({receipt,session:claim.session,epoch:claim.epoch,cursor:claim.cursor,legacyRevision:claim.legacyRevision,sourceFence:claim.sourceFence,
          issued:claim.issued,confirmation:body.confirmation,exportChoice:claim.exportChoice});
        const result=await rpc('delete',{input_text:raw,signature:rpcSignature(key,owner,'delete',raw)});
        requireAccount(result?.state==='deleted'&&result.receipt===receipt,'unavailable');
      }
      return success({state:'deleted',ownerTag:ownerTag(owner,proof)});
    }catch(e){
      const reason=e instanceof AccountError?e.message:'unavailable';
      return failure(reason,reason==='unauthenticated'?401:reason==='unavailable'?503:reason==='approval-required'?403:
        ['reauth-required','expired','changed','data-hold'].includes(reason)?409:400);
    }
  };
}
