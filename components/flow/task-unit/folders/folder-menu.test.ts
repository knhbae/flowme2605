import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { FolderMenuSheet } = req('./FoldersView') as typeof import('./FoldersView');

type Props = Parameters<typeof FolderMenuSheet>[0];
function setup(over: Partial<Props> = {}) {
  const calls: string[] = [];
  const props: Props = {
    title: '이사 준비', folderId: 'folder-1', readOnly: false, imported: false,
    flows: { startDraft: id => calls.push('draft:' + id), openRun: id => calls.push('run:' + id) },
    edit: () => calls.push('edit'), exportFolder: id => calls.push('export:' + id), pickDate: () => calls.push('date'),
    remove: () => calls.push('remove'), close: () => calls.push('close'), ...over,
  };
  return { props, calls };
}
/** The button whose text content includes `label`, found in the element tree the component returns. */
function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as React.ReactElement<{ children?: React.ReactNode }>).props?.children);
  return '';
}
function button(node: React.ReactNode, label: string): React.ReactElement<{ onClick: () => void; disabled?: boolean }> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const hit = button(n, label); if (hit) return hit; } return null; }
  const el = node as React.ReactElement<{ children?: React.ReactNode; onClick?: () => void }>;
  if (el.type === 'button' && (el.props.children === label || textOf(el.props.children).startsWith(label))) {
    return el as React.ReactElement<{ onClick: () => void }>;
  }
  return button(el.props?.children, label);
}

test('folder menu (폴더를 연 화면 v1): 고르기 · 정리하기 · 폴더 수정 · Flow로 만들기 · 날짜 골라 쓰기 · 내보내기, then 지우기 in its own red group', () => {
  const html = renderToStaticMarkup(React.createElement(FolderMenuSheet, setup({ select: () => {}, organize: () => {} }).props));
  const order = ['고르기', '정리하기', '폴더 수정', 'Flow로 만들기', '날짜 골라 쓰기', '내보내기', '지우기'].map(t => html.indexOf('>' + t + '<'));
  assert.ok(order.every(i => i > 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(html.includes('지금까지 한 일로 다시 쓸 수 있는 계획을 만들어요. 공개하지 않고 나만 써도 돼요.'));
  assert.ok(!html.includes('가져온 Flow 옵션'), 'only for an imported Flow');
  assert.ok(html.includes('폴더 메뉴 · 이사 준비'));
  assert.ok(html.includes('여러 할 일을 골라 날짜·폴더·다른 할 일 아래로 옮겨요'));
  assert.ok(!html.includes('Flow 예시에서 가져오기'), 'only for an empty folder');
  assert.ok(!html.includes('이 Flow로 새 폴더 만들기'), 'only once the folder has its own Flow');
  // Without the callbacks (not a preview account) the two rows stay out.
  const plain = renderToStaticMarkup(React.createElement(FolderMenuSheet, setup().props));
  assert.ok(!plain.includes('>고르기<') && !plain.includes('>정리하기<'));
});

test('folder menu: 빈 폴더는 Flow 예시에서 가져오기, Flow가 있으면 이 Flow로 새 폴더 만들기 (답 10)', () => {
  const calls: string[] = [];
  const empty = setup({ examples: () => calls.push('examples') });
  assert.ok(renderToStaticMarkup(React.createElement(FolderMenuSheet, empty.props)).includes('Flow 예시에서 가져오기'));
  button(FolderMenuSheet(empty.props), 'Flow 예시에서 가져오기')!.props.onClick();
  assert.deepEqual(empty.calls.slice(-1), ['close']);
  assert.deepEqual(calls, ['examples']);
  const owned = setup({ hasFlow: true, reuse: () => calls.push('reuse') });
  const html = renderToStaticMarkup(React.createElement(FolderMenuSheet, owned.props));
  assert.ok(html.includes('Flow 고치기') && html.includes('이 Flow로 새 폴더 만들기'));
  button(FolderMenuSheet(owned.props), '이 Flow로 새 폴더 만들기')!.props.onClick();
  assert.deepEqual(calls, ['examples', 'reuse']);
});

test('Flow로 만들기 / Flow 고치기 opens the draft flow for this folder (startDraft), after closing the sheet', () => {
  const { props, calls } = setup();
  const draft = button(FolderMenuSheet(props), 'Flow로 만들기');
  assert.ok(draft);
  draft.props.onClick();
  assert.deepEqual(calls, ['close', 'draft:folder-1']);

  // Once a Flow draft exists, the top item reads Flow 고치기.
  const existing = setup({ hasFlow: true });
  const editFlow = button(FolderMenuSheet(existing.props), 'Flow 고치기');
  assert.ok(editFlow);
  editFlow.props.onClick();
  assert.deepEqual(existing.calls, ['close', 'draft:folder-1']);

  // An imported Flow also gets its options; without the Flow feature neither shows.
  const imported = setup({ imported: true });
  button(FolderMenuSheet(imported.props), '가져온 Flow 옵션')!.props.onClick();
  assert.deepEqual(imported.calls, ['close', 'run:folder-1']);
  assert.equal(button(FolderMenuSheet(setup({ flows: null }).props), 'Flow로 만들기'), null);
  assert.equal(button(FolderMenuSheet(setup({ readOnly: true }).props), 'Flow로 만들기')!.props.disabled, true);
});
