import test from 'node:test';
import assert from 'node:assert/strict';
import type { KeyboardEvent } from 'react';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { createLineInput } from './use-line-keys';

function fixture() {
  const area = {value: '', selectionStart: 0, selectionEnd: 0, setSelectionRange(start:number,end:number) {
    this.selectionStart = start; this.selectionEnd = end;
  }} as HTMLTextAreaElement;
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
test('조합 중 beforeinput 줄바꿈은 막고 예약하지 않으며, 취소 불가 개행은 나누기 전에 제거한다', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', {configurable:true, value:{supports: () => true}});
  t.after(() => { if (old) Object.defineProperty(globalThis, 'CSS', old); else Reflect.deleteProperty(globalThis, 'CSS'); });

  // 1. Cancelable insertLineBreak / insertParagraph during composition: prevented, never splits on compositionEnd.
  {
    const {area, control, splits} = fixture();
    control.compositionStart();
    area.value = '개발기 질문 대답하기';
    area.selectionStart = area.selectionEnd = 3;
    control.input(area, true);
    let preventedBreak = false;
    control.beforeInput({
      inputType: 'insertLineBreak', isComposing: true, cancelable: true,
      preventDefault() { preventedBreak = true; },
    } as InputEvent);
    assert.equal(preventedBreak, true);
    let preventedPara = false;
    control.beforeInput({
      inputType: 'insertParagraph', isComposing: false, cancelable: true,
      preventDefault() { preventedPara = true; },
    } as InputEvent);
    assert.equal(preventedPara, true);
    area.value = '개발김 질문 대답하기';
    area.selectionStart = area.selectionEnd = 3;
    control.compositionEnd(area);
    assert.equal(splits.length, 0);
    assert.equal(area.value, '개발김 질문 대답하기');
  }

  // 2. Non-cancelable insertLineBreak during composition: newline stripped before divide, caret restored, no split.
  {
    const {area, control, seen, splits, key} = fixture();
    control.compositionStart();
    control.beforeInput({inputType:'insertLineBreak', isComposing:true, cancelable:false} as InputEvent);
    area.value = '개발기\n 질문 대답하기'; area.selectionStart = area.selectionEnd = 4;
    control.input(area, true);
    assert.equal(seen.at(-1)?.entry.text, '개발기\n 질문 대답하기');
    assert.equal(splits.length, 0);
    area.value = '개발김\n 질문 대답하기'; area.selectionStart = area.selectionEnd = 4;
    control.compositionEnd(area);
    assert.equal(splits.length, 0);
    assert.equal(area.value, '개발김 질문 대답하기');
    assert.equal(area.selectionStart, 3);
    // Enter after composition ends still splits normally.
    assert.equal(key('Enter', 13), true);
    assert.deepEqual(splits.map(x => x.parts), [['개발김', ' 질문 대답하기']]);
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
