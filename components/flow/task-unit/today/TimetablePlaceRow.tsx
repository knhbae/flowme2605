'use client';
// 시간표 v5 (decision #5, 12/1): the extra first row of the 할 일 메뉴 opened from the phone timetable's '시간 없음 · 이번 주 안에'
// candidates — '오늘 빈 시간에 놓기: 15:00 · 16:00 · 고르기'. A chip places the task at that time on the day (the timetable's
// own place command, ttSetTime 'place'); 고르기 opens every free half hour of the day in one sideways row. Closing the menu
// places nothing (the task stays without a time).
import { useState } from 'react';
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { blockDurationMinutes, readTaskDuration, type DurationInfo } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { MenuTop } from './LineMenu';
import { ttSetTime, type TtResult } from './timetable-actions';
import { freeHalfHours, freeHourSlots } from './timetable-v5';
import s from './MobileTimetable.module.css';

export function TimetablePlaceRow({ label, slots, more, place, disabled = false }: {
  /** '오늘 빈 시간에 놓기:' (or '12월 2일 빈 시간에 놓기:' for another day). */
  label: string;
  /** The next free whole hours (freeHourSlots). */
  slots: readonly number[];
  /** Every free half hour (고르기). */
  more: readonly number[];
  place: (minute: number) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const chip = (m: number) => <button key={m} type="button" className={s.placeChip} data-v4-tt-place-at={hm(m)} disabled={disabled}
    onClick={() => place(m)}>{hm(m)}</button>;
  return <div className={s.placeRow} data-v4-tt-place-row="">
    <div className={s.placeLine} role="group" aria-label={label.replace(/:$/, '')}>
      <span className={s.placeLabel}>{label}</span>
      {slots.map(chip)}
      {!slots.length && <span className={s.placeNone}>빈 시간이 없어요</span>}
      {more.length > 0 && <button type="button" className={s.placeChip} data-v4-tt-place-pick="" aria-expanded={picking} disabled={disabled}
        onClick={() => setPicking(v => !v)}>고르기</button>}
    </div>
    {picking && <div className={s.placeMore} role="group" aria-label="시간 고르기" data-v4-tt-place-more="">{more.map(chip)}</div>}
  </div>;
}

/**
 * The menu row for one candidate: the free slots of the day as the timetable shows it, and a place that closes the menu and
 * commits the timetable's own place command (a week or month task becomes this day's task at that time).
 */
export function placeMenuTop(o: {
  task: TuTask; store: TuStore; day: string; today: string; nowMin: number; startHour: number;
  timed: readonly { startMin: number; durationInfo: DurationInfo }[];
  commit: (res: TtResult) => unknown;
}): MenuTop {
  const { task, store, day, today } = o;
  const len = blockDurationMinutes(readTaskDuration(task.own_values)), onToday = day === today;
  const label = (onToday ? '오늘' : monthDay(day)) + ' 빈 시간에 놓기:';
  const slots = freeHourSlots(o.timed, onToday, o.nowMin, len), more = freeHalfHours(o.timed, onToday, o.nowMin, len, o.startHour);
  return { id: task.id, render: close => <TimetablePlaceRow label={label} slots={slots} more={more} disabled={store.readOnly}
    place={m => {
      close();
      const cur = store.getTask(task.id);
      if (cur && !store.readOnly) void o.commit(ttSetTime(store, { kind: 'task', task: cur }, day, m, today, 'place'));
    }} /> };
}
