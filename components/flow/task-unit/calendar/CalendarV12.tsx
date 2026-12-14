'use client';
// today-v4 preview: the 캘린더 tab per calendar-v1 (11/22). One control row ([달|년], folder chip, i, 오늘, ‹ ›), day cells
// with four marks, the picked day's lines (a past day keeps the past-day rules), the week's and month's period tasks in a
// folded row under it, the grid folded to the picked week while writing on an empty day, and a year of month tiles.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { addDays, endOfMonth, startOfWeek, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { HOLIDAY_RANGE_LABEL, holidayName } from '../../../../lib/flow/task-unit/calendar/holidays-kr';
import {
  calendarDayEmpty, calendarDraftPending, calendarFolded, calendarSavedNotice, calendarWriteLabel, calendarWritePlaceholder, dayMark, periodLabels,
  weekOf,
} from '../../../../lib/flow/task-unit/compute/calendar-v12';
import { calendarIndex, getBlock, groupTitle, isLate, monthGrid, periodStart, rootCount, shiftMonth, type TaskBlocks }
  from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { rowShow } from '../../../../lib/flow/task-unit/model/event-read';
import { eventsOn } from '../../../../lib/flow/task-unit/compute/event-day';
import { missedRepeats, projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { RenderBlock } from '../today/DayBlock';
import { openOverdue, snack } from '../today/preview-context';
import styles from '../today/TuToday.module.css';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { PHONE_QUERY, phoneScreen } from '../phone';
import v4 from '../today/TuTodayV4.module.css';
import cal from './CalendarV12.module.css';
import { CalendarWriteDay } from './calendar-write';
import { readCalendarRange, writeCalendarRange, type CalendarRangeView } from '../../../../lib/flow/task-unit/compute/time-grid';
import { calendarBlockRows, calendarDoneCount, doneCountLabel, type CalendarListInput } from '../../../../lib/flow/task-unit/compute/calendar-done';
import { calendarListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';

const WD = '월화수목금토일';
// 폰 달력 날짜 누르기 (12/2 사용자 피드백, GEMINI-REVIEW-PHONE-CALENDAR-TAP): below 700px (the same line as the menus' wide
// layout, ../phone) pressing a day only shows it; the write line and the '+' at the day's head start writing. PC keeps its rules.
type Props = { hiddenFolders?: ReadonlySet<string>; day: string; today: string; select: (date: string) => void; tasks: readonly TuTask[];
  folders: readonly TuFolder[]; blocks: TaskBlocks; render: RenderBlock; repeats: readonly TuRepeat[]; occurrences: readonly TuOccurrence[];
  store: TuStore; onLabel?: (label: string) => void;
  /**
   * 메뉴 나무 v2 ②a (12/14): on PC the 캘린더 is the range board [3일 · 주 · 달 · 년]. TuToday hands in the time grid (the
   * same PcTimePanel as 오늘's, mode 'range'); `show` opens a day on the right, `range` reports the days in view.
   */
  board?: (at: CalendarBoardAt) => ReactNode };
/**
 * What the board shares with the 캘린더 (Codex ② r1): the one picked day (`day`, changed by `select` when the board turns a
 * page, by `show` when a column head is pressed) and the one folder filter, which also decides where new lines go.
 */
export type CalendarBoardAt = { view: '3day' | 'week'; day: string; select: (date: string) => void; show: (date: string) => void;
  folder: { id: string; title: string } | null; range: (from: string, to: string) => void };
const RANGE_LABEL: Record<CalendarRangeView, string> = { '3day': '3일', week: '주', month: '달', year: '년' };

function Keys() {
  return <ul className={cal.keys}>
    <li><i className={cal.dot}/>남은 일</li><li><em className={cal.check}>✓</em>다 끝냄</li>
    <li><i className={cal.dot} data-late="true"/>밀림</li><li><i className={cal.corner}/>마감</li></ul>;
}

/** A day's colour, the same for the month grid and the year tiles: 공휴일 and 일요일 red, 토요일 indigo. */
export function calendarDayTone(date: string): 'hol' | 'sun' | 'sat' | undefined {
  const wd = weekday(date);
  return holidayName(date) ? 'hol' : wd === 7 ? 'sun' : wd === 6 ? 'sat' : undefined;
}

/** The board's days in words: '12월 14일 ~ 20일', '12월 30일 ~ 1월 1일'. */
function rangeWords(from: string, to: string): string {
  const m = (d: string) => Number(d.slice(5, 7)), dd = (d: string) => Number(d.slice(8));
  return m(from) + '월 ' + dd(from) + '일 ~ ' + (m(to) === m(from) ? '' : m(to) + '월 ') + dd(to) + '일';
}

// Codex 4차 FIX 5 (G-02): the 년 보기 tiles (CalendarYear) load when 년 is first opened.
const YearMonths = lazy(() => import('./CalendarYear').then(m => ({ default: m.YearMonths })));

export function CalendarV12({ day, today, select, tasks, folders, blocks, render, repeats, occurrences, hiddenFolders, store, onLabel, board }: Props) {
  const [filter, setFilter] = useState('');
  // ②a: with a board (PC) the view comes from the 캘린더's own stored choice (a 3일·주·달 once kept on 오늘 moved here).
  const [initial] = useState<CalendarRangeView>(() => board ? readCalendarRange(typeof localStorage === 'undefined' ? undefined : localStorage) : 'month');
  // One view (Codex ② r1 P2): 3일·주·달·년 is a single choice; without a board (narrow window) 3일·주 read as 달 until it is back.
  const [view, setView] = useState<CalendarRangeView>(initial);
  const annual = view === 'year';
  const [shown, setShown] = useState<{ from: string; to: string } | null>(null);
  const [legend, setLegend] = useState(false), [sheet, setSheet] = useState(false), [periodOpen, setPeriodOpen] = useState(false);
  const [writing, setWriting] = useState<string | null>(null), [full, setFull] = useState(false);
  const editor = useRef<HTMLDivElement>(null), gridRef = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(phoneScreen);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const q = window.matchMedia(PHONE_QUERY), update = () => setPhone(q.matches);
    update(); q.addEventListener?.('change', update);
    return () => q.removeEventListener?.('change', update);
  }, []);
  // The text a line held when it was focused, so a move to another day knows whether something was typed (5번).
  const focusedWith = useRef<{ el: HTMLTextAreaElement; value: string } | null>(null);
  const live = folders.filter(item => !item.deleted_at);
  const folder = live.find(item => item.id === filter);
  const scope = folder?.id ?? null;
  // render() reads folderId undefined as "every folder" (repeats and day memos of all folders); null would mean unfiled only.
  const only = folder?.id;
  const year = day.slice(0, 4), month = Number(day.slice(5, 7));
  const boardView = board && !phone && (view === '3day' || view === 'week') ? view : null;
  function setRange(next: CalendarRangeView) {
    setView(next);
    if (next !== 'year') setLegend(false);
    if (board) writeCalendarRange(typeof localStorage === 'undefined' ? undefined : localStorage, next);
  }
  const setAnnual = (on: boolean) => setRange(on ? 'year' : 'month');
  // ②b: '끝낸 기록' lives here — how many were finished in the month, the picked day's week and the board's days, counted on
  // the days the 캘린더 lists them (calendarDoneCount), so every count has its rows on the days it covers.
  // One list (Codex ② r2): the rows of a day or period row and every 'N개 끝냄' come from calendarBlockRows over the same blocks.
  const listInput: CalendarListInput = useMemo(() => ({ blocks, storeTasks: store.getTasks?.() ?? tasks, timeBlocks: store.getTimeBlocks?.() ?? [],
    repeats, occurrences, folderId: scope, today, hidden: hiddenFolders }),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- tasks stands for the store's tasks and time blocks changing
  [blocks, store, tasks, repeats, occurrences, scope, today, hiddenFolders]);
  const doneIn = (from: string, to: string) => doneCountLabel(calendarDoneCount(listInput, from, to));
  // The top bar shares its row with the save state: this year's months go without the year.
  useEffect(() => { onLabel?.(annual ? year + '년' : (year === today.slice(0, 4) ? '' : year + '년 ') + month + '월'); }, [onLabel, annual, year, month, today]);
  useEffect(() => () => onLabel?.(''), [onLabel]);
  useEffect(() => { setPeriodOpen(false); }, [day, scope]);

  // Day marks: the same rows as before (tasks on the day, a deadline-only task on today, repeats), now four kinds.
  // The day marks read the 캘린더's list too (a finished 하는 중 marks the day it was finished).
  const index = useMemo(() => calendarIndex(calendarListTasks(tasks), today, scope, false), [tasks, today, scope]);
  const grid = useMemo(() => monthGrid(day), [day]);
  // Codex 4차 2–4: the 일정 of each shown day, by the one rule (eventsOn); calendarIndex holds 할 일 only.
  const events = useMemo(() => eventsOn(tasks, grid[0], grid[grid.length - 1], scope), [tasks, grid, scope]);
  const rowsByDay = useMemo(() => {
    const days = new Map<string, { status: string; late: boolean; repeat?: boolean }[]>();
    for (const [date, rows] of index.days) days.set(date, rows.map(row => ({ status: row.status, late: isLate(row, today) })));
    for (const [date, list] of events) days.set(date, [...days.get(date) ?? [], ...list.map(() => ({ status: 'open', late: false, event: true }))]);
    for (const row of projectRepeats(repeats, occurrences, grid[0], grid[grid.length - 1], today)) {
      if (row.status === 'open' && row.repeat.folder_id && hiddenFolders?.has(row.repeat.folder_id)) continue;
      if (row.unit !== 'day' || row.status === 'detached' || (scope && row.repeat.folder_id !== scope)) continue;
      const rows = days.get(row.day) ?? [];
      rows.push({ status: row.status, late: row.status === 'open' && row.day < today, repeat: true }); days.set(row.day, rows);
    }
    return days;
  }, [index, events, repeats, occurrences, grid, scope, today, hiddenFolders]);
  const missed = useMemo(() => annual ? missedRepeats(repeats, occurrences, today)
    .filter(r => !r.repeat.folder_id || !hiddenFolders?.has(r.repeat.folder_id)).map(row => ({ day: row.day, folderId: row.repeat.folder_id })) : [],
  [annual, repeats, occurrences, today, hiddenFolders]);

  const dayBlock = getBlock(blocks, 'day', day, scope), dayIndexed = index.days.get(day) ?? [], dayEvents = events.get(day)?.length ?? 0,
    filled = rootCount(dayBlock) > 0 || dayIndexed.length > 0 || dayEvents > 0, past = day < today;
  // A day with only a repeat still opens its block (the repeat rows are drawn inside it).
  const marked = (rowsByDay.get(day)?.length ?? 0) > 0;
  const blankOf = (date: string) => editor.current?.querySelector<HTMLTextAreaElement>('[data-tu-day="' + date + '"] textarea[data-tu-blank="true"]');
  function pick(date: string) {
    if (phone) { pickOnPhone(date); return; }
    const empty = date >= today && rootCount(getBlock(blocks, 'day', date, scope)) === 0;
    flushSync(() => { select(date); setWriting(empty ? date : null); setFull(false); });
    if (empty) blankOf(date)?.focus();
  }
  /**
   * Phone (1·5·6번): a pressed day is shown, never focused (no keyboard), and its list starts at the top. A line being written
   * is blurred first: that ends a composition and saves its text on its own day (TuLine end), then the day changes and
   * '12/5에 저장했어요' says where it went. Pressing the day being shown again opens nothing either.
   */
  function pickOnPhone(date: string) {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    let savedId: string | null = null, pending = false;
    if (active instanceof HTMLTextAreaElement && editor.current?.contains(active)) {
      const before = focusedWith.current?.el === active ? focusedWith.current.value : '';
      pending = date !== day && calendarDraftPending(active.value, before);
      savedId = active.dataset.tuTitle ?? null;
      active.blur();
    }
    const from = day;
    flushSync(() => { select(date); setWriting(null); setFull(false); });
    if (editor.current) editor.current.scrollTop = 0;
    if (pending) snack({ text: calendarSavedNotice(from), ...(savedId && store.getTask(savedId) ? { track: [savedId] } : {}) });
  }
  /** Phone '+' at the day's head (3번): the day's write line, focused in this press so the keyboard opens. */
  function writeOnPhone() {
    setWriting(day);
    blankOf(day)?.focus();
  }
  function closeIfIdle(el: HTMLElement) {
    setTimeout(() => {
      if (el.contains(document.activeElement)) return;
      if ([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t => t.value)) return;
      setWriting(null);
    }, 0);
  }
  function key(event: React.KeyboardEvent<HTMLButtonElement>, date: string) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key === 'Enter') { event.preventDefault(); pick(date); return; }
    const next = event.key in offsets ? addDays(date, offsets[event.key]) : event.key === 'PageUp' ? shiftMonth(date, -1) : event.key === 'PageDown' ? shiftMonth(date, 1) : null;
    if (!next) return;
    event.preventDefault(); select(next);
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>('[data-tu-calendar-date="' + next + '"]')?.focus());
  }
  function cell(date: string) {
    const rows = rowsByDay.get(date) ?? [], mark = dayMark(rows, index.due.has(date));
    const other = date.slice(0, 7) !== day.slice(0, 7);
    const wd = weekday(date);
    const holiday = other ? null : holidayName(date);
    const tone = other ? undefined : calendarDayTone(date);
    return <button type="button" key={date} data-tu-calendar-date={date} data-other={other} data-past={!other && date < today}
      data-we={wd >= 6} data-weekday={wd} data-day-tone={tone} data-holiday={holiday ? 'true' : undefined}
      aria-current={date === today ? 'date' : undefined} aria-pressed={day === date} tabIndex={day === date ? 0 : -1}
      aria-label={groupTitle('day', date) + (holiday ? ' · ' + holiday : '') + (mark.kind === 'open' ? ' · 남은 일' + (mark.late ? ', 밀림' : '') : mark.kind === 'done' ? ' · 다 끝냄' : '') + (mark.event ? ' · 일정' : '') + (mark.due ? ' · 마감' : '')}
      // Phone (5번): the press keeps focus on the line being written, so pick() saves it to its own day and says so.
      onPointerDown={phone ? event => event.preventDefault() : undefined}
      onClick={() => pick(date)} onKeyDown={event => key(event, date)}>
      <b>{Number(date.slice(8))}</b>
      {holiday && <span className={cal.holidayName} data-v12-holiday-name="" title={holiday}>{holiday}</span>}
      <span className={cal.marks} aria-hidden="true">{mark.kind === 'open' ? <>{Array.from({ length: mark.count }, (_, i) => <i key={i} className={cal.dot} data-late={mark.late}/>)}
        {mark.faint && <i className={cal.dot} data-faint="" data-v4-repeat-dot=""/>}</> :
        mark.kind === 'done' ? <em className={cal.check}>✓</em> : null}{mark.event && <i className={cal.dot} data-event=""/>}</span>
      {mark.due && <i className={cal.corner} aria-hidden="true"/>}
    </button>;
  }

  const folded = calendarFolded({ annual, writing, day, full });
  const control = <div className={cal.ctl} role="toolbar" aria-label="달력 조작">
    {board && !phone ? <span className={cal.seg} data-v12-range="">
      {(['3day', 'week', 'month', 'year'] as const).map(v => <button key={v} type="button" data-v12-range-view={v}
        aria-pressed={v === 'year' ? annual : v === 'month' ? !annual && !boardView : boardView === v} onClick={() => setRange(v)}>{RANGE_LABEL[v]}</button>)}</span> :
    <span className={cal.seg}><button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>달</button>
      <button type="button" aria-pressed={annual} onClick={() => { setAnnual(true); setLegend(false); }}>년</button></span>}
    {/* The board's own head already names its days; the 캘린더 head adds what was finished in them. */}
    {boardView && shown && doneIn(shown.from, shown.to) && <span className={cal.boardRange} data-v12-done-count="range"
      aria-label={rangeWords(shown.from, shown.to) + ' ' + doneIn(shown.from, shown.to)}>{'이 기간 ' + doneIn(shown.from, shown.to)}</span>}
    {live.length > 0 && <button type="button" className={cal.chip} data-on={!!folder} aria-haspopup="dialog" aria-label={'폴더: ' + (folder?.title ?? '모든 폴더')}
      title={folder?.title ?? '모든 폴더'} onClick={() => setSheet(true)}>{folder?.title ?? '모든 폴더'} ▾</button>}
    {!boardView && <span className={cal.nav}>
      {!annual && <button type="button" className={cal.info} aria-label="달력 표시의 뜻" aria-expanded={legend} onClick={() => setLegend(!legend)}><span>i</span></button>}
      <button type="button" className={cal.today + ' ' + cal.navBtn} onClick={() => select(today)}>{annual ? '올해' : '오늘'}</button>
      <button type="button" className={cal.navBtn} aria-label={annual ? '지난해' : '지난달'} onClick={() => select(annual ? (Number(year) - 1) + '-01-01' : shiftMonth(day, -1))}>‹</button>
      <button type="button" className={cal.navBtn} aria-label={annual ? '다음 해' : '다음 달'} onClick={() => select(annual ? (Number(year) + 1) + '-01-01' : shiftMonth(day, 1))}>›</button>
    </span>}</div>;
  const folderSheet = sheet && <div className={styles.overlay} data-v4-scrim="" onClick={() => setSheet(false)}>
    <SheetSection close={() => setSheet(false)} className={styles.sheet + ' ' + v4.menu} role="dialog" aria-modal="true" aria-label="폴더 고르기" data-v4-sheet="menu" onClick={e => e.stopPropagation()}>
      <div className={v4.menuTop}><SheetHead title="폴더로 걸러 보기" close={() => setSheet(false)} /></div>
      <div className={cal.sheetList}>
        <button type="button" aria-pressed={!folder} onClick={() => { setFilter(''); setSheet(false); }}>모든 폴더</button>
        {live.map(item => <button type="button" key={item.id} aria-pressed={folder?.id === item.id} onClick={() => { setFilter(item.id); setSheet(false); }}>{item.title}</button>)}
      </div></SheetSection></div>;

  if (annual) {
    const yearBlock = getBlock(blocks, 'year', periodStart('year', day), scope), yearCount = rootCount(yearBlock);
    return <section className={cal.wrap + ' ' + styles.panel} data-tu-pane="" aria-label="년 보기" data-v12-calendar="year">
      {control}{folderSheet}
      {yearCount > 0 && <div className={cal.yearPeriod}>{render(yearBlock, { folderId: only, showBlank: false, v4: {
        head: <><span className={v4.lb}>{year}년 안에</span><span className={v4.meta}>{yearCount}개</span></>, headClass: v4.dh, onHead: () => {},
        foldDone: true, foldClass: v4.donef, sectionClass: v4.section } })}</div>}
      <Suspense fallback={null}><YearMonths year={year} tasks={tasks} scope={scope} today={today} missed={missed}
        pick={d => { select(d); setRange('month'); }} /></Suspense>
    </section>;
  }

  // Codex 4차 2: the head counts 할 일 only (rowShow); a day with 일정 and no 할 일 says '일정 N개'.
  const roots = [...dayBlock.unfiled, ...dayBlock.folders.flatMap(group => group.lines)].filter(line => !line.depth && rowShow(line.task).counts);
  const daySubTasks = dayIndexed.filter(t => !!t.parent_id);
  const open = roots.filter(line => line.task.status === 'open').length + daySubTasks.filter(t => t.status === 'open').length;
  const weekBlock = getBlock(blocks, 'week', periodStart('week', day), scope), monthBlock = getBlock(blocks, 'month', periodStart('month', day), scope);
  // A period row lists its tasks and its weekly / monthly repeats (the same rows its count reads).
  const weekCount = calendarBlockRows(listInput, 'week', periodStart('week', day)).length, monthCount = calendarBlockRows(listInput, 'month', periodStart('month', day)).length;
  const { week: weekLabel, month: monthLabel } = periodLabels(day, today);
  const tag = day === today ? '오늘' : day === addDays(today, 1) ? '내일' : null;
  // 2번 + Rule A: a day with an own-dated subtask, a repeat, or a 이번 주·이번 달 task is not empty.
  const repeatsOn = (rowsByDay.get(day) ?? []).filter(row => row.repeat).length;
  // 12/9 P0-3: one rule on phone and PC — PC said '이 날은 비어 있습니다' over a day showing its repeat rows (it read !filled).
  // The day's 일정 count too (일정 줄 읽기).
  const empty = calendarDayEmpty({ tasks: rootCount(dayBlock) + daySubTasks.length + dayEvents, repeats: repeatsOn, periods: weekCount + monthCount });
  const selectedHoliday = holidayName(day);
  const head = <><span className={v4.dn + (selectedHoliday ? ' ' + cal.holidayHead : '')}>{Number(day.slice(8))}</span><span className={v4.wd + (selectedHoliday ? ' ' + cal.holidayHead : '')} data-wd={weekday(day)}>{WD[weekday(day) - 1]}</span>
    {selectedHoliday && <span className={cal.holidayChip} data-v12-holiday-chip="">{selectedHoliday}</span>}
    {tag && <span className={v4.tag + (tag === '내일' ? ' ' + v4.soft : '')}>{tag}</span>}
    {filled ? <span className={v4.meta}>{!roots.length && !daySubTasks.length && dayEvents ? '일정 ' + dayEvents + '개' : day === today ? '남은 일 ' + open + '개' : open ? open + '개' : '다 끝냄'}</span> : empty && <span className={v4.tmpn}>이 날은 비어 있습니다</span>}
    {/* K3: with a folder filter, what is written here goes into that folder. */}
    {folder && writing === day && <span className={cal.into} data-v12-into="">{folder.title}</span>}</>;
  // Phone: the head is words only, with the '+' at its right; the write line says its date.
  const plus = phone ? <button type="button" className={cal.headAdd} aria-label={calendarWriteLabel(day, today)} data-v12-write-plus=""
    onClick={writeOnPhone}>+</button> : undefined;
  const phoneHead = phone ? { headAction: plus, headClass: v4.dh + ' ' + cal.headSplit + (day === today ? ' ' + v4.today : '') } : null;
  const placeholder = phone ? calendarWritePlaceholder(day, today) : undefined;
  const periodHead = (label: string, count: number) => <><span className={v4.lb}>{label}</span><span className={v4.meta}>{count}개</span></>;
  const weekFrom = startOfWeek(day), monthFrom = day.slice(0, 7) + '-01';
  const weekDone = doneIn(weekFrom, addDays(weekFrom, 6));
  const monthDone = doneIn(monthFrom, endOfMonth(day));
  return <div className={cal.wrap} data-v12-calendar={boardView ? 'board' : 'month'}>
    {boardView && board ? <section className={styles.panel + ' ' + cal.boardHost} data-tu-pane="" aria-label="기간 배치판" data-v12-board={boardView}>
      {control}{folderSheet}
      {board({ view: boardView, day, select, show: pick, folder: folder ? { id: folder.id, title: folder.title } : null,
        range: (from, to) => setShown(old => old && old.from === from && old.to === to ? old : { from, to }) })}
    </section> :
    <section className={styles.panel} data-tu-pane="" aria-label="달력" style={{ flex: 'none' }}>
      {control}{folderSheet}
      {legend && <div className={cal.legend} role="note"><b>달력 표시의 뜻</b><Keys/></div>}
      <div ref={gridRef} className={cal.grid} data-tu-calendar="month">
        <div className={cal.weekdays} aria-hidden="true">{WD.split('').map((label, idx) => <span key={label} data-day-tone={idx === 5 ? 'sat' : idx === 6 ? 'sun' : undefined}>{label}</span>)}</div>
        <div className={cal.cells}>{(folded ? weekOf(day) : grid).map(cell)}</div>
      </div>
      {(weekDone || monthDone) && <p className={cal.doneLine} data-v12-done-count="period">
        {weekDone && <span data-v12-done-week="">{(weekFrom === startOfWeek(today) ? '이번 주' : weekFrom.slice(5, 7).replace(/^0/, '') + '월 ' + Number(weekFrom.slice(8)) + '일 주') + ' ' + weekDone}</span>}
        {weekDone && monthDone && ' · '}
        {monthDone && <span data-v12-done-month="">{month + '월 ' + monthDone}</span>}</p>}
      <p className={cal.holidayFoot} data-v12-holiday-foot="">{HOLIDAY_RANGE_LABEL}</p>
      {folded && <button type="button" className={cal.unfold} onPointerDown={e => e.preventDefault()} onClick={() => setFull(true)}>달력 전체 보기 ▾</button>}
    </section>}
    {/* data-v12-dayrows: the board takes drags from these lines like 오늘's list (not from a past day: its dates change in 밀린 일). */}
    <div className={cal.dayPanel + ' ' + v4.calday} ref={editor} data-tu-pane="" aria-label="고른 날의 할 일" data-v12-dayrows={boardView && !past ? '' : undefined}
      data-v4-grid-drop={boardView && !past ? '' : undefined}
      onFocusCapture={e => {
        // Phone (4번): writing on this day folds the month to its week; blur (closeIfIdle) unfolds it.
        if (!phone || !(e.target instanceof HTMLTextAreaElement) || !e.target.hasAttribute('data-tu-title')) return;
        focusedWith.current = { el: e.target, value: e.target.value };
        if (writing !== day) setWriting(day);
      }}
      onBlurCapture={e => { if (writing === day) closeIfIdle(e.currentTarget); }}>
      {past ? <>
        <p className={cal.pastHint} data-v12-past-hint="">지난 날 · 날짜 바꾸기는 <button type="button" onClick={openOverdue}>밀린 일에서 ›</button></p>
        {/* V12-3/7 rules: the … menu points to 밀린 일 (data-tu-scroll="past"), the write line makes a task done on that day.
            The same block as other days, so sub-tasks, repeats and that day's memos show (Codex QA 3489f442 P2). */}
        <div data-tu-scroll="past" data-tu-day={day} className={cal.pastRows}>
          {/* ②b: a past day is the 끝낸 기록 of that day — its done items show unfolded. */}
          {render(dayBlock, { folderId: only, showBlank: true, createDone: day, blankPlaceholder: placeholder, v4: { head, headClass: v4.dh, onHead: () => blankOf(day)?.focus(),
            foldDone: false, foldClass: v4.donef, sectionClass: v4.section, ...phoneHead } })}
        </div></> :
        (filled || marked || writing === day || phone) && <CalendarWriteDay.Provider value={day}>{render(dayBlock, { folderId: only, showBlank: true, showGroupMove: true,
          blankPlaceholder: placeholder, v4: { head, headClass: v4.dh + (day === today ? ' ' + v4.today : '') + (filled ? '' : ' ' + v4.tmpd),
          onHead: () => { if (filled) blankOf(day)?.focus(); else pick(day); }, foldDone: true, foldClass: v4.donef, sectionClass: v4.section, ...phoneHead } })}</CalendarWriteDay.Provider>}
      {writing !== day && weekCount + monthCount > 0 && <>
        <button type="button" className={cal.period} aria-expanded={periodOpen} data-v12-period="" onClick={() => setPeriodOpen(!periodOpen)}>
          <span>{weekCount > 0 && <>{weekLabel} <b>{weekCount}</b></>}{weekCount > 0 && monthCount > 0 && ' · '}{monthCount > 0 && <>{monthLabel} <b>{monthCount}</b></>}</span>
          <span aria-hidden="true">{periodOpen ? '접기 ▴' : '›'}</span></button>
        {periodOpen && <>
          {weekCount > 0 && render(weekBlock, { folderId: only, showBlank: false, v4: { head: periodHead(weekLabel, weekCount), headClass: v4.dh, onHead: () => {},
            foldDone: !past, foldClass: v4.donef, sectionClass: v4.section } })}
          {monthCount > 0 && render(monthBlock, { folderId: only, showBlank: false, v4: { head: periodHead(monthLabel, monthCount), headClass: v4.dh, onHead: () => {},
            foldDone: !past, foldClass: v4.donef, sectionClass: v4.section } })}
        </>}</>}
    </div>
  </div>;
}
