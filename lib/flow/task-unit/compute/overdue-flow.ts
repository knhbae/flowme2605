// Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 6번 + 사용자 답 1): 밀린 일 as its own screen. A Flow's late steps go in one card
// per Flow; 일반 · 반복 below. Nothing moves by itself: every step keeps its own day with a '밀림' mark. '전체 미루기'
// only on a Flow whose anchor can move (anchorIsFixed), and only once the person picks how far. Pure rules here; the
// panel sends the Flow's own anchor change (import.anchor) through FlowAccess.
import { addDays, daysBetween, weekday } from './dates';
import { anchorIsFixed } from '../flow/anchor-fixed';
import type { OverdueItem } from './overdue';

export type OverdueFlowInfo = {
  importId: string;
  /** The Flow's (folder's) name shown on the card. */
  title: string;
  /** The anchor the steps were placed from; null before one is put in. */
  anchor: string | null;
  /** The anchor's own name (아기 생일, 이사 날). */
  anchorName: string;
  /** Codex 합친 후보 r2 FIX 1: set when the caller knows better than the shown name — true when no real name could be read
   *  (only the suggested one), since 답 1 never moves a Flow by itself and an unknown anchor may be a birthday. */
  fixed?: boolean;
};
export type OverdueFlowGroup<T> = OverdueFlowInfo & {
  folderId: string;
  items: T[];
  /** The earliest day among the late steps. */
  firstLate: string | null;
  /** 생일 · 돌처럼 못 움직이는 기준일: no '전체 미루기'. */
  fixed: boolean;
  /** '전체 미루기' shows: the anchor can move and is set. */
  canDelay: boolean;
};

/**
 * Splits late items into one group per Flow (folders that came from a Flow, by `flowOf`) and the rest. Groups come in the
 * order of their earliest late day; each group and the rest keep the given order.
 */
export function groupOverdueByFlow<T extends Pick<OverdueItem, 'date'>>(
  items: readonly T[],
  folderOf: (item: T) => string | null,
  flowOf: (folderId: string) => OverdueFlowInfo | null,
): { flows: OverdueFlowGroup<T>[]; rest: T[] } {
  const groups = new Map<string, OverdueFlowGroup<T>>();
  const rest: T[] = [];
  const known = new Map<string, OverdueFlowInfo | null>();
  for (const item of items) {
    const folderId = folderOf(item);
    let info: OverdueFlowInfo | null = null;
    if (folderId) {
      if (!known.has(folderId)) known.set(folderId, flowOf(folderId));
      info = known.get(folderId) ?? null;
    }
    if (!folderId || !info) { rest.push(item); continue; }
    let group = groups.get(folderId);
    if (!group) {
      const fixed = info.fixed ?? anchorIsFixed(info.anchorName);
      group = { ...info, folderId, items: [], firstLate: null, fixed, canDelay: !fixed && !!info.anchor };
      groups.set(folderId, group);
    }
    group.items.push(item);
    if (item.date && (!group.firstLate || item.date < group.firstLate)) group.firstLate = item.date;
  }
  const flows = [...groups.values()].sort((a, b) => (a.firstLate ?? '9999').localeCompare(b.firstLate ?? '9999') || a.title.localeCompare(b.title, 'ko'));
  return { flows, rest };
}

/**
 * Codex r1 FIX 1 (12/2): the earliest late day among the steps '전체 미루기' really moves — open and not moved by hand.
 * A step the person moved by hand (or finished) stays where it is, so counting it would push the moving steps past today
 * (12/8: a hand-moved 12/1 step made '7일 · 오늘부터' land the first moving 12/6 step on 12/13). Null when none is late.
 */
export function firstMovableLate(lines: readonly { open: boolean; manual: boolean; day: string | null }[], today: string): string | null {
  let first: string | null = null;
  for (const l of lines) {
    if (!l.open || l.manual || !l.day || l.day >= today) continue;
    if (!first || l.day < first) first = l.day;
  }
  return first;
}

/** How many days the first late step is behind: pushing by this brings it to today (at least 1). */
export function daysBehind(firstLate: string | null, today: string): number {
  if (!firstLate || firstLate >= today) return 1;
  return Math.max(1, daysBetween(firstLate, today));
}

export type DelayChoice = { key: 'late' | 'twoWeeks' | 'pick'; label: string; days: number | null };
/** The sheet's chips: 'N일 · 오늘부터' (first late step lands today), '2주', '날짜 고르기' (a new anchor day). */
export function delayChoices(firstLate: string | null, today: string): DelayChoice[] {
  const n = daysBehind(firstLate, today);
  return [
    { key: 'late', label: n + '일 · 오늘부터', days: n },
    { key: 'twoWeeks', label: '2주', days: 14 },
    { key: 'pick', label: '날짜 고르기', days: null },
  ];
}

/** The anchor after pushing by `days`; null when there is no anchor or `days` is not a positive whole number. */
export function delayedAnchor(anchor: string | null, days: number | null): string | null {
  if (!anchor || days === null || !Number.isInteger(days) || days < 1) return null;
  return addDays(anchor, days);
}

/** Days between the anchor and a picked new anchor; null unless the picked day is later. */
export function daysToPicked(anchor: string | null, picked: string | null): number | null {
  if (!anchor || !picked || !/^\d{4}-\d{2}-\d{2}$/.test(picked) || picked <= anchor) return null;
  return daysBetween(anchor, picked);
}

/** '12/30(수)'. */
export function slashDayWeek(date: string): string {
  return Number(date.slice(5, 7)) + '/' + Number(date.slice(8)) + '(' + '월화수목금토일'[weekday(date) - 1] + ')';
}
