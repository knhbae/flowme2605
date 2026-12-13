import {consentRefusal} from './consent-handler';
import {cutRpc, firstCut} from './first-cut';
import {readAlphaAuthConfig} from '../../integrated-poc/alpha-auth/config';
import {alphaRequestOrigin} from '../../integrated-poc/alpha-server/request-origin';
import {
  PASTE_SPLIT_AI,SPLIT_AI_DAY_CAP,SPLIT_AI_MAX_CHARS,SPLIT_AI_MAX_SENTENCES,SPLIT_AI_MAX_STEPS,SPLIT_AI_PROMPT,SPLIT_AI_TIMEOUT_MS,numberedText,readRanges,
} from '../flow/split-ai';
import {localFixtureOrigin} from './tasks-handler';

/**
 * 첫 판 4 · POST /api/alpha/paste-split: numbered sentences in, [start, end] ranges out (REQ (b) '못 나눈 글만 작은 AI로').
 * The server selects a provider only after the switch check. Without a key only local QA can use the fake.
 * The log keeps what happened (ok or why not, how many sentences, how long), never the words or the answer.
 */
export type SplitProvider={
  readonly name:string;
  /** The model's raw answer to SPLIT_AI_PROMPT + the numbered sentences; the handler reads it strictly (readRanges). */
  split(input:{prompt:string;numbered:string;count:number},signal:AbortSignal):Promise<string>;
  /** Only local QA may use the fake. */
  readonly fake?:true;
};

// A sentence that goes on from the one before in the fake: a joining word at its start (QA mvp-first #8: every other
// sentence is a step of its own, so '공항에는 두 시간 전에 가요.' is not folded into the one before).
const FAKE_GO_ON=/^(?:그리고(?! 나서)|또|또한|그래서|이때|특히|단,|참고로|그러면|예를 들어|덧붙여)/;
const FAKE_SKIP=/^(?:안녕|감사|고맙|ㅎㅎ|ㅋㅋ|좋아요|화이팅)/;
/**
 * The fake model: a sentence is a step, unless it goes on from the one before (FAKE_GO_ON, at most three a step); greetings
 * are left out. Deterministic,
 * so screens and tests see the same split. It reads only the numbered text it is given (as a real model would).
 */
export const fakeSplitProvider:SplitProvider={
  name:'fake',fake:true,
  async split({numbered}){
    const lines=numbered.split('\n').map(l=>/^(\d+)\| (.*)$/.exec(l)).filter((m):m is RegExpExecArray=>!!m);
    const out:[number,number][]=[];
    for(const m of lines){
      const n=Number(m[1]),s=m[2].trim();
      if(FAKE_SKIP.test(s))continue;
      const last=out.at(-1);
      if(last&&last[1]===n-1&&FAKE_GO_ON.test(s)&&last[1]-last[0]<2)last[1]=n;
      else out.push([n,n]);
    }
    return JSON.stringify(out);
  },
};

// Only known protocol values can enter logs. Even a short, identifier-like string could contain user text.
const HTTP_ERROR_TYPES=new Set([
  'invalid_request_error','authentication_error','billing_error','permission_error','not_found_error','conflict_error',
  'request_too_large','rate_limit_error','api_error','timeout_error','overloaded_error',
]);
const STOP_REASONS=new Set(['max_tokens','stop_sequence','tool_use','pause_turn','refusal','model_context_window_exceeded']);
type SplitCause=`http-${number}`|`http-${number}-${string}`|`stop-${string}`|`shape-blocks-${number}`|'shape-type'|'parse'|'single-range';
class SplitFailure extends Error{
  constructor(readonly diagnostic:SplitCause){super('unavailable');}
}

