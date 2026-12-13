import { useEffect, useRef, type RefObject, type ClipboardEvent, type KeyboardEvent } from 'react';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { clipTuText, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import { askPaste, pasteList, type PasteList } from '../../../../lib/flow/task-unit/actions/paste-list';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { fitText } from './auto-height';
import { cleanInput } from './split-merge';

/**
 * 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): a line that takes list pastes (LineV21, preview accounts) gets the lines filtered
 * (pasteList) and says how they go in through `put`: now (10 or fewer) or after it asked. `put` writes them where the paste
 * was, unless the line changed meanwhile (false then); `done` gets the ops the split committed and the line's text before the
 * paste (its notice and 되돌리기). False from the taker: the paste goes as before (a memo line).
 */
export type ListPaste = (list: PasteList, put: (text: string, done?: (ops: readonly TuOp[], before: string) => void) => boolean) => boolean;
const listPastes = new Map<string, ListPaste>();
export function onListPaste(id: string, take: ListPaste): () => void {
  listPastes.set(id, take);
  return () => { if (listPastes.get(id) === take) listPastes.delete(id); };
}
/** The paste going in now; TuLineList's split takes its notice as it commits that line's split. */
let pasting: { id: string; done: (ops: readonly TuOp[]) => void } | null = null;
export function takePaste(id: string): ((ops: readonly TuOp[]) => void) | null {
  const now = pasting;
  if (!now || now.id !== id) return null;
  pasting = null;
  return now.done;
}
/**
 * 12/8 Codex QA P0-3: lines whose save failed are back in their line (TuLineList). Until they go in again they stay lines:
 * leaving the line saves each as a task (the input journal, endEdit), and Enter or more typing puts them in again, instead
 * of the newlines being taken out as for a single line.
 */
const held = new Set<string>();
export function holdLines(id: string): void { held.add(id); }

type Options = {
  id: string; store: TuStore; field: RefObject<HTMLTextAreaElement | null>;
  place: () => TuPlace;
  /** `lines`: the parts are lines typed or pasted at once (TuLineList saves them before the line moves on). */
  split: (parts: string[], caret: number, entry: TuJournalEntry | undefined, lines?: boolean) => void;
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
  let settlingFolderTitle = false;
  let savingPaste: TuJournalEntry | undefined;
  let pendingBreak = false;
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

  /** Held lines (P0-3) are recorded as they are: the journal's save puts each in as a task. */
  function keepHeld(el: HTMLTextAreaElement): boolean {
    if (store.readOnly || !held.has(id) || !el.value.includes('\n')) return false;
    note(el, true);
    return true;
  }

  function prepareEnd(target?: HTMLTextAreaElement | null) {
    // An unmount can end the editor while the folder menu is saving. Reuse that
    // exact journal entry (including its timestamp), even after React clears the ref.
    if (savingPaste && entry === savingPaste) return;
    const el = target ?? field.current;
    const wasComposing = composing;
    composing = false;
    pendingBreak = false;
    afterComposition = undefined;
    if (el && !wasComposing && keepHeld(el)) return;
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

  function divide(parts: string[], caret: number, lines = false) {
    if (store.readOnly) return;
    pendingBreak = false;
    held.delete(id);
    options().split(parts, caret, entry, lines);
    entry = undefined;
    settled = field.current?.value ?? '';
  }
  /** Lines typed or pasted at once, the caret in the last one. */
  function divideLines(el: HTMLTextAreaElement) {
    const last = el.value.lastIndexOf('\n', Math.max(0, el.selectionStart - 1));
    divide(el.value.split('\n'), el.selectionStart - last - 1, true);
  }

  function enter(target?: HTMLTextAreaElement | null) {
    const el = target ?? field.current;
    if (!el || store.readOnly) return;
    if (!el.value) { if (options().outward?.()) return; options().finish(entry); return; }
    options().check?.(el.value);
    // P0-3: Enter on held lines puts them in again, each a task (the line's text is recorded first, so the save takes it).
    if (keepHeld(el)) { divideLines(el); return; }
    divide([el.value.slice(0, el.selectionStart), el.value.slice(el.selectionEnd)], 0);
  }

  function beforeInput(event: InputEvent) {
    if (store.readOnly) return;
    if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') return;
    if (isImeComposing(event, composing)) {
      pendingBreak = true;
      if (event.cancelable) event.preventDefault();
      return;
    }
    if (!event.cancelable) return;
    event.preventDefault();
    enter();
  }

  function input(el: HTMLTextAreaElement, eventComposing: boolean, _inputType?: string) {
    if (store.readOnly) return;
    const inComposition = composing || eventComposing;
    if (!inComposition) applyCleanAndLimit(el);
    note(el, inComposition || el.value.includes('\n'), inComposition);
    if (inComposition || !el.value.includes('\n')) return;
    divideLines(el);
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
    begin() { base = store.getTask(id)?.seq ?? 0; settled = field.current?.value ?? ''; pendingBreak = false; store.beginEdit(id); },
    prepareEnd,
    /** Blur can deliver compositionend and the last input in separate events (notably on mobile). */
    async settleFolderTitle(el: HTMLTextAreaElement) {
      settlingFolderTitle = true;
      pendingBreak = false;
      try {
        if (composing) {
          await new Promise<void>((resolve, reject) => {
            const done = () => { clearTimeout(timer); resolve(); };
            const timer = setTimeout(() => {
              el.removeEventListener('compositionend', done);
              reject(new Error('한글 입력을 마친 뒤 다시 눌러 주세요.'));
            }, 1500);
            el.addEventListener('compositionend', done, { once: true });
            el.blur();
          });
        } else el.blur();
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (composing || !el.isConnected) throw new Error('입력 중인 줄을 확인해 주세요.');
        if (!store.finishLineEdit) throw new Error('입력한 줄을 저장하지 못했어요.');
        const multiline = keepHeld(el);
        if (!multiline) finalizeSingleLine(el, false);
        const text = el.value;
        if (multiline) {
          held.delete(id);
          savingPaste = entry;
        }
        try {
          await store.finishLineEdit(id);
        } catch (error) {
          // A failed transaction leaves the same input available for a retry.
          if (multiline && text === el.value) held.add(id);
          throw error;
        } finally {
          savingPaste = undefined;
        }
        if (composing || text !== el.value) throw new Error('입력 중인 줄을 확인해 주세요.');
        if (multiline) el.value = text.split(/\r?\n/, 1)[0];
        entry = undefined;
        settled = el.value;
      } finally { settlingFolderTitle = false; }
    },
    end() { prepareEnd(field.current); store.endEdit(id); entry = undefined; },
    /** Ends an IME composition in the app's eyes and records the field's current text (today-v4 commit before a move). */
    commitComposition(el: HTMLTextAreaElement) {
      pendingBreak = false;
      if (!composing && !/[\r\n]/.test(el.value)) return;
      composing = false;
      finalizeSingleLine(el, true);
    },
    refreshPlace() {
      if (entry && field.current) note(field.current, composing, composing);
    },
    input,
    compositionStart() {
      composing = true;
      pendingBreak = false;
      if (entry && field.current) note(field.current, true, true);
    },
    compositionEnd(el: HTMLTextAreaElement) {
      composing = false;
      // Held lines (P0-3) are lines, not a break typed in the composition: the input below puts them in again.
      const shouldBreak = !settlingFolderTitle && !held.has(id) && (pendingBreak || /[\r\n]/.test(el.value));
      pendingBreak = false;
      if (!store.readOnly && shouldBreak) stripNewlines(el);
      input(el, false);
      if (shouldBreak) enter(el);
      const action=afterComposition;
      afterComposition=undefined;
      action?.();
    },
    key(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (store.readOnly || isImeComposing(event, composing)) return;
      pendingBreak = false;
      if (event.key === 'Enter') { event.preventDefault(); enter(); return; }
      const el = event.currentTarget;
      if (event.key === 'Backspace' && el.selectionStart === 0 && el.selectionEnd === 0) {
        event.preventDefault();
        options().back(entry);
      }
    },
    paste(event: ClipboardEvent<HTMLTextAreaElement>) {
      if (store.readOnly || composing || !event.clipboardData.types.includes('text/plain')) return;
      pendingBreak = false;
      const el = event.currentTarget;
      const raw = event.clipboardData.getData('text/plain');
      // A single line that reads like an ask goes to the taker too (ASK-LINK v1.1, Codex 2차 FIX 3); it may let it paste as before.
      const take = listPastes.get(id), list = take ? pasteList(raw) ?? askPaste(raw) : null;
      if (take && list) {
        const at = { value: el.value, start: el.selectionStart, end: el.selectionEnd };
        const put = (text: string, done?: (ops: readonly TuOp[], before: string) => void) => {
          if (store.readOnly || composing || el.isConnected === false || el.value !== at.value) return false;
          pasting = done ? { id, done: ops => done(ops, at.value) } : null;
          try {
            el.setRangeText(text, at.start, at.end, 'end');
            input(el, false, 'insertFromPaste');
          } finally { pasting = null; }
          return true;
        };
        if (take(list, put)) { event.preventDefault(); return; }
      }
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
