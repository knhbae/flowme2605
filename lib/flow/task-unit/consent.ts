export const CONSENT_PREVIEW_HEADER = 'X-FlowMe-Consent-Preview';
export const CONSENT_REQUIRED = 428;
export const CONSENT_LOCKED = 423;

export class ConsentBlocked extends Error {
  constructor(readonly locked:boolean) {
    super(locked ? 'consent-locked' : 'consent-required');
  }
}

// Per-tab notifications are for closing UI and senders, never for granting access.
type Listener=(owner:string,block:ConsentBlocked)=>void;
const listeners=new Set<Listener>();
export function onConsentBlock(listener:Listener) {
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function checkConsentResponse(owner:string,status:number) {
  if(status!==CONSENT_REQUIRED && status!==CONSENT_LOCKED)return;
  const block=new ConsentBlocked(status===CONSENT_LOCKED);
  for(const listener of listeners)listener(owner,block);
  throw block;
}

export const TERMS_VERSION = '1판';
export type ConsentState = 'new' | 'existing' | 'accepted' | 'locked';
export type ConsentRequest =
  | {kind:'status' | 'lock'}
  | {kind:'accept';ageOk:true;terms:true;termsVersion:typeof TERMS_VERSION};

export function isConsentState(value:unknown):value is ConsentState {
  return value === 'new' || value === 'existing' || value === 'accepted' || value === 'locked';
}
export function isConsentRequest(value:unknown):value is ConsentRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const body=value as Partial<ConsentRequest>;
  const size=Object.keys(value).length;
  if (body.kind==='accept') return size===4 && body.ageOk===true && body.terms===true && body.termsVersion===TERMS_VERSION;
  return size===1 && (body.kind==='status' || body.kind==='lock');
}
export const acceptance = (): ConsentRequest => ({kind:'accept',ageOk:true,terms:true,termsVersion:TERMS_VERSION});

// The PKCE link may open in another tab of this profile. Only a successful signUp result
// can stage the checkboxes. This hint never grants access, even in the original tab.
const key='flowme:signup:pending';
export function rememberSignup(storage:Storage, owner:string, now:number) {
  storage.setItem(key,JSON.stringify({owner,version:TERMS_VERSION,at:now}));
}
export function signupPending(storage:Storage, owner:string, now:number) {
  try {
    const item=JSON.parse(storage.getItem(key)??'null');
    return item?.owner===owner && item.version===TERMS_VERSION && Number.isSafeInteger(item.at)
      && now>=item.at && now-item.at<3600000;
  } catch { return false; }
}
export function forgetSignup(storage:Storage, owner?:string) {
  try {
    if (!owner || JSON.parse(storage.getItem(key)??'null')?.owner===owner) storage.removeItem(key);
  } catch { /* An unavailable hint can never substitute for the server record. */ }
}
