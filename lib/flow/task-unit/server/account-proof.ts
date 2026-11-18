import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from 'node:crypto';
export type ExportChoice='downloaded'|'skip';
export type ErasureCounts={tasks:number;folders:number;repeats:number;dayMemos:number;publishedFlows:number;legacyDocuments:number};
export type Boundary={owner:string;session:string;epoch:number;cursor:number;legacyRevision:number;sourceFence:string;counts:ErasureCounts};
type Claim=Boundary & {exportChoice:ExportChoice;issued:number;nonce:string};
export const confirmWindowMs=5*60*1000;
export const statusWindowMs=24*60*60*1000;
export class AccountError extends Error{}
export function requireAccount(ok:unknown,reason:string):asserts ok{if(!ok)throw new AccountError(reason);}
export const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const uint=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>=0;
const keys=['tasks','folders','repeats','dayMemos','publishedFlows','legacyDocuments'] as const;
export function validBoundary(x:unknown):x is Boundary{
  if(!x||typeof x!=='object')return false;
  const r=x as Boundary;
  return uuid(r.owner)&&uuid(r.session)&&uint(r.epoch)&&uint(r.cursor)&&Number.isSafeInteger(r.legacyRevision)&&r.legacyRevision>=-1&&typeof r.sourceFence==='string'&&/^[0-9a-f]{64}$/.test(r.sourceFence)
    &&r.counts!==null&&typeof r.counts==='object'&&Object.keys(r.counts).length===keys.length&&keys.every(k=>uint(r.counts[k]));
}
export function makeTicket(boundary:Boundary,choice:ExportChoice,key:Buffer,now:number){
  requireAccount(validBoundary(boundary),'unavailable');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',ticketKey(key),iv);
  const claim:Claim={...boundary,exportChoice:choice,issued:now,nonce:randomBytes(32).toString('hex')};
  const raw=Buffer.concat([cipher.update(JSON.stringify(claim),'utf8'),cipher.final()]);
  return 'e1.'+Buffer.concat([iv,cipher.getAuthTag(),raw]).toString('base64url');
}
function ticketKey(secret:Buffer){return createHmac('sha256',secret).update('flowme-tu-erasure-ticket/1').digest();}
export function openTicket(proof:string,key:Buffer,now:number,mode:'delete'|'status'):Claim{
  requireAccount(/^e1\.[A-Za-z0-9_-]{100,2400}$/.test(proof),'invalid');
  let claim:Claim;
  try{
    const sealed=Buffer.from(proof.slice(3),'base64url');if(sealed.toString('base64url')!==proof.slice(3))throw Error();
    const dec=createDecipheriv('aes-256-gcm',ticketKey(key),sealed.subarray(0,12));
    dec.setAuthTag(sealed.subarray(12,28));
    claim=JSON.parse(Buffer.concat([dec.update(sealed.subarray(28)),dec.final()]).toString('utf8'));
  }catch{throw new AccountError('invalid');}
  requireAccount(validBoundary(claim)&&uint(claim.issued)&&typeof claim.nonce==='string'&&/^[a-f0-9]{64}$/.test(claim.nonce)&&['downloaded','skip'].includes(claim.exportChoice),'invalid');
  requireAccount(now>=claim.issued&&now-claim.issued<=(mode==='delete'?confirmWindowMs:statusWindowMs),'expired');
  return claim;
}
export function receiptKey(proof:string){return createHash('sha256').update('flowme-tu-erasure-receipt/1\n'+proof).digest('hex');}
export function ownerTag(owner:string,proof:string){return createHash('sha256').update('tu-account-erasure:v1\n'+owner+'\n'+proof).digest('hex');}
export function rpcSignature(key:Buffer,subject:string,mode:'delete'|'status',raw:string){
  return createHmac('sha256',key).update(subject+'\nflowme-tu-account-'+mode+'/1\n'+raw).digest('hex');
}
