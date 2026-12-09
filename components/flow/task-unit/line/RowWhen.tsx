'use client';
// 핵심 줄 A (12/9 승인, 시안 ux-eval/core-row v3.3): the right end of a row — 반복·알림 icons (12px grey lines, at most two,
// 반복 then 알림), a near 마감 as red '~12/11', then the [언제] 알약 (time or date only, a faint face with no border; 이번만
// amber, 마감 alone red; '달력 +' when there is no date). The pill opens 언제 (the 마감 part opens it at the 마감 line);
// without `onOpen` it is a plain label and an empty one is not drawn (no false button, R2).
import type { MouseEvent } from 'react';
import type { RowIcon, RowWhenView } from '../../../../lib/flow/task-unit/compute/row-when';
export { ROW_ALARM_ICON, rowAlarmIcon, type RowIcon } from '../../../../lib/flow/task-unit/compute/row-when';
import s from './RowWhen.module.css';

const BELL = 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0';
const PATHS: Record<RowIcon | 'cal', string> = {
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  alarm: BELL, 'alarm-off': BELL + 'M3 3l18 18',
  cal: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM16 3v4M8 3v4M3 10h18M12 13v5M9.5 15.5h5',
};
const NAMES: Record<RowIcon, string> = { repeat: '반복', alarm: '알림', 'alarm-off': '알림 끔' };
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const keep = (e: MouseEvent) => e.preventDefault();

/** `part` is 'due' when the red 마감 was pressed (언제 opens at its 마감 line); `from` the button pressed. */
export type RowWhenOpen = (part: 'due' | undefined, from: Element) => void;

export function RowWhen({ view, icons = [], onOpen, disabled }: {
  view: RowWhenView | null; icons?: readonly RowIcon[]; onOpen?: RowWhenOpen; disabled?: boolean;
}) {
  const shown = icons.slice(0, 2), names = shown.map(k => NAMES[k]);
  const live = !!onOpen && !disabled;
  const pill = view && (view.tone !== 'empty' || live) ? view : null;
  if (!pill && !shown.length) return null;
  const words = [...names, pill?.aria].filter(Boolean).join(', ');
  // A round whose time was taken away this once keeps its amber face with '달력 +' in it (Codex FIX 6).
  const face = pill && (pill.label || <Icon d={PATHS.cal} />);
  const due = pill?.due;
  return <span className={s.end} data-row-when="">
    {shown.length > 0 && <span className={s.icons} {...(live && pill ? { 'aria-hidden': true } : { role: 'img', 'aria-label': names.join(', ') })}>
      {shown.map(k => <Icon key={k} d={PATHS[k]} />)}</span>}
    {due && (live
      ? <button type="button" className={s.due} data-row-due="" aria-label={due.aria} onMouseDown={keep} onClick={e => onOpen!('due', e.currentTarget)}>{due.label}</button>
      : <span className={s.due} data-row-due="" role="img" aria-label={due.aria}>{due.label}</span>)}
    {pill && (live
      ? <button type="button" className={s.pill} data-tone={pill.tone} aria-label={words} onMouseDown={keep} onClick={e => onOpen!(pill.tone === 'due' ? 'due' : undefined, e.currentTarget)}>{face}</button>
      : <span className={s.pill} data-tone={pill.tone} aria-label={words} role="img">{face}</span>)}
  </span>;
}
