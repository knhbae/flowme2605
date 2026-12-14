// 폴더 화면 1차 (12/14): in-place rename (Enter · blur · Esc · Korean IME), the ⋯ contents and order, 폴더 설정,
// the one progress line, and the narrow-width layout rules. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const req = createRequire(__filename);
// Class names come back as their own keys so the markup can be checked ('foot', 'primary', 'danger').
const classes: Record<string | symbol, unknown> = new Proxy({}, { get: (_t, k) => k === 'default' ? classes : k === '__esModule' ? undefined : typeof k === 'string' ? k : undefined });
req.extensions['.css'] = m => { m.exports = classes; };
Object.assign(globalThis, { React });
const { renameControl, renameTarget, InlineFolderTitle, FolderSettingsSheet, folderSettingsPatch } = req('./FolderForm') as typeof import('./FolderForm');
const { FolderMoreMenu, ImportedFlowMenu, folderProgressLine } = req('./FoldersView') as typeof import('./FoldersView');
const { FolderMenuV14Sheet } = req('./FolderV2Detail') as typeof import('./FolderV2Detail');
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
const key = (k: string, extra: Partial<{ code: string; isComposing: boolean; keyCode: number }> = {}) => {
  const ev = { key: k, ...extra, prevented: false, preventDefault() { ev.prevented = true; } };
  return ev;
};
function rename(original = '이사 준비', taken: string[] = ['건강검진']) {
  const saved: string[] = []; let closed = 0;
  const c = renameControl({ original, save: t => saved.push(t), close: () => { closed++; }, isDuplicate: t => taken.includes(t) });
  return { c, saved, closed: () => closed };
}

test('rename in place: Enter saves the trimmed name once; later keys and blur do nothing', () => {
  const { c, saved, closed } = rename();
  const enter = key('Enter');
  assert.equal(c.keyDown(enter, '  이사   준비 2  '), 'saved');
  assert.equal(enter.prevented, true);
  assert.deepEqual(saved, ['이사 준비 2']);
  assert.equal(c.blur('이사 준비 3'), null);
  assert.equal(c.keyDown(key('Enter'), 'x'), null);
  assert.deepEqual(saved, ['이사 준비 2']);
  assert.equal(closed(), 0, 'a save closes through save, not close');
});

test('rename in place: leaving the field (blur) saves; NumpadEnter saves too', () => {
  const a = rename();
  assert.equal(a.c.blur('새 이름'), 'saved');
  assert.deepEqual(a.saved, ['새 이름']);
  const b = rename();
  assert.equal(b.c.keyDown(key('x', { code: 'NumpadEnter' }), '숫자판 엔터'), 'saved');
  assert.deepEqual(b.saved, ['숫자판 엔터']);
});

test('rename in place: Esc cancels without saving, and a blur right after does not save', () => {
  const { c, saved, closed } = rename();
  const esc = key('Escape');
  assert.equal(c.keyDown(esc, '안 바꿀 이름'), 'cancel');
  assert.equal(esc.prevented, true);
  assert.equal(c.blur('안 바꿀 이름'), null);
  assert.deepEqual(saved, []);
  assert.equal(closed(), 1);
});

test('rename in place: empty or unchanged names just close; a taken name stays open on Enter and closes unsaved on blur', () => {
  const empty = rename();
  assert.equal(empty.c.keyDown(key('Enter'), '   '), 'unchanged');
  assert.equal(empty.closed(), 1);
  const same = rename();
  assert.equal(same.c.blur(' 이사  준비 '), 'unchanged');
  assert.deepEqual(same.saved, []);
  const dup = rename();
  assert.equal(dup.c.keyDown(key('Enter'), '건강검진'), 'duplicate');
  assert.equal(dup.closed(), 0, 'still editing');
  assert.equal(dup.c.keyDown(key('Enter'), '건강검진 2'), 'saved');
  assert.deepEqual(dup.saved, ['건강검진 2']);
  const dupBlur = rename();
  assert.equal(dupBlur.c.blur('건강검진'), 'duplicate');
  assert.equal(dupBlur.closed(), 1);
  assert.deepEqual(dupBlur.saved, []);
});

