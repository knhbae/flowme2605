import {detailDraftPrefix,pendingDetailOpsKey} from './detail-draft-key';
import {ALPHA_AUTH_STORAGE_KEY} from '../../integrated-poc/alpha-auth/config';

export type ExportChoice='downloaded'|'skip';
export type ErasureRequest={kind:'prepare';exportChoice:ExportChoice}|{kind:'text';proof?:string}|{kind:'delete';proof:string;confirmation:'지우기'}|{kind:'status';proof:string};
export type LegacyTextDocument={title:string;text:string};
export type ErasureCounts={tasks:number;folders:number;repeats:number;dayMemos:number;publishedFlows:number;legacyDocuments:number};
export type PreparedErasure={proof:string;expiresAt:string;epoch:number;cursor:number;counts:ErasureCounts};
export type ErasureTicket={owner:string;proof:string;expiresAt:string};
export type ErasureCall=(request:ErasureRequest,signal:AbortSignal)=>Promise<unknown>;
type StoragePort=Pick<Storage,'length'|'key'|'getItem'|'removeItem'|'setItem'>;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const ownerId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(v);
const proofText=(v:unknown):v is string=>typeof v==='string'&&v.length>=24&&v.length<=8192;
const n=(v:unknown)=>Number.isSafeInteger(v)&&(v as number)>=0;
const value=(reply:unknown)=>{
  if(!record(reply)||reply.ok!==true||!record(reply.value))throw Error(record(reply)&&typeof reply.reason==='string'?reply.reason:'invalid-response');
  return reply.value;
};
export function prepared(reply:unknown):PreparedErasure{
  const v=value(reply),counts=v.counts;
  if(!proofText(v.proof)||typeof v.expiresAt!=='string'||!Number.isFinite(Date.parse(v.expiresAt))||!n(v.epoch)||!n(v.cursor)||!record(counts)||
    !['tasks','folders','repeats','dayMemos','publishedFlows','legacyDocuments'].every(k=>n(counts[k])))throw Error('invalid-response');
  return {proof:v.proof,expiresAt:v.expiresAt,epoch:v.epoch as number,cursor:v.cursor as number,counts:counts as ErasureCounts};
}
export function currentLegacyText(reply:unknown,owner:string,version:{epoch:number;cursor:number}):LegacyTextDocument[]{
  const v=value(reply);
  if(v.owner!==owner)throw Error('session-changed');
  if(v.epoch!==version.epoch||v.cursor!==version.cursor)throw Error('changed');
  if(!Array.isArray(v.documents)||!v.documents.every(d=>record(d)&&typeof d.title==='string'&&typeof d.text==='string'))throw Error('invalid-response');
  return v.documents as LegacyTextDocument[];
}
export async function erasureTag(owner:string,proof:string){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('tu-account-erasure:v1\n'+owner+'\n'+proof));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
export async function confirmedOwner(ticket:ErasureTicket,reply:unknown){
  const v=value(reply);
  if(v.state==='unconfirmed')return false;
  if(!ownerId(ticket.owner)||!proofText(ticket.proof)||v.state!=='deleted'||typeof v.ownerTag!=='string'||v.ownerTag!==await erasureTag(ticket.owner,ticket.proof))throw Error('receipt-mismatch');
  return true;
}
export const ticketKey=(owner:string)=>'flowme:tu:account-erasure:'+owner;
export const tabTicketKey='flowme:tu:account-erasure:current-tab';
export function readTicket(raw:string|null):ErasureTicket|null{
  if(raw===null)return null;
  try{const t:unknown=JSON.parse(raw);return record(t)&&ownerId(t.owner)&&proofText(t.proof)&&typeof t.expiresAt==='string'&&Number.isFinite(Date.parse(t.expiresAt))?{owner:t.owner,proof:t.proof,expiresAt:t.expiresAt}:null;}catch{return null;}
}
export function rememberTicket(ticket:ErasureTicket,local:StoragePort,tab:StoragePort){
  if(!readTicket(JSON.stringify(ticket)))throw Error('bad-ticket');
  const raw=JSON.stringify(ticket);local.setItem(ticketKey(ticket.owner),raw);tab.setItem(tabTicketKey,raw);
  if(local.getItem(ticketKey(ticket.owner))!==raw||tab.getItem(tabTicketKey)!==raw)throw Error('storage-failed');
}
export function currentTicket(owner:string|null,local:StoragePort,tab:StoragePort){
  const saved=readTicket(owner?local.getItem(ticketKey(owner)):tab.getItem(tabTicketKey));
  return saved&&(!owner||saved.owner===owner)?saved:null;
}
function ownedKey(owner:string,key:string,scope:'local'|'tab'){
  const alpha='flow:poc:personal-workspace:v1:',encoded=encodeURIComponent(owner),m1=alpha+'alpha-m1:'+encoded;
  if(scope==='tab')return key.startsWith('flowme:take:write:'+owner+':')||key.startsWith(alpha+'alpha-ui-recovery:v1:'+encoded+':')||
    key.startsWith(alpha+'alpha-m3:recovery:')&&key.endsWith(':'+encodeURIComponent(m1));
  const lines='flowme:tu:lines:'+owner;
  return key===lines||key===lines+'|v'||key.startsWith(lines+'|entry|')||
    ['day-memo','notifications','migration-banner'].some(prefix=>key.startsWith('flowme:tu:'+prefix+':'+owner+':'))||
    key===m1||key.startsWith(alpha+'alpha-ui-recovery-keep:v3:'+encoded+':');
}
function clearOwned(storage:StoragePort,owner:string,scope:'local'|'tab'){
  const keys:string[]=[];
  for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k&&ownedKey(owner,k,scope))keys.push(k);}
  for(const key of keys)storage.removeItem(key);
}
function sessionOwner(raw:string|null):string|null{
  if(raw===null)return null;
  try{const s=JSON.parse(raw);return typeof s?.user?.id==='string'?s.user.id:null;}catch{return null;}
}
/** The shared auth slot may already contain a newly signed-in account. Never sign that account out. */
export function removeOwnerSession(storage:StoragePort,owner:string){
  for(const key of [ALPHA_AUTH_STORAGE_KEY+'-user',ALPHA_AUTH_STORAGE_KEY]){
    const raw=storage.getItem(key);
    if(sessionOwner(raw)===owner&&storage.getItem(key)===raw)storage.removeItem(key);
  }
}
export function removeOwnerDb(factory:IDBFactory,owner:string){
  return new Promise<void>((resolve,reject)=>{
    const request=factory.deleteDatabase('flowme-tu-'+owner);
    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(Error('device-failed'));
    request.onblocked=()=>reject(Error('device-blocked'));
  });
}
export function readOwnerDeviceId(factory:IDBFactory,owner:string):Promise<string|undefined>{
  return new Promise((resolve,reject)=>{
    const request=factory.open('flowme-tu-'+owner);
    let missing=false;
    request.onupgradeneeded=event=>{missing=event.oldVersion===0;request.transaction?.abort();};
    request.onerror=()=>missing?resolve(undefined):reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      try {
        const tx=db.transaction('meta'), device=tx.objectStore('meta').get('deviceId');
        tx.oncomplete=()=>{db.close();resolve(device.result?.value);};
        tx.onabort=()=>{db.close();reject(tx.error);};
      } catch (error) {db.close();reject(error);}
    };
  });
}
export async function finishLocalErasure(ticket:ErasureTicket,reply:unknown,ports:{close:(owner:string)=>void;readDeviceId?:(owner:string)=>Promise<string|undefined>;removeDb:(owner:string)=>Promise<void>;local:StoragePort;tab:StoragePort}){
  if(!await confirmedOwner(ticket,reply))return false;
  ports.close(ticket.owner);
  const device=await ports.readDeviceId?.(ticket.owner);
  if(device)ports.local.removeItem(pendingDetailOpsKey(device));
  const prefix=detailDraftPrefix(ticket.owner);
  for(let i=ports.local.length-1;i>=0;i--){
    const key=ports.local.key(i);
    if(key?.startsWith(prefix))ports.local.removeItem(key);
  }
  await ports.removeDb(ticket.owner);
  clearOwned(ports.local,ticket.owner,'local');clearOwned(ports.tab,ticket.owner,'tab');
  removeOwnerSession(ports.local,ticket.owner);
  return true;
}

