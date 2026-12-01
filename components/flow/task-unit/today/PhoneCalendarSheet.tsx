'use client';
// Future View v1.2 (phone stage 1): calendar sheet opened from the date head ("오늘 · 11월 25일 수 📅")
// or from a bucket's [날짜 고르기]. Preview accounts only (loaded inside the v4-parts lazy chunk).
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { euroRo } from '../../../../lib/flow/task-unit/compute/today-d4';
import { monthGrid, monthOf, shiftMonth, shortDayWithWeekday } from '../../../../lib/flow/task-unit/compute/workspace';
import { SheetHead, useSheetClose } from './SheetShell';
import { YearMonthGrid, ymTitleClass } from './DatePick';
import v4 from './TuTodayV4.module.css';

export type PhoneCalendarMode = 'jump' | 'pick' | 'bucket';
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
  /** Today Tidy v1.3 (bucket mode): writes to the viewed month's "N월 안에" block ("month/YYYY-MM-01"). */
  onWriteMonth?: (month: string) => void;
  onClose: () => void;
};

export function PhoneCalendarSheet({ today, initial, mode, hasDot, onConfirm, onWriteMonth, onClose }: PhoneCalendarSheetProps) {
  const [selected, setSelected] = useState(initial);
  const [viewMonth, setViewMonth] = useState(() => monthOf(initial));
  // today-v5 #7: the month title '2027년 3월 ▾' opens the year/month grid in place of the days (not in bucket mode).
  const [ymOpen, setYmOpen] = useState(false);
  const ymRef = useRef(false);
  ymRef.current = ymOpen;
  const sheetRef = useRef<HTMLElement>(null);
  // Parts rules v1.3 (2-1): the shared head and swipe down (Esc is handled below).
  useSheetClose(onClose, sheetRef, { escape: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      // Esc closes the open year/month grid first, then the sheet.
      if (ymRef.current) { setYmOpen(false); return; }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    sheetRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const grid = useMemo(() => monthGrid(viewMonth), [viewMonth]);
  const chips = useMemo(() => phoneCalendarQuickChips(today), [today]);
  const isBucket = mode === 'bucket';
  const viewMonthNum = Number(viewMonth.slice(5, 7));
  const sameYear = viewMonth.slice(0, 4) === today.slice(0, 4);
  const monthTitle = isBucket
    ? (sameYear ? viewMonthNum + '월' : viewMonth.slice(0, 4) + '년 ' + viewMonthNum + '월')
    : viewMonth.slice(0, 4) + '년 ' + viewMonthNum + '월';
  const selectedLabel = shortDayWithWeekday(selected);
  const confirmText = mode === 'pick'
    ? selectedLabel + '에 쓰기'
    : selectedLabel + euroRo(selectedLabel) + ' 가기';

  function pickChip(date: string) {
    setSelected(date);
    setViewMonth(monthOf(date));
  }

  function pickDay(date: string) {
    if (isBucket) {
      onConfirm(date);
      return;
    }
    setSelected(date);
    if (date.slice(0, 7) !== viewMonth.slice(0, 7)) setViewMonth(monthOf(date));
  }

  return <div className={v4.calScrim} data-v4-cal-sheet={mode} onClick={onClose}>
    <section
      ref={sheetRef}
      className={v4.calSheet}
      role="dialog"
      aria-modal="true"
      aria-label={isBucket ? monthTitle + '에 쓰기' : mode === 'pick' ? '날짜 고르기' : '날짜로 가기'}
      data-v4-sheet="cal"
      onClick={e => e.stopPropagation()}
    >
      <SheetHead title={isBucket ? monthTitle + '에 쓰기' : mode === 'pick' ? '날짜 고르기' : '날짜로 가기'} close={onClose} />
      <div className={v4.calHead}>
        <button type="button" aria-label={isBucket ? '앞 달' : '이전 달'} onClick={() => setViewMonth(m => shiftMonth(m, -1))}>‹</button>
        {isBucket ? <span>{monthTitle}</span>
          : <span><button type="button" className={ymTitleClass} data-dp-ym-title="" aria-expanded={ymOpen}
            aria-label={monthTitle + ', 해와 달 고르기'} onClick={() => setYmOpen(open => !open)}>{monthTitle} <span aria-hidden="true">▾</span></button></span>}
        <button type="button" aria-label="다음 달" onClick={() => setViewMonth(m => shiftMonth(m, 1))}>›</button>
      </div>
      {isBucket ? (
        <button
          type="button"
          className={v4.calInMonth}
          data-v4-cal-inmonth={viewMonth}
          data-v4-cal-target={'month/' + viewMonth}
          onClick={() => onWriteMonth?.(viewMonth)}
        >
          + {viewMonthNum}월 안에 쓰기
        </button>
      ) : (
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
      )}
      {ymOpen && !isBucket ? <YearMonthGrid month={viewMonth} today={today} onPick={month => { setViewMonth(month); setYmOpen(false); }} /> :
      <div className={v4.calGrid} role="grid" aria-label={viewMonth.slice(0, 4) + '년 ' + viewMonthNum + '월 달력'}>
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
              data-v4-cal-target={isBucket ? 'day/' + date : undefined}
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
      </div>}
      {!isBucket && (
        <button type="button" className={v4.calGo} data-v4-cal-go="" onClick={() => onConfirm(selected)}>
          {confirmText}
        </button>
      )}
      <p className={v4.calHint}>
        {isBucket ? '날을 누르면 그날 줄과 쓰는 줄이 열립니다' : '점은 할 일이 있는 날입니다'}
      </p>
    </section>
  </div>;
}
