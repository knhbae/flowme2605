import test from 'node:test';
import assert from 'node:assert/strict';
import { boardKeys, boardRows, dateChoiceOn, dateChoices, dateValue, emptyEnter, folderChoices, linePlaceholder, type LineSlot } from './line-input';

const slot = (s: Partial<LineSlot>): LineSlot => ({ kind: 'task', above: false, folder: null, ...s });

test('줄 쓰기 v2.1: the hint says where the line writes', () => {
  assert.equal(linePlaceholder(slot({})), '할 일 쓰기', 'an empty day');
  assert.equal(linePlaceholder(slot({ above: true })), '다음 할 일');
  assert.equal(linePlaceholder(slot({ folder: '회사', above: true })), '회사에 다음 할 일');
  assert.equal(linePlaceholder(slot({ folder: '회사' })), '회사에 할 일 쓰기');
  assert.equal(linePlaceholder(slot({ leftFolder: true, above: true })), '폴더 없이 할 일 쓰기');
  assert.equal(linePlaceholder(slot({ kind: 'sub', above: true })), '하위 할 일');
  assert.equal(linePlaceholder(slot({ kind: 'memo', above: true })), '메모');
});

test('the board: what this line can do, 3 or fewer in one row, more in two', () => {
  const cases: [Partial<LineSlot>, string[], 1 | 2][] = [
    [{}, ['folder', 'date', 'repeat'], 1],
    [{ above: true }, ['sub', 'memo', 'folder', 'date', 'repeat'], 2],
    [{ above: true, folder: '회사' }, ['sub', 'memo', 'folder', 'date', 'repeat'], 2],
    [{ above: true, hasChildren: true }, ['folder', 'date', 'repeat'], 1],
    [{ kind: 'sub', above: true }, ['up', 'memo', 'date'], 1],
    [{ kind: 'memo', above: true }, ['task'], 1],
  ];
  for (const [s, keys, rows] of cases) {
    assert.deepEqual(boardKeys(slot(s)), keys, JSON.stringify(s));
    assert.equal(boardRows(keys.length), rows, JSON.stringify(s));
  }
  assert.equal(boardRows(4), 2, 'a panel (four choices and ← name) is two rows with 완료');
});

test('Enter on an empty line steps out one level: 하위·메모 → 할 일 → out of the folder → end', () => {
  assert.equal(emptyEnter(slot({ kind: 'sub' })), 'to-task');
  assert.equal(emptyEnter(slot({ kind: 'memo' })), 'to-task');
  assert.equal(emptyEnter(slot({ folder: '회사' })), 'leave-folder');
  assert.equal(emptyEnter(slot({ leftFolder: true })), 'finish');
  assert.equal(emptyEnter(slot({ above: true })), 'finish');
});

test('the 날짜 panel follows the line: on another day nothing is marked and 오늘 is a move (Gemini 3rd review)', () => {
  const today = '2026-11-24';
  const choices = dateChoices(today, false);
  assert.deepEqual(choices.map(c => c.label), ['오늘', '내일', '다음 주', '날짜·마감 정하기']);
  const onDay = (date: string) => choices.filter(c => dateChoiceOn(c, { do_unit: 'day', do_date: date })).map(c => c.key);
  assert.deepEqual(onDay('2026-11-24'), ['today']);
  assert.deepEqual(onDay('2026-11-25'), ['tomorrow']);
  assert.deepEqual(onDay('2026-11-26'), [], 'a line on 11/26 marks no choice');
  assert.deepEqual(choices.filter(c => dateChoiceOn(c, { do_unit: 'week', do_date: '2026-11-30' })).map(c => c.key), ['next-week']);
  assert.deepEqual(dateChoices(today, true).map(c => c.label), ['위 할 일과 같이', '내일', '다음 주', '날짜 정하기']);
  assert.equal(dateValue({ do_unit: 'day', do_date: '2026-11-26' }, today), '11/26(목)');
  assert.equal(dateValue({ do_unit: 'day', do_date: today }, today), '오늘');
  assert.equal(dateValue({ do_unit: 'day', do_date: '2026-11-25' }, today), '내일');
  assert.equal(dateValue({ do_unit: 'week', do_date: '2026-11-23' }, today), '이번 주');
  assert.equal(dateValue({ do_unit: 'week', do_date: '2026-11-30' }, today), '다음 주');
  assert.equal(dateValue({ do_unit: 'month', do_date: '2026-12-01' }, today), '12월');
  assert.equal(dateValue({ do_unit: 'none', do_date: null }, today), '날짜 없음');
});

test('the 폴더 panel: the line\'s folder first, two shown, the rest behind 다른 폴더', () => {
  const folders = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(folderChoices(folders, 'c'), { shown: [{ id: 'c' }, { id: 'a' }], more: true });
  assert.deepEqual(folderChoices(folders.slice(0, 2), null), { shown: [{ id: 'a' }, { id: 'b' }], more: false });
  assert.deepEqual(folderChoices([], null), { shown: [], more: false });
});
