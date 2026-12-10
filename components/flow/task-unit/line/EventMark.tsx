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

/**
 * 끝이 있는 폴더 v1.2 (ROLES-v1 A′, 정한 것 1): a 기준 날 is drawn as an 일정 — the same two-tone calendar — with a small '기준'
 * under it, in place of the old ⚑. It has no 끝냄 either. `icon` alone: the calendar and the word for a slot that draws its own.
 */
export function BaseDayIcon() {
  return <><EventCalendar /><small className={s.base} aria-hidden="true">기준</small></>;
}
export function BaseDayMark({ className }: { className?: string }) {
  const cls = className ? className + ' ' + s.mark + ' ' + s.baseMark : s.mark + ' ' + s.baseMark;
  return <span className={cls} role="img" aria-label="기준 날" data-milestone-mark="" data-base-day-mark=""><BaseDayIcon /></span>;
}
/** The slot style for a 기준 날 (the calendar with its word under it). */
export const baseSlotClass = s.mark + ' ' + s.baseMark;
