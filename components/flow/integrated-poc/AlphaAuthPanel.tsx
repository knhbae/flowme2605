'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import {onConsentBlock} from '@/lib/flow/task-unit/consent';
import { ALPHA_AUTH_STORAGE_KEY, hasAlphaAuthFragment, readAlphaCallback, type AlphaAuthConfig } from '@/lib/flow/integrated-poc/alpha-auth/config';
import { getAlphaBrowserClient } from '@/lib/flow/integrated-poc/alpha-auth/browser-client';
import { isConfirmedAlphaLogout } from '@/lib/flow/integrated-poc/alpha-auth/logout';
import { clearAlphaLogoutViewStorage, dropAlphaLogoutViewOwner, keepAlphaLogoutViewOwner, mergeAlphaLogoutViewOwner, readAlphaLogoutViewOwner,
  type AlphaLogoutViewOwner } from '@/lib/flow/integrated-poc/alpha-auth/logout-view-storage';
import { updateAlphaRecoveryPassword } from '@/lib/flow/integrated-poc/alpha-auth/recovery-password';
import { createAlphaAccountAccess, createAlphaSessionBoundary, type AlphaSessionView, type VerifiedAlphaSession } from '@/lib/flow/integrated-poc/alpha-auth/account-access';
import styles from './AlphaAuthPanel.module.css';
import {ConsentFields,PolicyLinks,emptyChecks} from '../task-unit/consent/ConsentFields';
import {exitKey} from '../task-unit/consent/client';
import {rememberSignup,forgetSignup} from '@/lib/flow/task-unit/consent';
const ConsentSession=React.lazy(()=>import('../task-unit/consent/ConsentSession'));
const Contact=React.lazy(()=>import('../task-unit/consent/ConsentSession').then(m=>({default:m.Contact})));
import { AlphaWorkspace,AlphaWorkspaceLegacyWriting } from './AlphaWorkspace';
import { AlphaOfficialActorsProvider } from './AlphaOfficialActors';
import {createAlphaLegacyWritingTransport} from '@/lib/flow/integrated-poc/alpha-sync/legacy-writing-transport';
import { AlphaAuthenticatedWritingWorkspace } from './AlphaAuthenticatedWritingWorkspace';
import { AlphaWritingBoundary } from './AlphaWritingBoundary';
import type { AlphaAuthenticatedWritingPorts } from '@/lib/flow/integrated-poc/alpha-sync/authenticated-writing-shell';
import { AlphaPrivacyNotice } from './AlphaPrivacyNotice';
import { ProgramFlowMark, ProgramIcon } from './icons';
import { readPrivacyContact } from '@/lib/flow/integrated-poc/privacy-notice';
import { forgetProgramReturn, rememberProgramReturn, takeProgramReturn } from '@/lib/flow/integrated-poc/program-share-link';
import { readPublicReturn } from '@/lib/flow/task-unit/flow/public-fit';/** This tab's storage, which survives the sign-in redirect; null where the browser refuses it. */
const tabStorage = () => { try { return window.sessionStorage; } catch { return null; } };
const AccountWriting = React.lazy(() => import('./AlphaAppWritingWorkspace'));

type Mode = 'login' | 'signup' | 'reset' | 'new-password';
type CallbackPhase = 'pending' | 'failed' | 'ready';
type CallbackOutcome = { session: Session; recovery: boolean } | null;
const callbackFailure = '로그인 링크를 확인하지 못했습니다. 이메일을 요청한 브라우저의 같은 프로필에서 최신 링크를 열어 주세요.';
const logoutKey = `${ALPHA_AUTH_STORAGE_KEY}-logout-pending`;
const recoveryKey = `${ALPHA_AUTH_STORAGE_KEY}-recovery-owner`;
const initial: AlphaSessionView = { ownerId: null, account: null, status: 'signed-out' };
const headings: Record<Mode, string> = { login: '로그인', signup: '이메일로 가입', reset: '비밀번호 찾기', 'new-password': '새 비밀번호 설정' };
/** F6-B1: the sign-in's Flow 실 — a plan's shape as dots on one line (a move's two weeks), the first two done. Decorative. */
const LOGIN_THREAD = <div className={styles.thread} aria-hidden="true"><svg viewBox="0 0 354 60" preserveAspectRatio="none" focusable="false"><path d="M20 44C80 44 90 14 150 14S230 44 334 30" vectorEffect="non-scaling-stroke" /></svg>
  {([[20, 44, '2주 전'], [150, 14, '1주 전'], [250, 38, '이사 날'], [334, 30, '정리']] as const).map(([x, y, label], index) =>
    <span key={label} style={{ left: `${(x / 354 * 100).toFixed(1)}%`, top: y }} data-done={index < 2 || undefined}><i />{label}</span>)}</div>;
