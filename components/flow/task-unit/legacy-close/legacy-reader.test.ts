import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {readOriginal} from '../../../../lib/flow/task-unit/legacy-close/original';

const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};Object.assign(globalThis,{React});
const {OriginalView,LegacyReader}=req('./LegacyReader') as typeof import('./LegacyReader');
const {LegacyCallback}=req('./LegacyCallback') as typeof import('./LegacyCallback');
const render=(raw:string,moved=false)=>renderToStaticMarkup(React.createElement(OriginalView,{value:readOriginal(raw,'fixture'),save(){},moved}));
test('old reader shows the preserved line text, owner migration destination and complete JSON download',()=>{
  const raw=JSON.stringify({ownerId:'fixture',space:{text:{version:11,documents:[{id:'d',title:'기존 글',lines:[{id:'a',text:'  공백  '},{id:'b',text:''}]}],flows:[]}}});
  const page=render(raw);assert.match(page,/옮기기 미리 보기/);assert.match(page,/기존 글/);assert.match(page,/  공백  \n<\/textarea>/);
  assert.match(page,/readOnly/i);assert.match(page,/전체 계정 원본 내려받기/);assert.doesNotMatch(page,/contenteditable|<form/i);
  const moved=render(raw,true);assert.match(moved,/이미 새 화면으로 옮긴 계정/);assert.match(moved,/view=archive/);assert.doesNotMatch(moved,/옮기기 미리 보기/);
  const old=render('{"ownerId":"fixture","space":{"old":"이전 형식 글"}}');assert.match(old,/전체 계정 원본/);assert.match(old,/이전 형식 글/);assert.doesNotMatch(old,/옮기기 미리 보기/);
});
test('signed-out or unconfigured reader and callback render without any private content',()=>{
  const page=renderToStaticMarkup(React.createElement(LegacyReader,{config:null}));
  assert.match(page,/옛 화면에서는 새 글을 쓰거나 고칠 수 없습니다/);assert.doesNotMatch(page,/textarea|전체 계정 원본 내려받기/);
  const callback=renderToStaticMarkup(React.createElement(LegacyCallback,{config:null}));
  assert.match(callback,/지금은 로그인할 수 없습니다/);assert.doesNotMatch(callback,/textarea|새 비밀번호/);
});