test('rename in place, Korean IME: Enter while composing never saves mid-word; the finished word saves after compositionend', () => {
  const { c, saved } = rename();
  c.compositionStart();
  // The IME's own Enter (isComposing / keyCode 229) confirms the syllable; nothing is saved yet.
  const imeEnter = key('Enter', { isComposing: true, keyCode: 229 });
  assert.equal(c.keyDown(imeEnter, '이삿ㄴ'), null);
  assert.equal(imeEnter.prevented, true);
  assert.deepEqual(saved, []);
  assert.equal(c.compositionEnd('이삿날'), 'saved');
  assert.deepEqual(saved, ['이삿날']);
});

test('rename in place, Korean IME: keyCode 229 Enter without composition events is ignored, and typing on saves nothing', () => {
  const { c, saved } = rename();
  assert.equal(c.keyDown(key('Enter', { keyCode: 229 }), '이삿'), null);
  assert.equal(c.keyDown(key('Process', { isComposing: true }), '이삿ㄴ'), null);
  assert.deepEqual(saved, []);
  c.compositionStart();
  assert.equal(c.compositionEnd('이삿날'), null, 'compositionend alone does not save');
  assert.equal(c.keyDown(key('Enter'), '이삿날'), 'saved');
  assert.deepEqual(saved, ['이삿날']);
});

test('rename in place, Korean IME: a blur in the middle of a word waits for compositionend (or settles later) and saves the whole word', () => {
  const a = rename();
  a.c.compositionStart();
  assert.equal(a.c.blur('주소 바꾸ㄱ'), null);
  assert.deepEqual(a.saved, []);
  assert.equal(a.c.compositionEnd('주소 바꾸기'), 'saved');
  assert.deepEqual(a.saved, ['주소 바꾸기']);
  // No compositionend after the blur: the fallback settles with what the field holds then.
  const b = rename();
  b.c.compositionStart();
  assert.equal(b.c.blur('짐 싸'), null);
  assert.equal(b.c.settle('짐 싸기'), 'saved');
  assert.deepEqual(b.saved, ['짐 싸기']);
  assert.equal(b.c.compositionEnd('짐 싸기'), null, 'once saved, a late compositionend does nothing');
  // settle does nothing when no blur is waiting.
  const d = rename();
  d.c.compositionStart();
  assert.equal(d.c.settle('x'), null);
});

const folder = (over: Partial<TuFolder> = {}): TuFolder => ({ id: 'f1', title: '이사 준비', sort_key: 'a', parent_id: null, color: 'indigo', icon: 'box',
  end_date: null, pinned: false, source: null, ext: {}, deleted_at: null, updated_at: '2026-12-14T00:00:00Z', closed_on: null, ...over } as unknown as TuFolder);
const store = (readOnly = false) => ({ readOnly, getFolders: () => [folder()], updateFolder: async () => {} }) as unknown as TuStore;

test('the title is a button that starts the rename (no dialog); read-only shows plain text', () => {
  const html = renderToStaticMarkup(React.createElement(InlineFolderTitle, { store: store(), folder: folder(), label: '집 › 이사 준비' }));
  assert.match(html, /<button type="button"[^>]*data-folder-rename=""[^>]*title="눌러서 이름 바꾸기"[^>]*>집 › 이사 준비<\/button>/);
  assert.doesNotMatch(html, /aria-haspopup/);
  const ro = renderToStaticMarkup(React.createElement(InlineFolderTitle, { store: store(true), folder: folder() }));
  assert.doesNotMatch(ro, /<button/);
  assert.match(ro, />이사 준비</);
  // The field wires composition, keys and blur to the control and saves through updateFolder (folder.set).
  const src = read('FolderForm.tsx');
  assert.match(src, /onCompositionStart=\{\(\)=>control\.current\?\.compositionStart\(\)\}/);
  assert.match(src, /setTimeout\(\(\)=>\{result\(control\.current\?\.compositionEnd\(input\.value\)\?\?null\);\},0\);/);
  assert.match(src, /store\.updateFolder\(folder\.id,\{title\}\)/);
  assert.match(src, /✓ 저장됨/);
});

