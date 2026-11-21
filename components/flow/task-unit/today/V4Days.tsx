'use client';
// today-v4 preview: one header row per day from today, empty days folded, sticky headers (CSS only).
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { blockKey, type TuDayBlock } from '../../../../lib/flow/task-unit/compute/today-window';
import { getBlock, rootCount, todayPeriodLabel, type PeriodUnit, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import { emptyRunLabel, periodRangeLabel, planV4Rows } from '../../../../lib/flow/task-unit/compute/today-v4';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { BlockOptions, RenderBlock } from './DayBlock';
import v4 from './TuTodayV4.module.css';

const WEEKDAY = '월화수목금토일';
type Props = {
  today: string; start: string; end: string; blocks: TaskBlocks; render: RenderBlock;
  repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[]; paused: ReadonlySet<string>;
  memoDays: { has(day: string | null): boolean }; remainingToday: number;
  /** A day the screen was asked to show, kept out of an empty run so it can be scrolled to. */
  pinned?: string;
  dayOptions: (date: string) => Pick<BlockOptions, 'history' | 'before'>;
};
const openRoots = (block: TuDayBlock) => block.unfiled.filter(l => !l.depth && l.task.status === 'open').length +
  block.folders.reduce((n, g) => n + g.lines.filter(l => !l.depth && l.task.status === 'open').length, 0);

export function V4Days({ today, start, end, blocks, render, repeats, occurrences, paused, memoDays, remainingToday, dayOptions, pinned }: Props) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [writing, setWriting] = useState<string | null>(null);
  // Repeat rows decide whether a day or period has anything to show; counts use open rows only.
  const repeatRows = useMemo(() => {
    const all = new Map<string, number>(), open = new Map<string, number>();
    for (const row of projectRepeats(repeats, occurrences, start, end, today)) {
      if (row.repeat.folder_id && paused.has(row.repeat.folder_id)) continue;
      const key = blockKey(row.unit, row.day);
      all.set(key, (all.get(key) ?? 0) + 1);
      if (row.status === 'open') open.set(key, (open.get(key) ?? 0) + 1);
    }
    return { all, open };
  }, [repeats, occurrences, start, end, today, paused]);
  const has = (unit: TuUnit, date: string) => rootCount(getBlock(blocks, unit, date)) > 0 || repeatRows.all.has(blockKey(unit, date)) ||
    writing === blockKey(unit, date) || (unit === 'day' && (date === pinned || memoDays.has(date)));
  const rows = planV4Rows({ start, end, today, expanded, dayHasContent: date => has('day', date), periodHasContent: (unit, date) => has(unit, date) });
  function write(key: string) {
    // Render and focus inside the tap so the phone keyboard opens. The day's own write line is its last blank line;
    // folder groups come before it.
    flushSync(() => setWriting(key));
    const blanks = document.querySelector('[data-tu-v4-block="' + key + '"]')?.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]');
    blanks?.[blanks.length - 1]?.focus();
  }
  function closeIfIdle(key: string, el: HTMLElement) {
    setTimeout(() => {
      if (el.contains(document.activeElement)) return;
      if ([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t => t.value)) return;
      setWriting(w => w === key ? null : w);
    }, 0);
  }
  function setRun(days: readonly string[], open: boolean) {
    setExpanded(old => { const next = new Set(old); for (const d of days) if (open) next.add(d); else next.delete(d); return next; });
  }
  function block(unit: TuUnit, date: string, head: ReactNode, extra: Pick<BlockOptions, 'history' | 'before'> = {}) {
    const key = blockKey(unit, date);
    const isToday = unit === 'day' && date === today;
    return <div key={key} className={v4.blockWrap} data-tu-v4-block={key} onBlurCapture={e => { if (writing === key) closeIfIdle(key, e.currentTarget); }}>
      {render(getBlock(blocks, unit, date), {
        ...extra, heading: unit === 'day' ? undefined : todayPeriodLabel(unit as PeriodUnit, date, today), showGroupMove: unit === 'day',
        showBlank: isToday || writing === key,
        v4: { head, headClass: v4.dh + (isToday ? ' ' + v4.today : ''), onHead: () => write(key),
          foldDone: unit === 'day', foldClass: v4.donef, sectionClass: v4.section },
      })}
    </div>;
  }
  return <>{rows.map(row => {
    if (row.kind === 'month') return <div key={row.key} className={v4.month} role="separator" aria-label={Number(row.month.slice(5, 7)) + '월'}>
      <b>{Number(row.month.slice(5, 7))}월</b><i /></div>;
    if (row.kind === 'empty') return <button type="button" key={row.key} className={v4.empty} aria-expanded={row.expanded}
      onClick={() => setRun(row.days, !row.expanded)}>
      <span><b>{emptyRunLabel(row.from, row.to)}</b> · 비어 있음</span><span className={row.expanded ? v4.tog : undefined}>{row.expanded ? '접기 ▴' : '›'}</span></button>;
    if (row.kind === 'period') {
      const count = openRoots(getBlock(blocks, row.unit, row.date)) + (repeatRows.open.get(blockKey(row.unit, row.date)) ?? 0);
      return block(row.unit, row.date, <><span className={v4.lb}>{todayPeriodLabel(row.unit, row.date, today)}</span>
        <span className={v4.rg}>· {periodRangeLabel(row.unit, row.date)}</span><span className={v4.meta}>{count ? count + '개' : ''}</span></>);
    }
    const { date } = row;
    const dayHead = (tag: string | null, meta: string) => <><span className={v4.dn}>{Number(date.slice(8))}</span>
      <span className={v4.wd} data-wd={weekday(date)}>{WEEKDAY[weekday(date) - 1]}</span>{tag && <span className={v4.tag}>{tag}</span>}
      <span className={v4.meta}>{meta}</span></>;
    if (row.slim) return <h2 key={row.key} className={v4.dh + ' ' + v4.slim} data-tu-place="" data-tu-unit="day" data-tu-date={date}>
      <button type="button" aria-label={Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8)) + '일 할 일 쓰기'} onClick={() => write(blockKey('day', date))}>
        {dayHead(null, '+')}</button></h2>;
    const isToday = date === today;
    const open = openRoots(getBlock(blocks, 'day', date)) + (repeatRows.open.get(blockKey('day', date)) ?? 0);
    const tag = isToday ? '오늘' : date === addDays(today, 1) ? '내일' : null;
    const done = isToday && !remainingToday && getBlock(blocks, 'day', date).unfiled.concat(getBlock(blocks, 'day', date).folders.flatMap(g => g.lines)).some(l => !l.depth && l.task.status === 'done');
    return <Fragment key={row.key}>{block('day', date, dayHead(tag, isToday ? (done ? '다 끝냄' : '남은 일 ' + remainingToday + '개') : open ? open + '개' : ''), dayOptions(date))}</Fragment>;
  })}</>;
}
