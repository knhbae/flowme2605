// 다음 묶음 A②·A③·G③ (12/8): an empty Enter in a 하위 할 일 list ends the writing; 자세히's empty 하위 line says
// '+ 하위 할 일 추가'; an empty folder's top line says '{폴더}에 첫 할 일을 써 보세요'.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { listWords, nestedSubEnds } from './write-rules';

test('A② 하위 목록의 빈 줄 Enter: 하위 입력이 끝난다 (보드에서 하위로 바꾼 줄·맨 위 목록은 지금처럼 한 단계 나온다)', () => {
  assert.equal(nestedSubEnds({ nested: true, chosen: false, parent: 'p' }), true);
  assert.equal(nestedSubEnds({ nested: true, chosen: true, parent: 'p' }), false, '← 위로 / → 하위로 chosen on the board');
  assert.equal(nestedSubEnds({ nested: false, chosen: false, parent: 'p' }), false, 'a 하위 line made in a top-level list');
  assert.equal(nestedSubEnds({ nested: true, chosen: false, parent: null }), false);
  const v21 = fs.readFileSync(path.join(__dirname, 'LineV21.tsx'), 'utf8');
  assert.match(v21, /if \(nestedSubEnds\(\{ nested: ctx\.nested, chosen: !!kindRef\.current, parent: ctx\.place\(\)\.parent_id \}\)\s*\|\| field\.current\?\.closest\('\[data-v14-folder-write\]'\)\) return false;/);
});

test('A③·G③ 목록이 준 말: 아직 할 일이 없고 목록이 연 그대로일 때만', () => {
  const base = { words: '+ 하위 할 일 추가', rowless: true, chosen: false, left: false, atHome: true, kind: 'sub' as const, nested: true, entry: false };
  assert.equal(listWords(base), '+ 하위 할 일 추가');
  assert.equal(listWords({ ...base, rowless: false }), null);
  assert.equal(listWords({ ...base, nested: false }), null);
  assert.equal(listWords({ ...base, chosen: true }), null);
  assert.equal(listWords({ ...base, words: undefined }), null);
  const folder = { ...base, words: '독서에 첫 할 일을 써 보세요', kind: 'task' as const, nested: false, entry: true };
  assert.equal(listWords(folder), '독서에 첫 할 일을 써 보세요');
  assert.equal(listWords({ ...folder, atHome: false }), null, 'another folder chosen on the board');
  assert.equal(listWords({ ...folder, left: true }), null);
  assert.equal(listWords({ ...folder, entry: false }), null, 'a day line in a folder keeps its folder hint (폰 달력)');
  assert.equal(listWords({ ...folder, kind: 'memo' }), null);
  const v21 = fs.readFileSync(path.join(__dirname, 'LineV21.tsx'), 'utf8');
  assert.match(v21, /if \(el && el\.placeholder !== hint\) el\.placeholder = hint;/);
  const detail = fs.readFileSync(path.join(__dirname, '../today/TaskDetail.tsx'), 'utf8');
  assert.match(detail, /<TuLineList store=\{store\} ids=\{children\.map\(c => c\.id\)\} place=\{\{ \.\.\.place!, parent_id: taskId \}\} showBlank blankPlaceholder="\+ 하위 할 일 추가"/);
});
