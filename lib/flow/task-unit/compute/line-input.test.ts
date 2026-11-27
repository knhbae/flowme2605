import test from 'node:test';
import assert from 'node:assert/strict';
import { boardColumns, boardKeys, boardRows, dateChoiceOn, dateChoices, dateValue, emptyEnter, folderChoices, isImeComposing, keyHints, linePlaceholder, quickTimes, removeNewlineAt, type LineSlot } from './line-input';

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

test('the board: what this line can do, 3 or fewer in one row, more in two; 더 보기 last before 완료 (11/24 19:5x)', () => {
  const cases: [Partial<LineSlot>, string[], 1 | 2, number][] = [
    [{}, ['folder', 'date', 'repeat', 'more'], 2, 3],
    [{ above: true }, ['sub', 'memo', 'folder', 'date', 'repeat', 'more'], 2, 4],
    [{ above: true, folder: '회사' }, ['sub', 'memo', 'folder', 'date', 'repeat', 'more'], 2, 4],
    [{ above: true, hasChildren: true }, ['folder', 'date', 'repeat', 'more'], 2, 3],
    [{ kind: 'sub', above: true }, ['up', 'memo', 'date', 'more'], 2, 3],
    [{ kind: 'memo', above: true }, ['task'], 1, 2],
  ];
  for (const [s, keys, rows, columns] of cases) {
    assert.deepEqual(boardKeys(slot(s)), keys, JSON.stringify(s));
    assert.equal(boardRows(keys.length), rows, JSON.stringify(s));
    assert.equal(boardColumns(keys.length), columns, 'never a third row: ' + JSON.stringify(s));
  }
  assert.equal(boardRows(4), 2, 'a panel (four choices and ← name) is two rows with 완료');
  assert.equal(boardColumns(6), 4, 'the 날짜 panel with 시간 (five choices and ← 날짜) and 완료: seven cells in two rows of four');
  assert.equal(boardColumns(3), 4, 'one row holds every cell');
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
  assert.deepEqual(choices.map(c => c.label), ['오늘', '내일', '다음 주', '시간', '날짜·마감 정하기']);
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

test('시간 (11/24 19:5x): quick times 30 minutes apart, from the next half hour today or from 09:00 on another day', () => {
  assert.deepEqual(quickTimes(true, 14 * 60 + 10), ['14:30', '15:00', '15:30', '16:00', '16:30', '17:00']);
  assert.deepEqual(quickTimes(true, 14 * 60 + 30), ['15:00', '15:30', '16:00', '16:30', '17:00', '17:30'], 'at 14:30 the next is 15:00');
  assert.deepEqual(quickTimes(false, 22 * 60), ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']);
  assert.deepEqual(quickTimes(true, 23 * 60 + 10), ['23:30'], 'none past midnight');
  assert.deepEqual(dateChoices('2026-11-24', true).map(c => c.key), ['same', 'tomorrow', 'next-week', 'pick'], 'a sub-task has no 시간 (its parent\'s day)');
});

test('physical keyboard (11/24 19:3x): the keys shown on the board under the line', () => {
  assert.deepEqual(keyHints(false), { sub: 'Tab', up: '⇧Tab', memo: 'Ctrl+M', task: 'Ctrl+M', done: 'Esc' });
  assert.equal(keyHints(true).memo, '⌘M');
});

test('isImeComposing detects isComposing, keyCode 229, Process key, nativeEvent, and tracked composing state', () => {
  assert.equal(isImeComposing({ key: 'Escape', isComposing: true }), true);
  assert.equal(isImeComposing({ key: 'Escape', isComposing: false, keyCode: 229 }), true);
  assert.equal(isImeComposing({ key: 'Enter', nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeComposing({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 } }), true);
  assert.equal(isImeComposing({ key: 'Escape', which: 229 }), true);
  assert.equal(isImeComposing({ key: 'Process', isComposing: false }), true);
  assert.equal(isImeComposing({ key: 'Escape', isComposing: false, keyCode: 27 }, true), true);
  assert.equal(isImeComposing({ key: 'Enter', isComposing: false, keyCode: 13 }, false), false);
  assert.equal(isImeComposing({ key: 'Escape', isComposing: false, keyCode: 27 }, false), false);
  assert.equal(isImeComposing({ key: 'Tab', isComposing: false, keyCode: 9 }, false), false);
  assert.equal(isImeComposing(null, false), false);
  assert.equal(isImeComposing(null, true), true);
});

test('removeNewlineAt removes only a literal newline at the recorded index and preserves other newlines when uncertain', () => {
  // Trailing newline at recorded index 7 removed even when caret moved to start of line 2 (index 4).
  assert.deepEqual(removeNewlineAt('첫 줄\n둘째김\n', 7, 4, 4), {
    text: '첫 줄\n둘째김',
    selectionStart: 4,
    selectionEnd: 4,
  });
  // Caret after removed index shifts left by 1.
  assert.deepEqual(removeNewlineAt('첫 줄\n둘째김\n', 7, 8, 8), {
    text: '첫 줄\n둘째김',
    selectionStart: 7,
    selectionEnd: 7,
  });
  // Non-newline at recorded index -> uncertain, returns null (does not touch earlier newline).
  assert.equal(removeNewlineAt('첫 줄\n둘째김\n', 6, 4, 4), null);
  assert.equal(removeNewlineAt('첫 줄\n둘째김\n', 8, 4, 4), null);
  assert.equal(removeNewlineAt('첫 줄\n둘째김\n', -1, 4, 4), null);
  assert.equal(removeNewlineAt('첫 줄\n둘째김\n', null, 4, 4), null);
});
