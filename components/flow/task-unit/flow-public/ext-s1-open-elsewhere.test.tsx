// Gemini 비평 12/10 (총괄 채택): the picked date goes into the address at once, and in-app browsers see the
// "다른 브라우저로 열기" help open. Synthetic fixtures only.
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { inAppBrowser } from '../../../../lib/flow/task-unit/flow/in-app-browser';
import { flow, FLOW_ID, loadPublicV14Page, VERSION_ID } from './ext-s1-fixture';

const { PublicV14Page, writeDateHash } = loadPublicV14Page();

test('in-app browser rule reads the User-Agent string only', () => {
  const inApp: [string, string][] = [
    ['kakaotalk', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0'],
    ['kakaotalk', 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36;KAKAOTALK 2410960'],
    ['naver', 'Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 NAVER(inapp; search; 2000; 12.10.3)'],
    ['instagram', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 357.0.0.25.101'],
    ['facebook', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.33.108]'],
    ['line', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/14.19.0'],
    ['daum', 'Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 DaumApps/8.3.0'],
    ['youtube', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 com.google.ios.youtube/19.45.4'],
    ['google', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/345.0.695 Mobile/15E148 Safari/604.1'],
    ['webview', 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36'],
  ];
  for (const [name, ua] of inApp) assert.equal(inAppBrowser(ua), name, ua);
  const ordinary = [
    'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Whale/4.29.282.14',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  ];
  for (const ua of ordinary) assert.equal(inAppBrowser(ua), null, ua);
  assert.equal(inAppBrowser(''), null);
  assert.equal(inAppBrowser(undefined), null);
});

test('the "다른 브라우저로 열기" help is open in an in-app browser and folded elsewhere, with an address copy button', () => {
  const props = { flow, today: '2026-12-10', initialDates: { m1: '2027-03-14' } };
  const kakao = renderToStaticMarkup(React.createElement(PublicV14Page, { ...props,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 KAKAOTALK 10.9.0' })).replace(/<!-- -->/g, '');
  assert.match(kakao, /<details[^>]*open=""[^>]*data-v14-open-elsewhere="kakaotalk"/);
  assert.ok(kakao.includes('캘린더가 열리지 않나요? 다른 브라우저로 열기'));
  assert.ok(kakao.includes('오른쪽 위 ⋯ → 다른 브라우저로 열기'));
  assert.ok(kakao.includes('data-v14-copy-address'));
  const chrome = renderToStaticMarkup(React.createElement(PublicV14Page, { ...props,
    userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36' })).replace(/<!-- -->/g, '');
  assert.match(chrome, /<details[^>]*data-v14-open-elsewhere=""/);
  assert.doesNotMatch(chrome, /<details[^>]*open=""/);
  assert.ok(chrome.includes('data-v14-copy-address'));
});

test('picking a date writes #d= into the address without a new history entry; clearing drops it; other hashes stay', () => {
  const calls: [unknown, string][] = [];
  const fake = (hash: string) => ({
    location: { hash, pathname: '/f/' + FLOW_ID, search: '?version=' + VERSION_ID },
    history: { state: { tree: 'next-router' }, replaceState: (state: unknown, _u: string, url?: string | URL | null) => { calls.push([state, String(url)]); } },
  });
  writeDateHash(flow, { m1: '2027-03-14' }, fake(''));
  assert.deepEqual(calls.pop(), [{ tree: 'next-router' }, '/f/' + FLOW_ID + '?version=' + VERSION_ID + '#d=2027-03-14&v=00000000']);
  writeDateHash(flow, { m1: '2027-03-21' }, fake('#d=2027-03-14&v=00000000'));
  assert.equal(calls.pop()?.[1], '/f/' + FLOW_ID + '?version=' + VERSION_ID + '#d=2027-03-21&v=00000000');
  writeDateHash(flow, { m1: null }, fake('#d=2027-03-14&v=00000000'));
  assert.equal(calls.pop()?.[1], '/f/' + FLOW_ID + '?version=' + VERSION_ID);
  writeDateHash(flow, { m1: '2027-03-14' }, fake('#d=2027-03-14&v=00000000'));
  writeDateHash(flow, { m1: null }, fake('#section-2'));
  assert.equal(calls.length, 0);
  // Codex 5f749037 FIX 2: with two independent 기준 날, the one picked goes in its place.
  writeDateHash({ ...flow, anchors: [...flow.anchors!, { key: 'm2', label: '둘째 날' }] }, { m1: null, m2: '2027-04-01' }, fake(''));
  assert.equal(calls.pop()?.[1], '/f/' + FLOW_ID + '?version=' + VERSION_ID + '#d=_.2027-04-01&v=00000000');
});
