import {consentRefusal} from './consent-handler';
import {createHash,createHmac} from 'node:crypto';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {canonicalJson} from '../../integrated-poc/alpha-persistence/json';
import type {FlowWrite} from '../flow/api';
import {FlowError,demand,exportState,nextRows,type Snapshot} from './flow-state';
import {planFlow} from './flow-plan';
import {lenientPublicV14,validFlowRequest} from './flow-wire';
import type {FlowPublic} from '../flow/types';
import {localFixtureOrigin} from './tasks-handler';
import {readTuJson} from './validate-batch';
import type {TuMemoryBackend} from './memory-backend';
import {previewFromSettings} from '../compute/today-v4';
import type {TuJsonObject} from '../model/types';
import {ASK_DONE_WRITE} from '../flow/ask';
import {firstCut} from './first-cut';
import {LINK_SAME_ADDRESS} from '../flow/link-update';
import {readMineCounts,withAskDone} from './ask-done-handler';
import {datesWriteOpen,flowCarriesV14,readTuReadGate,seriesReadOpen,seriesWriteOpen,tuReadLevel} from './read-gate';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const failure=(reason:string,status=400)=>Response.json({ok:false,reason},{status,headers});
const hash=(r:FlowWrite)=>createHash('sha256').update(canonicalJson(r)).digest('hex');
const notFound=()=>new Response(null,{status:404,headers});
/** 읽기 수준 게이트 (TECH-DESIGN §3): the same 503 the tasks handler answers; the app keeps the request and tries again. */
const gated=(refusal:'read-level'|'dates-off')=>Response.json({ok:false,reason:'unavailable'},{status:503,headers:{...headers,'X-FlowMe-TU-Gate':refusal}});
/** 묶음 v1.4: a plan that writes 이정표 · 묶음 · fixed/due steps or v1.4 rows waits for FLOWME_TU_DATES_WRITE and read level 3. */
function demandDatesOpen(request:FlowWrite,p:{rows:{versions?:unknown[];tasks?:unknown[];repeats?:unknown[]}},open:boolean){
  if(!open&&flowCarriesV14({draft:'draft' in request?request.draft:undefined,rows:p.rows}))throw new FlowError('dates-off');
}
/**
 * Without FLOWME_ALPHA_TU_PUBLIC (anonymous public Flow pages are not approved), the Flow API answers only private
 * drafts, and only for an account whose own settings name the preview (tu_accounts_v1.settings.ui_preview ===
 * "today-v4", read on the server, never from the request). Publish, withdraw and every import stay 404 as before.
 */
export const DRAFT_ONLY_KINDS:ReadonlySet<string>=new Set(['list','draft.create','draft.save','draft.discard']);
export function draftOnlyAllowed(kind:string,settings:unknown):boolean{
  return DRAFT_ONLY_KINDS.has(kind)&&!!settings&&typeof settings==='object'&&!Array.isArray(settings)&&previewFromSettings(settings as TuJsonObject);
}
/**
 * Flow 링크로 보내기 1단계 (12/5): link.create only where the recipient can open the link without signing in: the approved
 * public route (FLOWME_ALPHA_TU_PUBLIC enabled + FLOWME_ALPHA_TU_PUBLIC_APPROVAL approved) or the local memory fixture.
 * Otherwise 404, as before. The app shows the link button by the same rule (app/alpha/tu/page.tsx flowLinks).
 */
export function linksOpen(env:Env):boolean{
  return env.FLOWME_ALPHA_TU==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC==='enabled'
    &&(env.FLOWME_ALPHA_TU_BACKEND==='memory'||env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL==='approved');
}
/**
 * 공개 Flow 올리기 (stage 1 hides it, FLOW-WRITE-SEND-PLAN-v2 §5-4, POLICIES §8): flow.publish only with
 * FLOWME_ALPHA_TU_PUBLIC_LISTING enabled, default off. Everything else FLOWME_ALPHA_TU_PUBLIC opens stays open without it:
 * links (link.create, linksOpen), 내리기 (flow.withdraw, so nothing published before gets stuck), drafts, and every import
 * (the receiver's 가져오기 from a public page or a link, and the Flow tab's handling of what was taken).
 */
