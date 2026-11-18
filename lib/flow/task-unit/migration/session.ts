import { sha256Sync } from '../../integrated-poc/sha256-sync';
import { planMigration } from './plan';
import type { Answers, Checks, MigrationAccount, MigrationPlan, Review } from './types';

export type DeviceLine={doc_id:string;line_index:number;raw:string};
export type MigrationSource={account:MigrationAccount;revision:number;sourceToken:string;canProceedWithUnreadDevice?:boolean};
export type ReviewDecision={kind:'keep'}|{kind:'memo'}|{kind:'day';day:string}|{kind:'folder';folderId:string};
export type SavedReview=Review & {state:'open'|'kept'|'resolved';source:'device'|'migration';resolution:ReviewDecision|null};
export type MigrationInfo={
  state:'legacy'|'moved'|'returned';epoch:number;cursor:number;id:string|null;
  movedCount?:number;openReviews?:number;returnUntil:string|null;canReturn:boolean;legacyClosed?:boolean;counts:MigrationPlan['counts']|null;
};
export type MigrationResponse<T>={ok:true;value:T}|{ok:false;reason:string};
export type MigrationRequest={kind:'source'|'info'|'archive'|'changes'}|
  {kind:'commit';id:string;expectedRevision:number;sourceToken:string;previewDigest:string;answers:Answers;deviceLines:DeviceLine[]}|
  {kind:'return';id:string;expectedCursor:number;exportDigest:string}|
  {kind:'review';id:string;reviewId:string;decision:ReviewDecision}|
  {kind:'device';id:string;lines:DeviceLine[]};
export type MigrationArchive={id:string;documents:{id:string;title:string;lines:{id:string;text:string}[]}[];
  ledger:MigrationPlan['ledger'];reviews:SavedReview[];folders:{id:string;title:string}[]};
export type MigrationChanges={id:string;cursor:number;text:string;digest:string};
export type VerifiedCommit=Extract<MigrationRequest,{kind:'commit'}> & {rulesVersion:1;plan:MigrationPlan;checks:Checks;rows:Record<string,Record<string,unknown>[]>};
/** Stable representation of the validated JSON wire value, including large migration ledgers. */
export function migrationText(value:unknown):string {
  return JSON.stringify(value,(_key,part)=>part && typeof part==='object' && !Array.isArray(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key=>[key,part[key]])) : part);
}
export const digest=(value:unknown)=>sha256Sync(migrationText(value));

export function previewSource(source:MigrationSource,answers:Answers,deviceLines:DeviceLine[]) {
  const result=planMigration(source.account,answers,1);
  if(result.status!=='preview')return result;
  const previewDigest=digest({rules:1,revision:source.revision,sourceToken:source.sourceToken,answers,deviceLines,plan:result.plan});
  return {...result,previewDigest};
}
export function freezeDocuments(account:MigrationAccount):MigrationArchive['documents'] {
  return [...account.space.text.documents,...account.space.text.flows].map(doc=>({
    id:doc.id,title:doc.title,lines:doc.lines.map(l=>({id:l.id,text:l.text})),
  }));
}
