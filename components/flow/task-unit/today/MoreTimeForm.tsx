'use client';
// B 1단계 '시간 더 잡기' (12/8 next batch, mockup next-batch-v2 B ②): the phone block sheet's and the PC popover's form —
// a day chip (the slot's day and the next two, or 날짜 고르기), the start (the same time), a length (30분 · 1시간 · 2시간 ·
// 직접, the same length first) and '12/9 (수) 19:00–20:00에 놓기'. A day with 4 slots says '이 날은 4칸이 다 찼어요'.
// It always adds a time block (block.put): the task's 하는 날 stays (정할 것 1 가안). Lazy (timetable parts).
import { useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { buildPlaceTaskSlot } from '../../../../lib/flow/task-unit/actions/time-block-commands';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { dayChipLabel, MORE_LENGTHS, moreTimeCheck, moreTimeStart, slotRangeText } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { formatDurationMinutes, formatTimeMinutes, parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { D4Calendar } from './D4Parts';
import s from './MoreTimeForm.module.css';

const NO_BLOCKS: readonly TuTimeBlock[] = [];
export type MoreTimeSlot = { day: string; startMin: number; minutes: number | null };

/** The notice after placing: '12/9 (수) 19:00–20:00에 한 칸 더 놓았어요'. */
export const moreTimeText = (day: string, start: number, minutes: number) => `${slotRangeText(day, start, minutes)}에 한 칸 더 놓았어요`;

export function MoreTimeForm({ store, task, slot, today, commit }: {
  store: TuStore; task: TuTask; slot: MoreTimeSlot; today: string;
  /** Commits the ops with the notice (되돌리기) and closes the form. */
  commit: (ops: TuOp[], text: string) => void;
}) {
  const getBlocks = () => store.getTimeBlocks?.() ?? NO_BLOCKS;
  const blocks = useSyncExternalStore(store.subscribe, getBlocks, getBlocks);
  const [init] = useState(() => moreTimeStart(slot));
  const [day, setDay] = useState(init.day);
  const [start, setStart] = useState(init.start);
  const [minutes, setMinutes] = useState(init.minutes);
  const [custom, setCustom] = useState(() => !(MORE_LENGTHS as readonly number[]).includes(init.minutes));
  const [calendar, setCalendar] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const check = moreTimeCheck(task, blocks, day, start, minutes);
  const days = init.days.includes(day) ? init.days : [...init.days, day];
  const title = task.title.trim() || '제목 없음';
  const place = () => {
    if (!check.ok || store.readOnly) return;
    const res = buildPlaceTaskSlot(store, task.id, day, start, today, { forceBlock: true, minutes, mode: 'extra' });
    if (!res.ok) { setRefused(res.message ?? '놓지 못했어요'); return; }
    commit(res.ops, moreTimeText(day, start, minutes));
  };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || isImeComposing(e)) return;
    e.preventDefault();
    place();
  };
  const note = refused ?? (check.ok ? null : check.message);
  return <div className={s.form} data-v4-more-time={task.id}>
    <h3 className={s.head}>{title} · 시간 더 잡기<small>지금 잡힌 시간: {slotRangeText(slot.day, slot.startMin, slot.minutes)}</small></h3>
    <div className={s.label} id={`more-day-${task.id}`}>날</div>
    <div className={s.chips} role="group" aria-labelledby={`more-day-${task.id}`}>
      {days.map(d => <button key={d} type="button" className={s.chip} aria-pressed={d === day} data-v4-more-day={d}
        onClick={() => { setDay(d); setRefused(null); setCalendar(false); }}>{dayChipLabel(d)}</button>)}
      <button type="button" className={s.chip} aria-pressed={calendar} data-v4-more-day="pick" onClick={() => setCalendar(c => !c)}>날짜 고르기</button>
    </div>
    {calendar && <div className={s.calendar}><D4Calendar value={day} pick={d => { setDay(d); setRefused(null); setCalendar(false); }} /></div>}
    <label className={s.label}>시작
      <input className={s.input} type="time" step={300} value={formatTimeMinutes(start)} data-v4-more-start=""
        onChange={e => { const m = parseTimeMinutes(e.target.value); if (m !== null) { setStart(m); setRefused(null); } }} onKeyDown={enter} />
    </label>
    <div className={s.label} id={`more-len-${task.id}`}>길이</div>
    <div className={s.chips} role="group" aria-labelledby={`more-len-${task.id}`}>
      {MORE_LENGTHS.map(m => <button key={m} type="button" className={s.chip} aria-pressed={!custom && minutes === m} data-v4-more-len={m}
        onClick={() => { setCustom(false); setMinutes(m); setRefused(null); }}>{formatDurationMinutes(m)}</button>)}
      <button type="button" className={s.chip} aria-pressed={custom} data-v4-more-len="custom" onClick={() => setCustom(true)}>직접</button>
    </div>
    {custom && <label className={s.label}>분
      <input className={s.input} type="number" inputMode="numeric" min={5} max={1440} step={5} value={minutes} data-v4-more-minutes=""
        onChange={e => { const m = Math.round(Number(e.target.value)); if (Number.isFinite(m) && m > 0) { setMinutes(m); setRefused(null); } }} onKeyDown={enter} />
    </label>}
    {note && <p className={s.note} role="status" data-v4-more-note="">{note}</p>}
    <button type="button" className={s.go} data-v4-more-go="" disabled={!check.ok || store.readOnly} onClick={place}>
      {slotRangeText(day, start, minutes)}에 놓기</button>
  </div>;
}
