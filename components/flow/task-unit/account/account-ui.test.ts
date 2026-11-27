import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {TuActiveStore} from '../../../../lib/flow/task-unit/store/create-store';
import type {BackupDocument,FlowBackupDocument} from '../../../../lib/flow/task-unit/server/backup-format';
const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};
Object.assign(globalThis,{React});
const {AccountDeletion,AccountRemovalResult,ConfirmationWord,canErase,authorizePrepared,erasureText}=req('./AccountDeletion') as typeof import('./AccountDeletion');
const {AccountSheet}=req('../daily/DailyScreens') as typeof import('../daily/DailyScreens');
const noop=()=>{};
const store={readOnly:false,subscribeStatus:()=>noop,subscribe:()=>noop,getHasUnsent:()=>true,getSettings:()=>({displayName:'연습 계정'})} as unknown as TuActiveStore;
const counts={tasks:2,folders:1,repeats:0,dayMemos:0,publishedFlows:0,legacyDocuments:1};
const info={proof:'e1.'+'a'.repeat(120),expiresAt:'2099-11-20T00:00:00Z',epoch:2,cursor:11,counts};
const reply={ok:true,value:info};
test('only a live owner and the exact revision just exported can use a prepared deletion confirmation',()=>{
  const version={epoch:2,cursor:11};
  assert.deepEqual(authorizePrepared('owner-A',reply,version,()=>true),{owner:'owner-A',info});
  assert.throws(()=>authorizePrepared('owner-A',reply,version,()=>false),/session-changed/);
  assert.throws(()=>authorizePrepared('owner-A',reply,{...version,cursor:10},()=>true),/changed/);
  assert.throws(()=>authorizePrepared('owner-A',reply,{...version,epoch:1},()=>true),/changed/);
  assert.throws(()=>authorizePrepared('owner-A',{ok:false,reason:'approval-required'},null,()=>true),/approval-required/);
});
test('erasure text includes every frozen document, flow and open device or migration line before local drafts',()=>{
  const frame=(id:string)=>({id,committed_at:'2026-11-19T00:00:00Z',snapshot:{account:{space:{text:{documents:[{title:id,lines:[{text:'  원문  '},{text:''},{text:'~flowme-tu-owner~'}]}],flows:[{title:'옛 Flow',lines:[{text:'플로 줄'}]}]}}}}});
  const backup={ownerRef:'~flowme-tu-owner~',tables:{tu_tasks_v1:[],tu_folders_v1:[],tu_day_records_v1:[],tu_day_memos_v1:[],tu_repeats_v1:[],tu_occurrences_v1:[],
    tu_accounts_v1:[{migration_id:'두 번째'}],tu_migrations_v1:[frame('첫 번째'),frame('두 번째')],
    tu_review_items_v1:[{state:'open',raw:'기기에 남은 줄'},{state:'open',raw:'  아직 정하지 않은 줄  '},{state:'resolved',raw:'이미 정한 줄'}]}} as unknown as BackupDocument;
  const current=[{title:'복귀 뒤 추가',text:'  지금 글  \n\n'},{title:'새 옛 Flow',text:'owner-A ~flowme-tu-owner~'}];
  const text=erasureText('오늘 글',[{id:'journal',text:'보내지 않은 글'}],backup,'owner-A',current);
  for(const part of ['오늘 글','### 첫 번째','### 두 번째','  원문  \n\nowner-A','### 옛 Flow','플로 줄','## 확인할 것','기기에 남은 줄','  아직 정하지 않은 줄  ','보내지 않은 글'])assert.ok(text.includes(part),part);
  assert.ok(!text.includes('이미 정한 줄'));
  assert.ok(text.includes('## 현재 옛 화면 원문\n\n### 복귀 뒤 추가\n\n  지금 글  \n\n'));
  assert.ok(text.includes('owner-A ~flowme-tu-owner~'));
  backup.tables.tu_migrations_v1.splice(1);
  assert.throws(()=>erasureText('오늘 글',[],backup,'owner-A',current),/invalid-response/);
  backup.tables.tu_accounts_v1=[];backup.tables.tu_migrations_v1=[];backup.tables.tu_review_items_v1=[];
  const unmoved=erasureText('오늘 글',[],backup,'owner-A',current);
  assert.ok(unmoved.includes(current[0].text));assert.ok(!unmoved.includes('옮기기 전 원문'));
});
test('erasure TXT recovers dated backup notes and discarded notes even when the frame has no documents',()=>{
  const day='2026-11-20', stamp=day+'T09:00:00Z', ref='~flowme-tu-owner~';
  const note={target_type:'task' as const,target_id:'task-1',day,fields:{note:' 백업 '+ref+' '},version:null,
    seq:1,at_ms:1,device_id:'device-1',created_at:stamp,updated_at:stamp,deleted_at:null};
  const archived={...note,target_type:'repeat',fields:{note:'다시 옮기기 전 '+ref},day:'2026-11-19'};
  const frame={id:'frame',committed_at:stamp,snapshot:{account:{space:{text:{documents:[],flows:[]}}}},
    discarded:{rows:{tasks:[],folders:[],dayRecords:[],recordNotes:[archived]}}};
  const backup={format:'flowme-tu-backup/2',ownerRef:ref,tables:{tu_accounts_v1:[],tu_tasks_v1:[],tu_folders_v1:[],
    tu_day_records_v1:[],tu_day_memos_v1:[],tu_occurrences_v1:[],tu_repeats_v1:[],tu_record_notes_v1:[note],
    tu_migrations_v1:[frame],tu_review_items_v1:[]}} as unknown as FlowBackupDocument;
  const text=erasureText('본문',[],backup,'owner-A',[]);
  for(const row of [note,archived])assert.ok(text.split('\n').some(line=>line.includes(row.day)&&line.includes(row.fields.note)),row.fields.note);
  const currentRows={tasks:[],folders:[],dayRecords:[],recordNotes:[note]};
  const main=day+' '+note.fields.note;
  assert.equal(erasureText(main,[],backup,'owner-A',[],currentRows).split(note.fields.note).length-1,1);
  const edited={...currentRows,recordNotes:[{...note,fields:{note:'기기에서 고친 글'}}]};
  const both=erasureText(day+' 기기에서 고친 글',[],backup,'owner-A',[],edited);
  for(const value of ['기기에서 고친 글',note.fields.note])assert.ok(both.includes(value));
});

