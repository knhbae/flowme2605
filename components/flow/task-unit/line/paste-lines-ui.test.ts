// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): a line that takes list pastes (LineV21, preview accounts) gets the filtered lines;
// 10 or fewer go in at once and the commit is handed to its notice (takePaste in TuLineList's split); more wait for its answer.
// A line without one (other accounts) pastes as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { ClipboardEvent } from 'react';
import type { PasteList } from '../../../../lib/flow/task-unit/actions/paste-lines';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { createLineInput, onListPaste, takePaste, type ListPaste } from './use-line-keys';

// fitText leaves the height to the browser where it can (field-sizing), as the other line-key tests do.
const cssBefore = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true } });
test.after(() => { if (cssBefore) Object.defineProperty(globalThis, 'CSS', cssBefore); else Reflect.deleteProperty(globalThis, 'CSS'); });

function fixture(id: string) {
  type Area = { value: string; selectionStart: number; selectionEnd: number; setSelectionRange(start: number, end: number): void;
    setRangeText(text: string, start?: number, end?: number, mode?: SelectionMode): void };
  const area: Area = {
    value: '', selectionStart: 0, selectionEnd: 0,
    setSelectionRange(start, end) { area.selectionStart = start; area.selectionEnd = end; },
    setRangeText(text, start = area.selectionStart, end = area.selectionEnd, mode) {
      area.value = area.value.slice(0, start) + text + area.value.slice(end);
      if (mode === 'end') area.selectionStart = area.selectionEnd = start + text.length;
    },
  };
  const el = area as unknown as HTMLTextAreaElement;
  const splits: { parts: string[]; done: ReturnType<typeof takePaste> }[] = [];
  const place: TuPlace = { do_unit: 'none', do_date: null, folder_id: 'f', parent_id: null, sort_key: 'X' };
  const store = { getTask: () => undefined, beginEdit() {}, endEdit() {}, noteInput() {} } as unknown as TuStore;
  const control = createLineInput(() => ({ id, store, field: { current: el }, place: () => place,
    // TuLineList's split takes the paste's notice for this line as it commits.
    split: parts => splits.push({ parts, done: takePaste(id) }), back: () => {}, finish: () => {}, limit: () => {} }));
  control.begin();
  const paste = (text: string) => {
    let prevented = false;
    control.paste({ currentTarget: el, clipboardData: { types: ['text/plain'], getData: () => text },
      preventDefault() { prevented = true; } } as unknown as ClipboardEvent<HTMLTextAreaElement>);
    return prevented;
  };
  return { area, splits, paste };
}
const lines = (n: number) => Array.from({ length: n }, (_, i) => '- 할 일 ' + (i + 1)).join('\n');

test('10줄 이하: 걸러 낸 줄이 바로 들어가고, 그 커밋이 알림(되돌리기)으로 넘어간다', () => {
  const { area, splits, paste } = fixture('line-a');
  const notices: { ops: readonly TuOp[]; before: string }[] = [];
  const off = onListPaste('line-a', (list, put) => { put(list.items.join('\n'), (ops, before) => notices.push({ ops, before })); return true; });
  try {
    area.value = '장보기 '; area.selectionStart = area.selectionEnd = area.value.length;
    assert.equal(paste('- 우유\n\n• 달걀\n1. 빵\n'), true);
    assert.deepEqual(splits.map(s => s.parts), [['장보기 우유', '달걀', '빵']]);
    assert.equal(typeof splits[0].done, 'function');
    splits[0].done!([]);
    assert.deepEqual(notices, [{ ops: [], before: '장보기 ' }], 'the text before the paste goes with it');
    assert.equal(takePaste('line-a'), null, 'taken once');
  } finally { off(); }
});

test('10줄 넘으면 물어본 뒤에 넣는다; 그사이 줄이 바뀌면 넣지 않는다', () => {
  const { area, splits, paste } = fixture('line-b');
  let asked: { list: PasteList; put: Parameters<ListPaste>[1] } | null = null;
  const off = onListPaste('line-b', (list, put) => { asked = { list, put }; return true; });
  try {
    assert.equal(paste(lines(14)), true);
    assert.equal(splits.length, 0, 'nothing yet');
    assert.equal(asked!.list.items.length, 14);
    assert.equal(asked!.put(asked!.list.items.join('\n')), true);
    assert.equal(splits.length, 1);
    assert.equal(splits[0].parts.length, 14);
    assert.equal(splits[0].done, null, 'no notice asked for');
    // Changed while asking: the answer does not write over it.
    assert.equal(paste(lines(12)), true);
    area.value = '다른 글';
    assert.equal(asked!.put('x\ny'), false);
    assert.equal(splits.length, 1);
  } finally { off(); }
});

test('목록 붙여 넣기를 받지 않는 줄(다른 계정)과 거절한 줄(메모 줄)은 지금처럼 붙인다', () => {
  const plain = fixture('line-c');
  assert.equal(plain.paste('- 하나\n- 둘'), true);
  assert.deepEqual(plain.splits.map(s => s.parts), [['- 하나', '- 둘']]);
  const memo = fixture('line-d');
  const off = onListPaste('line-d', () => false);
  try {
    assert.equal(memo.paste('- 하나\n- 둘'), true);
    assert.deepEqual(memo.splits.map(s => s.parts), [['- 하나', '- 둘']]);
  } finally { off(); }
  const one = fixture('line-e');
  const off2 = onListPaste('line-e', () => { throw new Error('one line is not a list'); });
  try { assert.equal(one.paste('한 줄'), false, 'a one-line paste is the browser\'s'); } finally { off2(); }
});

test('wiring: LineV21 takes list pastes and asks over 10; TuLineList hands its split commit to the paste notice', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const v21 = read('LineV21.tsx');
  assert.match(v21, /onListPaste\(id, /);
  assert.match(v21, /pasteAsks\(list\)/);
  assert.match(v21, /<PasteAsk /);
  // G-02 (12/8 fix 1): the question is a part of its own (fix2: chunk-part, asked for as the line opens); the notice comes with the line.
  assert.match(v21, /const pasteAsk = chunk\(\(\) => import\('\.\/PasteAsk'\)\);/);
  assert.doesNotMatch(v21, /import \{[^}]*PasteAsk[^}]*\} from '\.\/PasteAsk'/);
  assert.match(v21, /import \{ pasteNotice, pasteWords \} from '\.\/paste-notice';/);
  const list = read('TuLineList.tsx');
  // 12/8 QA P0-3: the notice gets the ops once they are saved (an Enter's split: right after its commit, as before).
  assert.match(list, /splitLine\(id, el, parts, caret, where, entry, nextKind, !!lines, takePaste\(id\)\)/);
  assert.match(list, /commit\(result\.ops, id, entry\)!\.then\(\(\) => \{\s*saving\.delete\(id\);\s*if \(made\.length\) state\.props\.onCreated\?\.\(made\);\s*notice\?\.\(result\.ops\);/);
  const ask = read('PasteAsk.tsx'), notice = read('paste-notice.ts');
  for (const words of ['개를 넣을까요?', '빈 줄 ', '개는 뺐어요', '한 줄로 넣기', '개 넣기', '개 더']) assert.ok(ask.includes(words), words);
  for (const words of ['되돌리기', '개를 넣었어요', '개는 그사이 바뀌어서 남겼어요']) assert.ok(notice.includes(words), words);
});
