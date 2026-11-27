import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { createLineInput } from './use-line-keys';

function fixture() {
  const area = {
    value: '',
    selectionStart: 0,
    selectionEnd: 0,
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start; this.selectionEnd = end;
    },
    setRangeText(replacement: string, start = this.selectionStart, end = this.selectionEnd, mode?: SelectionMode) {
      this.value = this.value.slice(0, start) + replacement + this.value.slice(end);
      if (mode === 'end') {
        const caret = start + replacement.length;
        this.selectionStart = caret; this.selectionEnd = caret;
      }
    },
  } as HTMLTextAreaElement;
  const seen: {entry: TuJournalEntry; composing?: boolean}[] = [];
  const splits: {parts: string[]; caret: number; entry?: TuJournalEntry}[] = [];
  let backCount = 0, finished = 0, limited = 0;
  const place: TuPlace = {do_unit:'day', do_date:'2099-05-01', folder_id:null, parent_id:null, sort_key:'X'};
  const store = {getTask: () => ({seq: 9}), beginEdit() {}, endEdit() {},
    noteInput: (_: string, entry: TuJournalEntry, composing?: boolean) => seen.push({entry,composing})} as unknown as TuStore;
  const control = createLineInput(() => ({id:'draft', store, field: {current:area}, place:() => place,
    split: (parts, caret, entry) => splits.push({parts,caret,entry}), back: () => {backCount++;}, finish: () => {finished++;},
    limit:()=>{limited++;} }));
  control.begin();
  const key = (name: string, code = 0, nativeComposing = false) => {
    let prevented = false;
    control.key({key: name, keyCode: code, nativeEvent: {isComposing: nativeComposing}, currentTarget: area,
      preventDefault() { prevented = true; }} as unknown as KeyboardEvent<HTMLTextAreaElement>);
    return prevented;
  };
  return {control, area, seen, splits, key, counts: () => ({backCount, finished}), limited:()=>limited};
}
test('반복 첫 탭은 조합을 끝낼 포커스를 한 번 옮기고 확정된 한글과 입력 기록을 한 번만 넘긴다',t=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'CSS');
  Object.defineProperty(globalThis,'CSS',{configurable:true,value:{supports:()=>true}});
  t.after(()=>{if(old)Object.defineProperty(globalThis,'CSS',old);else Reflect.deleteProperty(globalThis,'CSS');});
  const {area,control}=fixture();const opened:string[]=[];let focusCount=0;
  const request=()=>control.afterComposition(()=>opened.push(control.currentInput()?.entry.text??''),()=>{focusCount++;});
  control.compositionStart();area.value='물 주ㄱ';control.input(area,true);request();request();
  assert.equal(focusCount,1);assert.deepEqual(opened,[]);
  area.value='물 주기';control.compositionEnd(area);control.compositionEnd(area);
  assert.deepEqual(opened,['물 주기']);
  request();assert.equal(focusCount,1);assert.deepEqual(opened,['물 주기','물 주기']);
  control.compositionStart();request();control.end();control.compositionEnd(area);
  assert.equal(opened.length,2);
});
test('조합 중 229·엔터·지우기를 가로채지 않고 입력 이벤트가 넘긴 값을 즉시 기록한다', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports: () => true}});
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });
  for (let n = 0; n < 20; n++) {
    const {area, control, seen, splits, key, counts} = fixture();
    control.compositionStart();
    area.value = '엄마께 전화하기'; area.selectionStart = area.selectionEnd = area.value.length;
    control.input(area, true);
    assert.equal(seen.at(-1)?.entry.text, area.value); assert.equal(seen.at(-1)?.composing, true);
    assert.equal(key('Enter', 229), false); assert.equal(key('Backspace', 8), false);
    assert.equal(key('Enter', 13, true), false); assert.equal(counts().backCount, 0);
    control.compositionEnd(area);
    assert.equal(splits.length, 0); assert.equal(key('Enter', 13), true);
    assert.deepEqual(splits.map(x => x.parts), [['엄마께 전화하기', '']]);
    assert.equal(splits[0].entry?.base, 9);
  }
});
test('조합 중 Enter(막을 수 있음·없음·2회)는 compositionEnd에서 개행을 모두 지우고 커서 위치에서 한 번만 나눈다', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports: () => true}});
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });

  // 1. Cancelable insertLineBreak during composition: prevented while composing, splits ONCE on compositionEnd.
  {
    const {area, control, splits} = fixture();
    control.compositionStart();
    area.value = '개발기질문';
    area.selectionStart = area.selectionEnd = 3;
    control.input(area, true);
    let preventedBreak = false;
    control.beforeInput({
      inputType: 'insertLineBreak', isComposing: true, cancelable: true,
      preventDefault() { preventedBreak = true; },
    } as InputEvent);
    assert.equal(preventedBreak, true);
    assert.equal(splits.length, 0, 'does not split before compositionEnd');
    area.value = '개발김질문';
    area.selectionStart = area.selectionEnd = 3;
    control.compositionEnd(area);
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['개발김', '질문']);
    assert.equal(splits[0].caret, 0);
  }

  // 2. Cancelable insertParagraph during composition: prevented while composing, splits ONCE on compositionEnd.
  {
    const {area, control, splits} = fixture();
    control.compositionStart();
    area.value = '개발기 질문';
    area.selectionStart = area.selectionEnd = 3;
    control.input(area, true);
    let preventedPara = false;
    control.beforeInput({
      inputType: 'insertParagraph', isComposing: false, cancelable: true,
      preventDefault() { preventedPara = true; },
    } as InputEvent);
    assert.equal(preventedPara, true);
    assert.equal(splits.length, 0);
    area.value = '개발김 질문';
    area.selectionStart = area.selectionEnd = 3;
    control.compositionEnd(area);
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['개발김', ' 질문']);
    assert.equal(splits[0].caret, 0);
  }

  // 3. Non-cancelable insertLineBreak fired ONCE during composition: journal never receives newline,
  //    compositionEnd strips newline, pulls caret back, and splits ONCE into ['개발김', '질문'].
  {
    const {area, control, seen, splits} = fixture();
    control.compositionStart();
    area.value = '개발기질문'; area.selectionStart = area.selectionEnd = 3;
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '개발기\n질문'; area.selectionStart = area.selectionEnd = 4;
    control.input(area, true);
    assert.equal(seen.at(-1)?.entry.text, '개발기질문', 'journal never receives composing newline');
    assert.equal(splits.length, 0);
    area.value = '개발김\n질문'; area.selectionStart = area.selectionEnd = 4;
    control.compositionEnd(area);
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['개발김', '질문']);
    assert.equal(splits[0].caret, 0);
    assert.equal(area.value, '개발김질문');
    assert.equal(area.selectionStart, 3);
    assert.ok(seen.every(item => !/[\r\n]/.test(item.entry.text)));
  }

  // 4. Non-cancelable insertLineBreak fired TWICE during composition: journal never receives newline,
  //    compositionEnd strips all newlines, pulls caret back by 2, and splits ONCE into ['개발김', '질문'].
  {
    const {area, control, seen, splits} = fixture();
    control.compositionStart();
    area.value = '개발기질문'; area.selectionStart = area.selectionEnd = 3;
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '개발기\n질문'; area.selectionStart = area.selectionEnd = 4;
    control.input(area, true);
    assert.equal(seen.at(-1)?.entry.text, '개발기질문', 'journal never receives first composing newline');
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '개발기\n\n질문'; area.selectionStart = area.selectionEnd = 5;
    control.input(area, true);
    assert.equal(seen.at(-1)?.entry.text, '개발기질문', 'journal never receives second composing newline');
    assert.equal(splits.length, 0);
    area.value = '개발김\n\n질문'; area.selectionStart = area.selectionEnd = 5;
    control.compositionEnd(area);
    assert.equal(splits.length, 1, 'compositionEnd splits exactly once regardless of newline count');
    assert.deepEqual(splits[0].parts, ['개발김', '질문']);
    assert.equal(splits[0].caret, 0);
    assert.equal(area.value, '개발김질문');
    assert.equal(area.selectionStart, 3);
    assert.equal(seen.at(-1)?.entry.text, '개발김질문');
    // A duplicate compositionEnd must not split again.
    control.compositionEnd(area);
    assert.equal(splits.length, 1);
  }

  // 5. Composition commit shifts index (앞가나기끝 -> 앞김\n끝): strips newline and splits once at adjusted caret.
  {
    const {area, control, splits} = fixture();
    control.compositionStart();
    area.value = '앞가나기끝'; area.selectionStart = area.selectionEnd = 4;
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '앞김\n끝'; area.selectionStart = area.selectionEnd = 3;
    control.compositionEnd(area);
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['앞김', '끝']);
    assert.equal(area.value, '앞김끝');
    assert.equal(area.selectionStart, 2);
  }

  // 6. commitComposition strips newlines, discards pendingBreak, and NEVER splits.
  {
    const {area, control, seen, splits} = fixture();
    control.compositionStart();
    area.value = '개발기질문'; area.selectionStart = area.selectionEnd = 3;
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '개발김\n질문'; area.selectionStart = area.selectionEnd = 4;
    control.commitComposition(area);
    assert.equal(splits.length, 0, 'commitComposition never splits');
    assert.equal(area.value, '개발김질문');
    assert.equal(area.selectionStart, 3);
    assert.equal(seen.at(-1)?.entry.text, '개발김질문');
    // Late compositionEnd after commitComposition must not split either.
    control.compositionEnd(area);
    assert.equal(splits.length, 0);
  }
});