test('⋯ on the folder page: 이름 바꾸기 · 폴더 설정 · Flow로 보내기 · 내보내기, a line, then 폴더 지우기 in red; each closes first', () => {
  const calls: string[] = [];
  const log = (n: string) => () => { calls.push(n); };
  const props = { title: '이사 준비', readOnly: false, rename: log('rename'), settings: log('settings'), sendFlow: log('send'), exportFolder: log('export'),
    remove: log('delete'), close: log('close') };
  const html = renderToStaticMarkup(React.createElement(FolderMoreMenu, props));
  const order = ['>이름 바꾸기<', '>폴더 설정<', '>Flow로 보내기<', '>내보내기<', '<hr/>', '>폴더 지우기<'].map(t => html.indexOf(t));
  assert.ok(order.every(i => i > 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(html, /class="danger"[^>]*data-folder-more-item="delete"/);
  assert.doesNotMatch(html, /폴더 고치기|이 폴더 내보내기|가져온 Flow 옵션/);
  const el = FolderMoreMenu(props) as React.ReactElement<{ children: React.ReactElement<{ children: React.ReactNode[] }> }>;
  const items: React.ReactElement<{ onClick?: () => void; 'data-folder-more-item'?: string }>[] = [];
  const walk = (n: React.ReactNode) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n && typeof n === 'object' && 'props' in n) {
      const e = n as React.ReactElement<{ children?: React.ReactNode; 'data-folder-more-item'?: string; onClick?: () => void }>;
      if (e.props['data-folder-more-item']) items.push(e); else walk(e.props.children);
    }
  };
  walk(el);
  assert.deepEqual(items.map(i => i.props['data-folder-more-item']), ['rename', 'settings', 'send-flow', 'export', 'delete']);
  for (const i of items) i.props.onClick!();
  assert.deepEqual(calls, ['close', 'rename', 'close', 'settings', 'close', 'send', 'close', 'export', 'close', 'delete']);
  // Without Flow or export those rows stay out; read-only keeps 내보내기 only.
  const bare = renderToStaticMarkup(React.createElement(FolderMoreMenu, { ...props, sendFlow: undefined, exportFolder: undefined }));
  assert.doesNotMatch(bare, /Flow로 보내기|>내보내기</);
  const ro = renderToStaticMarkup(React.createElement(FolderMoreMenu, { ...props, readOnly: true }));
  assert.equal((ro.match(/disabled=""/g) ?? []).length, 4);
  assert.match(ro, /data-folder-more-item="export"[^>]*>내보내기/);
});

test('가져온 Flow ▾ keeps the old head actions: 기준 날 바꾸기 · 가져온 Flow 옵션 · 출처', () => {
  const html = renderToStaticMarkup(React.createElement(ImportedFlowMenu, { authorDeleted: false, readOnly: false, anchorLabel: '납품일 1월 22일 금요일',
    paused: true, anchor: () => {}, options: () => {}, copy: () => {}, link: 'https://example.com/flow', close: () => {} }));
  for (const t of ['납품일 1월 22일 금요일 · 바꾸기', '가져온 Flow 옵션', '출처 보기', '출처 링크 열기', '잠시 멈춤']) assert.ok(html.includes(t), t);
});

