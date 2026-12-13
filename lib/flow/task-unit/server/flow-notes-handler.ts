import {consentRefusal} from './consent-handler';
import {firstCut} from './first-cut';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {FLOW_FOLLOW_COUNT,FLOW_MAKER_HIDE,FLOW_NOTES_WRITE,notesPublicOn} from '../flow/loopa';
import {FOLLOW_MY_DATE} from '../flow/follow-sheet';
import {hasReviewContact} from '../flow/review-contact';
import {type FlowNotesRequest,ANON_NOTE_KINDS,MAKER_NOTE_KINDS,WRITE_NOTE_KINDS,notesRpc,readNotesReply,validNotesRequest} from './flow-notes-wire';
import type {FlowNotesMemory} from './flow-notes-memory';
import type {TuMemoryBackend} from './memory-backend';
import {localFixtureOrigin} from './tasks-handler';

type Env=Record<string,string|undefined>;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const notFound=()=>new Response(null,{status:404,headers});
const MAX_BODY=1024;
export const flowNotesEnabled=(env:Env,write=FLOW_NOTES_WRITE)=>
  write && env.FLOWME_ALPHA_TU==='enabled' && env.FLOWME_ALPHA_TU_PUBLIC==='enabled';

/**
 * POST /api/alpha/flow-notes (따라 하기 고리 A). 404 while its switch is off: the (c) kinds need FLOW_NOTES_WRITE, the (d)·(e)
 * kinds FLOW_NOTES_PUBLIC as well. Without sign-in only 'public' and 'report' answer, with the publishable key alone (as the
 * ask [했어요]); the others carry the signed-in person's own token and the database reads auth.uid(). Nothing about the
 * caller is kept here.
 * The local memory fixture (FLOWME_ALPHA_TU_BACKEND=memory) answers from FlowNotesMemory; FLOWME_TU_LOCAL_OPERATOR names
 * the fixture account that acts as the operator there (no such setting reaches the database path).
 */
