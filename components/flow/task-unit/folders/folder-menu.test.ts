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
const { FolderMenuV14Sheet } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');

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

test('폴더 상세 ⋯는 먼저 닫히고 고르기·정리하기·내보내기·공유를 각각 실행한다', () => {
  const calls: string[] = [];
  const log = (name: string) => () => { calls.push(name); };
  const props = {
    title: '이사', readOnly: false, hasBundles: false, viewMode: 'date' as const,
    onRename: log('rename'), onEdit: log('edit'), onToggleViewMode: log('view'), onDelete: log('delete'), close: log('close'),
    onSelect: log('select'), onOrganize: log('organize'), onExportFolder: log('export'), onExportFlow: log('share'),
    undoLabel: '계약서 확인', onUndo: log('undo'),
  };
  const menu = FolderMenuV14Sheet(props);
  for (const [label, action] of [['이름 바꾸기', 'rename'], ['폴더 설정', 'edit'], ['최근 변경 되돌리기 · 계약서 확인', 'undo'], ['고르기', 'select'],
    ['정리하기', 'organize'], ['이 폴더 내보내기', 'export'], ['계획 공유하기', 'share']]) {
    const item = button(menu, label);
    assert.ok(item && !item.props.disabled, label);
    item.props.onClick();
    assert.deepEqual(calls.splice(0), ['close', action]);
  }
  const readOnly = FolderMenuV14Sheet({ ...props, readOnly: true });
  for (const label of ['이름 바꾸기', '폴더 설정', '최근 변경 되돌리기', '고르기', '정리하기']) assert.equal(button(readOnly, label)?.props.disabled, true);
  assert.ok(!button(readOnly, '이 폴더 내보내기')!.props.disabled);
});

test('폴더 상세 ⋯ 첫 줄은 이름 바꾸기, 다음은 폴더 설정이다(폴더 화면 1차). 되돌리기는 변경이 없으면 꺼지고 제목 없는 변경은 되돌릴 수 있다', () => {
  const noop = () => {};
  const props = { title: '이사', readOnly: false, hasBundles: false, viewMode: 'date' as const,
    onRename: noop, onToggleViewMode: noop, onDelete: noop, close: noop, onUndo: noop };
  const empty = FolderMenuV14Sheet({ ...props, undoLabel: null });
  assert.equal(button(empty, '최근 변경 되돌리기')?.props.disabled, true);
  assert.match(textOf(empty), /^이름 바꾸기폴더 설정색 · 아이콘 · 기준 날 · 고정최근 변경 되돌리기변경 없음/);
  assert.equal(button(FolderMenuV14Sheet({ ...props, undoLabel: '' }), '최근 변경 되돌리기')?.props.disabled, false);
});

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
