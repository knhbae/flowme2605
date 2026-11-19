import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const req = createRequire(__filename);
req.extensions['.css'] = module => { module.exports = {}; };
Object.assign(globalThis, { React });
const { TuApp, TuLoginGate } = req('./TuApp') as typeof import('./TuApp');

test('a signed-out visitor can open Alpha login and keep the task tab for their return', () => {
  const html = renderToStaticMarkup(React.createElement(TuLoginGate));
  assert.match(html, /<h1>할 일을 보려면 로그인해 주세요<\/h1>/);
  assert.match(html, /로그인한 뒤 이 탭으로 돌아오세요/);
  assert.match(html, /<a href="\/alpha" target="_blank" rel="noopener noreferrer">FlowMe 로그인 \(새 탭\)<\/a>/);
});

test('the task entry waits for the session before offering login', () => {
  const html = renderToStaticMarkup(React.createElement(TuApp, { config: null }));
  assert.match(html, /role="status">할 일을 열고 있습니다\./);
  assert.doesNotMatch(html, /로그인|href=/);
});