export function listingOpen(env:Env):boolean{
  return env.FLOWME_ALPHA_TU==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC==='enabled'&&env.FLOWME_ALPHA_TU_PUBLIC_LISTING==='enabled';
}
function memorySettings(repo:TuMemoryBackend,owner:string):unknown{
  const reply=repo.handle(owner,{kind:'open'});
  return reply.ok&&reply.value&&'settings' in reply.value?reply.value.settings:null;
}
export function memoryFlow(repo:TuMemoryBackend,owner:string,request:unknown,now=Date.now(),datesOpen=true,seriesOpen=false,cut=LINK_SAME_ADDRESS){
  demand(!repo.accountErased(owner),'unauthenticated');
  demand(validFlowRequest(request,datesOpen),'invalid');
  const s=repo.flowSnapshot(owner);demand(s.state==='moved','not-enabled');
  if(request.kind==='list')return exportState(s);
  demand(request.epoch===s.epoch,'epoch-mismatch');
  const digest=hash(request),prior=repo.flowReceipt(owner,request.requestId);
  if(prior){demand(prior.hash===digest,'idempotency-conflict');return exportState(s,prior.outcome);}
  const published=request.kind==='import.create'?repo.publishedFlow(request.flowId,request.versionId):null;
  const p=planFlow(s,request,published,now,seriesOpen,cut);
  demandDatesOpen(request,p,datesOpen);
  demand(seriesOpen||!p.rows.anchorSeries?.length,'series-off');
  repo.commitFlow(owner,p,request.requestId,digest,request.kind);
  return exportState(nextRows(s,p),p.outcome);
}
export function createFlowHandler(env:Env,fetcher:typeof fetch=fetch,local?:TuMemoryBackend,askDoneOn=ASK_DONE_WRITE,linkUpdateOpen=LINK_SAME_ADDRESS){
  return async(request:Request)=>{
    if(env.FLOWME_ALPHA_TU!=='enabled')return notFound();
    // Draft-only mode: anything that is not a private draft request of a preview account answers as before (404).
    const open=env.FLOWME_ALPHA_TU_PUBLIC==='enabled';
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory',config=memory?null:readAlphaAuthConfig(env);
    if(!memory&&!config)return open?failure('unavailable',503):notFound();
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return open?failure('invalid'):notFound();
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(config!,request)))return open?failure('origin-denied'):notFound();
    const auth=request.headers.get('authorization')??'',fixture=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/.exec(auth);
    if(!/^Bearer [a-zA-Z0-9_.-]{20,8192}$/.test(auth)||(memory?!fixture:auth.startsWith('Bearer tu-local-fixture.')))return open?failure('unauthenticated',401):notFound();
    try{
      const body=await readTuJson(request);
      // 묶음 v1.4 gate, one rule (Codex int-v14 r1 FIX 5): with FLOWME_TU_DATES_WRITE off this route answers as ad7c2f0a
      // (no read floor; a request is checked as then, the D4' keys and the v1.4 repeat rule keys refused as unknown).
      // With it on, Flow drafts and imports carry the same rows as task writes, so the tasks route's floor applies too, and
      // the request may carry the v1.4 keys only with the dates gate open (read level 3).
      const gate=readTuReadGate(env),level=tuReadLevel(request.headers),datesOpen=datesWriteOpen(gate,level),seriesOpen=datesOpen&&seriesWriteOpen(gate,level);
      if(!open&&(!validFlowRequest(body,datesOpen)||!DRAFT_ONLY_KINDS.has(body.kind)))return notFound();
      demand(validFlowRequest(body,datesOpen),'invalid');
      if(body.kind!=='list'){
        const refused=await consentRefusal(env,request,fetcher);
        if(refused)return refused;
      }
      if(body.kind==='link.create'&&!linksOpen(env)||body.kind==='flow.publish'&&!listingOpen(env))return notFound();
      // 첫 판 2: the same-address edit has its own switch on top of the link route.
      let cut=linkUpdateOpen;
      if(body.kind==='link.update'||body.kind==='flow.publish'||body.kind==='link.create'&&!body.ask){
        if(!linksOpen(env))return notFound();
        cut=linkUpdateOpen||(await firstCut(env,fetcher,auth,null,local)).creator;
        // Preserve next32 fixed links. Maker-only IDs include the plan reader's p1…pN and first-cut folder IDs, even without the marker.
        if(!cut&&(body.kind!=='link.create'||body.firstCut||body.draft.steps.some(s=>/^(?:step-[1-9]\d{6,}|p[1-9]\d*)$/.test(s.id))
          ||body.draft.source.kind==='mine'&&body.draft.source.url))return notFound();
      }
      if(body.kind==='import.create'&&body.firstCut){
        cut=linksOpen(env)&&(await firstCut(env,fetcher,auth,body.flowId,local)).visitor;
        if(!cut)return notFound();
      }
      if(gate.dates&&level<gate.minRead)return gated('read-level');
      if(memory&&fixture){
        const repo=local??(await import('./memory-backend')).localTuBackend;
        if(!open&&!draftOnlyAllowed(body.kind,memorySettings(repo,fixture[1])))return notFound();
        const value=memoryFlow(repo,fixture[1],body,Date.now(),datesOpen,seriesOpen,cut);
        // 부탁 링크 [했어요]: the sent list reads how many pressed (as flowme_tu_ask_done_mine_v1), only with the switch on.
        return Response.json({ok:true,value:askDoneOn&&body.kind==='list'?withAskDone(value,repo.askDoneCounts(fixture[1])):value},{headers});
      }
      if(!config)return failure('unavailable',503);
      const call=async(path:string,data?:object)=>{
        const response=await fetcher(config.url+path,{method:data?'POST':'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
          headers:{apikey:config.publishableKey,Authorization:auth,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
        demand(response.ok,response.status===401||response.status===403?'unauthenticated':'unavailable');return response.json();
      };
      const user=await call('/auth/v1/user');
      demand(typeof user?.id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(user.id)&&user.is_anonymous===false,'unauthenticated');
      if(!open){
        // The account's own settings, through the same read the today screen opens with (no request field is trusted).
        const account=await call('/rest/v1/rpc/flowme_tu_open_v1',{});
        if(!(account?.ok===true&&draftOnlyAllowed(body.kind,account.value?.settings)))return notFound();
      }
      // 날짜 미정 일정 보관: with the series read open the snapshot carries the account's series (flowme_tu_flow_read_v2; its
      // recordHolders served the import undo, gone since r5 rule 4; r2 P0-1: flow-import reads them when a 기준 날 change leaves
      // a step no day; r3: or makes a task with no date a repeat again). A plan read without them (v1) may trash a repeat or
      // such a task holding a record; flowme_tu_flow_publish_v1/v2 write the repeat stopped and keep the task instead
      // (20261208150000, the server's one rule).
      const read='/rest/v1/rpc/flowme_tu_flow_read_'+(seriesReadOpen(gate,level)?'v2':'v1');
      const data=await call(read,{request_key:body.kind==='list'?null:body.requestId,
        source_flow:body.kind==='import.create'?body.flowId:null,source_version:body.kind==='import.create'?body.versionId:null});
      demand(data?.ok===true&&data.subject===user.id,data?.reason==='unauthenticated'?'unauthenticated':'unavailable');
      const s:Snapshot=data.snapshot;demand(s.state==='moved','not-enabled');
      if(body.kind==='list')return Response.json({ok:true,value:askDoneOn?withAskDone(exportState(s),await readMineCounts(call)):exportState(s)},{headers});
      demand(s.epoch===body.epoch,'epoch-mismatch');
      const digest=hash(body);
      if(data.receipt){demand(data.receipt.hash===digest,'idempotency-conflict');return Response.json({ok:true,value:exportState(s,data.receipt.outcome)},{headers});}
      // F3: the source version reads as on the memory path (flow-state publicVersion): with its 이정표 and 묶음.
      const p=planFlow(s,body,lenientPublicV14(data.published) as FlowPublic|null,Date.now(),seriesOpen,cut);
      demandDatesOpen(body,p,datesOpen);
      const key=env.FLOWME_ALPHA_M3_SIGNING_KEY;
      demand(key&&/^[a-f0-9]{64}$/.test(key),'signing-config');
      const raw=canonicalJson({plan:p,kind:body.kind,requestId:body.requestId,hash:digest});
      const proof=createHmac('sha256',Buffer.from(key,'hex')).update(user.id+'\nflowme-tu-flow/1\n'+raw).digest('hex');
      // 날짜 미정 일정 보관 (묶음 A): v2 also writes the plan's series rows; only with the series writes open (Codex r1 FIX 5).
      demand(seriesOpen||!p.rows.anchorSeries?.length,'series-off');
      const result=await call('/rest/v1/rpc/flowme_tu_flow_publish_'+(seriesOpen?'v2':'v1'),{command_text:raw,proof});
      if(!result?.ok){const known=['unauthenticated','epoch-mismatch','stale','not-found','idempotency-conflict','not-enabled','withdrawn','link-fixed','series-off','steps-changed'];throw new FlowError(known.includes(result?.reason)?result.reason:'unavailable');}
      demand(result.subject===user.id,'unavailable');
      // A racing duplicate may have committed different server-generated IDs. Read its canonical state and outcome.
      if(result.replay){
        const after=await call(read,{request_key:body.requestId,source_flow:null,source_version:null});
        demand(after.ok&&after.subject===user.id&&after.receipt?.hash===digest,'unavailable');
        return Response.json({ok:true,value:exportState(after.snapshot,after.receipt.outcome)},{headers});
      }
      return Response.json({ok:true,value:exportState(nextRows(s,p),p.outcome)},{headers});
    }catch(e){
      if(e instanceof FlowError&&e.message==='dates-off')return gated('dates-off');
      const reason=e instanceof FlowError?e.message:e instanceof RangeError?'invalid':'unavailable';
      return failure(reason,reason==='unauthenticated'?401:reason==='unavailable'||reason==='signing-config'?503:['stale','idempotency-conflict','epoch-mismatch'].includes(reason)?409:400);
    }
  };
}
