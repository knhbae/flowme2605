import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {legacyBookmarkTarget} from '../../../lib/flow/task-unit/entry-location';

const req = createRequire(__filename);
req.extensions['.css'] = module => { module.exports = {}; };
Object.assign(globalThis, { React });
const { TuApp, TuLoginGate, TuOpening } = req('./TuApp') as typeof import('./TuApp');

test('a signed-out visitor reaches the login form in the same tab', () => {
  const html = renderToStaticMarkup(React.createElement(TuLoginGate));
  assert.match(html, /<h1>할 일을 보려면 로그인해 주세요<\/h1>/);
  assert.match(html, /<a href="\/alpha\/login">FlowMe 로그인<\/a>/);
  assert.doesNotMatch(html,/target="_blank"/);
});
test('actual old document and share fragments preserve their exact place, and implicit credentials are dropped',()=>{
  for(const hash of ['#flowme/space','#flowme/space/%EA%B8%80%20%ED%95%98%EB%82%98','#flowme/flow/f?version=v&item=i','#flowme/community/c?reply=r']){
    assert.equal(legacyBookmarkTarget(hash,'?view=day'),'/alpha/old?view=day'+hash);
  }
  for(const hash of ['#','#!/f','#flowme/broken','#flowme/space/d?next=elsewhere'])assert.equal(legacyBookmarkTarget(hash,''),null);
  for(const hash of ['#access_token=fixture&type=recovery','#error=denied','#code=fixture']){
    assert.equal(legacyBookmarkTarget(hash,'?x=fixture'),'/auth/callback');
  }
});

test('the task entry waits for the session before offering login', () => {
  const html = renderToStaticMarkup(React.createElement(TuApp, { config: null }));
  assert.match(html, /role="status">할 일을 열고 있습니다\./);
  assert.doesNotMatch(html, /로그인|href=/);
});
test('a signed-in account can leave the opening screen for the old editor while tasks are opening',()=>{
  const html=renderToStaticMarkup(React.createElement(TuOpening,{signedIn:true}));
  assert.match(html,/role="status">할 일을 열고 있습니다\./);
  assert.match(html,/<a href="\/alpha\/old">옛 화면 계속 쓰기<\/a>/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(TuOpening,{signedIn:false})),/href=/);
});
