import { useEffect, useRef, type RefObject, type ClipboardEvent, type KeyboardEvent } from 'react';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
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
};

function limitTitles(text: string): string {
  return text.split('\n').map(line => clipTuText(line, TU_TITLE_LIMIT)).join('\n');
}

function stripNewlinesText(text: string, caret: number): { text: string; caret: number } {
  if (!/[\r\n]/.test(text)) return { text, caret };
  return {
    text: text.replace(/[\r\n]/g, ''),
    caret: text.slice(0, caret).replace(/[\r\n]/g, '').length,
  };
}

function stripNewlines(el: HTMLTextAreaElement): boolean {
  if (!/[\r\n]/.test(el.value)) return false;
  const start = el.value.slice(0, el.selectionStart).replace(/[\r\n]/g, '').length;
  const end = el.value.slice(0, el.selectionEnd).replace(/[\r\n]/g, '').length;
  el.value = el.value.replace(/[\r\n]/g, '');
  el.setSelectionRange(start, end);
  return true;
}

export function createLineInput(options: () => Options) {
  let composing = false;
  let pendingPaste = false;
  let afterComposition: (()=>void)|undefined;
  let entry: TuJournalEntry | undefined;
  let base = 0;
  let settled = '';
  const {id, store, field} = options();

  function note(element: HTMLTextAreaElement, holdSave: boolean, stripForJournal = false) {
    let text = element.value;
    let caret = element.selectionStart;
    if (stripForJournal && /[\r\n]/.test(text)) {
      const cleaned = stripNewlinesText(text, caret);
      text = cleaned.text;
      caret = cleaned.caret;
    }
    const value = {text, caret, base,
      at: Date.now(), place: options().place()};
    entry = value;
    store.noteInput(id, value, holdSave);
    fitText(element);
  }

  function applyCleanAndLimit(el: HTMLTextAreaElement) {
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
      const caret = Math.min(limitTitles(cleanInput(el.value.slice(0, el.selectionStart))).length, limited.length);
      el.value = limited;
      el.setSelectionRange(caret, caret);
    }
    settled = el.value;
  }

  function finalizeSingleLine(el: HTMLTextAreaElement, forceNote: boolean) {
    if (store.readOnly) return;
    const prevSettled = settled;
    stripNewlines(el);
    applyCleanAndLimit(el);
    if (forceNote || entry !== undefined || el.value !== prevSettled) note(el, false);
  }

  function prepareEnd(target?: HTMLTextAreaElement | null) {
    const el = target ?? field.current;
    const wasComposing = composing;
    composing = false;
    pendingPaste = false;
    afterComposition = undefined;
    if (el && (wasComposing || /[\r\n]/.test(el.value) || (entry !== undefined && /[\r\n]/.test(entry.text)))) {
      finalizeSingleLine(el, false);
      return;
    }
    if (!el && !store.readOnly && entry && /[\r\n]/.test(entry.text)) {
      const cleaned = stripNewlinesText(entry.text, entry.caret);
      const value = { ...entry, text: cleaned.text, caret: cleaned.caret, at: Date.now(), place: options().place() };
      entry = value;
      store.noteInput(id, value, false);
    }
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
    if (store.readOnly) return;
    if (event.inputType === 'insertFromPaste') {
      pendingPaste = !isImeComposing(event, composing);
      return;
    }
    if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') return;
    if (isImeComposing(event, composing)) {
      if (event.cancelable) event.preventDefault();
      return;
    }
    if (!event.cancelable) return;
    event.preventDefault();
    enter();
  }

  function input(el: HTMLTextAreaElement, eventComposing: boolean, inputType?: string) {
    if (store.readOnly) return;
    const inComposition = composing || eventComposing;
    const isPaste = !inComposition && (pendingPaste || inputType === 'insertFromPaste');
    pendingPaste = false;
    if (!inComposition) {
      if (!isPaste) stripNewlines(el);
      applyCleanAndLimit(el);
    }
    note(el, inComposition || (isPaste && el.value.includes('\n')), inComposition);
    if (!isPaste || !el.value.includes('\n')) return;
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
    begin() { base = store.getTask(id)?.seq ?? 0; settled = field.current?.value ?? ''; pendingPaste = false; store.beginEdit(id); },
    prepareEnd,
    end() { prepareEnd(field.current); store.endEdit(id); entry = undefined; },
    /** Ends an IME composition in the app's eyes and records the field's current text (today-v4 commit before a move). */
    commitComposition(el: HTMLTextAreaElement) {
      if (!composing && !/[\r\n]/.test(el.value)) return;
      composing = false;
      pendingPaste = false;
      finalizeSingleLine(el, true);
    },
    refreshPlace() {
      if (entry && field.current) note(field.current, composing, composing);
    },
    input,
    compositionStart() {
      composing = true;
      pendingPaste = false;
      if (entry && field.current) note(field.current, true, true);
    },
    compositionEnd(el: HTMLTextAreaElement) {
      composing = false;
      pendingPaste = false;
      input(el, false);
      const action=afterComposition;
      afterComposition=undefined;
      action?.();
    },
    key(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (store.readOnly || isImeComposing(event, composing)) return;
      pendingPaste = false;
      if (event.key === 'Enter') { event.preventDefault(); enter(); return; }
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
      input(el, false, 'insertFromPaste');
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
