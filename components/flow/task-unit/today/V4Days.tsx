'use client';
// today-v4 preview: one header row per day from today, empty days folded, sticky headers (CSS only).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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

type Anchor = { key: string; offset: number };
const SCROLLER = '[data-tu-scroll="days"]';
function rowRect(el: Element) {
  // A day block's wrapper has display: contents; measure its section.
  return (el.classList.contains(v4.blockWrap) ? el.firstElementChild ?? el : el).getBoundingClientRect();
}
/** The first rows visible at the top of the list, with their distance from the top edge. */
function visibleAnchors(): Anchor[] {
  const view = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(SCROLLER);
  if (!view) return [];
  const top = view.getBoundingClientRect().top;
  const out: Anchor[] = [];
  for (const el of view.querySelectorAll<HTMLElement>(':scope > [data-v4-row]')) {
    const r = rowRect(el);
    if (r.bottom <= top + 1) continue;
    out.push({ key: el.dataset.v4Row!, offset: r.top - top });
    if (out.length >= 8) break;
  }
  return out;
}

export function V4Days({ today, start: requestedStart, end, blocks, render, repeats, occurrences, paused, memoDays, remainingToday, dayOptions, pinned }: Props) {
  // At midnight the list moves on to the new today, but not while someone is writing or composing in a day it would drop.
  const [start, setStart] = useState(requestedStart);
  useEffect(() => {
    if (start === requestedStart) return;
    if (requestedStart < start) { setStart(requestedStart); return; }
    let composing = false, timer: ReturnType<typeof setTimeout> | undefined;
    const busy = () => {
      if (composing) return true;
      const d = (document.activeElement as HTMLElement | null)?.closest?.('section[data-tu-day]')?.getAttribute('data-tu-day');
      return !!d && d >= start && d < requestedStart;
    };
    const check = () => { if (!busy()) setStart(requestedStart); };
    const later = () => { clearTimeout(timer); timer = setTimeout(check, 300); };
    const begin = () => { composing = true; }, finish = () => { composing = false; later(); };
    document.addEventListener('compositionstart', begin, true);
    document.addEventListener('compositionend', finish, true);
    document.addEventListener('focusout', later, true);
    check();
    return () => { clearTimeout(timer); document.removeEventListener('compositionstart', begin, true);
      document.removeEventListener('compositionend', finish, true); document.removeEventListener('focusout', later, true); };
  }, [requestedStart, start]);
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
  // When rows are added, merged or dropped, keep the row the person is looking at where it was (B5, midnight).
  // The DOM still shows the previous rows while this renders, so the anchors come from what is on screen now.
  const signature = rows.map(r => r.key + (r.kind === 'empty' ? '-' + r.to + (r.expanded ? '+' : '') : '')).join('|');
  const committed = useRef(signature), pendingAnchors = useRef<Anchor[] | null>(null);
  if (committed.current !== signature && pendingAnchors.current === null) pendingAnchors.current = visibleAnchors();
  useLayoutEffect(() => {
    const anchors = pendingAnchors.current;
    pendingAnchors.current = null;
    if (committed.current === signature) return;
    committed.current = signature;
    const view = document.querySelector<HTMLElement>(SCROLLER);
    if (!view || !anchors) return;
    const top = view.getBoundingClientRect().top;
    for (const a of anchors) {
      const el = view.querySelector(':scope > [data-v4-row="' + CSS.escape(a.key) + '"]');
      if (!el) continue;
      const delta = rowRect(el).top - top - a.offset;
      if (Math.abs(delta) >= 1) view.scrollTop += delta;
      break;
    }
  }, [signature]);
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
    return <div key={key} className={v4.blockWrap} data-tu-v4-block={key} data-v4-row={(unit === 'day' ? 'day/' : unit + '/') + date} onBlurCapture={e => { if (writing === key) closeIfIdle(key, e.currentTarget); }}>
      {render(getBlock(blocks, unit, date), {
        ...extra, heading: unit === 'day' ? undefined : todayPeriodLabel(unit as PeriodUnit, date, today), showGroupMove: unit === 'day',
        showBlank: isToday || writing === key,
        v4: { head, headClass: v4.dh + (isToday ? ' ' + v4.today : ''), onHead: () => write(key),
          foldDone: unit === 'day', foldClass: v4.donef, sectionClass: v4.section },
      })}
    </div>;
  }
  return <>{rows.map(row => {
    if (row.kind === 'month') return <div key={row.key} data-v4-row={row.key} className={v4.month} role="separator" aria-label={Number(row.month.slice(5, 7)) + '월'}>
      <b>{Number(row.month.slice(5, 7))}월</b><i /></div>;
    if (row.kind === 'empty') return <button type="button" key={row.key} data-v4-row={row.key + '-' + row.to} className={v4.empty} aria-expanded={row.expanded}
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
    if (row.slim) return <h2 key={row.key} data-v4-row={'slim/' + date} className={v4.dh + ' ' + v4.slim} data-tu-place="" data-tu-unit="day" data-tu-date={date}>
      <button type="button" aria-label={Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8)) + '일 할 일 쓰기'} onClick={() => write(blockKey('day', date))}>
        {dayHead(null, '+')}</button></h2>;
    const isToday = date === today;
    const open = openRoots(getBlock(blocks, 'day', date)) + (repeatRows.open.get(blockKey('day', date)) ?? 0);
    const tag = isToday ? '오늘' : date === addDays(today, 1) ? '내일' : null;
    const done = isToday && !remainingToday && getBlock(blocks, 'day', date).unfiled.concat(getBlock(blocks, 'day', date).folders.flatMap(g => g.lines)).some(l => !l.depth && l.task.status === 'done');
    return <Fragment key={row.key}>{block('day', date, dayHead(tag, isToday ? (done ? '다 끝냄' : '남은 일 ' + remainingToday + '개') : open ? open + '개' : ''), dayOptions(date))}</Fragment>;
  })}</>;
}
