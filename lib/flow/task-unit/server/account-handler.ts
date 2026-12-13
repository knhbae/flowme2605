import {consentRefusal} from './consent-handler';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {canonicalJson} from '../../integrated-poc/alpha-persistence/json';
import {localFixtureOrigin} from './tasks-handler';
import {readTuJson} from './validate-batch';
import {AccountError,confirmWindowMs,makeTicket,openTicket,ownerTag,receiptKey,requireAccount,rpcSignature,uuid,validBoundary} from './account-proof';
import type {MemoryErasure} from './account-memory';
import {originalText,readOriginal} from '../legacy-close/original';
type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const failure=(reason:string,status:number)=>Response.json({ok:false,reason},{status,headers});
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>keys.length===Object.keys(x).length&&keys.every(k=>Object.hasOwn(x,k));
const success=(value:object)=>Response.json({ok:true,value},{headers});
const reasons=new Set(['unauthenticated','reauth-required','data-hold','changed','approval-required','expired','invalid']);
const uint=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
function ownRow(rows:unknown,owner:string){
  requireAccount(Array.isArray(rows)&&rows.length<=1,'unavailable');
  if(!rows.length)return null;
  const row=rows[0];requireAccount(object(row)&&row.owner_id===owner,'unavailable');
  return row;
}
function legacyDocuments(rows:unknown,owner:string){
  const row=ownRow(rows,owner);
  if(row===null)return {revision:-1,count:0,documents:[]};
  const account=row.account;
  requireAccount(object(account)&&account.ownerId===owner&&uint(account.revision),'unavailable');
  const raw=JSON.stringify(account),source=readOriginal(raw,owner);
  const text=object(account.space)&&account.space.text;
  const count=object(text)&&Array.isArray(text.documents)?text.documents.length:null;
  // Older layouts still have an owner-verified original even when their lines cannot be projected.
  const documents=source.canPreview?source.documents.map(d=>({title:d.title,text:originalText(d)})):[{title:'원본 JSON',text:raw}];
  return {revision:account.revision,count,documents};
}
export function createAccountHandler(env:Env,fetcher:typeof fetch=fetch,fixture?:MemoryErasure,now=Date.now){
  return async(request:Request)=>{
    if(env.FLOWME_ALPHA_TU!=='enabled')return new Response(null,{status:404,headers});
    try{
      const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
      requireAccount(request.method==='POST'&&!url.search&&request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json','invalid');
      requireAccount(memory||config,'unavailable');requireAccount(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(config!,request),'origin-denied');
      const body=await readTuJson(request,4096);requireAccount(object(body),'invalid');
      const mode=body.kind;
      // A signed erasure receipt can outlive the login. It contains no workspace data.
      if(mode!=='status'){
        const refused=await consentRefusal(env,request,fetcher);
        if(refused)return refused;
      }
      if(mode==='prepare')requireAccount(exact(body,['kind','exportChoice'])&&(body.exportChoice==='downloaded'||body.exportChoice==='skip'),'invalid');
      else if(mode==='text')requireAccount(exact(body,['kind'])||(exact(body,['kind','proof'])&&typeof body.proof==='string'),'invalid');
      else if(mode==='delete')requireAccount(exact(body,['kind','proof','confirmation'])&&body.confirmation==='지우기'&&typeof body.proof==='string','invalid');
      else requireAccount(mode==='status'&&exact(body,['kind','proof'])&&typeof body.proof==='string','invalid');
      const textOnly=mode==='text'&&body.proof===undefined;
      requireAccount(mode==='status'||textOnly||env.FLOWME_ALPHA_TU_ACCOUNT_DELETE==='enabled','approval-required');
      const local=memory?fixture??(await import('./account-memory')).localErasure():null,signing=env.FLOWME_ALPHA_M3_SIGNING_KEY;
      const key=local?.key??(signing&&/^[0-9a-f]{64}$/.test(signing)?Buffer.from(signing,'hex'):null);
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
        requireAccount(key,'unavailable');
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
      if(mode==='text'){
        let claim:ReturnType<typeof openTicket>|undefined;
        if(!textOnly){
          requireAccount(key,'unavailable');claim=openTicket(proof,key,at,'delete');
          requireAccount(claim.owner===owner&&claim.exportChoice==='downloaded','unauthenticated');
        }
        const table='/rest/v1/flowme_alpha_accounts?owner_id=eq.'+owner+'&limit=2&select=';
        let rows:unknown;
        if(local){
          const source=local.repository.source.get(owner);
          rows=source?[{owner_id:owner,account:{...source.account,ownerId:owner,revision:source.revision}}]:[];
        }else rows=await call(table+'owner_id,account');
        const original=legacyDocuments(rows,owner);
        if(claim){
          const b=local?local.prepare(owner):await rpc('prepare',{});
          requireAccount(validBoundary(b)&&b.owner===owner,'unavailable');
          requireAccount(claim.session===b.session,'reauth-required');
          requireAccount(claim.epoch===b.epoch&&claim.cursor===b.cursor&&claim.legacyRevision===b.legacyRevision&&claim.sourceFence===b.sourceFence
            &&original.revision===b.legacyRevision&&original.count===b.counts.legacyDocuments,'changed');
          return success({owner,epoch:b.epoch,cursor:b.cursor,documents:original.documents});
        }
        const info=local?await local.repository.repo(owner).read('info'):await call('/rest/v1/rpc/flowme_tu_migrate_read_v1',{action:'info'});
        requireAccount(info?.ok===true,info?.reason==='unauthenticated'?'unauthenticated':'unavailable');
        requireAccount(uint(info.value?.epoch)&&uint(info.value?.cursor),'unavailable');
        let latest:unknown;
        if(local)latest=local.repository.source.get(owner)?.revision??-1;
        else{
          const row=ownRow(await call(table+'owner_id,revision:account->revision'),owner);
          latest=row===null?-1:row.revision;
        }
        requireAccount(original.revision===latest,'changed');
        return success({owner,epoch:info.value.epoch,cursor:info.value.cursor,documents:original.documents});
      }
      requireAccount(key,'unavailable');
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
