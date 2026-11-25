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

test('folder menu (v2.3): Flow로 만들기 · 폴더 수정 · 내보내기 · 날짜 골라 쓰기, then 지우기 in its own red group', () => {
  const html = renderToStaticMarkup(React.createElement(FolderMenuSheet, setup().props));
  const order = ['Flow로 만들기', '폴더 수정', '내보내기', '날짜 골라 쓰기', '지우기'].map(t => html.indexOf('>' + t + '<'));
  assert.ok(order.every(i => i > 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(html.includes('지금까지 한 일로 다시 쓸 수 있는 계획을 만들어요. 공개하지 않고 나만 써도 돼요.'));
  assert.ok(!html.includes('가져온 Flow 옵션'), 'only for an imported Flow');
  assert.ok(html.includes('폴더 메뉴 · 이사 준비'));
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
