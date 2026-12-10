'use client';
// 부탁 링크 주 입구 (ASK-LINK v1.1 2절 1; Codex 2차 FIX 3, 3차 FIX): a line that reads like an ask, pasted into an empty 할 일 칸,
// goes into the line first, as any paste does. Below it a small strip says "부탁 글 같아요" and never takes the focus (the
// line keeps being written). Only [부탁 초안으로] opens the ② screen (AskSheet, the one draft reading readIncoming); the line
// closes with the words saved as its task, and [링크 만들기] turns that same task into the ask. The ② screen lives in its
// own root, so the line closing never takes it away. LineV21 loads this on its first use (G-02: not in the first screen).
import { createRoot } from 'react-dom/client';
import { readIncoming } from '../../../../lib/flow/task-unit/flow/incoming';
import { askDayLabel } from '../../../../lib/flow/task-unit/flow/ask';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { FlowAccess } from '../flows/FlowContext';
import { AskSheet } from './AskSheet';
import s from './ask.module.css';

export const ASK_PASTE_STRIP = '부탁 글 같아요';
/** What the one reading (readIncoming) made of the words: the title, "12/12 (토)까지", the memo. */
export function askPasteWords(text: string, today: string): string[] {
  const draft = readIncoming({ text, from: 'paste' }, today).task;
  return [draft.title, draft.due ? askDayLabel(draft.due) + '까지' : '', draft.memo].filter(Boolean);
}

/** Pressing keeps the focus where it is (the line stays open and keeps its words). */
const keep = (e: { preventDefault(): void }) => e.preventDefault();

export function AskPasteStrip({ text, today, open, close }: { text: string; today: string; open: () => void; close: () => void }) {
  const words = askPasteWords(text, today);
  return <div className={s.note} role="status" data-ask-paste-strip="" onMouseDown={keep} onPointerDown={keep}>
    {ASK_PASTE_STRIP}{words.length > 1 ? ' · ' + words.slice(0, 2).join(' · ') : ''}{' '}
    <button type="button" className={s.textBtn} data-ask-paste-make="" onMouseDown={keep} onPointerDown={keep} onClick={open}>부탁 초안으로</button>{' '}
    <button type="button" className={s.textBtn} aria-label="부탁 제안 닫기" data-ask-paste-dismiss="" onMouseDown={keep} onPointerDown={keep} onClick={close}>×</button>
  </div>;
}

/** The ② screen with the pasted words, on its own root; intoTask: the task the line saved them as. */
export function openAskPasteSheet({ text, store, flows, today, intoTask }: {
  text: string; store: TuStore; flows: FlowAccess; today: string; intoTask: string;
}): void {
  const host = document.createElement('div');
  host.setAttribute('data-ask-paste-sheet', '');
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => { root.unmount(); host.remove(); };
  root.render(<AskSheet store={store} flows={flows} today={today} initialText={text} intoTask={intoTask} onClose={close} />);
}
