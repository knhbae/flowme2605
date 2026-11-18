import type { MigrationArchive,MigrationChanges,MigrationInfo,MigrationRequest,MigrationSource } from '../../../../lib/flow/task-unit/migration/session';
import type { ReviewReason,Destination } from '../../../../lib/flow/task-unit/migration/types';
import type { TuJson } from '../../../../lib/flow/task-unit/model/types';
export type MigrationSend=(request:MigrationRequest)=>Promise<unknown>;
export const root='/alpha/tu/migration';
export const reasons:Record<ReviewReason,string>={
  'bad-date-header':'날짜 머리줄의 날짜를 읽을 수 없습니다.','scope-mismatch':'글에 적힌 폴더와 저장된 폴더가 다릅니다.',
  'subtask-with-date':'하위 할 일에 다른 날짜가 적혀 있습니다.','bad-property':'날짜나 시간 같은 값을 읽을 수 없습니다.',
  'due-before-date':'마감이 하는 날보다 앞섭니다.','no-place-text':'날짜나 폴더가 없는 글입니다.',
  'continuation-unmatched':'이어 쓴 할 일을 찾을 수 없습니다.','repeat-off':'반복이 꺼져 있습니다.',
  'link-differs':'연결한 줄의 날짜나 폴더가 원래 할 일과 다릅니다.','folder-name-ambiguous':'어느 폴더인지 정해야 합니다.',
  'device-leftover':'이 기기에만 남아 있던 글입니다.'
};
export const destinations:Record<Destination,string>={task:'할 일',subtask:'하위 할 일','task-memo':'할 일 메모','day-memo':'그날의 메모','day-record':'날짜별 진행 기록',folder:'폴더',repeat:'반복',field:'할 일 속성',review:'확인할 것',none:'예전 글에 보관'};
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const string=(x:unknown):x is string=>typeof x==='string';
const nat=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const doc=(x:unknown)=>record(x)&&string(x.id)&&string(x.title)&&Array.isArray(x.lines)&&x.lines.every(l=>record(l)&&string(l.id)&&string(l.text));
const ref=(x:unknown)=>record(x)&&string(x.doc_id)&&nat(x.line_index)&&string(x.raw)&&string(x.line_id);
export class MigrationRefusal extends Error{}
export function migrationClient(send:MigrationSend){
  async function value(request:MigrationRequest){
    const reply=await send(request);
    if(!record(reply)||typeof reply.ok!=='boolean')throw Error('invalid-response');
    if(!reply.ok)throw new MigrationRefusal(typeof reply.reason==='string'?reply.reason:'unavailable');
    return reply.value;
  }
  return {
    async info(){const v=await value({kind:'info'});if(!record(v)||!['legacy','moved','returned'].includes(String(v.state))||typeof v.canReturn!=='boolean'||!nat(v.epoch)||!nat(v.cursor)||!(v.id===null||string(v.id))||!(v.returnUntil===null||string(v.returnUntil)&&Number.isFinite(Date.parse(v.returnUntil)))||!(v.counts===null||record(v.counts)&&['tasks','folders','dayMemos','review'].every(k=>nat((v.counts as Record<string,unknown>)[k])))||(v.openReviews!==undefined&&!nat(v.openReviews)))throw Error('invalid-response');return v as MigrationInfo;},
    async source(){const v=await value({kind:'source'});if(!record(v)||!record(v.account)||!record(v.account.space)||!record(v.account.space.text)||!Array.isArray(v.account.space.text.documents)||!v.account.space.text.documents.every(doc)||!Array.isArray(v.account.space.text.flows)||!v.account.space.text.flows.every(doc)||!Array.isArray(v.account.space.text.folders)||typeof v.sourceToken!=='string'||!nat(v.revision))throw Error('invalid-response');return v as MigrationSource;},
    async archive(){const v=await value({kind:'archive'});if(!record(v)||typeof v.id!=='string'||!Array.isArray(v.documents)||!v.documents.every(doc)||!Array.isArray(v.reviews)||!v.reviews.every(r=>ref(r)&&Object.hasOwn(reasons,r.reason)&&string(r.id)&&['open','kept','resolved'].includes(r.state))||!Array.isArray(v.ledger)||!v.ledger.every(l=>ref(l)&&Object.hasOwn(destinations,l.dest))||!Array.isArray(v.folders)||!v.folders.every(f=>record(f)&&string(f.id)&&string(f.title)))throw Error('invalid-response');return v as MigrationArchive;},
    async changes(){const v=await value({kind:'changes'});if(!record(v)||typeof v.text!=='string'||typeof v.digest!=='string'||typeof v.cursor!=='number'||typeof v.id!=='string')throw Error('invalid-response');return v as MigrationChanges;},
    write:(request:Extract<MigrationRequest,{kind:'commit'|'review'|'return'|'device'}>)=>value(request)
  };
}
export type MigrationClient=ReturnType<typeof migrationClient>;
export function downloadText(name:string,text:string,type='text/plain;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);
  try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
export function originalLink(origin:TuJson){
  if(!record(origin)||!record(origin.legacy))return null;
  const {doc_id,line_index}=origin.legacy;
  if(typeof doc_id!=='string'||typeof line_index!=='number'||!Number.isSafeInteger(line_index)||line_index<0)return null;
  return root+'?'+new URLSearchParams({view:'archive',doc:doc_id,line:String(line_index)});
}
export function returnDate(info:MigrationInfo){return info.returnUntil?new Date(info.returnUntil).toLocaleDateString('ko-KR',{month:'long',day:'numeric',timeZone:'Asia/Seoul'}):'';}
export function errorMessage(error:unknown){
  const reason=error instanceof Error?error.message:'';
  if(/stale|changed|mismatch|digest|revision|source-token/.test(reason))return '그동안 글이 바뀌었습니다. 다시 읽고 내용을 확인해 주세요.';
  if(reason==='unsent')return '이 기기에 아직 보내지 않은 글이 있습니다. 오늘 화면에서 저장 상태를 확인해 주세요.';
  if(reason==='unauthenticated'||reason==='session-changed')return '로그인한 계정을 다시 확인해 주세요.';
  if(reason==='not-enabled')return '이 계정에서는 아직 옮기기를 사용할 수 없습니다.';
  if(reason==='return-closed')return '옛 화면의 글쓰기가 닫혔습니다. 예전 글은 계속 볼 수 있습니다.';
  if(/expir|window/.test(reason))return '옛 화면으로 돌아갈 수 있는 기한이 지났습니다.';
  if(error instanceof MigrationRefusal)return '요청을 마치지 못했습니다. 내용을 다시 확인해 주세요.';
  return '서버 응답을 확인하지 못했습니다. 연결한 뒤 다시 확인해 주세요.';
}
