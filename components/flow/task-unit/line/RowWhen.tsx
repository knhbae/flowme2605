'use client';
// 핵심 줄 A (12/9 승인, 시안 ux-eval/core-row v3.3): the right end of a row — 반복·알림 icons (12px grey lines, at most two,
// 반복 then 알림), then the [언제] 알약 (time or date only, a faint face with no border; 이번만 amber, 마감 red; '달력 +' when
// empty). The pill opens 언제; without `onOpen` it is a plain label and an empty one is not drawn (no false button, R2).
import type { MouseEvent } from 'react';
import type { RowWhenView } from '../../../../lib/flow/task-unit/compute/row-when';
import s from './RowWhen.module.css';

export type RowIcon = 'repeat' | 'alarm';
/** 핵심 줄 A: an 알림 icon beside the [언제] pill of a timed open row that rings (account 시각 알림 on, row not muted).
 * One switch for every row kind (today, folder, repeat). */
export const ROW_ALARM_ICON = true;
const PATHS: Record<RowIcon | 'cal', string> = {
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  alarm: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0',
  cal: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM16 3v4M8 3v4M3 10h18M12 13v5M9.5 15.5h5',
};
const NAMES: Record<RowIcon, string> = { repeat: '반복', alarm: '알림' };
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;

export function RowWhen({ view, icons = [], onOpen, disabled }: {
  view: RowWhenView | null; icons?: readonly RowIcon[]; onOpen?: () => void; disabled?: boolean;
}) {
  const shown = icons.slice(0, 2);
  const live = !!onOpen && !disabled;
  const pill = view && (view.tone !== 'empty' || live) ? view : null;
  if (!pill && !shown.length) return null;
  const words = [...shown.map(k => NAMES[k]), pill?.aria].filter(Boolean).join(', ');
  const face = pill && (pill.tone === 'empty' ? <Icon d={PATHS.cal} /> : pill.label);
  return <span className={s.end} data-row-when="">
    {shown.length > 0 && <span className={s.icons} {...(live && pill ? { 'aria-hidden': true } : { role: 'img', 'aria-label': shown.map(k => NAMES[k]).join(', ') })}>
      {shown.map(k => <Icon key={k} d={PATHS[k]} />)}</span>}
    {pill && (live
      ? <button type="button" className={s.pill} data-tone={pill.tone} aria-label={words} onMouseDown={(e: MouseEvent) => e.preventDefault()}
        onClick={onOpen}>{face}</button>
      : <span className={s.pill} data-tone={pill.tone} aria-label={words} role="img">{face}</span>)}
  </span>;
}
