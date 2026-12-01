import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { MemoLinks, LinkSheet, MEMO_LINK_CHIPS } = req('./MemoLinks') as typeof import('./MemoLinks');
const { extractLinks } = req('../../../../lib/flow/task-unit/compute/memo-links') as typeof import('../../../../lib/flow/task-unit/compute/memo-links');

test('메모 링크 칩: http(s)만 새 탭(noopener noreferrer)으로, javascript:/data:는 칩이 없다', () => {
  const html = renderToStaticMarkup(<MemoLinks text={'과제 https://eclass.school.ac.kr/a 제출, javascript:alert(1) data:text/html,x 그리고 자료는 https://drive.google.com/x.'} />);
  const anchors = html.match(/<a [^>]*>/g) ?? [];
  assert.equal(anchors.length, 2);
  for (const a of anchors) {
    assert.match(a, /target="_blank"/);
    assert.match(a, /rel="noopener noreferrer"/);
    assert.match(a, /href="https:\/\//);
  }
  assert.ok(html.includes('href="https://drive.google.com/x"'), 'trailing period trimmed');
  assert.ok(!html.includes('javascript:') && !html.includes('data:text'));
  assert.ok(!html.includes('data-tu-memo-links-all'), 'no sheet button for two links');
  assert.equal(renderToStaticMarkup(<MemoLinks text="링크 없는 메모" />), '');
  assert.equal(renderToStaticMarkup(<MemoLinks text={null} />), '');
});

test('메모 링크 칩: 셋까지 칩, 넘으면 "링크 N개 모두"로 시트; 시트는 공통 머리(SheetHead)와 새 탭 링크', () => {
  const text = ['https://a.com/1', 'https://b.com/2', 'https://c.com/3', 'https://d.com/4', 'https://a.com/1'].join(' 그리고 ');
  const html = renderToStaticMarkup(<MemoLinks text={text} />);
  assert.equal((html.match(/data-tu-link=/g) ?? []).length, MEMO_LINK_CHIPS);
  assert.ok(html.includes('>링크 4개 모두</button>'), 'duplicate counted once');

  const sheet = renderToStaticMarkup(<LinkSheet links={extractLinks(text)} close={() => {}} />);
  assert.ok(sheet.includes('role="dialog"') && sheet.includes('aria-label="메모 속 링크 4"'));
  assert.ok(sheet.includes('data-v4-sheet-head=""') && sheet.includes('aria-label="닫기"'));
  assert.equal((sheet.match(/target="_blank" rel="noopener noreferrer"/g) ?? []).length, 4);
  assert.ok(sheet.includes('<small>d.com</small><b>d.com/4</b>'));
});

test('MemoBox: 미리보기 계정에서만, 주소가 있을 때만 링크 칩을 v4 parts에서 불러온다(글 고치기는 그대로)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'MemoBox.tsx'), 'utf8');
  assert.ok(src.includes("const MemoLinks = v4Part('MemoLinks');"));
  assert.ok(src.includes('{preview && !!memo && LINK_HINT.test(memo) && <MemoLinks text={memo} />}'));
  assert.ok(!src.includes("from './MemoLinks'"), 'MemoBox is on the first load: no static import of the link chips');
  assert.ok(src.includes('<textarea ref={ref}'), 'the memo stays an editable textarea');
});
