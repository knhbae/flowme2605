import { useEffect, useRef, type RefObject, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { clipTuText, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import { fitText } from './auto-height';
import { cleanInput } from './split-merge';

type Options = {
  id: string; store: TuStore; field: RefObject<HTMLTextAreaElement | null>;
  place: () => TuPlace;
  split: (parts: string[], caret: number, entry: TuJournalEntry | undefined) => void;
  back: (entry: TuJournalEntry | undefined) => void;
  finish: (entry: TuJournalEntry | undefined) => void;
  limit: () => void;
  /** 줄 쓰기 v2.1: Enter on the empty line steps out one level first (하위·메모 → 할 일, out of a folder); true when it did. */
  outward?: () => boolean;
  /**
   * 줄 쓰기 v2.1 (Codex P1 r3·r4): the line's whole text before an edit is taken (typing, paste, Enter), so a memo line
   * that no longer fits the memo above becomes an ordinary task line first and the edit runs the task line's path.
   */
  check?: (text: string) => void;
  /** 줄 쓰기 v2.1 (preview, 11/24 feedback): ↑·↓ on the line's first or last row move to the line above or below; true when moved. */
  arrow?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
};

function limitTitles(text: string): string {
  return text.split('\n').map(line => clipTuText(line, TU_TITLE_LIMIT)).join('\n');
}

export function createLineInput(options: () => Options) {
  let composing = false;
  let afterComposition: (()=>void)|undefined;
  let pendingBreak = false;
  let entry: TuJournalEntry | undefined;
  let base = 0;
  let settled = '';
  const {id, store, field} = options();

  function note(element: HTMLTextAreaElement, inComposition: boolean) {
    const value = {text: element.value, caret: element.selectionStart, base,
      at: Date.now(), place: options().place()};
    entry = value;
    store.noteInput(id, value, inComposition);
    fitText(element);
  }

  function divide(parts: string[], caret: number) {
    if (store.readOnly) return;
    options().split(parts, caret, entry);
    entry = undefined;
    settled = field.current?.value ?? '';
  }

  function enter() {
    const el = field.current;
    if (!el || store.readOnly) return;
    if (!el.value) { if (options().outward?.()) return; options().finish(entry); return; }
    options().check?.(el.value);
    divide([el.value.slice(0, el.selectionStart), el.value.slice(el.selectionEnd)], 0);
  }

  function beforeInput(event: InputEvent) {
    if (store.readOnly || (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph')) return;
    if (event.isComposing || composing) { pendingBreak = true; return; }
    if (!event.cancelable) return; // The following input event contains the actual newline.
    event.preventDefault();
    enter();
  }

  function input(el: HTMLTextAreaElement, eventComposing: boolean) {
    if (store.readOnly) return;
    const inComposition = composing || eventComposing;
    if (!inComposition) {
      options().check?.(el.value);
      const cleaned = cleanInput(el.value);
      let limited = cleaned.length > TU_TITLE_LIMIT ? limitTitles(cleaned) : cleaned;
      if (limited !== cleaned) {
        options().limit();
        // Reject an overflowing edit within a line so existing suffix text
        // cannot be displaced by an insertion at the limit.
        if (!cleaned.startsWith(settled) && limitTitles(settled) === settled) limited = settled;
      }
      if (limited !== el.value) {
        const caret = Math.min(limitTitles(cleanInput(el.value.slice(0, el.selectionStart))).length,limited.length);
        el.value = limited;
        el.setSelectionRange(caret, caret);
      }
      settled = el.value;
    }
    note(el, inComposition || el.value.includes('\n'));
    if (!el.value.includes('\n') || inComposition) return;
    const last = el.value.lastIndexOf('\n', Math.max(0, el.selectionStart - 1));
    divide(el.value.split('\n'), el.selectionStart - last - 1);
  }

  return {
    beforeInput,
    currentInput() { return entry && !composing ? {id,entry} : undefined; },
    afterComposition(action:()=>void,finish:()=>void) {
      if(!composing){action();return;}
      if(afterComposition)return;
      afterComposition=action;
      finish();
    },
    begin() { base = store.getTask(id)?.seq ?? 0; settled = field.current?.value ?? ''; store.beginEdit(id); },
    end() { composing = false; pendingBreak = false; afterComposition=undefined; store.endEdit(id); entry = undefined; },
    /** Ends an IME composition in the app's eyes and records the field's current text (today-v4 commit before a move). */
    commitComposition(el: HTMLTextAreaElement) {
      if (!composing) return;
      composing = false; pendingBreak = false;
      input(el, false);
    },
    refreshPlace() {
      if (entry && field.current) note(field.current, composing);
    },
    input,
    compositionStart() {
      composing = true;
      if (entry && field.current) note(field.current, true);
    },
    compositionEnd(el: HTMLTextAreaElement) {
      composing = false;
      const requested = pendingBreak;
      pendingBreak = false;
      const hadBreak = el.value.includes('\n');
      input(el, false);
      if (requested && !hadBreak) enter();
      const action=afterComposition;
      afterComposition=undefined;
      action?.();
    },
    key(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (store.readOnly || event.nativeEvent.isComposing || composing || event.keyCode === 229) return;
      if (event.key === 'Enter') { event.preventDefault(); enter(); return; }
      if (options().arrow?.(event)) { event.preventDefault(); return; }
      const el = event.currentTarget;
      if (event.key === 'Backspace' && el.selectionStart === 0 && el.selectionEnd === 0) {
        event.preventDefault();
        options().back(entry);
      }
    },
    paste(event: ClipboardEvent<HTMLTextAreaElement>) {
      if (store.readOnly || composing || !event.clipboardData.types.includes('text/plain')) return;
      const el = event.currentTarget;
      const raw = event.clipboardData.getData('text/plain');
      const clean = cleanInput(raw);
      if (!clean.includes('\n') && raw === clean && el.value.length - (el.selectionEnd - el.selectionStart) + raw.length <= TU_TITLE_LIMIT)
        return;
      event.preventDefault();
      el.setRangeText(clean, el.selectionStart, el.selectionEnd, 'end');
      input(el, false);
    },
  };
}

export function useLineKeys(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const controller = useRef<ReturnType<typeof createLineInput> | null>(null);
  if (!controller.current) controller.current = createLineInput(() => latest.current);
  const input = controller.current;
  useEffect(() => {
    const el = options.field.current;
    if (!el) return;
    el.addEventListener('beforeinput', input.beforeInput);
    return () => el.removeEventListener('beforeinput', input.beforeInput);
  }, [options.field, input]);
  return input;
}
