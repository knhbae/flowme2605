import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {FlowContext,publicFlowPath,type FlowCommand,type FlowLink,type FlowLinks,type FlowResult,type FlowTransport,type ShareBase} from './FlowContext';
import type {FlowScreen} from './FlowManager';
import {authorCommand} from './author-command';
import {chunk,ChunkPart} from '../chunk-part';
// fix1 G-02: the Flow sheet (its manager and the draft editor) loads when it opens, not with the first screen. fix2: asked
// for as the sheet opens (with the Flow list); when it cannot come the sheet says so with [다시] (chunk-part's one rule).
const flowManager=chunk(()=>import('./FlowManager'));
import {importLines,pushPreview} from './run-model';
import {localToday} from '../../../../lib/flow/task-unit/compute/dates';
import type {FlowImport,FlowState,OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import {V14_DRAFT_TEXT,type FlowDraft,type FlowDraftV14} from '../../../../lib/flow/task-unit/flow/types';
import type {TuActiveStore} from '../../../../lib/flow/task-unit/store/create-store';
import {LINK_UPDATE_COPY} from '../../../../lib/flow/task-unit/flow/link-update';
import { useFirstCut } from '../FirstCut';
import type {PlanPut,planPutOps} from '../../../../lib/flow/task-unit/flow/plan-ops';
import type {PublicPutResult} from './public-put-receive';
import type {TuJson,TuTask,TuWhen} from '../../../../lib/flow/task-unit/model/types';
import {dayLabel} from '../line/DateSheet';
import styles from '../today/TuToday.module.css';
import flowStyles from './Flows.module.css';
import v4 from '../today/TuTodayV4.module.css';
import {PreviewContext} from '../today/preview-context';
import {keepFieldInSheet,keyboardInset} from '../today/reveal';
import {useSheet} from '../today/sheet-focus';

const noImports:readonly FlowImport[]=[];
const PUBLISH_CLOSED_TEXT='공개는 아직 열려 있지 않아요. 초안만 만들고 고칠 수 있어요.';
function sourceImport(value:TuJson){return value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.import_id==='string'?value.import_id:null;}
function reason(code:string){return code==='v14-draft'?V14_DRAFT_TEXT:code==='withdrawn'?'끈 링크는 다시 열지 않아요. 보내기에서 새 링크를 만들어 주세요.':
  code==='steps-changed'?LINK_UPDATE_COPY.stepsChanged:
  code==='link-fixed'?'링크로 보낸 판은 그대로 둬요. 바꾸려면 링크를 끄고 새로 만들어 주세요.':
  code==='folder-missing'?'보낼 폴더나 할 일을 찾지 못했어요. 지우지 않았는지 확인해 주세요.':
  code==='gone'?'이미 받은 Flow예요 · 폴더에서 지울 수 있어요':/stale|conflict|base|epoch/.test(code)?'다른 기기에서 고쳤습니다. 창을 다시 열어 최신 상태를 확인해 주세요.':
  /author|source|invalid|validation/.test(code)?'제목, 작성자 이름, 출처와 단계의 시점을 확인해 주세요.':
  /limit|cap/.test(code)?'가져올 수 있는 개수나 날짜 범위를 확인해 주세요.':'변경을 저장하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.';}
export function FlowProvider({store,owner,base,transport,refresh,children,publishing=true,preview=false,links=false}:{base:ShareBase;owner:string;store:TuActiveStore;transport:FlowTransport;refresh:()=>Promise<void>;children:ReactNode;
  /** false: the preview account's private drafts only (no public Flow pages); the publish button stays closed. */
  publishing?:boolean;
  /** Flow 링크로 보내기 1단계 (12/5): true only where a link opens without signing in (app/alpha/tu/page.tsx flowLinks);
   *  false keeps the send sheet's '곧 열려요' exactly as before. */
  links?:boolean;
  /** today-v4 preview account: the Flow sheet takes the app's light/dark tokens, a ✕ at the top and a pinned 초안 저장. */
  preview?:boolean}){
  const creator = useFirstCut().creator;
  const [state,setState]=useState<FlowState|null>(null),[screen,setScreen]=useState<FlowScreen|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(''),[limitFolder,setLimitFolder]=useState<string|null>(null);
  const [foldersVisible,setFoldersVisible]=useState(false);
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const importKeys=useMemo(()=>folders.flatMap(f=>{const id=sourceImport(f.source);return id&&!f.deleted_at?[id]:[];}).sort().join('/'),[folders]);
  const hasImports=!!importKeys;
  const listScope=importKeys || (foldersVisible?'folders':'');
  const controller=useRef<AbortController|null>(null),readCount=useRef(0),locked=useRef(false);
  const last=useRef<{key:string;requestId:string}|null>(null),snapshot=useRef<FlowState|null>(null);
  const modal=useRef<HTMLElement>(null);
  // Preview: while the sheet is open, its bottom (and the pinned 초안 저장) stays above the on-screen keyboard, measured
  // from the visual viewport as the writing spacer does (F10).
  const [keyboard,setKeyboard]=useState(0);
  const sheetOpen=!!screen;
  useEffect(()=>{
    const vv=window.visualViewport;
    if(!preview||!sheetOpen||!vv){setKeyboard(0);return;}
    const update=()=>setKeyboard(keyboardInset(vv,window.innerHeight));
    update();vv.addEventListener('resize',update);vv.addEventListener('scroll',update);
    return ()=>{vv.removeEventListener('resize',update);vv.removeEventListener('scroll',update);};
  },[preview,sheetOpen]);
  // QA P2 (c91eb363): the field being written stays between the ✕ row and the save bar — on focus, on input, when the
  // keyboard changes, and once more after the browser's own caret scroll (which ignores the pinned bar).
  useEffect(()=>{
    const sheet=modal.current,vv=window.visualViewport;
    if(!preview||!sheetOpen||!sheet)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const run=()=>keepFieldInSheet(sheet);
    const later=()=>{requestAnimationFrame(run);clearTimeout(timer);timer=setTimeout(run,120);};
    sheet.addEventListener('focusin',later);sheet.addEventListener('input',later);vv?.addEventListener('resize',later);vv?.addEventListener('scroll',later);
    later();
    return ()=>{clearTimeout(timer);sheet.removeEventListener('focusin',later);sheet.removeEventListener('input',later);
      vv?.removeEventListener('resize',later);vv?.removeEventListener('scroll',later);};
  },[preview,sheetOpen,keyboard]);
  const accept=(value:FlowState)=>{snapshot.current=value;setState(value);};
  const load=useCallback(async()=>{
    const sequence=++readCount.current,control=controller.current;
    if(!control)return;
    try{
      const reply=await transport({kind:'list'},control.signal);
      if(sequence!==readCount.current||control.signal.aborted)return;
      if(reply.ok){accept(reply.value);setError('');}else setError('Flow 목록을 읽지 못했습니다. 다시 시도해 주세요.');
    }catch{if(!control.signal.aborted&&sequence===readCount.current)setError('Flow 목록을 읽지 못했습니다. 연결을 확인해 주세요.');}
  },[transport]);
  useEffect(()=>{const control=new AbortController();controller.current=control;return ()=>{control.abort();controller.current=null;};},[]);
  useEffect(()=>{
    if(!listScope)return;
    const read=()=>{if(!locked.current)void load();};
    read();
    const visible=()=>{if(document.visibilityState==='visible')read();};
    document.addEventListener('visibilitychange',visible);
    return ()=>document.removeEventListener('visibilitychange',visible);
  },[load,listScope]);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, focus back on close; the sheet keeps its own place
  // over the keyboard (above), so no lift.
  useSheet(modal,screen&&screen.kind,true);
  function open(next:FlowScreen){setNotice('');setLimitFolder(null);setError('');setScreen(next);flowManager.preload();void load();}
  function blocksPublish(body:FlowCommand){
    if(body.kind==='link.create')return store.hasUnsentForPublish(body.sourceId);
    if(body.kind==='link.update'||body.kind==='flow.publish')
      return store.hasUnsentForPublish(snapshot.current?.flows.find(f=>f.id===body.flowId)?.folderId);
    return store.getHasUnsent();
  }
  async function sendReply(body:FlowCommand,silentError=false){
    const control=controller.current,current=snapshot.current;
    if(!control||!current||locked.current||store.readOnly)return null;
    locked.current=true;setBusy(true);if(!silentError)setError('');++readCount.current;
    const key=JSON.stringify([current.epoch,body]);
    if(last.current?.key!==key)last.current={key,requestId:crypto.randomUUID()};
    try{
      await refresh();
      const blocked=await blocksPublish(body);
      if(control.signal.aborted)return null;
      if(blocked){if(!silentError)setError('이 기기의 글을 먼저 저장해야 합니다. 저장 상태를 확인해 주세요.');return {ok:false as const,reason:'unsent'};}
      const result=await transport({...body,epoch:current.epoch,requestId:last.current.requestId},control.signal);
      if(control.signal.aborted)return null;
      if(!result.ok){if(!silentError)setError(reason(result.reason));return result;}
      accept(result.value);last.current=null;
      // Only the list read carries the owner's ask tap counts. Keep the command outcome for its caller.
      if(creator)await load();
      if(body.kind.startsWith('import.'))await refresh();
      return result;
    }catch{if(!control.signal.aborted&&!silentError)setError('연결을 확인한 뒤 다시 시도해 주세요.');return null;}
    finally{locked.current=false;if(!control.signal.aborted)setBusy(false);}
  }
  async function send(body:FlowCommand){
    const result=await sendReply(body,false);
    return result?.ok?result.value:null;
  }
  const call=useCallback<FlowTransport>(async(request,signal)=>{
    if(request.kind!=='list'){await refresh();if(await blocksPublish(request)||store.readOnly||signal.aborted)throw Error('unsent');}
    const reply=await transport(request,signal);
    if(reply.ok&&!signal.aborted&&request.kind!=='list'){
      accept(reply.value);
      if(creator)await load();
      await refresh();
    }
    return reply;
  },[refresh,store,transport,load,creator]);
  const imports=state?.imports??noImports;
  const access=useMemo(()=>{
    // F3: a v1.4 import's dates follow its 이정표 tasks (linked dates), so its tasks move as ordinary edits, never by import.move.
    const byFolder=new Map(imports.filter(i=>!i.undone&&!i.v14).map(i=>[i.folderId,i]));
    function link(t:TuTask){const i=t.folder_id&&byFolder.get(t.folder_id);return i&&sourceImport(t.origin)===i.id?i:null;}
    function limit(t:TuTask){const i=link(t);return i?.flow.anchor==='last'?i.anchor:null;}
    function move(task:TuTask,when:TuWhen){
      const item=link(task),day=when.do_date;
      if(!day)return false;
      if(!item){if(sourceImport(task.origin)&&!state){setError('가져온 폴더의 기준일을 먼저 확인해야 합니다. 연결을 확인한 뒤 다시 읽어 주세요.');return true;}return false;}
      const max=limit(task);
      if(max&&day>max){setNotice('기준일('+dayLabel(max)+') 뒤로 옮기려면 기준일을 먼저 바꿔 주세요.');setLimitFolder(item.folderId);return true;}
      if(when.do_unit!=='day'||day===task.do_date||task.parent_id||task.status!=='open')return false;
      const preview=pushPreview(item,importLines(item,store.getTasks(),store.getRepeats()),task.id,day);
      if(!preview)return false;
      if(!item.pushChoice){open({kind:'move',folderId:item.folderId,taskId:task.id,day,time:when.do_time});return true;}
      void send({kind:'import.move',importId:item.id,base:item.seq,taskId:task.id,day,time:when.do_time,today:localToday(),push:item.pushChoice,remember:false}).then(r=>{
        if(r){setLimitFolder(null);setNotice((item.pushChoice==='all'?'뒤의 일도 같이 밀었습니다.':'이 일만 옮겼습니다.')+(r.clamped?' '+r.clamped+'개는 기준일에 맞췄습니다.':''));}
      });return true;
    }
    // 개발-C "내 달력에 넣기": the plan's operations go through the store like any edit (offline included); no Flow request.
    async function putPlan(request:PlanPut,buildOps?:typeof planPutOps){
      if(store.readOnly)throw Error('read-only');
      const build=buildOps??(await import('../../../../lib/flow/task-unit/flow/plan-ops')).planPutOps;
      const {ops,...result}=build({folders:store.getFolders(),tasks:store.getTasks(),repeats:store.getRepeats()},request);
      await store.commitOps(ops);
      return result;
    }
    async function saveDraft(folderId:string,draft:FlowDraft,owned?:Pick<OwnedFlow,'id'|'seq'|'draft'>,onError?:(reason:string)=>void){
      if(!snapshot.current)await load();
      // Never substitute a newer remote draft when the caller opened without one (Codex int-i r2 P1-1).
      if(!owned&&snapshot.current?.flows.some(f=>f.folderId===folderId&&!f.archived&&f.draft)){
        await load();
        onError?.('stale');
        return null;
      }
      const reply=await sendReply(authorCommand(folderId,draft,owned),!!onError);
      if(!reply)return null;
      if(!reply.ok){
        if(/stale|conflict|base|epoch/.test(reply.reason))await load();
        onError?.(reply.reason);
        return null;
      }
      return reply.value;
    }
    // Flow 흐름 v1 (12/1): the hub's 공개 전 확인 and 밀린 일's 전체 미루기 send the same commands as the Flow sheet, and say
    // how it went themselves (nothing shows in the sheet's error line).
    async function result(body:FlowCommand):Promise<FlowResult>{
      const reply=await sendReply(body,true);
      if(!reply)return {ok:false,message:'연결을 확인한 뒤 다시 해 주세요.'};
      if(!reply.ok){
        if(/stale|conflict|base|epoch/.test(reply.reason))void load();
        return {ok:false,message:reply.reason==='unsent'?'이 기기의 글을 먼저 저장해야 해요. 저장 상태를 확인해 주세요.':reason(reply.reason)};
      }
      return {ok:true,clamped:reply.value.clamped??0};
    }
    async function publish(flowId:string):Promise<FlowResult>{
      if(!publishing)return {ok:false,message:PUBLISH_CLOSED_TEXT};
      if(!snapshot.current)await load();
      const flow=snapshot.current?.flows.find(f=>f.id===flowId);
      if(!flow?.draft)return {ok:false,message:'공개할 초안을 찾지 못했어요. 목록을 다시 열어 주세요.'};
      return result({kind:'flow.publish',flowId,base:flow.seq,confirmed:true});
    }
    async function shiftAnchor(folderId:string,anchor:string,today:string):Promise<FlowResult>{
      if(!snapshot.current)await load();
      const item=snapshot.current?.imports.find(i=>i.folderId===folderId&&!i.undone);
      if(!item)return {ok:false,message:'가져온 Flow를 찾지 못했어요. 잠시 뒤 다시 해 주세요.'};
      return result({kind:'import.anchor',importId:item.id,base:item.seq,anchor,today});
    }
    // Flow 링크로 보내기 1단계 (12/5): the send sheet's link, through the same Flow requests (link.create, flow.withdraw).
    const linkOf=(f:OwnedFlow):FlowLink|null=>f.link&&!f.archived&&f.published
      ?{flowId:f.id,path:publicFlowPath(base,f.id),title:f.published.title,steps:f.published.steps.length,published:f.published,...(f.ask?{ask:true as const}:{})}:null;
    const linkIn=(value:FlowState|null|undefined,sourceId:string)=>{
      if(!value)return undefined;
      for(const f of value.flows){const l=f.folderId===sourceId?linkOf(f):null;if(l)return l;}
      return null;
    };
    async function createLink(sourceId:string,draft:FlowDraft|FlowDraftV14,ask?:true):Promise<{ok:true;link:FlowLink}|{ok:false;message:string}>{
      if(!snapshot.current)await load();
      if(!snapshot.current)return {ok:false,message:'연결을 확인한 뒤 다시 해 주세요.'};
      const known=linkIn(snapshot.current,sourceId);
      if(known)return {ok:true,link:known};
      const reply=await sendReply({kind:'link.create',sourceId,draft,...(ask?{ask}:creator?{firstCut:true as const}:{})},true);
      if(!reply)return {ok:false,message:'연결을 확인한 뒤 다시 해 주세요.'};
      if(!reply.ok){
        // Another device made one first: show that one.
        if(reply.reason==='link-exists'){await load();const other=linkIn(snapshot.current,sourceId);if(other)return {ok:true,link:other};}
        if(/stale|conflict|base|epoch/.test(reply.reason))void load();
        return {ok:false,message:reply.reason==='unsent'?'이 기기의 글을 먼저 저장해야 해요. 저장 상태를 확인해 주세요.':'링크를 만들지 못했어요. '+reason(reply.reason)};
      }
      const made=reply.value.flows.find(f=>f.id===reply.value.flowId);
      const link=made?linkOf(made):null;
      return link?{ok:true,link}:{ok:false,message:'링크를 만들었지만 목록을 읽지 못했어요. 시트를 다시 열어 주세요.'};
    }
    async function withdrawLink(flowId:string):Promise<FlowResult>{
      if(!snapshot.current)await load();
      const f=snapshot.current?.flows.find(f=>f.id===flowId);
      if(!f?.link)return {ok:false,message:'링크를 찾지 못했어요. 시트를 다시 열어 주세요.'};
      if(f.archived)return {ok:true,clamped:0};
      return result({kind:'flow.withdraw',flowId,base:f.seq});
    }
    // 첫 판 2 (LINK_SAME_ADDRESS): the folder's changes go to the same address as a new 판 (link.update).
    async function updateLink(flowId:string,draft:FlowDraft|FlowDraftV14):Promise<{ok:true;link:FlowLink}|{ok:false;message:string}>{
      if(!snapshot.current)await load();
      const f=snapshot.current?.flows.find(f=>f.id===flowId);
      if(!f?.link||f.archived)return {ok:false,message:'링크를 찾지 못했어요. 시트를 다시 열어 주세요.'};
      const reply=await sendReply({kind:'link.update',flowId,base:f.seq,draft},true);
      if(!reply)return {ok:false,message:'연결을 확인한 뒤 다시 해 주세요.'};
      if(!reply.ok){
        if(/stale|conflict|base|epoch/.test(reply.reason))void load();
        return {ok:false,message:reply.reason==='unsent'?'이 기기의 글을 먼저 저장해야 해요. 저장 상태를 확인해 주세요.':reason(reply.reason)};
      }
      const made=reply.value.flows.find(x=>x.id===flowId);
      const link=made?linkOf(made):null;
      return link?{ok:true,link}:{ok:false,message:'보냈지만 목록을 읽지 못했어요. 시트를 다시 열어 주세요.'};
    }
    const flowLinks:FlowLinks|undefined=links?{find:sourceId=>linkIn(state,sourceId),load:()=>void load(),create:createLink,withdraw:withdrawLink,
      ...(creator?{update:updateLink}:{})}:undefined;
    return {base,state,imports,limit,move,setFoldersVisible,openLibrary:()=>open({kind:'library'}),startDraft:(folderId:string)=>open({kind:'author-start',folderId}),
      openRun:(folderId:string,action?:'anchor'|'copy')=>open({kind:action??'run',folderId}),putPlan,saveDraft,publishing,publish,shiftAnchor,
      ...(flowLinks?{links:flowLinks}:{})};
  },[state,imports,store,transport,refresh,load,base,publishing,links,creator]);
  // 공개 Flow → 내 FlowMe (총괄 11/24): a put the public page kept goes in here once (public-put-receive.ts). The first
  // load holds only this key check (the string is PUBLIC_PUT_KEY of flow/public-put.ts; public-put.test.ts checks); the
  // receiver, its checks and the plan engine load only when one is kept.
  const [publicPut,setPublicPut]=useState<PublicPutResult|null>(null);
  useEffect(()=>{
    try{if(localStorage.getItem('flowme-public-put/v1')===null)return;}catch{return;}
    void import('./public-put-receive').then(m=>m.receivePublicPut(store,localStorage),()=>({failed:'넣지 못했어요. 공개 페이지에서 다시 넣어 주세요.'}))
      .then(result=>{if(result)setPublicPut(result);});
  },[store]);
  // r5 rule 4 (Codex r4 P0-02): a Flow taken in has no 되돌리기; it is deleted from its folder like any other.
  return <FlowContext.Provider value={access}>{children}
    {publicPut&&('failed' in publicPut
      ?<aside className={flowStyles.notice} role="alert" data-public-put-failed="">{publicPut.failed}<button onClick={()=>setPublicPut(null)}>닫기</button></aside>
      :<aside className={flowStyles.notice} role="status" data-public-put-done="">‘{publicPut.folder}’ 폴더에 할 일 {publicPut.count}개를 넣었어요
        <button onClick={()=>setPublicPut(null)}>닫기</button></aside>)}
    {screen&&(()=>{const sheet=<div className={styles.overlay} style={preview&&keyboard?{paddingBottom:keyboard}:undefined}><section ref={modal} tabIndex={-1}
      onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(!locked.current)setScreen(null);}}}
      className={styles.sheet+' '+flowStyles.sheet+(preview?' '+v4.flowSheet:'')} style={preview&&keyboard?{maxHeight:'calc(86dvh - '+keyboard+'px)'}:undefined}
      data-v4-keyboard={preview&&keyboard?keyboard:undefined} role="dialog" aria-modal="true" aria-label="Flow 관리">
      {preview&&<div className={v4.flowTop} data-flow-top=""><button type="button" aria-label="닫기" disabled={busy} onClick={()=>setScreen(null)}>✕</button></div>}
      {state?<ChunkPart chunk={flowManager} waiting={<p role="status">Flow를 불러오고 있습니다.</p>} render={({FlowManager})=><FlowManager key={screen.kind+('id' in screen?screen.id:'folderId' in screen?screen.folderId:'')} {...{screen,store,state,send,busy,owner,base,publishing}} call={call} show={s=>{setError('');setScreen(s);}} close={()=>setScreen(null)} say={setNotice} today={localToday()}/>}/>:!error&&<p role="status">Flow를 불러오고 있습니다.</p>}
      {error&&<p role="alert">{error} <button disabled={busy} onClick={()=>void load()}>목록 다시 읽기</button></p>}
      {notice&&<p role="status">{notice}</p>}
      {!preview&&<button disabled={busy} onClick={()=>setScreen(null)}>닫기</button>}</section></div>;
      return preview?<div className={v4.root} data-v4-flow=""><PreviewContext.Provider value={true}>{sheet}</PreviewContext.Provider></div>:sheet;})()}
    {!screen&&(notice||error&&(hasImports||foldersVisible))&&<aside className={flowStyles.notice} role="status">{notice||error}
      {limitFolder&&<button onClick={()=>open({kind:'anchor',folderId:limitFolder})}>기준일 바꾸기</button>}
      {error&&<button onClick={()=>void load()}>다시 읽기</button>}<button onClick={()=>{setNotice('');setError('');setLimitFolder(null);}}>닫기</button></aside>}
  </FlowContext.Provider>;
}