test('조합 중 개행(1회·2회) 뒤 compositionend 없이 blur(편집 종료)되면 한 줄로 저장되고 새 할 일이 생기지 않는다', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports: () => true}});
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });

  const runBlurCase = (opts: {
    beforeBreakText: string;
    beforeBreakCaret: number;
    beforeInputCount: number;
    cancelable?: boolean;
    duringInputText: string;
    atBlurText: string;
    expectedSaved: string;
  }) => {
    const area = {
      value: opts.beforeBreakText,
      selectionStart: opts.beforeBreakCaret,
      selectionEnd: opts.beforeBreakCaret,
      setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; },
    } as HTMLTextAreaElement;
    const journal = new Map<string, TuJournalEntry>();
    const journalHistory: string[] = [];
    const savedTasks: string[] = [];
    const splits: string[][] = [];
    const place: TuPlace = {do_unit:'day', do_date:'2099-05-01', folder_id:null, parent_id:null, sort_key:'X'};
    const store = {
      getTask: () => ({seq: 9}),
      beginEdit() {},
      noteInput(id: string, entry: TuJournalEntry) {
        journal.set(id, entry);
        journalHistory.push(entry.text);
      },
      endEdit(id: string) {
        const entry = journal.get(id);
        if (!entry) return;
        // Mirrors create-store.ts persistInput: splitting on '\n' would create extra tasks.
        const lines = entry.text.replace(/\r\n?/g, '\n').split('\n');
        savedTasks.push(...lines);
      },
    } as unknown as TuStore;

    const control = createLineInput(() => ({
      id: 'draft', store, field: {current: area}, place: () => place,
      split: parts => splits.push(parts), back: () => {}, finish: () => {}, limit: () => {},
    }));
    control.begin();
    control.compositionStart();
    for (let i = 0; i < opts.beforeInputCount; i++) {
      control.beforeInput({
        inputType: 'insertLineBreak', isComposing: true, cancelable: Boolean(opts.cancelable),
        preventDefault() {},
      } as InputEvent);
    }
    area.value = opts.duringInputText;
    area.selectionStart = area.selectionEnd = opts.duringInputText.length;
    control.input(area, true);
    // Simulate blur firing without compositionEnd (with final composed glyph in field).
    area.value = opts.atBlurText;
    area.selectionStart = area.selectionEnd = opts.atBlurText.length;
    control.prepareEnd(area);
    control.end();

    assert.equal(splits.length, 0, 'blur never splits');
    assert.ok(journalHistory.every(text => !/[\r\n]/.test(text)), 'journal never held a newline');
    assert.equal(area.value, opts.expectedSaved);
    assert.deepEqual(savedTasks, [opts.expectedSaved], 'persists exactly one task with single-line title');
    // Late compositionEnd after blur must not split either (pendingBreak was discarded).
    control.compositionEnd(area);
    assert.equal(splits.length, 0, 'late compositionEnd after blur never splits');
  };

  // Case A: single non-cancelable break, blurred without compositionEnd
  runBlurCase({
    beforeBreakText: '개발기 질문 대답하기',
    beforeBreakCaret: 3,
    beforeInputCount: 1,
    duringInputText: '개발기\n 질문 대답하기',
    atBlurText: '개발김\n 질문 대답하기',
    expectedSaved: '개발김 질문 대답하기',
  });

  // Case B: two non-cancelable breaks during composition, blurred without compositionEnd
  runBlurCase({
    beforeBreakText: '개발기질문',
    beforeBreakCaret: 3,
    beforeInputCount: 2,
    duringInputText: '개발기\n\n질문',
    atBlurText: '개발김\n\n질문',
    expectedSaved: '개발김질문',
  });

  // Case C: cancelable composing Enter (pendingBreak=true), blurred without compositionEnd
  runBlurCase({
    beforeBreakText: '개발기질문',
    beforeBreakCaret: 3,
    beforeInputCount: 1,
    cancelable: true,
    duringInputText: '개발기질문',
    atBlurText: '개발김질문',
    expectedSaved: '개발김질문',
  });
});

