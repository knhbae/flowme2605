import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { textWorkspaceModel as M, type TextDocument } from '../../integrated-poc/text-workspace';
import { planMigration, verifyMigration, type Answers, type MigrationAccount } from './index';

const none='folder-unfiled';
const account=():MigrationAccount=>({space:createProgramPrivateSpace()});
function doc(id:string,raw:string[]):TextDocument {
  return {id,title:id,folder:'미분류',folderId:none,lines:raw.map((text,i)=>({id:id+'-'+i,text}))};
}
function register(a:MigrationAccount) {
  const s=a.space.text;
  for (const d of [...s.documents,...s.flows]) {
    const p=M.parseDocument(d,s);
    for (const item of p.items) {
      if (s.bindings.some(b=>b.kind==='task' && b.lineId===item.id)) continue;
      const scope=s.flows.includes(d as (typeof s.flows)[number])?d.id:none;
      s.itemScopes[item.id]=scope;
      if (item.isCanonical) s.taskScopes[item.id]=scope;
    }
  }
  return a;
}
const preview=(a:MigrationAccount,answers:Answers={})=>{
  const p=planMigration(a,answers,1);assert.equal(p.status,'preview',JSON.stringify(p.status==='unsupported'?p.reasons:p.status));return p.plan;
};
const all=(a:MigrationAccount,answers:Answers={})=>{
  const p=preview(a,answers), checks=verifyMigration(a,answers,p);
  assert.deepEqual(Object.entries(checks).filter(([,pass])=>!pass),[]);return p;
};
function written(){
  const a=account(),s=a.space.text;
  s.folders.push({id:'folder-a',title:'A',parentId:null},{id:'folder-b',title:'B',parentId:null});
  s.documents.push(doc('one',[
    '날짜와 폴더 밖의 글','[2099-02-30]','- [ ] 날짜 모르는 일','[2099-05-13]','# 그날 제목','여러 줄 메모','',
    '- /A','  - [ ] 첫 번째','    - 시간: 08:15','    - 메모:  앞 메모','    덧붙인 글','    - 마감: 5/12','    - 기다림: 2099-05-01',
    '    - 시간: 이상한 값','    - [x] 자식','      - [ ] 손자','    - [ ] 날짜 붙은 자식','      - 날짜: 2099-05-18',
    '- /B','  - [ ] 미분류로 저장한 일','- [ ] ','- [ ] 되풀이 @매일','- [x] 멈춘 일 @매일','[미정]','- [ ] 날짜 없음',
    '[2099-05-14]','일반 줄','  - 메모: 고아','~~~','- [ ] 가짜','~~~'
  ]));
  s.bindings.push({kind:'scope',docId:'one',lineId:'one-7',scopeId:'folder-a'});
  register(a);
  s.taskScopes['one-8']=s.itemScopes['one-8']='folder-a';
  s.progressRecords.push({taskId:'one-8',date:'2099-05-13',percent:37});
  a.space.timelineOrders['2099-05-13']=['one-23','one-8'];
  a.space.recurrenceExecution={version:1,entries:{},lines:{'one-22':['2099-05-03','2099-05-08']}};
  return a;
}
test('v11 줄 순서, 들여쓰기, 확인할 값, 원문과 원래 번호를 보존한다',()=>{
  const a=written(),before=JSON.stringify(a),ans:Answers={pendingFolders:'match'};
  const p=all(a,ans), row=(i:number)=>p.ledger[i],task=(i:number)=>p.tasks.find(t=>t.id==='one-'+i)!;
  assert.deepEqual(p.blockers,[]);assert(p.reviews.some(r=>r.reason==='superseded-property'&&r.line_id==='one-9'));
  assert.deepEqual(p.ledger.map(r=>r.kind),['legacy-only','date-header','task','date-header','day-memo','day-memo','blank',
    'folder-line','task','field','task-memo','task-memo','field','field','field','subtask','subtask','subtask','field','folder-name-line',
    'task','empty-task','repeat','task','date-header','task','date-header','day-memo','day-memo','day-memo','day-memo','day-memo']);
  assert.equal(row(0).dest,'review');assert.equal(row(4).dest_id,row(5).dest_id);assert.equal(row(7).dest_id,'folder-a');
  assert.equal(task(8).memo,'앞 메모\n    덧붙인 글\n    - 시간: 08:15\n    - 시간: 이상한 값');
  assert.equal(row(9).dest,'task-memo');
  assert.equal(task(8).do_time,null);assert.equal(task(8).percent,37);assert.equal(task(8).due_date,'2099-05-12');
  assert.equal(task(15).done_on,null);assert.equal(task(16).parent_id,'one-15');assert.equal(task(17).parent_id,null);
  assert.equal(task(20).folder_id,'folder-b');assert.equal(task(2).do_date,null);assert.equal(task(25).do_date,null);
  assert.ok(task(23).sort_key<task(22).sort_key);
  assert.deepEqual(p.repeats[0].occurrences.map(o=>o.day),['2099-05-03','2099-05-08']);
  for (const reason of ['no-place-text','bad-date-header','due-before-date','subtask-with-date','bad-property','repeat-off','scope-mismatch'])
    assert.ok(p.reviews.some(r=>r.reason===reason),reason);
  assert.equal(JSON.stringify(a),before);
});
test('같은 문서, 끝냄만 다른 문서와 폴더 질문에 기본 선택이 없고 네 답 조합을 다시 계산한다',()=>{
  for (const near of [false,true]) {
    const a=account(),s=a.space.text;
    s.folders.push({id:'f',title:'시험',parentId:null});
    s.documents.push(doc('a',['[2099-06-01]','- /시험','  - [ ] 할 일']),doc('b',['[2099-06-01]','- /시험',near?'  - [x] 할 일':'  - [ ] 할 일','']));
    register(a);s.progressRecords.push({taskId:'b-2',date:'2099-06-01',percent:near?100:27});
    const q=planMigration(a,{},1);assert.equal(q.status,'questions');assert.equal(q.questions.duplicates[0].differentLines,near?1:0);
    assert.deepEqual(q.questions.duplicates[0].progressCounts,[0,1]);
    for (const keep of ['both','a']) for (const pendingFolders of ['match','keep-without'] as const) {
      const p=all(a,{documents:[{pair:['a','b'],keep}],pendingFolders});
      assert.equal(p.tasks.length,keep==='both'?2:1);assert.equal(p.tasks[0].folder_id,pendingFolders==='match'?'f':null);
      assert.equal(p.ledger.filter(row=>row.note==='matched-folder-name').length,pendingFolders==='match'?p.tasks.length:0);
      if(pendingFolders==='keep-without'){
        assert.ok(p.ledger.filter(r=>r.kind==='folder-name-line').every(r=>r.dest==='none' && r.note==='kept-without-folder' && r.raw==='- /시험'));
        assert.equal(p.dayMemos.length,0);assert.equal(p.reviews.length,0);
      }
      if (keep==='a') {assert.equal(p.excludedProgress.length,1);assert.ok(p.ledger.filter(r=>r.doc_id==='b').every(r=>r.kind==='duplicate-document' && r.note==='a'));}
    }
  }
});
test('폴더 이름을 정확히 대조하고 합치기와 긴 파생 번호를 처리한다',()=>{
  const a=account(),s=a.space.text;
  s.folders.push({id:'fa',title:'AB',parentId:null},{id:'fb',title:'a b',parentId:null});
  const d=doc('d'.repeat(160),['[2099-01-01]','기록','- /aB','  - [ ] 원래 B']);
  d.lines.forEach((r,i)=>{r.id='l'.repeat(156)+String(i).padStart(4,'0');});s.documents.push(d);
  register(a);s.itemScopes[d.lines[3].id]=s.taskScopes[d.lines[3].id]='fb';
  const p=all(a,{pendingFolders:'match'});
  assert.ok(p.reviews.some(r=>r.reason==='folder-name-ambiguous'));assert.equal(p.tasks[0].id,d.lines[3].id);assert.equal(p.tasks[0].folder_id,'fb');
  assert.ok([...p.reviews,...p.dayMemos].every(x=>x.id.length<=160));assert.equal(p.ledger[1].line_id.length,160);
  const merged=all(a,{pendingFolders:'match',mergeFolders:[{from:'fb',into:'fa'}]});
  assert.equal(merged.folders.length,1);assert.equal(merged.tasks[0].folder_id,'fa');
  d.lines[1].id+='x';const invalid=planMigration(a,{},1);assert.equal(invalid.status,'unsupported');assert.equal(invalid.source,a);
});
test('이어간 날의 메모, 시간, 진행률과 이어받을 수 없는 글을 보존한다',()=>{
  const a=account(),s=a.space.text;
  s.documents.push(doc('c',['[2099-07-01]','- [>] 원래 일','  - 메모: 어제 메모','  - 시간: 11:40','  - 이어감: 2099-07-02 · 47%',
    '- [>] 짝 없음','  - 이어감: 2099-07-02 · 10%','[2099-07-02]','- [47%] 원래 일']));
  register(a);
  const p=all(a);
  assert.deepEqual(p.ledger.slice(1,5).map(r=>r.kind),Array(4).fill('day-record'));
  assert.deepEqual(p.dayRecords,[{task_id:'c-8',day:'2099-07-01',source:'migration',percent:47,memo:'어제 메모',do_time:'11:40',done_subtask_ids:null}]);
  assert.ok(p.reviews.some(r=>r.reason==='continuation-unmatched'));
});
test('다른 문서 연결, 가져온 Flow와 항목의 적용된 날짜·끝냄을 보존한다',()=>{
  const a=account(),s=a.space.text;
  s.documents.push(doc('origin',['[2099-07-02]','- [x] 완료']),doc('link',['[2099-07-05]','- [x] 완료']));
  s.bindings.push({kind:'task',docId:'link',lineId:'link-1',taskId:'origin-1',dateMode:'keep'});
  s.flows.push({...doc('flow',['[2099-08-01]','- [x] 가져온 항목']),private:true,sourceVersion:'v0'});
  a.space.copies.push({id:'copy',documentId:'flow',flowId:'source-flow',baseVersionId:'v0',anchor:'2099-07-01',
    includedItemIds:['step'],itemLines:{step:'flow-1'},inheritedDates:{step:'2099-08-01'},subcheckLines:{},appliedFields:{},itemOverrides:{}});
  register(a);
  const p=all(a);assert.equal(p.ledger.find(r=>r.line_id==='link-1')?.dest_id,'origin-1');
  assert.ok(p.reviews.some(r=>r.reason==='link-differs'));assert.ok(p.needsTables.includes('flow-imports'));
  assert.deepEqual(p.imports[0].items,[{step_id:'step',task_id:'flow-1',date:'2099-08-01',done:true}]);
});
test('틀린 할 일, 줄, 개수, 필드와 진행 기록을 검사가 거절한다',()=>{
  const a=written(),ans:Answers={pendingFolders:'match'},p=preview(a,ans);
  const q=structuredClone(p);q.tasks.pop();assert.equal(verifyMigration(a,ans,q).tasks,false);
  const l=structuredClone(p);l.ledger.splice(3,1);assert.equal(verifyMigration(a,ans,l).lines,false);
  const n=structuredClone(p);n.counts.done++;assert.equal(verifyMigration(a,ans,n).completion,false);
  const t=structuredClone(p);t.tasks[1].memo='다른 글';assert.equal(verifyMigration(a,ans,t).fields,false);
  const r=structuredClone(p);r.dayRecords[0].percent=23;assert.equal(verifyMigration(a,ans,r).progress,false);
  const x=structuredClone(p);x.ledger[4].dest='none';assert.equal(verifyMigration(a,ans,x).characters,false);
});
test('지원하지 않는 예전 반복, 잃을 실행 정보, 소유자가 없는 반복 이력, 표 한도를 표시한다',()=>{
  const a=account();a.space.recurrencePlans={version:1,owners:{unsupported:{} as never}};
  assert.equal(planMigration(a,{},1).status,'unsupported');
  const b=account();b.space.personalAuthoring={series:[{}]} as never;assert.equal(planMigration(b,{},1).status,'unsupported');
  const c=account();c.space.recurrenceExecution={version:1,entries:{},lines:{missing:['2099-01-01']}};
  const orphan=all(c);assert.deepEqual(orphan.blockers,[]);assert.deepEqual(orphan.retainedRepeatDays,[{line_id:'missing',days:['2099-01-01']}]);
  const d=account();d.space.text.documents.push(doc('long',['- [ ] '+'제'.repeat(2001),'  - 시간: 10:30']));register(d);
  const p=preview(d);assert.deepEqual(p.blockers.map(x=>x.code),['task-text-too-long']);assert(p.reviews.some(r=>r.reason==='time-needs-date'));
  assert.equal(p.tasks[0].title.length,2001);assert.equal(p.ledger[0].raw,d.space.text.documents[0].lines[0].text);
});
test('보관·제외한 할 일, 멈춘 반복 이력과 변환할 수 없는 글자를 보존한다',()=>{
  const a=account(),s=a.space.text;
  s.documents.push(doc('kept',['[2099-01-15]','- [x] 끝 @매일','- [ ] 숨김','  - [ ] 숨긴 자식']),
    doc('archived',['- [x] 보관한 줄']));
  register(a);a.space.archivedDocumentIds=['archived'];
  a.space.legacyTimelinePolicies['kept-2']='excluded';
  a.space.recurrenceExecution={version:1,entries:{},lines:{'kept-1':['2099-01-01']}};
  const p=all(a);
  assert.deepEqual(p.tasks.map(t=>t.id),['kept-1']);
  assert.deepEqual(p.retainedRepeatDays,[{line_id:'kept-1',days:['2099-01-01']}]);
  assert.deepEqual(p.blockers,[]);assert(p.reviews.some(r=>r.reason==='repeat-history-preserved'&&r.line_id==='kept-1'));
  assert.equal(p.ledger.at(-1)?.note,'archived-document');
  s.documents[0].lines[0].text='자료\u0000끝';
  const held=planMigration(a,{},1);assert.equal(held.status,'unsupported');assert.equal(held.source.space.text.documents[0].lines[0].text,'자료\u0000끝');
});
test('같은 날 기록으로 확인된 하위 완료 번호만 기록한다',()=>{
  const a=account(),s=a.space.text;
  s.documents.push(doc('d',['[2099-01-01]','- [ ] 부모','  - [x] 기록 있음','  - [x] 날짜 모름']));
  register(a);
  s.progressRecords.push({taskId:'d-1',date:'2099-01-01',percent:70},{taskId:'d-2',date:'2099-01-01',percent:100});
  const p=all(a);assert.deepEqual(p.dayRecords[0].done_subtask_ids,['d-2']);
  assert.equal(p.tasks.find(t=>t.id==='d-3')?.done_on,null);
});

