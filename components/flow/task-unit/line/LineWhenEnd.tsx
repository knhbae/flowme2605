'use client';
// 핵심 줄 A: a line's right end ([반복·알림 icons][언제 알약]) for preview accounts. It loads with the shared v4 chunk, so the
// signed-out first load carries none of it (Codex FIX 8, G-02); TuLine passes what it already knows.
// The pill holds the time, or the date where the list does not say it (a 하위 할 일's own day or time pieces too); a near
// 마감 red '~M/D' left of it; '달력 +' only on a row with no date. Its first tap opens the 언제 창 (TaskActions, by askWhen).
import { useCallback, useSyncExternalStore } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { rowAlarmIcon, rowWhen, type RowWhenList, type RowWhenView } from '../../../../lib/flow/task-unit/compute/row-when';
import { clashRowText, findTaskTimeClashes } from '../../../../lib/flow/task-unit/compute/when-direct';
import { allTaskSlots, minutesClock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { useFlows } from '../flows/FlowContext';
import { pausedFolders } from '../flows/run-model';
import { RowWhen } from './RowWhen';
import { checkless, eventEnd, isEvent } from '../../../../lib/flow/task-unit/model/event-read';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';

type At = Pick<TuTask, 'do_unit' | 'do_date' | 'parent_id'> & { do_time?: string | null; due_date?: string | null };

/** Asks the TaskActions around `from` for the 언제 창; false: none took it. */
export function askWhen(from: Element, id: string, part?: WhenTarget['part']): boolean {
  return !from.dispatchEvent(new CustomEvent('tu-open-when', { bubbles: true, cancelable: true, detail: { id, part } }));
}

export type WhenTarget = { id: string; part?: 'due' | 'today' };

export function LineWhenEnd({ store, id, row, at, list, time, subSlots, past, openDay, blankHasText }: {
  store: TuStore; id: string; row: TuTask | undefined; at: At; list: RowWhenList | null;
  /** The time the list shows for a top line (formatTaskListTimeLabel), or the place's time on a blank line. */
  time: string | null;
  /** A 하위 할 일's time pieces from today on (slotPiecesText). */
  subSlots: string | null;
  /** A line dated before today: a plain label (no chips there, V12-3). */
  past: boolean;
  /** The old date sheet, where no TaskActions is around (or a blank line's commit-then-when handler). */
  openDay: () => void;
  /** True on a blank write line once text is typed, so the 언제 pill shows before autosave. */
  blankHasText?: boolean;
}) {
  const today = localToday(), when = { id, do_unit: at.do_unit, do_date: at.do_date, do_time: at.do_time ?? null };
  // r1-direct-time: recalculate overlap on render so both rows reflect it and clear when either moves.
  const imports = useFlows()?.imports;
  const canClash = !!row && row.status === 'open' && at.do_unit === 'day' && !!at.do_date && !!at.do_time && typeof store.getTasks === 'function';
  const subClash = useCallback((fn: () => void) => (canClash && typeof store.subscribe === 'function' ? store.subscribe(fn) : () => {}), [canClash, store]);
  const readClash = useCallback(
    () => (canClash ? clashRowText(findTaskTimeClashes(store, id, at.do_date!, at.do_time, row?.own_values, today,
      pausedFolders(store.getFolders?.() ?? [], imports ?? []))) : ''),
    [canClash, store, id, at.do_date, at.do_time, row?.own_values, today, imports],
  );
  const clashNote = useSyncExternalStore(subClash, readClash, readClash);
  // A 하위 할 일 whose one time piece ahead is on this list's day reads the time only ('14:00', not '수 14:00').
  const ahead = subSlots && list?.date ? allTaskSlots(when, store.getTimeBlocks?.() ?? []).filter(s => s.day >= today) : [];
  const own = ahead.length === 1 && ahead[0].day === list?.date ? minutesClock(ahead[0].start) : subSlots;
  const shown = at.parent_id ? own ?? (at.do_unit !== 'none' && at.do_time ? at.do_time.slice(0, 5) : null) : time;
  // 일정 줄 2a: an 일정's pill is purple (its span when it runs over days), never a 마감 or a '달력 +'.
  const event = row && isEvent(row) ? { end: eventEnd(row) } : null;
  const usual = rowWhen({ ...when, due_date: at.due_date ?? null, status: row?.status ?? 'open', event }, list, shown, today);
  const offer = !store.readOnly && !past && !at.parent_id && !shown && !at.do_time
    && list?.unit === 'day' && at.do_unit === 'day' && list.date === at.do_date
    && (row ? row.status === 'open' && list.date === today && !checkless(row) && !isOpenOngoing(row) : !!blankHasText);
  const baseView: RowWhenView | null = offer
    ? { label: '언제', tone: 'prompt', aria: (row?.title || '새 할 일') + ' 언제 정하기', due: usual?.tone === 'due' ? usual : undefined }
    : usual;
  const view: RowWhenView | null = baseView && clashNote && baseView.tone === 'plain'
    ? { ...baseView, tone: 'warn', aria: baseView.aria + ', ' + clashNote }
    : baseView;
  const timedOn = (store.getSettings?.() as { notifications?: { timed?: unknown } } | undefined)?.notifications?.timed !== false;
  const alarm = row ? rowAlarmIcon({ open: row.status === 'open', timed: at.do_unit === 'day' && !!at.do_time, muted: row.notify_off, accountOn: timedOn }) : null;
  return <RowWhen view={view} icons={alarm ? [alarm] : []} disabled={store.readOnly}
    onOpen={past ? undefined : (part, from) => { if (!row || !askWhen(from, id, part ?? (offer ? 'today' : undefined))) openDay(); }} />;
}