test('approval-gated account entry, export before deletion, and exact direct Korean confirmation',()=>{
  const account=(enabled:boolean)=>renderToStaticMarkup(React.createElement(AccountSheet,{store,signOut:async()=>{},close:noop,erase:enabled?noop:undefined}));
  assert(!account(false).includes('계정 지우기'));assert(account(true).includes('계정 지우기'));
  const access={owner:'owner-A',store,call:async()=>reply,isCurrent:()=>true,commit:noop};
  const first=renderToStaticMarkup(React.createElement(AccountDeletion,{access,backup:async()=>null,today:'2026-11-19',close:noop}));
  for(const word of ['먼저 글로 내보내기','개인 백업 파일로 받기','내보내지 않고 계속','작성자가 지운 Flow','아직 이 기기에만 있는 변경'])assert(first.includes(word));
  assert(!first.includes('내 계정 영구 삭제'));assert(!first.includes(info.proof));
  const html=(word:string)=>renderToStaticMarkup(React.createElement(ConfirmationWord,{label:'내 계정 영구 삭제',value:word,set:noop,submit:noop}));
  for(const wrong of ['','지우','지우기 ',' 지우기','지우기\n', '지우기']){assert(!canErase(wrong));assert.match(html(wrong),/button[^>]*disabled/);}
  assert(!canErase('지우기',true));assert(canErase('지우기'));assert.doesNotMatch(html('지우기'),/button[^>]*disabled/);
});
test('lost response, failed local cleanup and signed-out receipt lookup are distinct from confirmed erasure',()=>{
  function result(phase:Parameters<typeof AccountRemovalResult>[0]['phase']){return renderToStaticMarkup(React.createElement(AccountRemovalResult,{phase,retry:noop,back:noop}));}
  assert.match(result('unknown'),/삭제 결과 다시 확인/);assert.match(result('unknown'),/이 기기의 글은 그대로/);
  assert.doesNotMatch(result('unconfirmed'),/삭제 요청 다시 하기/);assert.match(result('expired'),/기기의 글은 보관/);
  assert.match(result('cleanup-error'),/기기 사본 정리 다시 시도/);assert.doesNotMatch(result('cleanup-error'),/정리했습니다/);
  assert.match(result('done'),/계정을 지웠습니다/);assert.doesNotMatch(result('done'),/다시 시도/);
});

