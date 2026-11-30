import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chipOrder, createdText, defaultFolder, findRows, firstRow, folderLastUsed, folderPathName, imeHoldsKey, moveRow, newFolderPut,
  newFolderTarget, pickerOrder, recentFolders, TIMETABLE_KEEP_MS, withPicked, type FindRow, type PickerFolder,
} from './folder-picker';

const F = (id: string, title: string, sort_key: string, more: Partial<PickerFolder> = {}): PickerFolder =>
  ({ id, title, sort_key, parent_id: null, pinned: false, closed_on: null, deleted_at: null, ...more });
// The mockup's folders: 일·운동 pinned, 사이드 프로젝트 › 기획/개발, 여행 › 제주, two ended, one deleted, one imported.
const folders: PickerFolder[] = [
  F('home', '집안일', 'C'), F('work', '일', 'K', { pinned: true }), F('fit', '운동', 'B', { pinned: true }),
  F('money', '가계부', 'D'), F('side', '사이드 프로젝트', 'E'), F('side-dev', '개발', 'B', { parent_id: 'side' }),
  F('side-plan', '기획', 'A', { parent_id: 'side' }), F('trip', '여행', 'F'), F('jeju', '제주', 'A', { parent_id: 'trip' }),
  F('cert', '자격증 시험', 'G', { closed_on: '2026-11-01' }), F('blog', '블로그 옮기기', 'H', { closed_on: '2026-10-01' }),
  F('gone', '지운 폴더', 'I', { deleted_at: '2026-11-20T00:00:00Z' }), F('flow', '가져온 Flow', 'J', { source: { flow: 1 } }),
];
const T = (folder_id: string | null, updated_at: string, deleted_at: string | null = null) => ({ folder_id, updated_at, deleted_at });
const tasks = [
  T('home', '2026-11-30T09:00:00Z'), T('home', '2026-11-29T09:00:00Z'), T('side-dev', '2026-11-30T08:00:00Z'),
  T('money', '2026-11-30T07:00:00Z'), T('fit', '2026-11-30T06:00:00Z'), T('cert', '2026-11-30T10:00:00Z'),
  T('gone', '2026-11-30T11:00:00Z'), T(null, '2026-11-30T12:00:00Z'), T('work', '2026-11-30T13:00:00Z', '2026-11-30T13:00:01Z'),
];

test('폴더 순서: 📌 first, then sort_key; a sub-folder right under its folder; ended folders apart; deleted never', () => {
  const { open, closed } = pickerOrder(folders);
  assert.deepEqual(open.map(o => o.folder.id), ['fit', 'work', 'home', 'money', 'side', 'side-plan', 'side-dev', 'trip', 'jeju', 'flow']);
  assert.deepEqual(open.filter(o => o.depth).map(o => o.folder.id), ['side-plan', 'side-dev', 'jeju']);
  assert.deepEqual(closed.map(f => f.id), ['cert', 'blog']);
  assert.ok(!pickerOrder(folders, { noSource: true }).open.some(o => o.folder.id === 'flow'), '고르기 막대 leaves imported Flow folders out');
  assert.equal(folderPathName(folders.find(f => f.id === 'side-dev')!, folders), '사이드 프로젝트 › 개발');
});

test('최근 (결정 2): newest written or changed first; ended, deleted and deleted-task folders never; the default skipped', () => {
  const used = folderLastUsed(tasks);
  assert.equal(used.get('home'), '2026-11-30T09:00:00Z', 'the newest task of a folder counts');
  assert.ok(!used.has('work'), 'a deleted task does not count');
  assert.deepEqual(recentFolders(folders, used, { limit: 5 }), ['home', 'side-dev', 'money', 'fit']);
  assert.deepEqual(recentFolders(folders, used, { limit: 3, skip: 'home' }), ['side-dev', 'money', 'fit']);
});

