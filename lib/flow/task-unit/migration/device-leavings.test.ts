import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM_SCHEMA } from '../../integrated-poc/contract';
import { createProgramPrivateSpace } from '../../integrated-poc/program-data';
import { ALPHA_SCHEMA,ALPHA_COMMAND_SCHEMA,type AlphaAccount } from '../../integrated-poc/alpha-persistence/contract';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { encodeRecoveryStorage } from '../../integrated-poc/alpha-persistence/recovery-codec';
import { ALPHA_UI_RECOVERY_KEEP_PREFIX,ALPHA_UI_RECOVERY_KEEP_SCHEMA } from '../../integrated-poc/alpha-ui-recovery-keep';
import { ALPHA_UI_RECOVERY_SCHEMA,alphaUiRecoveryKey,type AlphaUiDraft } from '../../integrated-poc/alpha-ui-recovery';
import { ALPHA_SYNC_PREFIX } from '../../integrated-poc/alpha-sync/recovery';
import { alphaRecoveryKey } from '../../integrated-poc/alpha-persistence/local-recovery';
import { readDeviceLeavings } from './device-leavings';

const owner='synthetic:owner',slot='synthetic-slot';
const tab='flow:poc:personal-workspace:v1:alpha-m3:tab';
function memory(){
  const data=new Map<string,string>(),reads:string[]=[];
  return {data,reads,get length(){return data.size;},key:(i:number)=>[...data.keys()][i]??null,
    getItem:(key:string)=>{reads.push(key);return data.get(key)??null;}};
}
const doc=(id:string,lines:string[])=>({id,title:id,folder:'미분류',folderId:'folder-unfiled',lines:lines.map((text,i)=>({id:id+'-'+i,text}))});
const edit=(raw:string):AlphaUiDraft=>({title:'문서',documentId:'doc',raw});
function keep(storage:ReturnType<typeof memory>,drafts:AlphaUiDraft[],page='page',seq=1,account=owner,
  supersedes:{documentId:string;throughSeq:number}[]=[],released:AlphaUiDraft[]=[]){
  const key=ALPHA_UI_RECOVERY_KEEP_PREFIX+encodeURIComponent(account)+':'+page+':writer.'+seq;
  const row={schema:ALPHA_UI_RECOVERY_KEEP_SCHEMA,ownerId:account,pageId:page,instance:'writer',seq,at:seq,
    left:false,drafts,supersedes,released};storage.data.set(key,canonicalJson(row));return key;
}
const m3Key=(account=owner)=>ALPHA_SYNC_PREFIX+slot+':'+encodeURIComponent(alphaRecoveryKey(account));
function tabMemo(storage:ReturnType<typeof memory>,drafts:AlphaUiDraft[],account=owner){
  storage.data.set(tab,slot);storage.data.set(alphaUiRecoveryKey(account,slot),canonicalJson({
    schema:ALPHA_UI_RECOVERY_SCHEMA,ownerId:account,slotId:slot,drafts}));
}
function m3(account=owner){
  const confirmed:AlphaAccount={schema:ALPHA_SCHEMA,ownerId:account,source:{schema:PROGRAM_SCHEMA,actorId:account,revision:3},
    revision:3,space:createProgramPrivateSpace(),legacyUndo:[],legacyReceipts:[]};
  confirmed.space.text.documents.push(doc('doc',['이미 지운 글','변경 전']));
  const text=structuredClone(confirmed.space.text);text.documents[0]=doc('doc',['이미 지운 글','M3 초안','M3 초안']);
  const command={schema:ALPHA_COMMAND_SCHEMA,requestId:'cmd-synthetic',kind:'change-private' as const,expectedRevision:3,
    changes:[{present:true as const,field:'text' as const,value:text}]};
  return {schema:'flowme-alpha-recovery/1',ownerId:account,confirmed,pending:command,draft:command};
}
test('multiset subtraction retains the excess occurrences, exact whitespace and blank lines across V1/V3 and two devices',()=>{
  const local=memory(),session=memory(),doc0=doc('doc',['같은 글','']);
  const raw='같은 글\r\n같은 글\r\n  새 글  \r\n같은 글\r\n\r\n';
  keep(local,[edit(raw)]);tabMemo(session,[edit(raw)]);
  const expected={ok:true,lines:[{doc_id:'doc',line_index:1,raw:'같은 글'},{doc_id:'doc',line_index:2,raw:'  새 글  '},
    {doc_id:'doc',line_index:3,raw:'같은 글'},{doc_id:'doc',line_index:5,raw:''}]};
  const before=[...local.data,...session.data];
  assert.deepEqual(readDeviceLeavings(owner,[doc0],{local,session}),expected);
  assert.deepEqual(readDeviceLeavings(owner,[doc0],{local,session}),expected);
  assert.deepEqual([...local.data,...session.data],before);
  const phone=memory();tabMemo(phone,[edit(raw)]);assert.deepEqual(readDeviceLeavings(owner,[doc0],{local:memory(),session:phone}),expected);
});
test('V3 discards only superseded input from the same writer generation, preserving unrelated pages and distinct anonymous drafts',()=>{
  const local=memory(),session=memory(),anonymous={title:'같은 제목',raw:'원문'},other={title:'같은 제목',raw:'다른 원문'};
  keep(local,[edit('옛 값'),anonymous]);keep(local,[edit('새 값')],'page',2,owner,[{documentId:'doc',throughSeq:1}],[anonymous]);
  keep(local,[edit('다른 탭'),other],'another');
  const read=readDeviceLeavings(owner,[{...doc('saved',['다른 원문']),title:other.title}],{local,session});assert.ok(read.ok);
  assert.deepEqual(read.lines.map(l=>l.raw).sort(),['다른 원문','다른 탭','새 값'].sort());
  assert.match(read.lines.find(l=>l.raw==='다른 원문')!.doc_id,/^device-draft-/);
});
test('M3 validates the exact current tab and account, including compact payloads and their projected text',()=>{
  const local=memory(),session=memory(),record=m3();session.data.set(tab,slot);
  const raw=encodeRecoveryStorage(record);session.data.set(m3Key(),raw);
  const foreign=['another-owner',owner+':extra'].flatMap(o=>[keep(local,[edit('타 계정 글')],'foreign',1,o),
    alphaUiRecoveryKey(o,slot),m3Key(o)]);
  for(const key of foreign.slice(1))session.data.set(key,'타 계정 원문');
  const frozen=[doc('doc',['M3 초안'])],expected={ok:true,lines:[{doc_id:'doc',line_index:2,raw:'M3 초안'}]};
  assert.deepEqual(readDeviceLeavings(owner,frozen,{local,session}),expected);
  assert.ok(foreign.every(k=>!local.reads.includes(k)&&!session.reads.includes(k)));
  assert.equal(session.data.get(m3Key()),raw);
  session.data.set(m3Key(),encodeRecoveryStorage({...record,confirmed:{...record.confirmed,ownerId:'other'}}));
  assert.deepEqual(readDeviceLeavings(owner,frozen,{local,session}),{ok:false,reason:'invalid',lines:[]});
  session.data.set(m3Key(),encodeRecoveryStorage({...record,draft:null,pending:{...record.pending,changes:[{field:'text',present:true,value:{bad:true}}]}}));
  assert.deepEqual(readDeviceLeavings(owner,frozen,{local,session}),{ok:false,reason:'invalid',lines:[]});
  session.data.set(m3Key(),encodeRecoveryStorage({...record,pending:null,draft:null}));
  assert.deepEqual(readDeviceLeavings(owner,[],{local,session}),{ok:true,lines:[]});
});
test('blocked storage, damaged owner rows, key spoofing and an orphaned slot cannot look like a clean device',()=>{
  const local=memory(),session=memory();tabMemo(session,[edit('보존')]);
  const lines=[{doc_id:'doc',line_index:0,raw:'보존'}];
  assert.deepEqual(readDeviceLeavings(owner,[],{local:null,session}),{ok:false,reason:'unavailable',lines});
  const key=keep(local,[edit('원래')]);local.data.set(key,'{');
  assert.deepEqual(readDeviceLeavings(owner,[],{local,session}),{ok:false,reason:'invalid',lines});
  local.data.set(key,canonicalJson({...JSON.parse(session.data.get(alphaUiRecoveryKey(owner,slot))!),ownerId:'other'}));
  assert.deepEqual(readDeviceLeavings(owner,[],{local,session}),{ok:false,reason:'invalid',lines});
  local.data.clear();session.data.delete(tab);const before=session.reads.length;
  assert.deepEqual(readDeviceLeavings(owner,[],{local,session}),{ok:false,reason:'invalid',lines:[]});
  assert.deepEqual(session.reads.slice(before),[tab]);
  const blocked={length:1,key:()=>key,getItem:()=>{throw new Error('storage denied');}};
  assert.deepEqual(readDeviceLeavings(owner,[],{local:blocked,session:memory()}),{ok:false,reason:'unavailable',lines:[]});
});