function anthropicSplitProvider(apiKey:string,fetcher:typeof fetch):SplitProvider{
  return {
    name:'anthropic',
    async split({prompt,numbered,count},signal){
      // Budget for up to 50 ranges like "[151, 151], " plus framing, keeping the old cap for short inputs.
      const maxTokens=Math.max(200,40+12*Math.min(count,SPLIT_AI_MAX_STEPS));
      const response=await fetcher('https://api.anthropic.com/v1/messages',{
        method:'POST',cache:'no-store',redirect:'error',signal,
        headers:{'x-api-key':apiKey,'anthropic-version':'2023-06-01','content-type':'application/json'},
        body:JSON.stringify({
          // Haiku 5.5 defaults to adaptive thinking, which can add blocks and consume the text budget.
          model:'claude-haiku-5-5',thinking:{type:'disabled'},max_tokens:maxTokens,system:prompt,
          messages:[{role:'user',content:numbered}],
        }),
      });
      if(!response.ok){
        const body=await response.json().catch(()=>null) as {error?:{type?:unknown}}|null;
        const type=body?.error?.type;
        throw new SplitFailure(typeof type==='string'&&HTTP_ERROR_TYPES.has(type)
          ?`http-${response.status}-${type}`:`http-${response.status}`);
      }
      // A truncated message can still contain valid-looking ranges. Accept one complete text block only.
      let message:Record<string,unknown>|null;
      try{message=await response.json();}
      catch(e){if(e instanceof SyntaxError)throw new SplitFailure('parse');throw e;}
      if(message?.type!=='message'||message.role!=='assistant'||typeof message.stop_reason!=='string')
        throw new SplitFailure('shape-type');
      const stop=message.stop_reason;
      if(stop!=='end_turn')throw new SplitFailure(STOP_REASONS.has(stop)?`stop-${stop}`:'stop-unknown');
      if(!Array.isArray(message.content))throw new SplitFailure('shape-type');
      if(message.content.length!==1)throw new SplitFailure(`shape-blocks-${message.content.length}`);
      const [block]=message.content;
      if(block?.type!=='text'||typeof block.text!=='string')throw new SplitFailure('shape-type');
      return block.text;
    },
  };
}

type Env=Record<string,string|undefined>;
type Log=(entry:{event:'paste-split';ok:boolean;reason?:string;cause?:SplitCause;sentences:number;ms:number;provider:string})=>void;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const notFound=()=>new Response(null,{status:404,headers});
const MAX_BODY=12_000;
const DAY=86_400_000,KST=9*3_600_000;
const seoulDay=(at:number)=>Math.floor((at+KST)/DAY);
// Characters the reader and the notes refuse (as flow-notes-wire), written as escapes.
const BAD=/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;

/** In-process counter for the local memory fixture only. Hosted requests always reserve in Postgres. */
export class SplitCounter{
  private days=new Map<string,number>();
  constructor(private readonly cap=SPLIT_AI_DAY_CAP){}
  take(owner:string,at:number){
    const day=seoulDay(at),key=owner+':'+day;
    for(const k of this.days.keys())if(!k.endsWith(':'+day))this.days.delete(k);
    const n=this.days.get(key)??0;
    if(n>=this.cap)return false;
    this.days.set(key,n+1);
    return true;
  }
}
const cache=globalThis as typeof globalThis&{flowmeSplitCounter?:SplitCounter};
const sharedCounter=()=>cache.flowmeSplitCounter??=new SplitCounter();

export function validSplitBody(body:unknown):body is {sentences:string[];own:true}{
  if(!body||typeof body!=='object'||Array.isArray(body))return false;
  const b=body as Record<string,unknown>;
  if(Object.keys(b).length!==2||b.own!==true||!Array.isArray(b.sentences))return false;
  const s=b.sentences as unknown[];
  if(!s.length||s.length>SPLIT_AI_MAX_SENTENCES)return false;
  let total=0;
  for(const x of s){
    if(typeof x!=='string'||!x.trim()||BAD.test(x))return false;
    total+=x.length;
  }
  return total<=SPLIT_AI_MAX_CHARS;
}