test('여러 줄 붙여넣기(paste 및 insertFromPaste)와 비조합 막을 수 없는 insertLineBreak 개행은 개행 위치에서 나눈다', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports: () => true}});
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });

  // 1. ClipboardEvent paste with multiline CRLF in the middle of a title
  {
    const {area, control, splits} = fixture();
    area.value = '머리 꼬리';
    area.selectionStart = area.selectionEnd = 2;
    let prevented = false;
    control.paste({
      currentTarget: area,
      clipboardData: {
        types: ['text/plain'],
        getData: (type: string) => type === 'text/plain' ? '첫째\r\n둘째\r\n셋째' : '',
      },
      preventDefault() { prevented = true; },
    } as unknown as ClipboardEvent<HTMLTextAreaElement>);
    assert.equal(prevented, true);
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['머리첫째', '둘째', '셋째 꼬리']);
    assert.equal(splits[0].caret, 2);
  }

  // 2. Native insertFromPaste path splits multiline paste
  {
    const {area, control, splits} = fixture();
    control.beforeInput({inputType:'insertFromPaste', isComposing:false, cancelable:true} as InputEvent);
    area.value = '하나\n둘\n셋';
    area.selectionStart = area.selectionEnd = area.value.length;
    control.input(area, false, 'insertFromPaste');
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['하나', '둘', '셋']);
    assert.equal(splits[0].caret, 1);
  }

  // 3. Non-composing non-cancelable insertLineBreak + input carrying a newline splits at the newline position
  {
    const {area, control, splits} = fixture();
    area.value = '개발김질문';
    area.selectionStart = area.selectionEnd = 3;
    control.beforeInput({inputType:'insertLineBreak', isComposing:false, cancelable:false} as InputEvent);
    assert.equal(splits.length, 0);
    area.value = '개발김\n질문';
    area.selectionStart = area.selectionEnd = 4;
    control.input(area, false, 'insertLineBreak');
    assert.equal(splits.length, 1);
    assert.deepEqual(splits[0].parts, ['개발김', '질문']);
    assert.equal(splits[0].caret, 0);
  }
});
test('키 신호 없는 줄바꿈과 빈 줄 엔터를 처리한다', () => {
  const {area, control, key, splits, counts} = fixture();
  area.value = '세탁소 들르기'; area.selectionStart = area.selectionEnd = 3;
  let prevented = false;
  control.beforeInput({inputType:'insertLineBreak', cancelable:true, preventDefault() { prevented = true; }} as InputEvent);
  assert.ok(prevented); assert.deepEqual(splits[0].parts,['세탁소',' 들르기']);
  area.value = ''; area.selectionStart = area.selectionEnd = 0; key('Enter');
  assert.equal(counts().finished, 1);
});

test('Fix 1 title limit caps Unicode after composition and preserves an existing suffix',t=>{
  const css = Object.getOwnPropertyDescriptor(globalThis,'CSS');
  Object.defineProperty(globalThis,'CSS',{configurable:true,value:{supports:()=>true}});
  t.after(()=>{if(css)Object.defineProperty(globalThis,'CSS',css);else Reflect.deleteProperty(globalThis,'CSS');});
  const {area,control,seen,limited}=fixture();
  control.compositionStart();
  area.value='🙂'.repeat(2000)+'한';
  area.selectionStart=area.selectionEnd=area.value.length;
  control.input(area,true);
  assert.equal(seen.at(-1)?.entry.text,'🙂'.repeat(2000)+'한');
  assert.equal(limited(),0);
  control.compositionEnd(area);
  const expected='🙂'.repeat(2000);
  assert.equal(area.value,expected);
  assert.equal(seen.at(-1)?.entry.text,expected);
  assert.equal(limited(),1);
  area.value=expected.slice(0,2)+'다'+expected.slice(2);
  area.selectionStart=area.selectionEnd=3;
  control.input(area,false);
  assert.equal(area.value,expected);
  assert.equal(limited(),2);
});
