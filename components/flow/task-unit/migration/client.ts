import type { MigrationArchive,MigrationChanges,MigrationInfo,MigrationRequest,MigrationSource } from '../../../../lib/flow/task-unit/migration/session';
import type { ReviewReason,Destination } from '../../../../lib/flow/task-unit/migration/types';
import type { TuJson } from '../../../../lib/flow/task-unit/model/types';
export type MigrationSend=(request:MigrationRequest)=>Promise<unknown>;
export const root='/alpha/migration';
export const reasons:Record<ReviewReason,string>={
  'bad-date-header':'날짜 머리줄의 날짜를 읽을 수 없습니다.','scope-mismatch':'글에 적힌 폴더와 저장된 폴더가 다릅니다.',
  'subtask-with-date':'하위 할 일에 다른 날짜가 적혀 있습니다.','bad-property':'날짜나 시간 같은 값을 읽을 수 없습니다.',
  'due-before-date':'마감이 하는 날보다 앞섭니다.','no-place-text':'날짜나 폴더가 없는 글입니다.',
  'continuation-unmatched':'이어 쓴 할 일을 찾을 수 없습니다.','repeat-off':'반복이 꺼져 있습니다.',
  'link-differs':'연결한 줄의 날짜나 폴더가 원래 할 일과 다릅니다.','folder-name-ambiguous':'어느 폴더인지 정해야 합니다.',
  'device-leftover':'이 기기에만 남아 있던 글입니다.',
  'duplicate-folder':'겹친 두 할 일의 폴더가 다릅니다. 어느 폴더에 둘지 확인해 주세요.',
  'legacy-order-preserved':'같은 날짜와 폴더의 할 일은 예전 순서로 옮깁니다. 옛 목록 전체는 예전 글에 보관합니다.',
  'repeat-history-preserved':'새 반복 일정에 연결할 수 없는 완료 날짜입니다. 예전 글에 기록을 보관합니다.',
  'legacy-settings-preserved':'옛 화면에서 쓰던 연결이나 설정입니다. 예전 글에서 원본을 볼 수 있습니다.',
  'superseded-property':'같은 항목에 값이 여러 개 적혀 있습니다. 앞에 적은 값은 할 일 메모에 남습니다.',
  'progress-differs':'이어 쓴 줄의 진행률을 그날의 기록에 그대로 적용할 수 없어 원문에 남겼습니다.',
  'time-needs-date':'날짜 없이 적은 시간입니다. 예전 글에서 적어 둔 시간을 확인할 수 있습니다.',
  'long-memo':'한 줄이 메모에 담을 수 있는 길이를 넘습니다. 이 줄은 예전 글에 그대로 보관합니다.',
  'missing-linked-task':'이 줄이 가리키는 할 일은 옮길 목록에 없습니다. 연결된 줄의 원문을 남깁니다.',
  'unattached-subcheck':'어느 할 일에 속하는지 확인할 수 없는 줄입니다. 예전 글에 원문을 남깁니다.',
  'legacy-series-preserved':'반복 규칙과 지난 회차는 예전 글에 보관합니다. 새 화면에서 자동으로 반복되지 않습니다.'
};
const migrationIssues:Record<string,string>={
  'unknown-rules-version':'이 글에 필요한 옮기기 규칙을 지원하지 않습니다.',
  'invalid-v11':'문서의 줄과 저장된 할 일 정보를 맞출 수 없습니다.',
  'invalid-space':'예전 문서의 보관 정보나 실행 목록을 읽을 수 없습니다.',
  'invalid-answers':'함께 적용할 수 없는 선택입니다. 문서나 폴더 선택을 확인해 주세요.',
  'legacy-series':'예전 반복 일정의 규칙이나 연결된 할 일을 확인할 수 없습니다.',
  'recurrence-plans':'저장된 반복 계획의 규칙이나 항목을 읽을 수 없습니다.',
  'unsupported-recurrence-execution':'반복 기록에 읽을 수 없는 날짜나 회차 정보가 있습니다.',
  'legacy-execution-adapter-required':'예전 방식으로 저장한 실행 순서나 문서 연결이 있습니다.',
  'invalid-timeline-order':'저장된 할 일 순서를 읽을 수 없습니다.',
  'source-text-not-representable':'문서나 폴더에 새 화면이 저장할 수 없는 문자가 있습니다.',
  'invalid-flow-copy':'가져온 Flow의 항목 목록을 읽을 수 없습니다.',
  'flow-copy-adapter-required':'가져온 Flow의 설정이나 수정한 항목을 그대로 옮길 수 없습니다.',
  'unmapped-flow-item':'가져온 Flow의 항목과 원문 줄을 연결할 수 없습니다.',
  'unmapped-flow-document':'Flow 문서가 어느 가져오기 기록에 속하는지 찾을 수 없습니다.',
  'unmapped-repeat-history':'반복을 끝낸 기록에 해당하는 원문 줄을 찾을 수 없습니다.',
  'excluded-link-target':'연결된 줄이 가리키는 할 일이 옮길 대상에서 빠졌습니다.',
  'continuation-percent-conflict':'이어 쓴 줄과 그날의 기록에 적힌 진행률이 서로 다르거나 범위를 벗어났습니다.',
  'continuation-child-adapter-required':'이어 쓴 줄 아래에 따로 옮길 할 일이 있습니다.',
  'orphan-subcheck':'하위 할 일이 어느 할 일에 속하는지 찾을 수 없습니다.',
  'repeat-start-unknown':'반복할 할 일의 시작 날짜가 없습니다.',
  'multiple-source-values-for-field':'한 할 일에 같은 종류의 날짜나 시간이 여러 번 적혀 있습니다.',
  'inactive-repeat-history':'반복이 꺼진 할 일에 지난 회차의 완료 기록이 남아 있습니다.',
  'missing-parent':'하위 할 일의 상위 할 일을 찾을 수 없습니다.',
  'missing-duplicate-target':'겹친 줄을 대신할 할 일을 찾을 수 없습니다.',
  'time-without-day':'시간만 있고 날짜가 없는 할 일이 있습니다.',
  'task-text-too-long':'할 일 제목이나 메모가 새 화면에 담을 수 있는 길이를 넘습니다.',
  'date-out-of-range':'할 일에 새 화면이 지원하지 않는 날짜가 있습니다.',
  'folder-title-out-of-range':'폴더 이름이 비어 있거나 100자를 넘습니다.',
  'day-record-out-of-range':'일별 진행 기록의 날짜나 메모 길이가 새 화면의 범위를 벗어났습니다.'
};
export const migrationIssue=(code:string)=>migrationIssues[code]??'원문의 저장 형식을 읽을 수 없습니다.';
export function originalText(documents:MigrationArchive['documents'],series:string[]=[],settings:{title:string;raw:string}[]=[]){
  const sections=documents.map(d=>d.title+'\n'+d.lines.map(l=>l.text).join('\n'));
  if(series.length)sections.push('예전 반복 일정\n'+series.join('\n'));
  for(const {title,raw} of settings)sections.push(title+'\n'+raw);
  return sections.join('\n\n');
}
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