const statuses: Partial<Record<AlphaSessionView['status'], string>> = {
  checking: '계정 확인 중…', 'session-expired': '로그인을 다시 확인해 주세요. 개인 자료는 숨겼습니다.',
  unavailable: '서버에 연결하지 못했습니다. 다시 확인해 주세요.', invalid: '계정 자료를 확인하지 못해 열지 않았습니다.',
};
function authError(code?: string) {
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') return '요청이 많습니다. 잠시 후 다시 시도해 주세요.';
  if (code === 'email_not_confirmed') return '이메일의 확인 링크를 먼저 열어 주세요.';
  if (code === 'email_address_not_authorized') return '지금 이메일을 보낼 수 없습니다. 잠시 뒤 다시 시도해 주세요.';
  if (code === 'invalid_credentials') return '이메일과 비밀번호를 확인해 주세요.';
  return '요청을 완료하지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요.';
}

export function AlphaAuthPanel({ config, callback = false, loginOnly=false, writing, appWriting=false, nativeAuthoringEnabled=false, readProbe=false, privacyContact }: { config: AlphaAuthConfig | null; callback?: boolean; loginOnly?:boolean; writing?: AlphaAuthenticatedWritingPorts;appWriting?:boolean;nativeAuthoringEnabled?:boolean;readProbe?:boolean;privacyContact?:string }) {
  const gate=config?.consentGate===true;
  const [checks,change]=useState(emptyChecks);
  const [cleared,clear]=useState<string|null>(null);
  const allowedOwner=useRef<string|null>(null);
  const [showUnderage,setShowUnderage]=useState(false);
  const signingUp=useRef(false);
  const composing=useRef(false);
  const [privacyOpen, setPrivacyOpen] = useState(false), privacyAddress = readPrivacyContact(privacyContact);
  const [view, setView] = useState(initial), [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const [google, setGoogle] = useState(false), [accountEmail, setAccountEmail] = useState(''), [logoutPending, setLogoutPending] = useState(false);
  const [callbackPhase, setCallbackPhase] = useState<CallbackPhase>(callback ? 'pending' : 'ready');
  const callbackGate = useRef<CallbackPhase>(callback ? 'pending' : 'ready');
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  // Text typed into the server-rendered form before hydration is reset by the
  // controlled inputs, so the fields stay locked until the form is live.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { setHydrated(true); }, []);
  useEffect(()=>{
    if(!gate||callback)return;
    let reason:string|null;
    try{
      const store=tabStorage();
      reason=store?.getItem(exitKey)??null;
      store?.removeItem(exitKey);
    }catch{return;}
    if(reason==='under')setShowUnderage(true);
    if(reason==='declined')setMessage('로그아웃했어요. 동의하지 않아 개인공간을 만들지 않았어요.');
    if(reason==='logout')setMessage('로그아웃했어요. 쓴 내용은 그대로 남아 있어요.');
  },[gate,callback]);
  const [workspaceSession, setWorkspaceSession] = useState<VerifiedAlphaSession | null>(null);
  const openedWriting = useRef(false);
  const [workspaceOwner, setWorkspaceOwner] = useState<string | null>(null);
  const client = useRef<SupabaseClient | null>(null), boundary = useRef<ReturnType<typeof createAlphaSessionBoundary> | null>(null);
  const epoch = useRef(0), suppressSession = useRef(false), mounted = useRef(false);
  const acceptedOwner = useRef<string | null>(null), recoveringOwner = useRef<string | null>(null);
  const acceptedSession = useRef<VerifiedAlphaSession | null>(null);
  const callbackAttempt = useRef<Promise<CallbackOutcome> | null>(null);
  const landing=useRef('/alpha');
  const callbackRecoveryToken = useRef<string | null>(null);
  const logoutToken = useRef<string | null>(null);
  const logoutViewOwner = useRef<AlphaLogoutViewOwner | null>(null);
  const legacyTransport=useMemo(()=>config&&workspaceSession&&writing
    ?createAlphaLegacyWritingTransport(config,workspaceSession,writing.request):null,[config,workspaceSession?.userId,workspaceSession?.accessToken,writing?.request]);

  useEffect(() => {
    if(!callback&&(loginOnly||window.location.pathname==='/alpha/old')&&hasAlphaAuthFragment(window.location.hash)){
      window.location.replace('/auth/callback');return;
    }
    if (!config) {if(callback)window.history.replaceState(null,'','/auth/callback');return;}
    mounted.current = true;
    // 바깥 연결 F2: a public Flow page sent this tab here to sign in; land back on it (its fit hash) instead of /alpha.
    // Peek only: the Google redirect comes back through /auth/callback, which takes it.
    if(loginOnly&&!callback){const back=readPublicReturn(tabStorage(),Date.now(),false);if(back)landing.current=back;}
    let disposed = false, unsubscribe = () => {};
    const connection = createAlphaSessionBoundary(next => { if (!disposed) {
      setView(next);
      if (next.status === 'ready') setWorkspaceOwner(next.ownerId);
    } });
    boundary.current = connection;
    try {
      const sdk = getAlphaBrowserClient(config); client.current = sdk;
      try { suppressSession.current = localStorage.getItem(logoutKey) === '1'; }
      catch { suppressSession.current = true; setMessage('브라우저 저장소를 읽지 못했습니다. 개인 자료를 열지 않았습니다.'); }
      setLogoutPending(suppressSession.current);
      const accept = (session: Session | null, recovery = false) => {
        // An existing session is not proof that this particular link succeeded.
        // Keep it in SDK storage, but do not bind/load it on a closed callback.
        if (disposed || callbackGate.current !== 'ready') return;
        if (session && (!suppressSession.current || !logoutToken.current)) logoutToken.current = session.access_token;
        else if (!session && !suppressSession.current) logoutToken.current = null;
        // Hide the previous owner before any storage/network operation can throw.
        const nextOwner = !suppressSession.current && session && !session.user.is_anonymous ? session.user.id : null;
        const ownerChanged = nextOwner !== acceptedOwner.current;
        acceptedSession.current = null;
        if (ownerChanged || !nextOwner) { allowedOwner.current=null;clear(null); change(emptyChecks); connection.bind(null, null); setWorkspaceSession(null); setWorkspaceOwner(null); }
        if (nextOwner !== acceptedOwner.current) {
          epoch.current++; setPassword(''); setConfirm(''); setEmail(''); setBusy(false);
          recoveringOwner.current = null;
        }
        acceptedOwner.current = nextOwner;
        if (!nextOwner || !session) { setAccountEmail(''); return; }
        const ownerId = session.user.id;
        acceptedSession.current = { userId: ownerId, accessToken: session.access_token };
        setWorkspaceSession(acceptedSession.current);
        setAccountEmail(session.user.email ?? '로그인한 계정');
        if (recovery) recoveringOwner.current = ownerId;
        try {
          if (recovery) localStorage.setItem(recoveryKey, ownerId);
          if (localStorage.getItem(recoveryKey) === ownerId) recoveringOwner.current = ownerId;
        } catch { setMessage('브라우저에 복구 상태를 보관하지 못했습니다. 이 화면에서 작업을 마쳐 주세요.'); }
        if (ownerChanged || recovery) setMode(recoveringOwner.current === ownerId ? 'new-password' : 'login');
        if(loginOnly){
          if(recoveringOwner.current===ownerId||gate)connection.bind(ownerId,null);
          else window.location.replace(landing.current);
          return;
        }
        if(gate&&allowedOwner.current!==ownerId){
          connection.bind(ownerId,null);
          return;
        }
        // Same-owner token refresh must not unmount unsaved personal editors.
        // The workspace rebinds its fixed-token adapter and re-verifies on read.
        if (!ownerChanged && connection.snapshot().status === 'ready') return;
        connection.bind(ownerId, createAlphaAccountAccess(config, { userId: ownerId, accessToken: session.access_token }, writing?.request ?? fetch));
        // Auth event handlers must not await other auth methods (SDK lock/re-entrancy).
        queueMicrotask(() => { if (!disposed) void connection.load(); });
      };
      const subscription = sdk.auth.onAuthStateChange((event, session) => {
        // Use the public recovery event, bound to the exact exchanged session.
        // The SDK's internal redirectType is not part of its public return type.
        if (callbackGate.current === 'pending' && event === 'PASSWORD_RECOVERY') callbackRecoveryToken.current = session?.access_token ?? null;
        if (event === 'USER_UPDATED' && session?.user.id === connection.snapshot().ownerId) return;
        if(gate&&signingUp.current&&event==='SIGNED_IN')return;
        accept(session, event === 'PASSWORD_RECOVERY');
      });
      unsubscribe = () => subscription.data.subscription.unsubscribe();
      void (async () => {
        if (callback) {
          if (!callbackAttempt.current) {
            const value = readAlphaCallback(window.location.href, config);
            // The promise survives StrictMode's effect replay; the code is exchanged only once.
            window.history.replaceState(null, '', '/auth/callback');
            callbackAttempt.current = value ? sdk.auth.exchangeCodeForSession(value.code, value.flowId ? { flowId: value.flowId } : undefined)
              .then(result => !result.error && result.data.session && !result.data.session.user.is_anonymous
                ? { session: result.data.session, recovery: callbackRecoveryToken.current === result.data.session.access_token } : null)
              .catch(() => null) : Promise.resolve(null);
          }
          let outcome = await callbackAttempt.current;
          if(loginOnly&&outcome){
            const current=await sdk.auth.getSession();
            if(current.error||current.data.session?.user.id!==outcome.session.user.id||current.data.session.access_token!==outcome.session.access_token)outcome=null;
          }
          if (disposed) return;
          callbackGate.current = outcome ? 'ready' : 'failed';
          callbackRecoveryToken.current = null;
          setCallbackPhase(callbackGate.current);
          if (outcome) {
            const place=takeProgramReturn(tabStorage(), Date.now());
            if(loginOnly&&place&&!outcome.recovery)landing.current='/alpha/old'+place;
            const publicBack=readPublicReturn(tabStorage(),Date.now(),true);
            if(loginOnly&&!place&&publicBack&&!outcome.recovery)landing.current=publicBack;
            // PASSWORD_RECOVERY is emitted before exchange resolves. Replay the
            // verified result explicitly, including across StrictMode replay.
            accept(outcome.session, outcome.recovery);
            // FC5: a link opened before signing in returns once to its place (the redirect dropped the fragment).
            if(!loginOnly)window.history.replaceState(null,'','/alpha'+(place??''));
            else if(outcome.recovery)window.history.replaceState(null,'','/alpha/login');
          }
        }
        if (!disposed) setReady(true);
      })().catch(() => { if (!disposed) {
        if (callback) { callbackGate.current = 'failed'; setCallbackPhase('failed'); connection.bind(null, null); }
        setReady(true); setMessage('로그인 확인 중 연결이 끊겼습니다. 다시 시도해 주세요.');
      } });
      void (writing?.request ?? fetch)(`${config.url}/auth/v1/settings`, { headers: { apikey: config.publishableKey }, cache: 'no-store', redirect: 'error' })
        .then(async response => response.ok ? response.json() : null).then(settings => { if (!disposed) setGoogle(settings?.external?.google === true); }).catch(() => {});
    } catch {
      if (callback) {window.history.replaceState(null,'','/auth/callback');callbackGate.current = 'failed'; setCallbackPhase('failed'); }
      setMessage('로그인을 시작하지 못했습니다. 브라우저 저장소를 허용했는지 확인한 뒤 다시 시도해 주세요.');
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === logoutKey && event.newValue === '1') {
        suppressSession.current = true; setLogoutPending(true); connection.bind(null, null); setWorkspaceOwner(null); setWorkspaceSession(null); setAccountEmail(''); setPassword(''); setConfirm(''); epoch.current++;
      }
      if (event.key === logoutKey && event.newValue === null) { suppressSession.current = false; setLogoutPending(false); }
    };
    window.addEventListener('storage', onStorage);
    return () => { disposed = true; mounted.current = false; epoch.current++; connection.bind(null, null); unsubscribe(); window.removeEventListener('storage', onStorage); };
  }, [config, callback, loginOnly]);

  function changeMode(next: Mode) { change(emptyChecks); composing.current=false;epoch.current++; setMode(next); setMessage(''); setPassword(''); setConfirm(''); setBusy(false); }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); const sdk = client.current;
    if (!sdk || !config || busy || !ready || logoutPending || recoveryBlocked || callbackGate.current !== 'ready') return;
    if(gate&&(composing.current||mode==='signup'&&(!checks.age||!checks.terms)))return;
    if (mode === 'new-password' && (!view.ownerId || recoveringOwner.current !== view.ownerId)) return;
    if ((mode === 'signup' || mode === 'new-password') && password !== confirm) { setMessage('두 비밀번호가 일치하지 않습니다.'); return; }
    const current = ++epoch.current; setBusy(true); setMessage('');
    try {
      if (mode === 'new-password') {
        const session = acceptedSession.current;
        const isCurrent = () => {
          const stored = JSON.parse(localStorage.getItem(ALPHA_AUTH_STORAGE_KEY) ?? 'null');
          return mounted.current && epoch.current === current && !suppressSession.current && localStorage.getItem(logoutKey) !== '1'
            && !!session && view.ownerId === session.userId && acceptedOwner.current === session.userId
            && recoveringOwner.current === session.userId && stored?.user?.id === session.userId;
        };
        const result = session ? await updateAlphaRecoveryPassword(config, session, password, isCurrent)
          : { ok: false as const, reason: 'context-changed' as const };
        if (!mounted.current || epoch.current !== current) return;
        setPassword(''); setConfirm('');
        if (!result.ok) {
          if (result.reason === 'context-changed') {
            setRecoveryBlocked(true); acceptedSession.current = null; boundary.current?.bind(null, null); setAccountEmail('');
          } else setMessage(authError(result.code));
          return;
        }
        recoveringOwner.current = null; setMode('login'); setMessage('비밀번호를 변경했습니다.');
        try { if (localStorage.getItem(recoveryKey) === session?.userId) localStorage.removeItem(recoveryKey);
          if(loginOnly)window.location.replace('/alpha'); }
        catch { setMessage('비밀번호는 변경했습니다. 브라우저의 복구 상태를 지우지 못해 다음 로그인에서 다시 확인할 수 있습니다.'); }
        return;
      }
      // FC5 review 2: a new attempt never returns to an earlier Google attempt's place.
      forgetProgramReturn(tabStorage());
      if(gate&&mode==='signup'){
        // The SDK can emit SIGNED_IN before signUp resolves. Wait for the actual
        // returned id before resuming the login or a PKCE callback in another tab.
        signingUp.current=true;
        forgetSignup(localStorage);
        try{
          const {data,error}=await sdk.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:config.redirectUrl}});
          if(error){setMessage(authError(error.code));return;}
          if(data.user?.id&&data.user.identities?.length!==0)rememberSignup(localStorage,data.user.id,Date.now());
          if(data.session)window.location.replace(loginOnly?'/alpha':window.location.pathname);
          else setMessage('이메일이 발송 가능한 계정이면 확인 링크가 도착합니다. 요청한 브라우저에서 열어 주세요.');
          setPassword('');setConfirm('');change(emptyChecks);
        }finally{signingUp.current=false;}
        return;
      }
      const result = mode === 'signup' ? await sdk.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: config.redirectUrl } })
        : mode === 'reset' ? await sdk.auth.resetPasswordForEmail(email.trim(), { redirectTo: config.redirectUrl })
        : await sdk.auth.signInWithPassword({ email: email.trim(), password });
      // Auth success may change the generation. Never render old form results into the new account.
      if (!mounted.current || epoch.current !== current) return;
      setPassword(''); setConfirm('');
      if (result.error) setMessage(authError(result.error.code));
      else if (mode === 'signup' || mode === 'reset') setMessage('이메일이 발송 가능한 계정이면 확인 링크가 도착합니다. 요청한 브라우저에서 열어 주세요.');
    } catch { if (mounted.current && epoch.current === current) setMessage(authError()); }
    finally { if (mounted.current && epoch.current === current) setBusy(false); }
  }
  /** `hostView`: the writing host's documents of this owner as shown now (F4·P3c, 11/9), a document made since the
   *  account snapshot included. */
  async function signOut(hostView?: AlphaLogoutViewOwner) {
    if (!client.current || busy) return;
    // Capture before bind(null) hides the account. Keep this owner across a failed revocation/cleanup retry.
    const ownerId = acceptedOwner.current ?? acceptedSession.current?.userId ?? workspaceSession?.userId;
    if (!logoutViewOwner.current && ownerId) {
      const account = boundary.current?.snapshot().account;
      logoutViewOwner.current = { ownerId, documentIds: account?.ownerId === ownerId
        ? [...account.space.text.documents, ...account.space.text.flows].map(document => document.id) : [] };
    }
    if (ownerId && hostView?.ownerId === ownerId) logoutViewOwner.current = mergeAlphaLogoutViewOwner(logoutViewOwner.current, hostView);
    // Kept until the view cleanup is confirmed: a retry after a reload clears the same folder-map entries.
    keepAlphaLogoutViewOwner(localStorage, logoutViewOwner.current);
    epoch.current++; suppressSession.current = true; setBusy(true); setLogoutPending(true); setMessage('');
    setPassword(''); setConfirm(''); setAccountEmail(''); setWorkspaceSession(null); setWorkspaceOwner(null); boundary.current?.bind(null, null);
    let durableMarker = false;
    try { localStorage.setItem(logoutKey, '1'); durableMarker = true; } catch { /* Still attempt server revocation. */ }
    try {
      const stored = await client.current.auth.getSession();
      // After a reload with logout-pending, only the retained SDK session can identify the retrying owner.
      // The IDs kept at the first attempt come back with it (that owner's only); without a session, the kept owner.
      if (!logoutViewOwner.current && stored.data.session && !stored.data.session.user.is_anonymous)
        logoutViewOwner.current = readAlphaLogoutViewOwner(localStorage, stored.data.session.user.id) ?? { ownerId: stored.data.session.user.id, documentIds: [] };
      if (!logoutViewOwner.current) logoutViewOwner.current = readAlphaLogoutViewOwner(localStorage);
      const tokenToRevoke = stored.data.session?.access_token ?? logoutToken.current;
      // Morning summary (11/23): this browser stops receiving the account's pushes, directly here (no other code is
      // loaded). The server row is left: the next send to the dead endpoint answers 410 and the server removes it.
      // Nothing happens when this browser never turned it on.
      await navigator.serviceWorker?.getRegistration('/alpha/').then(r => r?.pushManager.getSubscription()).then(s => s?.unsubscribe()).catch(() => false);
      // 시각 알림 r2 (Codex P2-1): the TU screens' note of this device (flowme:tu:notifications:<owner>:device) goes too.
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key && /^flowme:tu:notifications:[^:]+:device$/.test(key)) localStorage.removeItem(key);
        }
      } catch { /* the note only shapes a hint line */ }
      if (tokenToRevoke && config) {
        // Revoke before SDK cleanup: this SDK also drops its local session on
        // a server 500, which would otherwise lose reload-safe retry credentials.
        // The closed marker prevents the retained session from showing any data.
        const revoked = await fetch(`${config.url}/auth/v1/logout?scope=local`, { method: 'POST',
          headers: { apikey: config.publishableKey, Authorization: `Bearer ${tokenToRevoke}` },
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
        if (!await isConfirmedAlphaLogout(revoked)) { setMessage('로그아웃을 서버에서 확인하지 못했습니다. 개인 자료는 숨겼습니다. 다시 시도해 주세요.'); return; }
      }
      // Keep the closed marker and retry owner/session until view cleanup is confirmed, including after reload.
      if (!clearAlphaLogoutViewStorage(localStorage, logoutViewOwner.current)) {
        setMessage('이 기기의 보기 설정을 지우지 못했습니다. 개인 자료는 숨겼습니다. 로그아웃을 다시 시도해 주세요.'); return;
      }
      // Server revocation and view cleanup are confirmed above. Remove only the active persisted
      // session before SDK cleanup, so it broadcasts SIGNED_OUT without sending
      // the already-revoked token a second time (the real server returns 403).
      // A storage failure keeps the closed marker and follows the retry path.
      localStorage.removeItem(ALPHA_AUTH_STORAGE_KEY);
      const result = await client.current.auth.signOut({ scope: 'local' });
      if (!mounted.current) return;
      if (result.error) { setMessage('로그아웃을 서버에서 확인하지 못했습니다. 개인 자료는 숨겼습니다. 다시 시도해 주세요.'); return; }
      localStorage.removeItem(recoveryKey); localStorage.removeItem(logoutKey); dropAlphaLogoutViewOwner(localStorage);
      logoutViewOwner.current = null;
      acceptedOwner.current = null; recoveringOwner.current = null;
      logoutToken.current = null;
      suppressSession.current = false; setLogoutPending(false); setMode('login'); setMessage('로그아웃했습니다.');
    } catch { if (mounted.current) setMessage('로그아웃을 완료하지 못했습니다. 연결과 저장소를 확인해 주세요.'); }
    finally {
      if (suppressSession.current) {
        // Keep the SDK's browser-managed refresh/visibility lifecycle intact.
        // A closed marker blocks account reads even if a token is refreshed.
        // With a durable closed marker, retain the SDK session solely for an
        // actual server-revocation retry, including after reload. If the marker
        // could not be stored, remove restorable credentials instead.
        if (!durableMarker) try { localStorage.removeItem(ALPHA_AUTH_STORAGE_KEY); localStorage.removeItem(`${ALPHA_AUTH_STORAGE_KEY}-user`); } catch { /* UI stays closed with a retry action. */ }
      }
      if (mounted.current) setBusy(false);
    }
  }
  async function signInGoogle() {
    if (!client.current || !config || busy || !ready || logoutPending || callbackGate.current !== 'ready') return;
    setBusy(true); setMessage('');
    rememberProgramReturn(tabStorage(), window.location.hash, Date.now());
    try { const result = await client.current.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: config.redirectUrl } }); if (result.error) setMessage(authError(result.error.code)); }
    catch { setMessage(authError()); } finally { if (mounted.current) setBusy(false); }
  }
  const signedIn = !!view.ownerId && !logoutPending;
  const writingSession = workspaceSession && signedIn && mode !== 'new-password' && !recoveryBlocked && callbackPhase === 'ready' ? workspaceSession : null;
  // On the pre-TU page a first, confirmed signup uses its original open RPC.
  // Never auto-create a second workspace for a returning TU user.
  const requestedOpen=useRef<string|null>(null);
  useEffect(()=>onConsentBlock(id=>{
    if(id!==acceptedOwner.current||loginOnly)return;
    allowedOwner.current=null;
    if(!gate){window.location.reload();return;}
    clear(null);
  }),[gate,loginOnly]);
  useEffect(()=>{
    if(gate&&!loginOnly&&cleared&&view.ownerId===cleared&&view.status==='new-account'&&requestedOpen.current===cleared){
      requestedOpen.current=null;
      void boundary.current?.load(true);
    }
  },[gate,loginOnly,cleared,view.ownerId,view.status]);
  if(gate&&showUnderage&&!workspaceSession)return <React.Suspense fallback={null}>
    <Contact locked={false} back={()=>setShowUnderage(false)}/>
  </React.Suspense>;
  if(gate&&config&&writingSession&&cleared!==writingSession.userId){
    const id=writingSession.userId;
    return <React.Suspense fallback={<p role="status">{statuses.checking}</p>}>
      <ConsentSession key={id} config={config} owner={id} startTu={loginOnly} onAccepted={fresh=>{
        if(acceptedOwner.current!==id||suppressSession.current)return;
        if(loginOnly)window.location.replace(landing.current);
        else {
          const session=acceptedSession.current,connection=boundary.current;
          if(!session||session.userId!==id||!connection)return;
          requestedOpen.current=fresh?id:null;
          allowedOwner.current=id;
          connection.bind(id,createAlphaAccountAccess(config,session,writing?.request??fetch));
          clear(id);
          void connection.load();
        }
      }}/>
    </React.Suspense>;
  }
  let legacy: React.ReactNode;
  if (config && workspaceSession && workspaceOwner === workspaceSession.userId && signedIn
    && mode !== 'new-password' && !recoveryBlocked && callbackPhase === 'ready') {
    legacy = writing
      ?legacyTransport?<AlphaWorkspaceLegacyWriting key={workspaceSession.userId} config={config} session={workspaceSession} email={accountEmail} onSignOut={signOut} transport={legacyTransport} privacyContact={privacyContact}/>
        :<p role="alert">기존 작성 연결을 확인하지 못했습니다. 입력을 다른 계정에 옮기지 않았습니다.</p>
      :<AlphaWorkspace key={workspaceSession.userId} config={config} session={workspaceSession} email={accountEmail} onSignOut={signOut} pmWriting={appWriting?'v11-pm/1':undefined} nativeAuthoringEnabled={nativeAuthoringEnabled} readProbe={readProbe} privacyContact={privacyContact} />;
  } else legacy = <main className={styles.page}>
    {/* F6-B1 (11/9, 방향 B): navy on top (the 흐름 마크 and wordmark, one sentence, a Flow 실), the sign-in on a paper sheet. */}
    <header className={styles.header} data-consent-signup={gate&&mode==='signup'||undefined}><a href="/alpha" className={styles.brand}><ProgramFlowMark className={styles.brandMark} />FlowMe</a>
      <p className={styles.tagline}>해 본 사람의 계획을<br /><span>내 일정으로.</span></p>{!(gate&&mode==='signup')&&LOGIN_THREAD}</header>
    <section className={styles.panel} aria-labelledby="alpha-heading">
      {!config ? <><h1 id="alpha-heading">지금은 로그인할 수 없습니다</h1><p>잠시 뒤 다시 시도해 주세요.</p></>
        : logoutPending ? <><h1 id="alpha-heading">로그아웃 확인이 필요합니다</h1><button disabled={busy} onClick={() => void signOut()}>로그아웃 다시 시도</button></>
        : recoveryBlocked ? <>
          <h1 id="alpha-heading">로그인 상태가 바뀌었습니다</h1>
          <p role="status">비밀번호 변경 화면을 닫았습니다. 현재 계정을 확인한 뒤 다시 시도해 주세요.</p>
          <a className={styles.returnLink} href="/alpha">현재 계정 확인</a>
        </>
        : callbackPhase !== 'ready' ? <>
          <h1 id="alpha-heading">{callbackPhase === 'pending' ? '이메일 링크 확인 중…' : '이메일 링크 확인 실패'}</h1>
          <p role="status" aria-live="polite">{callbackPhase === 'pending' ? '확인을 마칠 때까지 잠시 기다려 주세요.' : callbackFailure}</p>
          {callbackPhase === 'failed' && <a className={styles.returnLink} href="/alpha">FlowMe로 돌아가기</a>}
        </>
        : signedIn && mode !== 'new-password' ? <>
          <h1 id="alpha-heading">내 계정</h1><p className={styles.identity}>{accountEmail}</p>
          {view.status === 'new-account' && <><h2>처음 오셨네요</h2><p>빈 공간을 만들고 시작합니다.</p><button onClick={() => void boundary.current?.load(true)}>빈 개인공간 만들기</button></>}
          {view.status === 'ready' && <><h2>개인공간 연결을 확인했습니다</h2><button className={styles.secondary} onClick={() => void boundary.current?.load()}>개인공간 열기</button></>}
          {['unavailable', 'invalid', 'session-expired'].includes(view.status) && <button onClick={() => void boundary.current?.load()}>계정 다시 확인</button>}
          <button className={styles.secondary} disabled={busy} onClick={() => void signOut()}>로그아웃 · 계정 바꾸기</button>
        </> : <>
          <h1 id="alpha-heading">{headings[mode]}</h1>
          {google && mode === 'login' && <button className={styles.secondary} disabled={!ready || busy} onClick={() => void signInGoogle()}>Google로 계속</button>}
          <form onSubmit={event => void submit(event)}
            onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
            onKeyDown={event=>{if(gate&&event.key==='Enter'&&(composing.current||event.nativeEvent.isComposing||event.keyCode===229))event.preventDefault();}}>
            {mode !== 'new-password' && <label>이메일<input name="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} disabled={busy || !hydrated} /></label>}
            {mode !== 'reset' && <label>{mode === 'new-password' ? '새 비밀번호' : '비밀번호'}<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? 1 : 8} value={password} onChange={e => setPassword(e.target.value)} disabled={busy || !hydrated} /></label>}
            {(mode === 'signup' || mode === 'new-password') && <label>비밀번호 확인<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={e => setConfirm(e.target.value)} disabled={busy || !hydrated} /></label>}
            {gate&&mode==='signup'&&<ConsentFields value={checks} onChange={change} variant="email" disabled={!hydrated||busy}/>}
            <button type="submit" disabled={!ready || busy || gate&&mode==='signup'&&(!checks.age||!checks.terms)}>{busy ? '확인 중…' : mode === 'reset' ? '복구 이메일 요청' : gate&&mode==='signup'?'가입하기':headings[mode]}</button>
          </form>
          <nav className={styles.actions} aria-label="로그인 방법">
            {mode === 'login' ? <><button className={styles.link} disabled={busy} onClick={() => changeMode('signup')}>이메일로 가입</button><button className={styles.link} disabled={busy} onClick={() => changeMode('reset')}>비밀번호 찾기</button></>
              : mode === 'new-password' ? <button className={styles.link} disabled={busy} onClick={() => void signOut()}>로그아웃</button>
              : <button className={styles.link} disabled={busy} onClick={() => changeMode('login')}>로그인으로 돌아가기</button>}
          </nav>
          {gate&&mode==='login'&&<PolicyLinks/>}
        </>}
      {(!recoveryBlocked && callbackPhase === 'ready' || logoutPending || !config) && <div className={styles.status} role="status" aria-live="polite">{message || statuses[view.status] || ''}</div>}
      {/* R7: what is stored and who sees it, under the sign-in, once the server names the contact address. */}
      {!gate&&privacyAddress && <p className={styles.privacy}><ProgramIcon name="info" size={16} /><span>저장과 공개 안내</span><button type="button" className={styles.privacyMore} aria-label="저장과 공개 안내 자세히" onClick={() => setPrivacyOpen(true)}>자세히</button></p>}
    </section>
    {privacyOpen && privacyAddress && <AlphaPrivacyNotice contact={privacyAddress} onClose={() => setPrivacyOpen(false)} />}
  </main>;
  // The isolated app candidate opts in through appWriting; other callers keep
  // the existing legacy or explicitly injected writing branch.
  // The opt-in child remains mounted across Auth events so a dirty owner can
  // refuse retirement; it re-verifies the supplied session through the reader.
  if (writingSession) openedWriting.current = true;
  const workspace = config && appWriting && !writing && openedWriting.current
    ? <AlphaWritingBoundary><React.Suspense fallback={<p role="status">{statuses.checking}</p>}><AccountWriting config={config} session={writingSession} email={accountEmail} onSignOut={signOut} legacy={legacy}/></React.Suspense></AlphaWritingBoundary>
    : config && writing ? <AlphaAuthenticatedWritingWorkspace config={config} session={writingSession} ports={writing} email={accountEmail} onSignOut={signOut} legacy={legacy}/> : legacy;
  return <AlphaOfficialActorsProvider config={config} session={writingSession} request={writing?.request}>{workspace}</AlphaOfficialActorsProvider>;
}
