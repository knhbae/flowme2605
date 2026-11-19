import { programIdentifier } from '../../integrated-poc/program-data';
import { isTuDate } from '../compute/dates';
import type { Answers } from '../migration/types';
import type { DeviceLine,MigrationRequest,ReviewDecision } from '../migration/session';
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const hasOnly=(o:Record<string,unknown>,names:string[])=>Object.keys(o).every(k=>names.includes(k));
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=160&&!/[\u0000-\u001f\uD800-\uDFFF]/u.test(x);
const digest=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const nonneg=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
function answers(x:unknown):x is Answers {
  if(!object(x)||!hasOnly(x,['documents','partialDuplicates','pendingFolders','mergeFolders']))return false;
  if(x.pendingFolders!==undefined&&x.pendingFolders!=='match'&&x.pendingFolders!=='keep-without')return false;
  if(x.documents!==undefined&&(!Array.isArray(x.documents)||x.documents.length>20000||!x.documents.every(d=>
    object(d)&&hasOnly(d,['pair','keep'])&&Array.isArray(d.pair)&&d.pair.length===2&&d.pair.every(programIdentifier)&&programIdentifier(d.keep))))return false;
  if(x.partialDuplicates!==undefined&&(!Array.isArray(x.partialDuplicates)||x.partialDuplicates.length>20000||!x.partialDuplicates.every(d=>
    object(d)&&hasOnly(d,['pair','keep'])&&Array.isArray(d.pair)&&d.pair.length===2&&d.pair[0]!==d.pair[1]&&
    d.pair.every(programIdentifier)&&(d.keep==='once'||d.keep==='both'))))return false;
  return x.mergeFolders===undefined||(Array.isArray(x.mergeFolders)&&x.mergeFolders.length<=10000&&x.mergeFolders.every(m=>object(m)&&hasOnly(m,['from','into'])&&programIdentifier(m.from)&&programIdentifier(m.into)));
}
function device(x:unknown):x is DeviceLine[] {
  return Array.isArray(x)&&x.length<=20000&&x.every(l=>object(l)&&hasOnly(l,['doc_id','line_index','raw'])&&programIdentifier(l.doc_id)&&nonneg(l.line_index)&&typeof l.raw==='string'&&l.raw.length<=300000&&!/[\u0000\uD800-\uDFFF]/u.test(l.raw));
}
function decision(x:unknown):x is ReviewDecision {
  return object(x)&&((x.kind==='keep'||x.kind==='memo')&&hasOnly(x,['kind'])||
    x.kind==='day'&&hasOnly(x,['kind','day'])&&typeof x.day==='string'&&isTuDate(x.day)||
    x.kind==='folder'&&hasOnly(x,['kind','folderId'])&&id(x.folderId));
}
export function validMigrationRequest(x:unknown):x is MigrationRequest {
  if(!object(x))return false;
  switch(x.kind){
    case 'info':case 'source':case 'archive':case 'changes':return hasOnly(x,['kind']);
    case 'commit':return hasOnly(x,['kind','id','expectedRevision','sourceToken','previewDigest','answers','deviceLines'])&&uuid(x.id)&&nonneg(x.expectedRevision)&&digest(x.sourceToken)&&digest(x.previewDigest)&&answers(x.answers)&&device(x.deviceLines);
    case 'return':return hasOnly(x,['kind','id','expectedCursor','exportDigest'])&&uuid(x.id)&&nonneg(x.expectedCursor)&&digest(x.exportDigest);
    case 'device':return hasOnly(x,['kind','id','lines'])&&uuid(x.id)&&device(x.lines);
    case 'review':return hasOnly(x,['kind','id','reviewId','decision'])&&uuid(x.id)&&id(x.reviewId)&&decision(x.decision);
    default:return false;
  }
}
