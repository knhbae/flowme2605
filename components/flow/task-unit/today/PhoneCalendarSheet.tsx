'use client';
// Future View v1.2 (phone stage 1): calendar sheet opened from the date head ("오늘 · 11월 25일 수 📅")
// or from a bucket's [날짜 고르기]. Preview accounts only (loaded inside the v4-parts lazy chunk).
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { euroRo } from '../../../../lib/flow/task-unit/compute/today-d4';
import { monthGrid, monthOf, shiftMonth, shortDayWithWeekday } from '../../../../lib/flow/task-unit/compute/workspace';
import v4 from './TuTodayV4.module.css';

export type PhoneCalendarMode = 'jump' | 'pick';
export type PhoneQuickChip = { key: 'today' | 'next-week' | 'next-month' | 'three-months'; label: string; date: string };

/** Quick chips for the phone calendar sheet: 오늘 / 다음 주 / 다음 달 / 석 달 뒤. */
export function phoneCalendarQuickChips(today: string): PhoneQuickChip[] {
  return [
    { key: 'today', label: '오늘', date: today },
    { key: 'next-week', label: '다음 주', date: addDays(startOfWeek(today), 7) },
    { key: 'next-month', label: '다음 달', date: shiftMonth(monthOf(today), 1) },
    { key: 'three-months', label: '석 달 뒤', date: shiftMonth(monthOf(today), 3) },
  ];
}

export type PhoneCalendarSheetProps = {
  today: string;
  initial: string;
  mode: PhoneCalendarMode;
  hasDot: (date: string) => boolean;
  onConfirm: (date: string) => void;
  onClose: () => void;
};

export function PhoneCalendarSheet({ today, initial, mode, hasDot, onConfirm, onClose }: PhoneCalendarSheetProps) {
  const [selected, setSelected] = useState(initial);
  const [viewMonth, setViewMonth] = useState(() => monthOf(initial));
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) onClose();
    };
    window.addEventListener('keydown', onKey);
    sheetRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const grid = useMemo(() => monthGrid(viewMonth), [viewMonth]);
  const chips = useMemo(() => phoneCalendarQuickChips(today), [today]);
  const selectedLabel = shortDayWithWeekday(selected);
  const confirmText = mode === 'pick'
    ? selectedLabel + '에 쓰기'
    : selectedLabel + euroRo(selectedLabel) + ' 가기';

  function pickChip(date: string) {
    setSelected(date);
    setViewMonth(monthOf(date));
  }

  function pickDay(date: string) {
    setSelected(date);
    if (date.slice(0, 7) !== viewMonth.slice(0, 7)) setViewMonth(monthOf(date));
  }

  return <div className={v4.calScrim} data-v4-cal-sheet="" onClick={onClose}>
    <section
      ref={sheetRef}
      className={v4.calSheet}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'pick' ? '날짜 고르기' : '날짜로 가기'}
      onClick={e => e.stopPropagation()}
    >
      <div className={v4.calGrab} aria-hidden="true" />
      <div className={v4.calHead}>
        <button type="button" aria-label="이전 달" onClick={() => setViewMonth(m => shiftMonth(m, -1))}>‹</button>
        <span>{viewMonth.slice(0, 4)}년 {Number(viewMonth.slice(5, 7))}월</span>
        <button type="button" aria-label="다음 달" onClick={() => setViewMonth(m => shiftMonth(m, 1))}>›</button>
      </div>
      <div className={v4.calQuick} role="group" aria-label="빠른 이동">
        {chips.map(chip => (
          <button
            type="button"
            key={chip.key}
            data-v4-cal-chip={chip.key}
            aria-pressed={selected === chip.date}
            onClick={() => pickChip(chip.date)}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <div className={v4.calGrid} role="grid" aria-label={viewMonth.slice(0, 4) + '년 ' + Number(viewMonth.slice(5, 7)) + '월'}>
        {'월화수목금토일'.split('').map(w => <span key={w} className={v4.calWd} aria-hidden="true">{w}</span>)}
        {grid.map(date => {
          const other = date.slice(0, 7) !== viewMonth.slice(0, 7);
          const dot = hasDot(date);
          return (
            <button
              type="button"
              key={date}
              className={v4.calDay}
              data-v4-cal-day={date}
              data-other={other ? 'true' : undefined}
              data-dot={dot ? 'true' : undefined}
              aria-current={date === today ? 'date' : undefined}
              aria-pressed={date === selected}
              aria-label={shortDayWithWeekday(date) + (dot ? ' · 할 일 있음' : '')}
              onClick={() => pickDay(date)}
            >
              {Number(date.slice(8))}
            </button>
          );
        })}
      </div>
      <button type="button" className={v4.calGo} data-v4-cal-go="" onClick={() => onConfirm(selected)}>
        {confirmText}
      </button>
      <p className={v4.calHint}>점은 할 일이 있는 날입니다</p>
    </section>
  </div>;
}
