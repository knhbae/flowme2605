import { createContext, useContext } from 'react';
/** True only inside the test-account "today-v4" preview. */
export const PreviewContext = createContext(false);
export const usePreview = () => useContext(PreviewContext);
/** V12-3/7: the past view's notes ("날짜는 밀린 일에서") open 밀린 일 through this window event. */
export const OPEN_OVERDUE_EVENT = 'flowme:v4-open-overdue';
export function openOverdue() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_OVERDUE_EVENT)); }

// today-v4 D (11/23): a short notice after a change (5 s, 되돌리기, an optional 보기), raised from wherever the change
// was made (a line's check, the menu, 밀린 일, a folder's N건 옮기기) and shown by the workspace.
export const SNACK_EVENT = 'flowme:v4-snack';
export type Snack = {
  text: string; sub?: string;
  /** 보기: the day the change put something on. */
  view?: string;
  /** What 되돌리기 undoes: one command, or the last change (store.undo() with no target). None: no 되돌리기. */
  undo?: { firstOpId: string } | 'last';
  /** After 되돌리기 of a done tick: "되돌렸어요 · 다시 끝내기" ticks this task again. */
  redoDone?: string;
};
export function snack(s: Snack) { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<Snack>(SNACK_EVENT, { detail: s })); }
/** D: 끝낸 일 보기 (보기·되돌리기 menu). Off: done lines leave the list after a moment; on: they stay in place. */
export const ShowDoneContext = createContext(false);
export const useShowDone = () => useContext(ShowDoneContext);
