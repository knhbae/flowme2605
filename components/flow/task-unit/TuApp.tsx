'use client';
import {useConsent} from './consent/use-consent';
import type {PushCall} from './settings/push-client';
import type {PushReply,PushRequest} from '../../../lib/flow/task-unit/server/push-handler';
import { lazy,Suspense,useCallback,useEffect, useMemo, useRef, useState } from 'react';
import {useAccountErasure} from './account/use-account-erasure';
import {AccountRemovalResult,LegacyAccountTextExport} from './account/AccountRemovalResult';
import {removeOwnerSession,type ErasureCall,type ErasureRequest} from '../../../lib/flow/task-unit/store/account-erasure';
// G-02 (today2 r1): the banner stays on the first load; the move pages load on /alpha/migration only.
import { MigrationEntry } from './migration/MigrationEntry';
import { MigrationGate,preloadMigrationGate } from './migration/gate-lazy';
import { getAlphaBrowserClient } from '../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {ALPHA_AUTH_STORAGE_KEY,type AlphaAuthConfig} from '../../../lib/flow/integrated-poc/alpha-auth/config';
import {legacyBookmarkTarget} from '../../../lib/flow/task-unit/entry-location';
import { isTuOpenResult, type TuOpenResult } from '../../../lib/flow/task-unit/model/wire';
import { REPEAT_SCOPE } from '../../../lib/flow/task-unit/repeat/scope-flag';
import { repeatScopeTransport, REPEAT_SCOPE_ENDPOINT } from '../../../lib/flow/task-unit/repeat/scope-client';
import { createTuStore, type TuActiveStore } from '../../../lib/flow/task-unit/store/create-store';
import { openTuDb } from '../../../lib/flow/task-unit/store/idb';
import { acceptOpen } from '../../../lib/flow/task-unit/store/sync-state';
import { ReturnedRecovery } from './migration/ReturnedRecovery';
import type { MigrationRequest } from '../../../lib/flow/task-unit/migration/session';
import { CannotReachServer, createTuEndpointTransport,createTuTransport,tuOpenTimeoutMs,withDeadline } from './tu-transport';
import { previewFromAnswer,rememberedPreview } from '../../../lib/flow/task-unit/compute/today-v4';
import { TuToday } from './today/TuToday';
import { snack } from './today/preview-context';
import { FlowProvider } from './flows/FlowProvider';
import type { FlowTransport,ShareBase } from './flows/FlowContext';
import type { FlowReply,FlowRequest } from '../../../lib/flow/task-unit/flow/api';
import { FirstCutContext, useRuntimeCut } from './FirstCut';
import { FIRST_CUT_QA } from '../../../lib/flow/task-unit/flow/first-cut-qa';
import type { FlowNotesRequest } from '../../../lib/flow/task-unit/server/flow-notes-wire';
import { FlowNotesContext,notesForCopies,type FlowNotesCall } from './loopa/notes-client';

import { PasteSplitContext,type PasteSplitCall } from './authoring/SplitOffer';
import { FlowLineUndoGuard } from './loopa/MyFlowLine';
import { TuSessionOwnerContext } from './session-owner';
import styles from './today/TuToday.module.css';
import {OLD_SCREEN_CLOSED_GATE,closedBookmarkTarget,useOldScreenClosed} from './old-screen';

const ConsentSession=lazy(()=>import('./consent/ConsentSession'));
type Screen = {owner: string; kind:'loading'|'closed'|'eligible'|'failed'|'settings'} |
  {owner:string;kind:'returned';store?:TuActiveStore}|{owner:string;kind:'ready';store:TuActiveStore;preview:boolean};

// 시각 알림 r4 (G-02): the push check and sign-out (push-client) load right after the screen is ready, not on the first
// load. Sign-out reuses that copy, so it works offline too; a failed load is tried again next time.
let pushClient:Promise<typeof import('./settings/push-client')>|undefined;
const loadPushClient=()=>pushClient??=import('./settings/push-client').catch(e=>{pushClient=undefined;throw e;});
function localStore(){try{return window.localStorage;}catch{return undefined;}}
/** Only the browser saying it is offline counts; a failed request while online (blocked, reset, 5xx) means the old UI. */
function deviceOffline(){
  return typeof navigator!=='undefined'&&navigator.onLine===false;
}
export function TuLoginGate() {
  return <main className={styles.gate}>
    <h1>할 일을 보려면 로그인해 주세요</h1>
    <a href="/alpha/login">FlowMe 로그인</a>
  </main>;
}