test('칩 순서: [기본값] [최근 3] [폴더 없음]; 폴더 없음 first when it is the default; a found folder goes after the default', () => {
  assert.deepEqual(chipOrder('home', ['home', 'side-dev', 'money', 'fit']), ['home', 'side-dev', 'money', 'fit', null]);
  assert.deepEqual(chipOrder(null, ['home', 'side-dev', 'money', 'fit']), [null, 'home', 'side-dev', 'money']);
  assert.deepEqual(chipOrder(null, []), [null]);
  assert.deepEqual(withPicked([null, 'home', 'money'], 'jeju'), [null, 'jeju', 'home', 'money']);
  assert.deepEqual(withPicked([null, 'home'], 'home'), [null, 'home'], 'a chip already there does not move');
});

test('기본값 규칙 (plan §3)', () => {
  assert.equal(defaultFolder({ kind: 'folder-end', folder: 'home' }, folders), 'home');
  assert.equal(defaultFolder({ kind: 'below-task', aboveFolder: 'money' }, folders), 'money');
  assert.equal(defaultFolder({ kind: 'below-task', aboveFolder: 'gone' }, folders), null, 'a deleted folder is no default');
  for (const kind of ['date-head', 'empty-day', 'today-margin'] as const) assert.equal(defaultFolder({ kind }, folders), null);
  const now = 1_000_000_000;
  assert.equal(defaultFolder({ kind: 'timetable', last: { folderId: 'fit', at: now - 60_000 }, now }, folders), 'fit', 'within 10 minutes');
  assert.equal(defaultFolder({ kind: 'timetable', last: { folderId: 'fit', at: now - TIMETABLE_KEEP_MS }, now }, folders), null);
  assert.equal(defaultFolder({ kind: 'timetable', last: null, now }, folders), null);
  assert.equal(defaultFolder({ kind: 'current', folder: 'side-dev' }, folders), 'side-dev');
});

const ids = (rows: FindRow[]) => rows.map(r => (r.kind === 'folder' ? r.id : r.kind === 'new' ? '+' + r.name : r.kind === 'taken' ? 'taken:' + r.name : r.kind === 'none' ? '-' : 'closed:' + r.count));
test('찾기 창, nothing typed: 폴더 없음, 폴더 탭 order, 끝낸 폴더 N folded (opens on demand)', () => {
  const used = folderLastUsed(tasks);
  assert.deepEqual(ids(findRows(folders, used, '')), ['-', 'fit', 'work', 'home', 'money', 'side', 'side-plan', 'side-dev', 'trip', 'jeju', 'flow', 'closed:2']);
  assert.deepEqual(ids(findRows(folders, used, '', { showClosed: true })).slice(-3), ['closed:2', 'cert', 'blog']);
  assert.equal(ids(findRows(folders, used, '', { allowNone: false }))[0], 'fit');
});

test('찾기 창, typed: matches (초성 too, sub-folders by path); 새 폴더 줄 first when nothing matches, last otherwise, never for an existing name or jamo', () => {
  const used = folderLastUsed(tasks);
  assert.deepEqual(ids(findRows(folders, used, 'ㅇㄷ')), ['fit', 'side'], '초성 ㅇㄷ → 운동 first (사이드 → ㅅㅇㄷ… too), no new-folder row for jamo');
  const dev = findRows(folders, used, '개발');
  assert.deepEqual(ids(dev), ['side-dev']);
  assert.equal(dev[0].kind === 'folder' && dev[0].path, '사이드 프로젝트 › 개발', 'a sub-folder shows its path');
  assert.deepEqual(ids(findRows(folders, used, '사이드')), ['side', 'side-plan', 'side-dev', '+사이드'], 'sub-folders found by their folder');
  assert.deepEqual(ids(findRows(folders, used, '  독서   모임 ')), ['+독서 모임'], 'nothing matches: the new row comes first (Enter makes it)');
  assert.deepEqual(ids(findRows(folders, used, '운')), ['fit', '+운']);
  assert.deepEqual(ids(findRows(folders, used, '운동')), ['fit'], 'the exact name exists: no new row');
  assert.deepEqual(ids(findRows(folders, used, '독서', { allowCreate: false })), [], 'no store: no new row');
  assert.ok(!ids(findRows(folders, used, '지운')).includes('gone'), 'deleted folders are never found');
  assert.deepEqual(ids(findRows(folders, used, '자격')), ['cert', '+자격'], 'an ended folder can still be found');
});

