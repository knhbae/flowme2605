import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { lazyBarrel } from './lazy-part';
/** True only inside the test-account "today-v4" preview. */
export const PreviewContext = createContext(false);
export const usePreview = () => useContext(PreviewContext);
/** V12-3/7: the past view's notes ("날짜는 밀린 일에서") open 밀린 일 through this window event. */
export const OPEN_OVERDUE_EVENT = 'flowme:v4-open-overdue';
export function openOverdue() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_OVERDUE_EVENT)); }
/** repeat-edit v1.1: opens 반복 자세히 for a repeat from this occurrence's day (menu, board, detach/conflict notices). */
export const OPEN_REPEAT_DETAIL_EVENT = 'flowme:v4-open-repeat-detail';
export type RepeatDetailTarget = { repeatId: string; day: string };
export function openRepeatDetail(target: RepeatDetailTarget) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<RepeatDetailTarget>(OPEN_REPEAT_DETAIL_EVENT, { detail: target }));
}

// today-v4 D (11/23): a short notice after a change (5 s, 되돌리기, an optional 보기), raised from wherever the change
// was made (a line's check, the menu, 밀린 일, a folder's N건 옮기기) and shown by the workspace.
export const SNACK_EVENT = 'flowme:v4-snack';
export type RecordSubmission = { note: boolean; firstOpId: string; cmdId?: string };
export type Snack = {
  text: string; sub?: string;
  /** 보기: the day the change put something on. */
  view?: string;
  /** An inline action button next to the text (e.g. 앞으로 모두에 적용, 반복 자세히). */
  action?: { label: string; run: () => void };
  /** A second-line link (e.g. "요일 · 날짜를 앞으로 바꾸려면 [반복 자세히 ›]"). */
  subLink?: { prefix?: string; label: string; run: () => void };
  /** Optional display duration in ms (defaults to 5000). */
  duration?: number;
  /** What 되돌리기 undoes: one command, or the last change (store.undo() with no target). None: no 되돌리기. */
  undo?: { firstOpId: string } | 'last';
  record?: { undo: boolean; parts: RecordSubmission[] };
  /** After 되돌리기 of a done tick: "되돌렸어요 · 다시 끝내기" ticks this task again. */
  redoDone?: string;
};
export function snack(s: Snack) { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<Snack>(SNACK_EVENT, { detail: s })); }
/** D: 끝낸 일 보기 (보기·되돌리기 menu). Off: done lines leave the list after a moment; on: they stay in place. */
export const ShowDoneContext = createContext(false);
export const useShowDone = () => useContext(ShowDoneContext);

// Split lazy wrappers for preview-only parts so initial preview load only downloads v4-today-parts,
// while heavy detail, PC time panel, and secondary screens load only when opened.
type V4Parts = typeof import('./v4-parts');
const todayPart = lazyBarrel(() => import('./v4-today-parts'));
const detailPart = lazyBarrel(() => import('./v4-detail-parts'));
const pcPart = lazyBarrel(() => import('./v4-pc-panel'));
const extraPart = lazyBarrel(() => import('./v4-extra-parts'));
const DETAIL_KEYS = new Set<string>(['TaskDetail', 'RepeatDetail']);
const EXTRA_KEYS = new Set<string>(['PastDays', 'PhoneCalendarSheet', 'ContinueSheet', 'FolderViewSheet', 'OrganizeMode', 'FolderJourneyList', 'FolderJourneyDetail']);
export function v4Part<K extends keyof V4Parts>(key: K, fallback: ReactNode = null): (p: ComponentProps<V4Parts[K]>) => ReactNode {
  if (key === 'PcTimePanel') return pcPart('PcTimePanel', fallback) as (p: ComponentProps<V4Parts[K]>) => ReactNode;
  if (DETAIL_KEYS.has(key)) return detailPart(key as 'TaskDetail' | 'RepeatDetail', fallback) as (p: ComponentProps<V4Parts[K]>) => ReactNode;
  if (EXTRA_KEYS.has(key)) return extraPart(key as 'PastDays' | 'PhoneCalendarSheet' | 'ContinueSheet' | 'FolderViewSheet' | 'OrganizeMode' | 'FolderJourneyList' | 'FolderJourneyDetail', fallback) as (p: ComponentProps<V4Parts[K]>) => ReactNode;
  return todayPart(key as 'D4Snackbar' | 'V4Days' | 'ContinuedTrace' | 'RepeatRowV4' | 'RepeatDetailHost' | 'TodayInlineBlock' | 'TodayDoneFold', fallback) as (p: ComponentProps<V4Parts[K]>) => ReactNode;
}
