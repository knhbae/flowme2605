'use client';
// 오늘 화면 정리 2 — D5 (TODAY2-PLAN-v3 §5 '끌기 어려운 손', mockup today2-v3 s5chip / s3menu): the free times of a day as the
// phone timetable shows them, for the places outside it — the row band's 시간 sheet ('오늘 빈 시간에 놓기: 13:00 · 14:00 ·
// 고르기') and a subtask's ⋯ '시간 정하기' ('빈 14:00 · 빈 15:00'). The same input and rules as the timetable's own row
// (MobileTimetable model → freeHourSlots / freeHalfHours), so the values match. Lazy (loaded with those parts only).
import { useMemo, useSyncExternalStore } from 'react';
import { gridStartHour, timetableDay, type TtTimed } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { useFlows } from '../flows/FlowContext';
import { pausedFolders, visibleTasks } from '../flows/run-model';
import { useWorkspaceTasks } from '../use-workspace-tasks';
import { freeHalfHours, freeHourSlots } from './timetable-v5';

export type FreeSlots = {
  /** '오늘 빈 시간에 놓기:' ('12월 6일 빈 시간에 놓기:' on another day), as the timetable's row says it. */
  label: string;
  /** The next free whole hours (freeHourSlots, two). */
  slots: number[];
  /** Every free half hour (고르기). */
  more: number[];
};

/**
 * The timetable's free slots of `day` for something `minutes` long. selfKey: the timetable key of the thing being placed
 * (a task id, or 'rep|<repeat>|<day>'), so its own block does not count as taken.
 */
export function freeSlotsOn(input: {
  tasks: readonly TuTask[]; repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[]; paused: ReadonlySet<string>;
  timeBlocks?: readonly TuTimeBlock[]; day: string; today: string; nowMin: number; minutes: number; selfKey?: string | null;
}): FreeSlots {
  const { timed } = timetableDay({ tasks: input.tasks, repeats: input.repeats, occurrences: input.occurrences, paused: input.paused,
    day: input.day, today: input.today, timeBlocks: input.timeBlocks });
  return freeSlotsFor(timed, input.day, input.today, input.nowMin, input.minutes, input.selfKey);
}

export function freeSlotsFor(timed: readonly TtTimed[], day: string, today: string, nowMin: number, minutes: number, selfKey?: string | null): FreeSlots {
  const others = selfKey ? timed.filter(t => t.key !== selfKey) : timed;
  const onToday = day === today, startHour = gridStartHour(timed);
  return {
    label: (onToday ? '오늘' : monthDay(day)) + ' 빈 시간에 놓기:',
    slots: freeHourSlots(others, onToday, nowMin, minutes),
    more: freeHalfHours(others, onToday, nowMin, minutes, startHour),
  };
}

const EMPTY_BLOCKS: readonly TuTimeBlock[] = [];
const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
/** freeSlotsOn on the store, with the workspace's paused Flow folders left out as the timetable leaves them; null: no day. */
export function useFreeSlots(store: TuStore, day: string | null, today: string, minutes: number, selfKey: string | null = null): FreeSlots | null {
  const timed = useTimedDay(store, day, today);
  return useMemo(() => day && timed ? freeSlotsFor(timed, day, today, nowMinutes(), minutes, selfKey) : null,
    [timed, day, today, minutes, selfKey]);
}

export function useTimedDay(store: TuStore, day: string | null, today: string) {
  const all = useWorkspaceTasks(store);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const getBlocks = () => store.getTimeBlocks?.() ?? EMPTY_BLOCKS;
  const timeBlocks = useSyncExternalStore(store.subscribe, getBlocks, getBlocks);
  const imports = useFlows()?.imports;
  return useMemo(() => {
    if (!day) return null;
    const paused = pausedFolders(folders, imports ?? []);
    const tasks = visibleTasks(all, paused);
    const shown = paused.size ? repeats.filter(r => !r.folder_id || !paused.has(r.folder_id)) : repeats;
    return timetableDay({ tasks, repeats: shown, occurrences, paused, timeBlocks, day, today }).timed;
  }, [all, folders, repeats, occurrences, timeBlocks, imports, day, today]);
}