test('찾기 창 keys: the current folder is picked first when nothing is typed, the top row otherwise; ↑↓ stop at the ends', () => {
  const rows = findRows(folders, folderLastUsed(tasks), '');
  assert.equal(firstRow(rows, 'home', false), 3);
  assert.equal(firstRow(rows, null, false), 0);
  assert.equal(firstRow(rows, undefined, false), 0);
  assert.equal(firstRow(rows, 'home', true), 0);
  assert.equal(moveRow(0, 'ArrowUp', 5), 0);
  assert.equal(moveRow(4, 'ArrowDown', 5), 4);
  assert.equal(moveRow(1, 'ArrowDown', 5), 2);
  assert.equal(moveRow(1, 'Enter', 5), null);
});

test('조합 중 키: Enter·Esc held while composing (isComposing, 229, Process, the field’s flag) and an Esc just after it ended', () => {
  const now = 10_000;
  assert.equal(imeHoldsKey({ key: 'Enter', isComposing: true }, false, -1e9, now), true);
  assert.equal(imeHoldsKey({ key: 'Escape', keyCode: 229 }, false, -1e9, now), true);
  assert.equal(imeHoldsKey({ key: 'Enter', nativeEvent: { isComposing: true } }, false, -1e9, now), true);
  assert.equal(imeHoldsKey({ key: 'Escape' }, true, -1e9, now), true, 'the field still composing');
  assert.equal(imeHoldsKey({ key: 'Escape' }, false, now - 20, now), true, 'Safari: compositionend came just before this Esc');
  assert.equal(imeHoldsKey({ key: 'Escape' }, false, now - 500, now), false);
  assert.equal(imeHoldsKey({ key: 'Enter' }, false, now - 20, now), false, 'an Enter after the composition makes the choice');
});

test('새 폴더 줄: the existing folder.put after the last folder; the notice’s 조사 follows the last syllable', () => {
  const op = newFolderPut(folders, ' 독서  모임 ', 'device-abcd12', { id: 'folder-x', opId: 'op-x', at: 1 });
  assert.equal(op.kind, 'folder.put');
  assert.equal(op.row.title, '독서 모임');
  assert.ok(op.row.sort_key > 'K', 'after the last sort_key');
  assert.equal(createdText('독서 모임'), '새 폴더 ‘독서 모임’을 만들었어요');
  assert.equal(createdText('운동하기'), '새 폴더 ‘운동하기’를 만들었어요');
  assert.equal(createdText('Gym'), '새 폴더 ‘Gym’을(를) 만들었어요');
});

test('새 폴더 이름과 옮길 대상은 따로 본다 (Codex 12/1 FIX 1): a name a hidden folder holds is neither made nor picked', () => {
  const used = folderLastUsed(tasks);
  assert.deepEqual(newFolderTarget(folders, ' 가져온  Flow ', { noSource: true }), { kind: 'taken' });
  assert.deepEqual(newFolderTarget(folders, '가져온 Flow'), { kind: 'existing', id: 'flow' });
  assert.deepEqual(newFolderTarget(folders, '운동', { noSource: true }), { kind: 'existing', id: 'fit' });
  assert.deepEqual(newFolderTarget(folders, '지운 폴더', { noSource: true }), { kind: 'new' }, 'a deleted folder’s name is free');
  assert.deepEqual(newFolderTarget(folders, '  '), { kind: 'empty' });
  assert.deepEqual(ids(findRows(folders, used, '가져온 Flow', { noSource: true })), ['taken:가져온 Flow'], 'no row to pick, no + 새 폴더');
  assert.deepEqual(ids(findRows(folders, used, '가져온 Flow')), ['flow']);
});