test('the default screen head: one progress line, + 날짜, 가져온 Flow ▾ only for a received Flow, the rest in ⋯; back reads ‹ 폴더', () => {
  assert.equal(folderProgressLine({ total: 4, done: 1, late: 0, base: null }), '4개 중 1개 끝냄');
  assert.equal(folderProgressLine({ total: 4, done: 1, late: 2, base: { name: '기준 날', day: '1월 22일', left: 39 } }),
    '4개 중 1개 끝냄 · 밀린 일 2 · 기준 날 1월 22일 (39일 남음)');
  assert.equal(folderProgressLine({ total: 0, done: 0, late: 0, base: null }), '아직 할 일 없음');
  const view = read('FoldersView.tsx');
  const headSrc = view.slice(view.indexOf('data-folder-head=""'), view.indexOf('{more && <FolderMoreMenu'));
  assert.ok(headSrc.includes('>+ 날짜</button>'));
  assert.ok(headSrc.includes("{!!folder.source && <button type=\"button\" className={head.chip}"));
  for (const gone of ['폴더 고치기', '이 폴더 내보내기', '>Flow로 보내기<', '폴더 지우기', '남은 일 {summary.open.length}개']) assert.ok(!headSrc.includes(gone), gone);
  assert.ok(view.includes(`data-folder-back="" onClick={()=>open(null)}>{wide?'‹ 폴더':'‹ 내 폴더'}`));
  assert.ok(!view.includes("?'‹ 오늘'") && !view.includes("backToToday??"));
});

