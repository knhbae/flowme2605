// 일정 줄 2a (시안 core-row v3.3, '일정 표시' X 두 톤 달력): the mark an 일정 shows where a task's 끝냄 circle would be.
// 16px, top band #5b34a3, body #efe7fb. No 끝냄: with onOpen it opens 언제 (never ends the row), else it is a picture.
import type { MouseEvent } from 'react';
import s from './EventMark.module.css';

export function EventCalendar({ size = 16 }: { size?: number }) {
  return (
    <svg className={s.cal} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="4.5" width="18" height="16.5" rx="3" fill="#efe7fb" stroke="#5b34a3" strokeWidth="1.6" />
      <path d="M3 7.5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3V10H3z" fill="#5b34a3" />
      <path d="M8 2.5v4M16 2.5v4" stroke="#5b34a3" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** In place of the 끝냄 circle. `className` is the row's own mark slot class (its size and hit area). */
export function EventMark({ className, onOpen, disabled }: { className?: string; onOpen?: () => void; disabled?: boolean }) {
  const cls = className ? className + ' ' + s.mark : s.mark;
  if (!onOpen) return <span className={cls} role="img" aria-label="일정" data-event-mark=""><EventCalendar /></span>;
  return (
    <button type="button" className={cls} aria-label="일정 · 언제 바꾸기" data-event-mark="" disabled={disabled}
      onMouseDown={(e: MouseEvent) => e.preventDefault()} onClick={onOpen}>
      <EventCalendar />
    </button>
  );
}
/** The calendar's slot style, added to a row's own 끝냄 slot class when the row is an 일정. */
export const eventSlotClass = s.mark;
