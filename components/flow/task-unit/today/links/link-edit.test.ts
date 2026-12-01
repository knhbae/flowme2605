import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuLink } from '../../../../../lib/flow/task-unit/model/task-links';
import {
  addLink, canAddLink, LINK_BAD_URL, LINK_DUP_URL, LINK_FULL, linkKey, readdressLink, removeLink, renameLink, safeLinkHref,
} from './link-edit';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { LinkSection } = req('./LinkSection') as typeof import('./LinkSection');

const A: TuLink = { url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제 제출' };
const B: TuLink = { url: 'https://drive.google.com/drive/folders/abc' };
const five = (n = 5): TuLink[] => Array.from({ length: n }, (_, i) => ({ url: 'https://a.example/' + i }));

test('addLink: www. gets https://, the name is optional, bad and duplicate addresses are refused, at most 5', () => {
  assert.deepEqual(addLink([], 'www.naver.com', ''), { links: [{ url: 'https://www.naver.com' }] });
  assert.deepEqual(addLink([A], '  https://b.example/x ', '  회의 자료 '), { links: [A, { url: 'https://b.example/x', label: '회의 자료' }] });
  assert.deepEqual(addLink([], 'javascript:alert(1)'), { error: LINK_BAD_URL });
  assert.deepEqual(addLink([], 'data:text/html,hi'), { error: LINK_BAD_URL });
  assert.deepEqual(addLink([], 'ftp://x.example'), { error: LINK_BAD_URL });
  assert.deepEqual(addLink([], ''), { error: LINK_BAD_URL });
  assert.deepEqual(addLink([A], 'HTTPS://eclass.school.ac.kr/assign/2931'), { error: LINK_DUP_URL });
  assert.deepEqual(addLink(five(), 'https://six.example'), { error: LINK_FULL });
  assert.equal(canAddLink(five(4)), true);
  assert.equal(canAddLink(five()), false);
});

test('renameLink: a new name, an empty name takes it off, other links stay', () => {
  assert.deepEqual(renameLink([A, B], B.url, '자료'), { links: [A, { url: B.url, label: '자료' }] });
  assert.deepEqual(renameLink([A, B], A.url, '   '), { links: [{ url: A.url }, B] });
  assert.deepEqual(renameLink([A, B], 'https://none.example', 'x'), { links: [A, B] });
});

test('readdressLink: keeps the name; bad or duplicate addresses are refused; the same address is fine', () => {
  assert.deepEqual(readdressLink([A, B], A.url, 'www.school.ac.kr/new'), { links: [{ url: 'https://www.school.ac.kr/new', label: A.label }, B] });
  assert.deepEqual(readdressLink([A, B], A.url, 'mailto:x@y.z'), { error: LINK_BAD_URL });
  assert.deepEqual(readdressLink([A, B], A.url, B.url), { error: LINK_DUP_URL });
  assert.deepEqual(readdressLink([A, B], A.url, A.url), { links: [A, B] });
});

test('removeLink drops only that link', () => {
  assert.deepEqual(removeLink([A, B], A.url), { links: [B] });
  assert.deepEqual(removeLink([A], A.url), { links: [] });
});

test('linkKey: Enter saves and Esc cancels, but nothing happens while Korean is being composed', () => {
  assert.equal(linkKey({ key: 'Enter' }, false), 'save');
  assert.equal(linkKey({ key: 'Escape' }, false), 'cancel');
  assert.equal(linkKey({ key: 'Tab' }, false), null);
  assert.equal(linkKey({ key: 'Enter' }, true), null);
  assert.equal(linkKey({ key: 'Escape', isComposing: true }, false), null);
  assert.equal(linkKey({ key: 'Enter', keyCode: 229 }, false), null);
  assert.equal(linkKey({ key: 'Enter', nativeEvent: { isComposing: true } }, false), null);
});

test('safeLinkHref never gives a non-http(s) href', () => {
  assert.equal(safeLinkHref(A.url), A.url);
  assert.equal(safeLinkHref('javascript:alert(1)'), null);
  assert.equal(safeLinkHref('data:text/html,x'), null);
  assert.equal(safeLinkHref('//evil.example'), null);
});

const render = (p: Partial<import('./LinkSection').LinkSectionProps>) => renderToStaticMarkup(React.createElement(LinkSection, {
  links: [], readOnly: false, adding: false, setAdding: () => {}, onChange: () => {}, ...p,
}));

test('LinkSection: nothing without links unless adding; rows open in a new tab with site, title and ↗', () => {
  assert.equal(render({}), '');
  assert.equal(render({ adding: true, readOnly: true }), '');
  const html = render({ links: [A, B], note: '모든 회차' });
  assert.ok(html.includes('data-v4-detail-group="links"') && html.includes('>링크<') && html.includes('모든 회차'), html);
  assert.equal(html.match(/<a /g)?.length, 2);
  assert.ok(html.includes('href="https://eclass.school.ac.kr/assign/2931" target="_blank" rel="noopener noreferrer"'), html);
  assert.ok(html.includes('data-v4-link-site="">eclass.school.ac.kr</span>') && html.includes('기말 과제 제출'), html);
  assert.ok(html.includes('drive.google.com › drive/folders/abc'), html);
  assert.ok(html.includes('aria-label="기말 과제 제출 링크 메뉴"'), html);
  assert.ok(html.includes('+ 링크 더하기'), html);
  assert.ok(!html.includes('data-v4-link-add=""'), 'form closed');
});

test('LinkSection: a non-http(s) item is never an anchor', () => {
  const html = render({ links: [{ url: 'javascript:alert(1)' } as TuLink] });
  assert.ok(!html.includes('<a ') && !html.includes('href='), html);
});

test('LinkSection: the add form, the 5-link limit and read-only', () => {
  const adding = render({ adding: true });
  assert.ok(adding.includes('data-v4-link-add=""') && adding.includes('type="url"') && /inputmode="url"/i.test(adding), adding);
  assert.ok(adding.includes('placeholder="주소 붙여 넣기"') && adding.includes('>넣기<') && adding.includes('>취소<'), adding);
  assert.ok(!adding.includes('+ 링크 더하기'), 'no add button while the form is open');
  const full = render({ links: five(), adding: true });
  assert.ok(full.includes(LINK_FULL) && !full.includes('+ 링크 더하기') && !full.includes('data-v4-link-add=""'), full);
  const ro = render({ links: [A], readOnly: true });
  assert.ok(!ro.includes('+ 링크 더하기') && !ro.includes(LINK_FULL) && ro.includes('<a '), ro);
});