test('V14 ⋯: 이름 바꾸기 · 폴더 설정 · 계획 공유하기 · 이 폴더 내보내기 first, the other tools after a line, 폴더 지우기 last', () => {
  const noop = () => {};
  const html = renderToStaticMarkup(React.createElement(FolderMenuV14Sheet, { title: '이사 준비', readOnly: false, hasBundles: true, viewMode: 'date',
    onRename: noop, onEdit: noop, onExportFlow: noop, onExportFolder: noop, onUndo: noop, undoLabel: null, onSelect: noop, onOrganize: noop,
    onToggleViewMode: noop, onAddBaseDay: noop, onRemoveSection: noop, onArchive: noop, onDelete: noop, close: noop }));
  const at = (t: string) => html.indexOf(t);
  const order = ['<b>이름 바꾸기</b>', '<b>폴더 설정</b>', '<b>계획 공유하기</b>', '<b>이 폴더 내보내기</b>', '최근 변경 되돌리기', '<b>날짜별 / 묶음별</b>',
    '<b>기준 날 정하기</b>', '<b>고르기</b>', '<b>정리하기</b>', '<b>묶음 빼기</b>', '<b>폴더 보관</b>', '<b>폴더 지우기</b>'].map(at);
  assert.ok(order.every(i => i > 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(at('<b>이 폴더 내보내기</b>') < html.indexOf('class="hr"') && html.indexOf('class="hr"') < at('최근 변경 되돌리기'));
  assert.doesNotMatch(html, /색·고정/);
});

test('폴더 설정: 색 · 아이콘 · 기준 날 · 고정, no name field, 닫기 then 저장 (primary) at the bottom; saves only what changed', () => {
  const html = renderToStaticMarkup(React.createElement(FolderSettingsSheet, { store: store(), folder: folder({ end_date: '2027-01-22' }), close: () => {} }));
  assert.match(html, /aria-label="폴더 설정"/);
  assert.doesNotMatch(html, /폴더 이름|끝나는 날|기준일/);
  for (const t of ['<legend>색</legend>', '<legend>아이콘</legend>', '기준 날', '비우기', '목록 맨 위에 고정']) assert.ok(html.includes(t), t);
  assert.match(html, /class="foot"><button type="button" class="ghost">닫기<\/button><button type="submit" class="primary" data-folder-settings-save="">저장<\/button><\/div>/);
  assert.deepEqual(folderSettingsPatch(folder(), { color: 'indigo', icon: 'box', end: '', pinned: false }), {});
  assert.deepEqual(folderSettingsPatch(folder({ color: null, icon: null } as Partial<TuFolder>), { color: 'indigo', icon: 'folder', end: '', pinned: false }), {});
  assert.deepEqual(folderSettingsPatch(folder({ end_date: '2027-01-22' }), { color: 'teal', icon: 'box', end: '', pinned: true }),
    { color: 'teal', end_date: null, pinned: true });
  // The old 'edit' form is gone from the folder page: 폴더 설정 opens instead, and the rename form says 기준 날 too.
  const view = read('FoldersView.tsx');
  assert.ok(view.includes("{form==='edit' && folder && <FolderSettingsSheet"));
  assert.ok(read('FolderForm.tsx').includes('<label className={styles.field}>기준 날<input'));
});

test('narrow widths: folder names leave the tablet rail, 700–959px is one column with a 전체 폴더 drawer, the band stays off a folder page', () => {
  const top = read('../today/TuToday.tsx');
  assert.ok(top.includes('{desktop && <FolderRail folders={folders}'));
  assert.ok(!top.includes('{wide && <FolderRail'));
  assert.equal((top.match(/className=\{folderHead\.treeBtn\}[^>]*data-folder-drawer-open=""/g) ?? []).length, 2, 'both top bars');
  assert.ok(top.includes("display:tab==='folders' && folderId && !settings?'none':'contents'"));
  const css = read('../today/TuToday.module.css');
  const narrow = css.slice(css.indexOf('@media(min-width:700px) and (max-width:959px){'));
  assert.match(narrow, /\.foldersLayout\[data-detail=true\]>\.folderList[^{]*\{display:none;\}/);
  const head = read('FolderHead.module.css');
  assert.match(head, /\.treeBtn \{ display: none; \}/);
  assert.match(head, /@media \(min-width: 700px\) and \(max-width: 959px\) \{\n  \.treeBtn \{ display: inline-flex;/);
  // The drawer starts closed and opens only on a press after mount.
  const view = read('FoldersView.tsx');
  assert.ok(view.includes('const [drawerOpen,setDrawerOpen]=useState(false),drawerAsked=useRef(props.folderDrawer);'));
});

// 12/14 Codex review fixes (P1-1 · P1-2 · P1-3 · P2-1 · P2-2).
test('review P1-1: the 폴더 설정 sheet and the folder detail never share a React key', () => {
  const src = read('FoldersView.tsx');
  const detail = src.match(/<FolderDetail key=\{([^}]+)\}/)?.[1];
  const sheet = src.match(/<FolderSettingsSheet key=\{([^}]+)\}/)?.[1];
  assert.equal(detail, 'folder.id');
  assert.ok(sheet, 'the sheet has a key');
  assert.notEqual(sheet, detail);
  assert.match(sheet!, /'settings-'\+folder\.id/);
});

test('review P1-2: a rename still waiting on compositionend is saved when the field goes away, once', () => {
  const { c, saved } = rename();
  c.compositionStart();
  assert.equal(c.blur('이사 준비 2'), null, 'blur mid-word waits');
  assert.equal(c.flush('이사 준비 2'), 'saved', 'leaving the folder saves instead of dropping it');
  assert.deepEqual(saved, ['이사 준비 2']);
  assert.equal(c.settle('이사 준비 2'), null, 'the late timer cannot save twice');
  assert.equal(c.compositionEnd('이사 준비 2'), null);
  assert.deepEqual(saved, ['이사 준비 2']);
  // An open field with no edit, or one already cancelled, saves nothing on the way out.
  const quiet = rename(); assert.equal(quiet.c.flush('이사 준비'), 'unchanged'); assert.deepEqual(quiet.saved, []);
  const esc = rename(); esc.c.keyDown(key('Escape'), '바뀐 이름'); assert.equal(esc.c.flush('바뀐 이름'), null); assert.deepEqual(esc.saved, []);
  // The component keeps the last value outside the DOM and flushes it on unmount, after clearing the timer.
  const src = read('FolderForm.tsx');
  assert.match(src, /onInput=\{e=>\{draft\.current=e\.currentTarget\.value;\}\}/);
  assert.match(src, /mounted\.current=false;\n\s+if \(settleTimer\.current\) clearTimeout\(settleTimer\.current\);[\s\S]{0,200}control\.current\?\.flush\(draft\.current\);/);
});

test('review P1-3: a name changed elsewhere meanwhile is never overwritten silently', () => {
  let stored = '이사 준비';
  const saved: string[] = []; let closed = 0;
  const make = () => renameControl({ original: '이사 준비', save: t => saved.push(t), close: () => { closed++; }, isDuplicate: () => false, latest: () => stored });
  // Another tab saves '이사 준비 (B)' while this one is typing; leaving the field (blur, ⋯) keeps the newer name.
  let c = make(); stored = '이사 준비 (B)';
  assert.equal(c.blur('이사 준비 (A)'), 'stale-closed');
  assert.deepEqual(saved, []); assert.equal(closed, 1);
  assert.equal(c.flush('이사 준비 (A)'), null, 'nothing more on unmount');
  // Enter keeps the field open and says why; a second, deliberate Enter replaces the newer name.
  stored = '이사 준비'; c = make(); stored = '이사 준비 (B)';
  assert.equal(c.keyDown(key('Enter'), '이사 준비 (A)'), 'stale');
  assert.deepEqual(saved, []);
  assert.equal(c.keyDown(key('Enter'), '이사 준비 (A)'), 'saved');
  assert.deepEqual(saved, ['이사 준비 (A)']);
  // Unmount with an untouched field after the other tab's change: nothing typed, nothing sent.
  stored = '이사 준비'; c = make(); stored = '이사 준비 (B)';
  assert.equal(c.flush('이사 준비'), 'unchanged');
  assert.deepEqual(saved, ['이사 준비 (A)']);
  // The component reads the stored name through renameTarget at the moment of saving.
  assert.match(read('FolderForm.tsx'), /latest:\(\)=>renameTarget\(store,folder\.id,sessionOwner\)/);
});

test('review P2-1 · P2-2: the field scrolls on screen before focus; the 기준 날 hint says what it changes', () => {
  const src = read('FolderForm.tsx');
  assert.match(src, /scrollIntoView\(\{block:'center'\}\);\n\s+field\.current\?\.focus\(\{preventScroll:true\}\);/);
  const store = { readOnly: false } as unknown as TuStore;
  const folder = { id: 'folder-a', title: '이사 준비', sort_key: 'K1', color: 'orange', icon: 'box', end_date: '2027-01-22', pinned: false } as unknown as TuFolder;
  const html = renderToStaticMarkup(React.createElement(FolderSettingsSheet, { store, folder, close: () => {} }));
  assert.match(html, /할 일에 정한 기준 날이 없을 때 폴더 목록의 남은 날\(D-\)을 이 날로 세요\./);
  assert.doesNotMatch(html, />남은 날\(D-\)을 이 날로 세요</);
});

// Review round 3 (12/14): one rule for every save. See renameControl and renameTarget.
type FakeFolder = { id: string; title: string; deleted_at?: string | null };
function fakeStore(folders: FakeFolder[], owner = 'owner-a', closed = false) {
  const ctl = new AbortController(); if (closed) ctl.abort();
  return { owner, readOnly: false, closeSignal: ctl.signal, getFolders: () => folders as unknown as readonly TuFolder[] };
}
function guarded(store: ReturnType<typeof fakeStore>, session: (() => string | null) | null) {
  const saved: string[] = [];
  const c = renameControl({ original: '이사 준비', save: t => saved.push(t), close: () => {}, isDuplicate: () => false,
    latest: () => renameTarget(store, 'folder-a', session) });
  return { c, saved };
}

test('review round 3 (a): a folder deleted elsewhere is never renamed (no folder.set to revive it), on any path', () => {
  const folders: FakeFolder[] = [{ id: 'folder-a', title: '이사 준비', deleted_at: null }];
  const store = fakeStore(folders);
  for (const exit of ['blur', 'flush', 'enter', 'composition'] as const) {
    folders[0].deleted_at = null;
    const { c, saved } = guarded(store, () => 'owner-a');
    folders[0].deleted_at = '2026-12-14T10:00:00Z'; // another tab: 폴더 지우기 (할 일도 같이)
    const r = exit === 'blur' ? c.blur('이사 준비 (A)') : exit === 'flush' ? c.flush('이사 준비 (A)')
      : exit === 'enter' ? c.keyDown(key('Enter'), '이사 준비 (A)') : (c.compositionStart(), c.blur('이사 준비 (A)'), c.settle('이사 준비 (A)'));
    assert.equal(r, 'gone', exit);
    assert.equal(c.dropped, '이사 준비 (A)', 'the draft stays in the notice');
    assert.deepEqual(saved, [], exit);
  }
  // Gone from the list entirely (purged or never synced here): same.
  const empty = guarded(fakeStore([]), null);
  assert.equal(empty.c.blur('이사 준비 (A)'), 'gone'); assert.deepEqual(empty.saved, []);
});

test('review round 3 (b): after sign-out or an account switch, nothing lands in the old account\'s queue', () => {
  const folders: FakeFolder[] = [{ id: 'folder-a', title: '이사 준비', deleted_at: null }];
  let signedIn: string | null = 'owner-a';
  // Another tab signs out: TuApp's owner is null before this screen unmounts or its store closes.
  let g = guarded(fakeStore(folders), () => signedIn); signedIn = null;
  assert.equal(g.c.flush('이사 준비 (A)'), 'gone'); assert.deepEqual(g.saved, []);
  // Another tab switches to account B.
  signedIn = 'owner-a'; g = guarded(fakeStore(folders), () => signedIn); signedIn = 'owner-b';
  assert.equal(g.c.blur('이사 준비 (A)'), 'gone'); assert.deepEqual(g.saved, []);
  // The store already closed (the old account's lifetime ended).
  g = guarded(fakeStore(folders, 'owner-a', true), () => 'owner-a');
  assert.equal(g.c.keyDown(key('Enter'), '이사 준비 (A)'), 'gone'); assert.deepEqual(g.saved, []);
  // Same account, open store, folder there: the save goes through.
  g = guarded(fakeStore(folders), () => 'owner-a');
  assert.equal(g.c.blur('이사 준비 (A)'), 'saved'); assert.deepEqual(g.saved, ['이사 준비 (A)']);
  // TuApp provides who is signed in now; the rename reads it from context.
  assert.match(read('../TuApp.tsx'), /const sessionOwner = useCallback\(\(\) => currentOwner\.current, \[\]\);/);
  assert.match(read('../TuApp.tsx'), /<TuSessionOwnerContext\.Provider value=\{sessionOwner\}>\{workspace\}<\/TuSessionOwnerContext\.Provider>/);
  assert.match(read('FolderForm.tsx'), /sessionOwner=useContext\(TuSessionOwnerContext\)/);
});

test('review round 3 (c): after the conflict notice only a second Enter replaces the newer name; ⋯, blur or leaving drop the draft', () => {
  const folders: FakeFolder[] = [{ id: 'folder-a', title: '이사 준비', deleted_at: null }];
  for (const exit of ['blur', 'flush', 'composition'] as const) {
    folders[0].title = '이사 준비';
    const { c, saved } = guarded(fakeStore(folders), () => 'owner-a');
    folders[0].title = '이사 준비 (B)';
    assert.equal(c.keyDown(key('Enter'), '이사 준비 (A)'), 'stale');
    const r = exit === 'blur' ? c.blur('이사 준비 (A)') : exit === 'flush' ? c.flush('이사 준비 (A)')
      : (c.compositionStart(), c.blur('이사 준비 (A)'), c.settle('이사 준비 (A)'));
    assert.equal(r, 'stale-closed', exit);
    assert.equal(c.dropped, '이사 준비 (A)');
    assert.deepEqual(saved, [], exit);
  }
  folders[0].title = '이사 준비';
  const { c, saved } = guarded(fakeStore(folders), () => 'owner-a');
  folders[0].title = '이사 준비 (B)';
  assert.equal(c.keyDown(key('Enter'), '이사 준비 (A)'), 'stale');
  assert.equal(c.keyDown(key('Enter'), '이사 준비 (A)'), 'saved');
  assert.deepEqual(saved, ['이사 준비 (A)']);
});

test('review round 3 P2: a card shows one D-n; the task-linked 기준 날 wins over the folder date', () => {
  const src = read('FolderJourneyList.tsx');
  assert.match(src, /const statusTag = card\.statusTag\?\.kind === 'dday' && badges\.get\(card\.folder\.id\) \? null : card\.statusTag;/);
  assert.match(src, /\{statusTag && <StatusTagView tag=\{statusTag\} \/>\}/);
  assert.doesNotMatch(src, /<StatusTagView tag=\{card\.statusTag\}/);
});
