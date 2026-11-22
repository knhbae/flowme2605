import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import type {FlowDraft} from '../../../../lib/flow/task-unit/flow/types';

// Node's static React renderer has no browser stylesheet loader.
const req=createRequire(__filename);
req.extensions['.css']=m=>{m.exports={};};
Object.assign(globalThis,{React});
const {Owned,PUBLISH_CLOSED}=req('./FlowManager') as typeof import('./FlowManager');

const draft:FlowDraft={title:'이사 준비',summary:'초안',source:{kind:'mine',label:'',url:''},anchor:'last',authorLabel:'나',
  steps:[{id:'step-m7',title:'견적 받기',description:'',completion:'',sourceUrl:'',caution:'',when:{unit:'day',offset:-7},time:null,dueOffset:null,subchecks:[],repeat:null}]};
const flow:OwnedFlow={id:'flow-00000000-0000-4000-8000-000000000001',folderId:'folder-1',seq:3,archived:false,published:null,
  draft:{...draft,versionId:'fver-00000000-0000-4000-8000-000000000001',number:1}};
type P=Parameters<typeof Owned>[0];
function render(kind:'owned'|'publish',publishing:boolean|undefined){
  const shown:unknown[]=[];
  const props={base:'/alpha/f',screen:{kind,id:flow.id},owner:'o',call:async()=>({ok:false,reason:'x'}),store:{} as P['store'],state:{} as P['state'],today:'2026-11-22',
    show:(s:unknown)=>shown.push(s),send:async()=>null,close:()=>{},busy:false,say:()=>{},publishing,flow} as unknown as P;
  return renderToStaticMarkup(React.createElement(Owned,props));
}

test('draft-only: the draft page keeps 초안 고치기 and 초안 버리기; 공개하기 is disabled with the note', () => {
  assert.equal(PUBLISH_CLOSED,'공개는 아직 열려 있지 않습니다. 초안만 만들고 고칠 수 있어요.');
  const html=render('owned',false);
  assert.match(html,/>초안 고치기</);assert.match(html,/>초안 버리기</);
  assert.match(html,/<button disabled="" aria-describedby="flow-publish-closed">공개하기<\/button>/);
  assert.ok(html.includes(PUBLISH_CLOSED));
});

test('draft-only: the publish screen itself shows only the note (no 확인하고 공개하기)', () => {
  const html=render('publish',false);
  assert.ok(html.includes(PUBLISH_CLOSED));assert.ok(!html.includes('확인하고 공개하기'));
});

test('with publishing open (the public flag), the draft page is unchanged', () => {
  for(const publishing of [true,undefined]){
    const html=render('owned',publishing);
    assert.match(html,/<button>공개하기<\/button>/);assert.ok(!html.includes(PUBLISH_CLOSED));
    assert.ok(render('publish',publishing).includes('확인하고 공개하기'));
  }
});

test('draft editor, preview account: new line under the title and 초안 저장 in a pinned bar; others unchanged', () => {
  const {DraftEditor}=req('./Author') as typeof import('./Author');
  const {PreviewContext}=req('../today/preview-context') as typeof import('../today/preview-context');
  const editor=React.createElement(DraftEditor,{initial:draft,folderId:'folder-1',busy:false,send:async()=>null,after:()=>{}});
  const preview=renderToStaticMarkup(React.createElement(PreviewContext.Provider,{value:true},editor));
  assert.ok(preview.includes('폴더 할 일은 그대로 두고, 남에게 줄 초안만 따로 고칩니다.'));
  assert.match(preview,/<div [^>]*data-flow-savebar=""><button type="button">초안 저장<\/button><\/div>/);
  assert.ok(!preview.includes('여기서 고쳐도 폴더의 할 일은 그대로 남습니다.'));
  const plain=renderToStaticMarkup(editor);
  assert.ok(plain.includes('여기서 고쳐도 폴더의 할 일은 그대로 남습니다.'));
  assert.ok(!plain.includes('data-flow-savebar'));assert.match(plain,/>단계 추가<\/button><button type="button">초안 저장<\/button>$/);
});