export function createPasteSplitHandler(env:Env,opts:{provider?:SplitProvider;open?:boolean;fetcher?:typeof fetch;now?:()=>number;counter?:SplitCounter;log?:Log}={}){
  const open=opts.open??PASTE_SPLIT_AI,fetcher=opts.fetcher??fetch,now=opts.now??Date.now;
  const log:Log=opts.log??(entry=>console.info(JSON.stringify(entry)));
  return async(request:Request)=>{
    if(opts.open===false||env.FLOWME_ALPHA_TU!=='enabled')return notFound();
    const bearer=request.headers.get('authorization')??'';
    const refused=await consentRefusal(env,request,fetcher);
    if(refused)return refused;
    if(!open){
      const config=readAlphaAuthConfig(env);
      if(!config||env.FLOWME_ALPHA_TU_BACKEND==='memory'||!alphaRequestOrigin(config,request)
        ||!(await firstCut(env,fetcher,bearer)).ai)return notFound();
    }
    const url=new URL(request.url),memory=env.FLOWME_ALPHA_TU_BACKEND==='memory';
    const apiKey=env.ANTHROPIC_API_KEY?.trim();
    const provider=opts.provider??(apiKey?anthropicSplitProvider(apiKey,fetcher):fakeSplitProvider);
    if(provider.fake&&(env.FLOWME_ALPHA_STAGE!=='development'||env.FLOWME_ALPHA_HOSTING||env.VERCEL||env.VERCEL_ENV))
      return Response.json({ok:false,reason:'unavailable'},{headers});
    const auth=memory?null:readAlphaAuthConfig(env);
    if(!memory&&!auth)return notFound();
    if(!(memory?localFixtureOrigin(env,url,request):alphaRequestOrigin(auth!,request)))return notFound();
    if(request.method!=='POST'||url.search||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
      return Response.json({ok:false,reason:'invalid'},{status:400,headers});
    let owner:string|null=null;
    if(memory)owner=/^Bearer tu-local-fixture\.(00000000-0000-4000-8000-[a-f0-9]{12})$/.exec(bearer)?.[1]??null;
    else if(/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(bearer)&&!bearer.startsWith('Bearer tu-local-fixture.')){
      try{
        const r=await fetcher(auth!.url+'/auth/v1/user',{headers:{apikey:auth!.publishableKey,Authorization:bearer},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
        const user:unknown=r.ok?await r.json():null;
        if(user&&typeof user==='object'&&'id' in user&&typeof user.id==='string'&&/^[0-9a-f-]{36}$/.test(user.id)&&'is_anonymous' in user&&user.is_anonymous===false)owner=user.id;
      }catch{return Response.json({ok:false,reason:'unavailable'},{status:503,headers});}
    }
    if(!owner)return Response.json({ok:false,reason:'unauthenticated'},{status:401,headers});
    let body:unknown=null;
    try{const text=await request.text();if(text.length<=MAX_BODY)body=JSON.parse(text);}catch{body=null;}
    if(!validSplitBody(body))return Response.json({ok:false,reason:'invalid'},{status:400,headers});
    const count=body.sentences.length,started=now();
    const reserved=memory?(opts.counter??sharedCounter()).take(owner,started)
      :await cutRpc(env,fetcher,bearer,'flowme_tu_firstcut_ai_take_v1',{});
    if(reserved!==true&&reserved!==false)return notFound();
    if(!reserved){
      log({event:'paste-split',ok:false,reason:'limited',sentences:count,ms:0,provider:provider.name});
      return Response.json({ok:false,reason:'limited'},{headers});
    }
    // numberedText masks contacts on the server too, whatever the phone sent.
    const numbered=numberedText(body.sentences);
    let raw:string|null=null,why='unsplit',cause:SplitCause|undefined;
    try{
      raw=await provider.split({prompt:SPLIT_AI_PROMPT,numbered,count},AbortSignal.timeout(SPLIT_AI_TIMEOUT_MS));
    }catch(e){
      why=e instanceof Error&&(e.name==='TimeoutError'||e.name==='AbortError')?'timeout':'unavailable';
      if(e instanceof SplitFailure)cause=e.diagnostic;
    }
    let ranges=raw===null?null:readRanges(raw,count);
    if(raw!==null&&!ranges)cause='parse';
    // A valid range can still leave the entire passage unchanged. Keep the original and offer paragraph splitting.
    if(count>=3&&ranges?.length===1&&ranges[0][0]===1&&ranges[0][1]===count){
      cause='single-range';
      ranges=null;
    }
    log({event:'paste-split',ok:!!ranges,...(ranges?{}:{reason:why}),...(cause?{cause}:{}),
      sentences:count,ms:Math.max(0,now()-started),provider:provider.name});
    return Response.json(ranges?{ok:true,ranges,draft:true}:{ok:false,reason:why},{headers});
  };
}