test('옛 Flow 연결과 기록 보관 문서는 원문과 분류를 유지하고 숨겨 둔 항목을 다시 만들지 않는다',()=>{
  const a=account(),s=a.space.text;
  s.flows.push({...doc('saved-flow',['[2099-01-01]','- [ ] 연결된 항목','- [x] 제외한 항목']),private:true,sourceVersion:'legacy-version'});
  a.space.savedBindings=[{savedCopyId:'old',flowId:'upstream',flowRef:'ref',documentId:'saved-flow',sourceRevision:'rev',
    itemLines:{first:'saved-flow-1',second:'saved-flow-2'}}];
  a.space.legacyTimelinePolicies['saved-flow-2']='excluded';
  s.flows.push({...doc('copy-flow',['[2099-01-01]','- [x] 남은 항목']),private:true,sourceVersion:'v0'});
  s.documents.push(doc('retained',['- [x] 보관한 원문']));
  a.space.archivedDocumentIds=['retained'];a.space.retentionDocuments={'copy-flow':'retained'};
  a.space.copies=[{id:'copy',documentId:'copy-flow',flowId:'source-flow',baseVersionId:'v0',anchor:null,
    includedItemIds:['live','archived'],itemLines:{live:'copy-flow-1',archived:'retained-0'},inheritedDates:{},subcheckLines:{},appliedFields:{},itemOverrides:{}}];
  register(a);
  const p=all(a);assert.deepEqual(p.blockers,[]);
  assert.deepEqual(p.tasks.map(t=>t.id),['saved-flow-1','copy-flow-1']);assert.equal(p.tasks[0].folder_id,'saved-flow');
  assert.deepEqual(p.imports[0].items.map(i=>i.task_id),['copy-flow-1']);assert.equal(p.imports.length,1);
  for(const [field,expected] of [['space.savedBindings',a.space.savedBindings],['space.copies',a.space.copies[0]]] as const)
    assert.deepEqual(JSON.parse(p.reviews.find(r=>r.doc_id===field)!.raw),expected);
  a.space.copies[0].itemLines.live='saved-flow-1';
  const conflict=planMigration(a,{},1);assert.equal(conflict.status,'unsupported');assert.deepEqual(conflict.reasons,['unmapped-flow-item']);
});
test('일반 할 일의 자리는 현재 문서에서 찾고 이동 전 문서의 키와 회차 순서는 보관한다',()=>{
  const a=account(),day='2099-04-01';
  a.space.text.documents.push(doc('day',['['+day+']','- [ ] 하나','- [ ] 둘','- [ ] 셋']));register(a);
  const key=(docId:string,n:number)=>JSON.stringify(['text-task',docId,'day-'+n]);
  const ids=(plan:ReturnType<typeof all>)=>[...plan.tasks].sort((x,y)=>x.sort_key.localeCompare(y.sort_key)).map(t=>t.id);
  a.space.timelineOrders[day]=['day-2','day-3','day-1'];
  a.space.executionTimelineOrders={[day]:[key('day',3),key('day',1)]};
  const pure=all(a);assert.deepEqual(ids(pure),['day-3','day-1','day-2']);assert.deepEqual(pure.reviews,[]);
  const old=[key('previous-doc',2),key('day',1)];
  a.space.executionTimelineOrders[day]=old;
  const stale=all(a);assert.deepEqual(ids(stale),['day-2','day-3','day-1']);
  assert.deepEqual(JSON.parse(stale.reviews[0].raw),{day,keys:old});
});