/** A PWA has no address bar, so the opening screen of a signed-in account keeps the way back to the old editor. */
export function TuOpening({signedIn}:{signedIn:boolean}) {
  const oldClosed=useOldScreenClosed();
  return <main className={styles.gate} aria-busy="true"><p role="status">할 일을 열고 있습니다.</p>
    <div className={styles.skeleton} aria-hidden="true"><i/><i/><i/></div>
    {signedIn && !oldClosed && <a href="/alpha/old">옛 화면 계속 쓰기</a>}</main>;
}

export function TuApp({config,migration=false,flows=false,accountDeletion=false,publicShareBase='/alpha/f',seriesWrite=false,flowLinks=false,flowListing=false}: {config:AlphaAuthConfig|null;migration?:boolean;flows?:boolean;accountDeletion?:boolean;publicShareBase?:ShareBase;
  seriesWrite?:boolean;
  /** Flow 링크로 보내기 1단계 (12/5): the send sheet's link opens only where a link opens without signing in. */
  flowLinks?:boolean;
  /** 공개 Flow 올리기 (FLOWME_ALPHA_TU_PUBLIC_LISTING, default off; the server refuses flow.publish by the same switch):
   *  off, the Flow tab shows 공개하기 closed as for a draft-only account. */
  flowListing?:boolean}) {
  const [signedOwner,setOwner] = useState<string|null|undefined>(undefined);
  const {pending,setAccepted}=useConsent(signedOwner,config?.consentGate);
  const owner=pending?undefined:signedOwner;
  const currentOwner = useRef<string|null>(null);
  const sessionOwner = useCallback(() => currentOwner.current, []);
  const [screen,setScreen] = useState<Screen>({owner:'',kind:'loading'});
  const [retry,setRetry] = useState(0);
  const oldClosed=useOldScreenClosed();
  const erasedOwners=useRef(new Set<string>()),liveStore=useRef<{owner:string;store:TuActiveStore}|null>(null);
  const eraseRequest=useCallback<ErasureCall>(async(body,signal)=>{
    if(!accountDeletion&&!(body.kind==='text'&&body.proof===undefined))throw Error('approval-required');
    if(body.kind==='status'){
      const res=await fetch('/api/alpha/tasks/account',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      return res.json();
    }
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const send=createTuEndpointTransport<ErasureRequest>('/api/alpha/tasks/account',getAlphaBrowserClient(config).auth,owner,signal,()=>currentOwner.current===owner,fetch,{config});
    return send(body);
  },[accountDeletion,config,owner]);
  const freeze=useCallback((id:string)=>{erasedOwners.current.add(id);if(liveStore.current?.owner===id)liveStore.current.store.close();},[]);
  const eraseSignOut=useCallback((id:string)=>{if(currentOwner.current===id){currentOwner.current=null;setOwner(null);}},[]);
  const erasure=useAccountErasure(accountDeletion,owner,eraseRequest,freeze,eraseSignOut);
  useEffect(() => {
    const openBookmark=()=>{
      if(window.location.pathname!=='/alpha')return false;
      const found=legacyBookmarkTarget(window.location.hash,window.location.search);
      // A closed old screen has no place to open: an old bookmark lands on /alpha?old=closed (today, notice once), like a
      // query bookmark. A sign-in fragment still goes to its callback.
      const target=closedBookmarkTarget(found,oldClosed);
      if(target)window.location.replace(target);
      return !!target;
    };
    if(openBookmark())return;
    if (!config) { setOwner(null); return; }
    function checkLogin(id?:string){
      try{
        if(localStorage.getItem(ALPHA_AUTH_STORAGE_KEY+'-logout-pending')!=='1'&&
          (!id||localStorage.getItem(ALPHA_AUTH_STORAGE_KEY+'-recovery-owner')!==id))return true;
      }catch{/* The login form can explain why the session cannot open. */}
      currentOwner.current=null;setOwner(null);window.location.replace('/alpha/login');return false;
    }
    const changed=(event:StorageEvent)=>{
      if(event.key===ALPHA_AUTH_STORAGE_KEY+'-logout-pending'||event.key===ALPHA_AUTH_STORAGE_KEY+'-recovery-owner')checkLogin(currentOwner.current??undefined);
    };
    window.addEventListener('hashchange',openBookmark);window.addEventListener('storage',changed);
    let subscription: {unsubscribe():void} | undefined;
    try {
      const client = getAlphaBrowserClient(config);
      subscription = client.auth.onAuthStateChange((_event, session) => {
        const id = session?.user.id;
        if(!checkLogin(id))return;
        if(id&&erasedOwners.current.has(id))try{removeOwnerSession(window.localStorage,id);}catch{/* The confirmed cleanup screen can retry local storage. */}
        if(currentOwner.current!==id)setAccepted(null);
        currentOwner.current = id && !erasedOwners.current.has(id) && session?.access_token && !session.user.is_anonymous ? id : null;
        setOwner(currentOwner.current);
      }).data.subscription;
    } catch { currentOwner.current = null; setOwner(null); }
    return () => {window.removeEventListener('hashchange',openBookmark);window.removeEventListener('storage',changed);subscription?.unsubscribe();currentOwner.current=null;};
  }, [config,oldClosed]);

  useEffect(() => {
    if (migration || !owner || !config) return;
    const id = owner;
    const controller = new AbortController();
    let active: TuActiveStore|undefined;
    let watch:(()=>void)|undefined;
    const ownsSession = () => currentOwner.current === id;
    const canceled = () => controller.signal.aborted || !ownsSession() || erasedOwners.current.has(id);
    const auth = getAlphaBrowserClient(config).auth;
    const forSignal = (signal:AbortSignal) => createTuTransport(auth, id, signal, ownsSession, fetch, config);
    const transport = forSignal(controller.signal);
    const repeatScope = REPEAT_SCOPE ? repeatScopeTransport(req =>
      createTuEndpointTransport(REPEAT_SCOPE_ENDPOINT, auth, id,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]), ownsSession, fetch, {config})(req)) : undefined;
    async function start() {
      setScreen({owner:id,kind:'loading'});
      let store:TuActiveStore,preview=false;
      try {
        const opened = await withDeadline(signal => forSignal(signal)({kind:'open'}), controller.signal, tuOpenTimeoutMs);
        if (canceled()) return;
        if (!isTuOpenResult(opened)) throw new Error('invalid-open');
        if (!opened.ok) {
          if (opened.reason === 'unavailable') throw new CannotReachServer();
          setScreen({owner:id,kind:opened.reason === 'not-enabled' ? 'closed' : opened.reason === 'origin-denied' || opened.reason === 'signing-config' ? 'settings' : 'failed'});
          return;
        }
        let result: Extract<TuOpenResult,{ok:true}> = opened;
        if (!result.value.exists) {
          // 11/23 (flowme_tu_start_v1): a brand-new account, with nothing here and nothing on the old screen, starts in the
          // new structure. An old-screen account, or a start that fails, keeps the move gate below as before.
          const started = await withDeadline(signal => forSignal(signal)({kind:'start'}), controller.signal, tuOpenTimeoutMs).catch(() => null);
          if (canceled()) return;
          if (isTuOpenResult(started) && started.ok && started.value.exists && started.value.state === 'moved') result = started;
        }
        preview=previewFromAnswer(localStore(),id,{kind:'settings',settings:result.value.settings},true);
        if (!result.value.exists || result.value.state !== 'moved') {
          if(result.value.state==='returned'){
            // Persist only the server's explicit mode. Never open a sending store to recover this device's writing.
            try{const db=await openTuDb(id,window.indexedDB);
              try{await db.change('meta',s=>acceptOpen(s,result.value,Date.now()));}finally{db.close();}
            }catch{/* The recovery view reports unreadable local storage separately. */}
            if(!canceled())setScreen({owner:id,kind:'returned'});
            return;
          }
          // Cache this explicit state so a later offline start cannot reuse older eligibility.
          const saved = await createTuStore({owner:id,open:result.value,autoSync:false});
          saved.close();
          if (!canceled()) setScreen({owner:id,kind:'eligible'});
          return;
        }
        store = await createTuStore({owner:id,open:result.value,transport,repeatScope,seriesWrite,notify:snack});
        // The account metadata arrives before its first rows. Do not flash an empty
        // workspace during the initial pull. Cached lists remain available immediately.
        if (preview && store.account.cursor < result.value.seq && !store.getTasks().length) {
          try { await store.flush(); } catch { /* the store reports offline and failed writes */ }
        }
      } catch (error) {
        if (canceled()) return;
        if (!(error instanceof CannotReachServer)) throw error;
        try{const db=await openTuDb(id,window.indexedDB);
          try{if((await db.read()).meta.state==='returned'){
            if(!canceled())setScreen({owner:id,kind:'returned'});return;
          }}finally{db.close();}
        }catch{/* A writable offline store can still use its in-memory fallback. */}
        if(canceled())return;
        // When unsure, the old screen. The remembered flag serves only a device that is actually offline.
        preview=previewFromAnswer(localStore(),id,deviceOffline()?{kind:'offline'}:{kind:'unsure'},true);
        store = await createTuStore({owner:id,transport,repeatScope,seriesWrite,notify:snack});
      }
      if (canceled()) { store.close(); return; }
      if(store.account.state==='returned'){active=store;setScreen({owner:id,kind:'returned',store});return;}
      if (store.account.state !== 'moved' || store.account.epoch < 1) {
        store.close(); setScreen({owner:id,kind:'failed'}); return;
      }
      active = store;liveStore.current={owner:id,store};
      const changed=()=>{if(!canceled()&&store.account.state==='returned')setScreen({owner:id,kind:'returned',store});};
      watch=store.subscribeStatus(changed);setScreen({owner:id,kind:'ready',store,preview});changed();
    }
    void start().catch(() => { if (!canceled()) setScreen({owner:id,kind:'failed'}); });
    return () => { controller.abort(); watch?.(); active?.close();if(liveStore.current?.owner===id)liveStore.current=null; };
  }, [config,owner,retry,migration,seriesWrite]);
  // G-02: a move page fetches its own chunk while sign-in is still being read.
  useEffect(()=>{if(migration)preloadMigrationGate();},[migration]);
  // today-v4 preview on the migration pages: an account that never had the flag renders exactly as before, with no extra
  // request. One with a remembered flag asks the server first; only a successful answer can turn the preview on here.
  const remembered=!!(migration&&owner&&config&&rememberedPreview(localStore(),owner));
  const [migrationPreview,setMigrationPreview]=useState<{owner:string;on:boolean}|null>(null);
  useEffect(()=>{
    if(!remembered||!owner||!config)return;
    const id=owner,controller=new AbortController(),ownsSession=()=>currentOwner.current===id;
    const auth=getAlphaBrowserClient(config).auth;
    void withDeadline(signal=>createTuTransport(auth,id,signal,ownsSession)({kind:'open'}),controller.signal,tuOpenTimeoutMs).then(result=>{
      if(controller.signal.aborted||!ownsSession())return;
      const answer=isTuOpenResult(result)&&result.ok?{kind:'settings' as const,settings:result.value.settings}:{kind:'unsure' as const};
      setMigrationPreview({owner:id,on:previewFromAnswer(localStore(),id,answer,false)});
    },()=>{if(!controller.signal.aborted&&ownsSession())setMigrationPreview({owner:id,on:false});});
    return ()=>controller.abort();
  },[remembered,owner,config]);
  const migrationTransport=useCallback((signal:AbortSignal)=>{
    if(!config||!owner||owner!==currentOwner.current)throw Error('session-changed');
    return createTuEndpointTransport<MigrationRequest>('/api/alpha/tasks/migration',getAlphaBrowserClient(config).auth,owner,signal,()=>currentOwner.current===owner,fetch,{config});
  },[config,owner]);
  const backup=useCallback((signal:AbortSignal)=>{
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const send=createTuEndpointTransport<{kind:'backup'}>('/api/alpha/tasks/backup',getAlphaBrowserClient(config).auth,owner,signal,()=>currentOwner.current===owner);
    return send({kind:'backup'});
  },[config,owner]);
  const pushRequest=useCallback<PushCall>(async(body,signal)=>{
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const send=createTuEndpointTransport<PushRequest>('/api/alpha/tasks/push',getAlphaBrowserClient(config).auth,owner,signal,()=>currentOwner.current===owner,fetch,{config});
    return await send(body) as PushReply;
  },[config,owner]);
  // Morning summary (preview): when the new screen opens, a subscription on this browser that the server does not hold
  // for this account is dropped (another account's, or one removed elsewhere). Nothing runs for anyone else.
  const ready=screen.kind==='ready'&&screen.owner===owner, readyPreview=ready&&!!screen.preview;
  useEffect(()=>{
    if(!ready)return;
    const controller=new AbortController();
    void loadPushClient().then(m=>readyPreview?m.reconcileDevice(pushRequest,controller.signal,owner??undefined):undefined).catch(()=>undefined);
    return ()=>controller.abort();
  },[ready,readyPreview,pushRequest,owner]);
  const flowRequest=useCallback<FlowTransport>(async(body,signal)=>{
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const request=createTuEndpointTransport<FlowRequest>('/api/alpha/flows',getAlphaBrowserClient(config).auth,owner,signal,()=>currentOwner.current===owner,fetch,{config});
    const result=await request(body) as FlowReply;
    if(!result||typeof result.ok!=='boolean'||result.ok&&(!Array.isArray(result.value?.flows)||!Array.isArray(result.value.imports)))throw Error('invalid-flow-response');
    return result;
  },[config,owner]);
  // 따라 하기 고리 A (c): the signed-in call for a Flow step's line; only while FLOW_NOTES_WRITE is on and links open.
  const notesRequest=useCallback<FlowNotesCall>(async body=>{
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const send=createTuEndpointTransport<FlowNotesRequest>('/api/alpha/flow-notes',getAlphaBrowserClient(config).auth,owner,new AbortController().signal,()=>currentOwner.current===owner,fetch,{config});
    const reply=await send(body);
    return reply&&typeof reply==='object'&&typeof (reply as {ok?:unknown}).ok==='boolean'?reply as Record<string,unknown>:{ok:false,reason:'unavailable'};
  },[config,owner]);
  // 첫 판 4: the signed-in call for [AI로 단계 나누기]; given only while PASTE_SPLIT_AI is on.
  const splitRequest=useCallback<PasteSplitCall>(async body=>{
    if(!config||!owner||currentOwner.current!==owner)throw Error('session-changed');
    const send=createTuEndpointTransport<Parameters<PasteSplitCall>[0]>('/api/alpha/paste-split',getAlphaBrowserClient(config).auth,owner,new AbortController().signal,()=>currentOwner.current===owner,fetch,{config});
    const reply=await send(body);
    return reply&&typeof reply==='object'&&typeof (reply as {ok?:unknown}).ok==='boolean'?reply as Record<string,unknown>:{ok:false,reason:'unavailable'};
  },[config,owner]);
  const cut=useRuntimeCut(config,ready&&flows&&flowLinks?owner:null);
  const canReadMine=FIRST_CUT_QA||cut.received.length>0;
  const notes=useMemo(()=>notesForCopies(notesRequest,canReadMine),[notesRequest,canReadMine]);
  if(pending&&signedOwner&&config)return <Suspense fallback={<TuOpening signedIn/>}>
    <ConsentSession key={signedOwner} owner={signedOwner} config={config}
      onAccepted={()=>{
        if(currentOwner.current!==signedOwner)return;
        setScreen({owner:signedOwner,kind:'loading'});
        setAccepted(signedOwner);
      }}/>
  </Suspense>;
  if(erasure.status){const {ticket,phase,reason}=erasure.status;return <AccountRemovalResult key={ticket.proof} {...{phase,reason}} retry={()=>erasure.check(ticket)}
    repeat={owner===ticket.owner&&Date.parse(ticket.expiresAt)>Date.now()?word=>erasure.commit(ticket,word):undefined} back={erasure.dismiss}/>;}
  if (owner === null) return <TuLoginGate/>;
  if(migration&&owner&&config){
    if(!remembered&&migrationPreview?.owner!==owner)return <MigrationGate key={owner} owner={owner} transport={migrationTransport} backup={backup}/>;
    if(migrationPreview?.owner!==owner)return <TuOpening signedIn/>;
    return <MigrationGate key={owner} owner={owner} transport={migrationTransport} backup={backup} preview={migrationPreview.on}/>;
  }
  if (!owner || screen.owner !== owner || screen.kind === 'loading') return <TuOpening signedIn={!!owner}/>;
  if (screen.kind === 'ready') {const workspace=<TuToday key={owner} preview={screen.preview} erasure={accountDeletion&&config?{owner,store:screen.store,isCurrent:()=>currentOwner.current===owner,call:eraseRequest,commit:erasure.commit}:undefined} store={screen.store} owner={owner} backup={backup} push={pushRequest} migrationEntry={config?(settings,onLink)=><MigrationEntry owner={owner} transport={migrationTransport} settings={settings} onLink={onLink}/>:undefined} signOut={async()=>{
    if(!config || currentOwner.current!==owner)throw Error('unsent');
    // Morning summary: this browser stops receiving this account's pushes (preview accounts; nothing if never turned on).
    // 시각 알림 r2 (Codex P2-1): this device's note goes whatever the preview flag says now. r3 (Codex r2 추가 4): so does
    // its subscription — the browser endpoint is dropped even when the preview is off now, so a later preview never reaches it.
    // r5 원칙 5 (Codex r4 P1-11): if push-client cannot load, this browser's subscription is still dropped (the server forgets
    // it on the next push's 404/410).
    await loadPushClient().then(m=>m.forgetDevice(pushRequest,undefined,owner),()=>navigator.serviceWorker?.getRegistration('/alpha/').then(r=>r?.pushManager.getSubscription()).then(s=>s?.unsubscribe())).catch(()=>undefined);
    const result=await getAlphaBrowserClient(config).auth.signOut({scope:'local'});
    if(result.error)throw result.error;
  }}/>;// Flow: everything with the public flag; without it, a preview account still gets private drafts (Flow로 내기 and the
    // draft editor; the server allows only drafts, for that account's own settings). Other accounts: no Flow, as before.
    // Fable P0-2: FlowLineUndoGuard takes a public line off the page however its check goes back on this device.
    const reviews=flows&&flowLinks&&(cut.creator||canReadMine);
    const notedOnly=<FlowNotesContext.Provider value={reviews?notes:null}>
      {reviews&&<FlowLineUndoGuard store={screen.store}/>}<TuSessionOwnerContext.Provider value={sessionOwner}>{workspace}</TuSessionOwnerContext.Provider></FlowNotesContext.Provider>;
    const noted=<PasteSplitContext.Provider value={cut.ai?splitRequest:null}>{notedOnly}</PasteSplitContext.Provider>;
    return flows||screen.preview?<FirstCutContext.Provider value={cut}><FlowProvider key={owner} base={publicShareBase} owner={owner} store={screen.store} transport={flowRequest} refresh={screen.store.flush} publishing={flows&&flowListing&&cut.creator} links={flows&&flowLinks} preview={screen.preview}>{noted}</FlowProvider></FirstCutContext.Provider>:workspace;}
  return <main className={styles.gate}><p>{screen.kind==='returned'?'이 계정은 옛 화면으로 돌아갔습니다.':screen.kind==='eligible' ? '새 화면으로 옮길 수 있어요.' : screen.kind === 'closed' ? '이 계정은 새 화면을 쓰지 않습니다.' : screen.kind === 'settings' ? '서버 연결 설정을 확인한 뒤 다시 시도해 주세요. 이 기기에 보관한 내용은 그대로 있습니다.' : '할 일을 열지 못했습니다.'}</p>
    {screen.kind==='returned'&&<ReturnedRecovery key={owner} owner={owner} liveText={screen.store?.localUnsentText}/>}
    {config&&(screen.kind==='eligible'||screen.kind==='returned')&&<LegacyAccountTextExport
      key={owner+'-'+screen.kind} owner={owner} state={screen.kind==='eligible'?'legacy':'returned'} backup={backup} call={eraseRequest}
      isCurrent={()=>currentOwner.current===owner} liveText={screen.kind==='returned'?screen.store?.localUnsentText:undefined}/>}
    {(screen.kind==='eligible'||screen.kind==='returned') && <a href="/alpha/migration">미리 보기</a>}
    {screen.kind==='returned' && <a href="/alpha/migration?view=archive">예전 글 보기</a>}
    {(screen.kind === 'failed' || screen.kind === 'settings') && <button type="button" onClick={() => setRetry(n => n + 1)}>다시 시도</button>}
    {!oldClosed?<a href="/alpha/old">옛 화면 계속 쓰기</a>:screen.kind!=='failed'&&screen.kind!=='settings'&&<><p data-old-screen-closed="">{OLD_SCREEN_CLOSED_GATE}</p>
      {screen.kind!=='returned'&&<a href="/alpha/original">예전 글 보기</a>}</>}
  </main>;
}