export function createFlowNotesHandler(env:Env,fetcher:typeof fetch=fetch,local?:{repo:TuMemoryBackend;notes:FlowNotesMemory},
  override?:{write:boolean;public:boolean;follow?:boolean;calendar?:boolean;maker?:boolean}){
  return async(request:Request)=>{
    const runtime=!override&&!FLOW_NOTES_WRITE;
    if(!flowNotesEnabled(env,override?.write??true))return notFound();
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory';
    const auth=memory?null:readAlphaAuthConfig(env);
    if(!memory&&(!auth||env.FLOWME_ALPHA_TU_PUBLIC_APPROVAL!=='approved'))return notFound();
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(auth!,request)))return notFound();
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
      return Response.json({ok:false,reason:'invalid'},{status:400,headers});
    let body:unknown=null;
    try{const text=await request.text();if(text.length<=MAX_BODY)body=JSON.parse(text);}catch{body=null;}
    if(!validNotesRequest(body))return runtime?notFound():Response.json({ok:false,reason:'invalid'},{status:400,headers});
    const bearer=request.headers.get('authorization')??'';
    if(!ANON_NOTE_KINDS.has(body.kind)){
      const refused=await consentRefusal(env,request,fetcher);
      if(refused)return refused;
    }
    // Production RPCs recheck the exact target (including task, occurrence and note ids) inside the transaction.
    const byFlow=ANON_NOTE_KINDS.has(body.kind)||body.kind==='follow';
    const cut=runtime?await firstCut(env,fetcher,bearer,byFlow&&'flowId' in body?body.flowId:null,local?.repo):null;
    if(cut){
      const allowed=byFlow?cut.visitor:MAKER_NOTE_KINDS.has(body.kind)||body.kind==='stats'?cut.creator
        :WRITE_NOTE_KINDS.has(body.kind)?cut.received.length>0:cut.operator;
      if(!allowed)return notFound();
    }
    const open=override??{write:true,public:runtime||notesPublicOn(),follow:runtime||FLOW_FOLLOW_COUNT,
      calendar:runtime||FOLLOW_MY_DATE,maker:runtime||FLOW_MAKER_HIDE};
    // (d)·(e) and the public reads open only together with the public switch.
    // 첫 판 1c: a calendar file taken is counted while the follow sheet is on, without the public switch (no line is shown).
    if(body.kind==='calendar'){if(!(open.calendar??FOLLOW_MY_DATE))return notFound();}
    else if(!WRITE_NOTE_KINDS.has(body.kind)&&!open.public)return notFound();
    // ★9 counting has its own switch (Fable P1-1): no follower row is written while it is off.
    if(body.kind==='follow'&&!(open.follow??FLOW_FOLLOW_COUNT))return notFound();
    // 첫 판 6: the maker's hide has its own switch (its database functions come with the delta reviews-first-cut).
    if(MAKER_NOTE_KINDS.has(body.kind)&&!(open.maker??FLOW_MAKER_HIDE))return notFound();
    // A line is public only while the public switch is on, whatever the request says (Fable P2-1).
    const req:FlowNotesRequest=body.kind==='put'&&body.public&&!open.public?{...body,public:false}:body;
    const anon=ANON_NOTE_KINDS.has(req.kind);
    const fixture=memory?/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/.exec(bearer):null;
    const signed=memory?!!fixture:/^Bearer [a-zA-Z0-9_.-]{20,8192}$/.test(bearer)&&!bearer.startsWith('Bearer tu-local-fixture.');
    if(!anon&&!signed)return Response.json({ok:false,reason:'unauthenticated'},{status:401,headers});
    // Reject the public write before either backend can replace an existing review.
    if(req.kind==='put'&&req.public&&hasReviewContact(req.body))
      return Response.json({ok:false,reason:'contact'},{status:400,headers});
    if(memory){
      const repo=local?.repo??(await import('./memory-backend')).localTuBackend;
      const notes=local?.notes??(await import('./flow-notes-memory')).localFlowNotes;
      const owner=anon?null:fixture![1];
      if(owner&&env.FLOWME_TU_LOCAL_OPERATOR===owner)notes.operators.add(owner);
      if(cut){
        const target=notes.targetFlow(repo,owner??'',req);
        if(owner&&WRITE_NOTE_KINDS.has(req.kind)&&req.kind!=='mine'&&req.kind!=='follow'
           &&(!target||!cut.received.includes(target)))return notFound();
        if(owner&&(MAKER_NOTE_KINDS.has(req.kind)||req.kind==='stats')&&(!target||repo.flowAuthor(target)!==owner))return notFound();
        notes.publicMakers.clear();
        for(const id of repo.firstCut.makers)notes.publicMakers.add(id);
        const reply=notes.handle(repo,owner,req);
        if(req.kind==='mine'&&Array.isArray(reply.notes))reply.notes=reply.notes.filter(n=>cut.received.includes(n.flowId));
        return Response.json(reply,{headers});
      }
      // 첫 판 5: the fixture's invited makers (the database keeps them in tu_flow_public_makers_v1, added by hand).
      for(const id of (env.FLOWME_TU_LOCAL_PUBLIC_MAKERS??'').split(','))if(/^00000000-0000-4000-8000-[a-f0-9]{12}$/.test(id.trim()))notes.publicMakers.add(id.trim());
      return Response.json(notes.handle(repo,owner,req),{headers});
    }
    const endpoint=auth!.url,key=auth!.publishableKey;
    const {fn,args}=notesRpc(req);
    try{
      const res=await fetcher(endpoint+'/rest/v1/rpc/'+fn,{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{apikey:key,'Content-Type':'application/json',...(anon?{}:{Authorization:bearer})},body:JSON.stringify(args)});
      if(res.status===401||res.status===403)return Response.json({ok:false,reason:'unauthenticated'},{status:401,headers});
      const reply=readNotesReply(res.ok?await res.json():null);
      if(reply.reason==='firstcut-off')return notFound();
      return Response.json(reply,{status:reply.ok||reply.reason!=='unavailable'?200:503,headers});
    }catch{return Response.json({ok:false,reason:'unavailable'},{status:503,headers});}
  };
}
