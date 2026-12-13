import { createContext, createElement, lazy, Suspense, useContext, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
/** True only inside the test-account "today-v4" preview. */
export const PreviewContext = createContext(false);
export const usePreview = () => useContext(PreviewContext);
/** V12-3/7: the past view's notes ("날짜는 밀린 일에서") open 밀린 일 through this window event. */
export const OPEN_OVERDUE_EVENT = 'flowme:v4-open-overdue';
export function openOverdue() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_OVERDUE_EVENT)); }
/** repeat-edit v1.1: opens 반복 자세히 for a repeat from this occurrence's day (menu, board, detach/conflict notices). */
export const OPEN_REPEAT_DETAIL_EVENT = 'flowme:v4-open-repeat-detail';
/** history (반복 기록 보기, 12/5): open on the 기록 tab with this past day chosen (놓친 반복 시트's 기록에서 보기 ›). */
export type RepeatDetailTarget = { repeatId: string; day: string; history?: string };
export function openRepeatDetail(target: RepeatDetailTarget) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<RepeatDetailTarget>(OPEN_REPEAT_DETAIL_EVENT, { detail: target }));
}

// today-v4 D (11/23): a short notice after a change (5 s, 되돌리기, an optional 보기), raised from wherever the change
// was made (a line's check, the menu, 밀린 일, a folder's N건 옮기기) and shown by the workspace.
export const SNACK_EVENT = 'flowme:v4-snack';
export type RecordSubmission = { note: boolean; firstOpId: string; cmdId?: string };
export type Snack = {
  text: string; sub?: string;
  /** Only replace the undo for this move, even if the reply came after another notice. */
  rejectedMoveId?: string;
  /** 보기: the day the change put something on. */
  view?: string;
  /** An inline action button next to the text (e.g. 앞으로 모두에 적용, 반복 자세히). */
  action?: { label: string; run: () => void; ask?: (run: () => void, close: () => void) => ReactNode };
  /** A second-line link (e.g. "요일 · 날짜를 앞으로 바꾸려면 [반복 자세히 ›]"). */
  subLink?: { prefix?: string; label: string; run: () => void };
  /** Optional display duration in ms (defaults to 5000). */
  duration?: number;
  /** What 되돌리기 undoes: one command, or the last change (store.undo() with no target). None: no 되돌리기. */
  undo?: { firstOpId: string } | 'last';
  record?: { undo: boolean; parts: RecordSubmission[] };
  /** 기록 한곳 (12/8): 되돌리기 takes back all these commands together (store.undoGroup), or none. Give `track`. */
  undoGroup?: readonly { firstOpId: string }[];
  /** After 되돌리기 took the command back: where the screen goes then (끝이 있는 폴더 [다시 하기]: back to the folder it
   * came from, its 끝난 화면). Not called when the undo failed. */
  afterUndo?: () => void;
  /** After 되돌리기 of a done tick: "되돌렸어요 · 다시 끝내기" ticks this task again. */
  redoDone?: string;
  /** 끝낼 때 한 줄 v2: this notice follows one check made on this device. A top-level task may get the 미니바 in its place
   * (the lazy FinishBar decides); a repeat round or a 하위 할 일 is `quiet`: it only counts toward a burst of checks. */
  finish?: { taskId: string; day: string } | { quiet: true };
  /** 저장 믿음 (12/1): the rows this notice waits on before it says the change is done. Default: the rows its undo target
   * touched. A notice with neither says its text at once. */
  track?: readonly string[];
  /** Said while the change is on its way (default '보내는 중이에요'). */
  pending?: string;
  /** The text once the server has the change, read then (반복 지우기 r2 P1-4: the server may stop instead of deleting). */
  settled?: () => string;
};
/** 저장 상태 (the save badge's sheet) opened from a notice: "저장하지 못했어요 · 저장 상태". */
export const OPEN_SAVE_STATUS_EVENT = 'flowme:v4-open-save-status';
export function openSaveStatus() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_SAVE_STATUS_EVENT)); }
export function snack(s: Snack) { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<Snack>(SNACK_EVENT, { detail: s })); }

/** Menus and Ctrl+Z must watch the same guarded undo through its last receipt. */
export async function undoLast(store: TuStore, reportOrdinary = false) {
  const last = store.peekUndo?.();
  if (store.peekUndo && !last) {
    if (reportOrdinary) snack({text: '되돌릴 변경이 없어요'});
    return;
  }
  if (last?.guardedDate && last.firstOpId) {
    const rows = last.ids.flatMap(id => store.getTask(id) ?? []);
    const {firstOpId} = last;
    return import('../i3-command').then(m => m.undoDates(store, firstOpId, {rows}),
      () => snack({text: '되돌리지 못했어요'}));
  }
  try {
    await store.undo();
    if (reportOrdinary) snack({text: '되돌렸어요', pending: '되돌리는 중이에요', ...(last ? {track: last.ids} : {})});
  } catch {
    if (reportOrdinary) snack({text: '되돌리지 못했어요'});
  }
}

/** D: 끝낸 일 보기 (보기·되돌리기 menu). Off: done lines leave the list after a moment; on: they stay in place. */
export const ShowDoneContext = createContext(false);
export const useShowDone = () => useContext(ShowDoneContext);

// Single shared lazy chunk for preview parts and non-initial workspace sheets/tabs so the webpack runtime stays unchanged.
type V4Parts = typeof import('./v4-parts');
let v4Cache: V4Parts | null = null;
let v4Pending: Promise<V4Parts> | null = null;
const loadV4 = () => v4Pending ?? (v4Pending = import('./v4-parts').then(m => (v4Cache = m), e => { v4Pending = null; throw e; }));
/** The same shared chunk, for non-component parts (옮기기 v2's drag look). */
export const loadV4Parts = loadV4;
/** The parts that are components (v4-parts also carries 옮기기 v2's drag kit, which is not). */
type V4Component = { [P in keyof V4Parts]: V4Parts[P] extends (props: never) => unknown ? P : never }[keyof V4Parts];
export function v4Part<K extends V4Component>(key: K, fallback: ReactNode = null): (p: ComponentProps<V4Parts[K]>) => ReactNode {
  const Part = lazy(() => loadV4().then(m => ({ default: m[key] as ComponentType<object> })));
  return function LazyV4Part(p: ComponentProps<V4Parts[K]>) {
    const [Comp] = useState(() => (v4Cache ? (v4Cache[key] as ComponentType<object>) : null));
    return Comp ? createElement(Comp, p as object) : createElement(Suspense, { fallback }, createElement(Part, p as object));
  };
}
