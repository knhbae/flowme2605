'use client';
// today-v4 preview, D layout (4th round, 11/23): the notice after a change, the 보기·되돌리기 menu, the date list with
// 날짜 고르기, and a folder's N건 옮기기. Mockup: style-mockup/today-roomy-compare.html (D).
import { taskActionLabel } from '../line/task-action-label';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { EventMark, BaseDayMark } from '../line/EventMark';
import { checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, endOfMonth, localToday, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { monthDay, movedText, movingText, quickDays } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from './preview-context';
import { undoLast } from './undo-last';
import { SheetHead, useSheetClose } from './SheetShell';
import d4 from './TodayD4.module.css';


/** A month to pick a day from (날짜 고르기). Monday first, like the rest of the app. */
export function D4Calendar({ value, pick }: { value: string; pick: (day: string) => void }) {
  const [month, setMonth] = useState(() => value.slice(0, 8) + '01');
  const last = endOfMonth(month), today = localToday();
  return <div className={d4.cal} role="group" aria-label="날짜 고르기">
    <div className={d4.calHead}><b>{month.slice(0, 4)}년 {Number(month.slice(5, 7))}월</b>
      <button type="button" aria-label="지난달 보기" onClick={() => setMonth(addDays(month, -1).slice(0, 8) + '01')}>‹</button>
      <button type="button" aria-label="다음 달 보기" onClick={() => setMonth(addDays(last, 1))}>›</button></div>
    <div className={d4.calGrid}>
      {'월화수목금토일'.split('').map(w => <span key={w} className={d4.calWd}>{w}</span>)}
      {Array.from({ length: weekday(month) - 1 }, (_, i) => <span key={'s' + i} />)}
      {Array.from({ length: Number(last.slice(8)) }, (_, i) => {
        const day = month.slice(0, 8) + String(i + 1).padStart(2, '0');
        return <button type="button" key={day} aria-label={monthDay(day)} aria-current={day === today ? 'date' : undefined} aria-pressed={day === value}
          onClick={() => pick(day)}>{i + 1}</button>;
      })}
    </div>
  </div>;
}

/** 오늘 · 내일 · 이번 주말 · 다음 주 월요일 · 날짜 고르기 (달력). `skip` leaves out the day things are already on. */
export function QuickDayList({ today, pick, skip, count, verb = '' }: { today: string; pick: (day: string) => void; skip?: string | null; count?: number; verb?: string }) {
  const [calendar, setCalendar] = useState(false);
  if (calendar) return <>
    <button type="button" className={d4.back} onClick={() => setCalendar(false)}>‹ 날짜 목록으로</button>
    <D4Calendar value={skip ?? today} pick={pick} /></>;
  return <div className={d4.dayList} role="menu" aria-label="옮길 날짜">
    {quickDays(today).filter(q => q.date !== skip).map(q => <button type="button" role="menuitem" key={q.key} disabled={count === 0} onClick={() => pick(q.date)}>
      <span>{q.label}{verb}</span><span className={d4.meta}>{q.meta}{count ? ' · ' + count + '건' : ''}</span></button>)}
    <button type="button" role="menuitem" disabled={count === 0} onClick={() => setCalendar(true)}><span>날짜 고르기</span><span className={d4.meta}>달력{count ? ' · ' + count + '건' : ''} ›</span></button>
  </div>;
}

/** A sheet on a phone, a centred box on wider screens; the shared shell (handle, title, ✕; scrim, swipe down, Escape). */
export function D4Sheet({ title, close, children, label }: { title: string; close: () => void; children: React.ReactNode; label?: string }) {
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, []);
  return <div className={d4.scrim} data-v4-scrim="" onClick={close}>
    <section ref={box} className={d4.sheet} role="dialog" aria-modal="true" aria-label={label ?? title} data-v4-text-scale="" data-v4-sheet="" onClick={e => e.stopPropagation()}>
      <div className={d4.sheetHead}><SheetHead title={title} close={close} /></div>
      <div className={d4.sheetBody} data-v4-sheet-body="">{children}</div>
    </section></div>;
}

/** 보기·되돌리기: the last change can be undone by name (끝낸 일 보기 toggle removed in preview; today's done fold handles today and header ✓ handles past history). */
/** A row of the phone 오늘 ⋯ menu (today v5): an action that closes the menu, or a switch (pressed) that stays open. */
export type TopMenuRow = { key: string; label: string; onClick: () => void; pressed?: boolean };
export function TopMenu({ store, close, pc, titleOf, rows }: {
  store: TuStore; close: () => void; pc: boolean;
  titleOf: () => string | null;
  /** today v5 (phone 오늘): 고르기 · 지난 날 (D6b: one row, was 지난 날 보기 · 지난 기록 보기) · 오늘 보기 switches, under 되돌리기. */
  rows?: readonly TopMenuRow[];
}) {
  const last = titleOf(), can = !store.readOnly && last !== null;
  // Review 11/23: the menu is 보기; 되돌리기 is its first row (still findable after the 5 s notice is gone).
  const undoRow = <button type="button" className={d4.item} disabled={!can} data-v4-undo-last="" onClick={() => { close(); void undoLast(store); }}>
    <span>최근 변경 되돌리기{last ? ' · ' + last : ''}</span>{can ? pc && <span className={d4.meta}>Ctrl+Z</span> : <span className={d4.meta}>변경 없음</span>}</button>;
  return <D4Sheet title="보기·되돌리기" close={close}>{undoRow}
    {rows?.map(row => row.pressed === undefined
      ? <button type="button" key={row.key} className={d4.item} data-v4-top-row={row.key} onClick={() => { close(); row.onClick(); }}><span>{row.label}</span></button>
      : <button type="button" key={row.key} className={d4.item} role="switch" aria-checked={row.pressed} data-v4-top-row={row.key} onClick={row.onClick}>
        <span>{row.label}</span><span className={d4.meta}>{row.pressed ? '켬' : '끔'}</span></button>)}</D4Sheet>;
}

/**
 * 폴더 소제목의 N건 옮기기: every open task of the folder on that day starts checked; uncheck what stays, then pick a day.
 * One command for the move (one 되돌리기).
 */
export function FolderMoveSheet({ store, folderTitle, day, ids, close }: { store: TuStore; folderTitle: string; day: string | null; ids: readonly string[]; close: () => void }) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const rows = ids.map(id => tasks.find(t => t.id === id && !t.deleted_at && t.status === 'open')).filter((t): t is NonNullable<typeof t> => !!t);
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState('');
  const chosen = rows.filter(r => !off.has(r.id));
  const today = localToday();
  async function move(to: string) {
    if (!chosen.length || store.readOnly) return;
    try {
      const ops = checkCommand(transferTasks(store, chosen.map(r => r.id), { when: { do_unit: 'day', do_date: to } }, 'move'));
      if (!ops.length) { close(); return; }
      await store.commitOps(ops);
      close();
      snack({ text: movedText(to, chosen.length), pending: movingText(to, chosen.length), sub: chosen.length === 1 ? '“' + chosen[0].title + '”' : '“' + chosen[0].title + '” 외 ' + (chosen.length - 1) + '건',
        view: to, undo: { firstOpId: ops[0].opId } });
    } catch (e) { setError(e instanceof RangeError ? e.message : '옮기지 못했어요. 다시 시도해 주세요.'); }
  }
  const title = (day ? monthDay(day) + ' · ' : '') + folderTitle + ' ' + rows.length + '건 옮기기';
  return <D4Sheet title={title} close={close}>
    <p className={d4.sub}>모두 체크되어 있어요. 빼고 싶은 할 일은 체크를 끈 뒤 옮길 날짜를 고르세요.</p>
    <div className={d4.checks}>{rows.map(r => <button type="button" key={r.id} role="checkbox" aria-checked={!off.has(r.id)} className={d4.check}
      onClick={() => setOff(old => { const next = new Set(old); if (!next.delete(r.id)) next.add(r.id); return next; })}>
      <span className={d4.box} aria-hidden="true">{off.has(r.id) ? '' : '✓'}</span><span className={d4.checkTitle}>{r.title}</span></button>)}</div>
    <div className={d4.divider} />
    <QuickDayList today={today} skip={day} count={chosen.length} verb="로 옮기기" pick={to => void move(to)} />
    {error && <p role="alert" className={d4.error}>{error}</p>}
  </D4Sheet>;
}

/** Review 11/23: a folder subtitle (▾) opens this: N건 옮기기 when two or more are open, and 폴더 열기. */
export function FolderHeadMenu({ folderTitle, day, count, move, open, close }: { folderTitle: string; day: string | null; count: number; move: () => void; open: () => void; close: () => void }) {
  return <D4Sheet title={folderTitle + (day ? ' · ' + monthDay(day) : '')} close={close}>
    {count >= 2 && <button type="button" className={d4.item} data-v4-folder-move="" onClick={move}><span>{count}건 옮기기</span><span className={d4.meta}>날짜 고르기 ›</span></button>}
    <button type="button" className={d4.item} data-v4-folder-open="" onClick={open}><span>폴더 열기</span><span className={d4.meta}>›</span></button>
  </D4Sheet>;
}

/**
 * Review 11/23 (tablet/PC): another day picked on the right calendar is listed under it, in the same ○ rows as the list
 * (tick, title → 자세히, ⋯ menu). Today is not repeated here (it is the list in the middle). Writing goes through + 할 일.
 */
export function SideDayList({ store, day, today, lines, repeats, folderTitle, openMenu, openDetail }: {
  store: TuStore; day: string; today: string;
  lines: readonly { task: { id: string; title: string; status: string; folder_id: string | null; own_values?: unknown }; parent?: { id: string; title: string } }[];
  repeats: React.ReactNode; folderTitle: (id: string) => string | null; openMenu: (id: string) => void; openDetail: (id: string) => void;
}) {
  const groups = new Map<string | null, typeof lines[number][]>();
  for (const l of lines) { const k = l.task.folder_id; groups.set(k, [...(groups.get(k) ?? []), l]); }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : 0));
  const open = lines.filter(l => l.task.status === 'open').length;
  const row = ({ task, parent }: typeof lines[number]) => <div key={task.id} className={d4.sideRow} data-v4-side-line={task.id} data-done={task.status === 'done' || undefined}>
    {rowMark(task) === 'event' ? <EventMark className={d4.sideCheck} />
      : checkless(task) ? <BaseDayMark className={d4.sideCheck} />
      : <button type="button" className={d4.sideCheck} data-tu-check="" aria-label={taskActionLabel(task.title, task.status === 'done' ? '끝냄 취소' : '끝내기')} aria-pressed={task.status === 'done'} disabled={store.readOnly}
      onClick={() => void store.setDone(task.id, task.status !== 'done', localToday())}><span aria-hidden="true">{task.status === 'done' ? '✓' : ''}</span></button>}
    <div style={{ flex: 1, minWidth: 0 }}>
      <button type="button" className={d4.sideTitle} onClick={() => openDetail(task.id)}>{task.title || '제목 없음'}</button>
      {parent && <div className={d4.meta}><button type="button" style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }} data-v4-side-sub-parent={parent.id} onClick={() => openDetail(parent.id)}>{subtaskTail(parent.title)} ›</button></div>}
    </div>
    <button type="button" className={d4.sideMore} aria-label={taskActionLabel(task.title, '메뉴')} disabled={store.readOnly} onClick={() => openMenu(task.id)}>⋯</button></div>;
  return <section className={d4.sideDay} aria-label={monthDay(day) + ' 할 일'} data-v4-side-day={day}>
    <h3 className={d4.sideHead}><span>{monthDay(day)} ({'월화수목금토일'[weekday(day) - 1]})</span><span className={d4.meta}>{open ? String(open) : ''}</span></h3>
    {!lines.length && !repeats && <p className={d4.sideEmpty}>예정 없음 · 위 + 할 일로 이 날에 쓸 수 있어요</p>}
    {ordered.map(([k, ls]) => <div key={k ?? 'none'}>{k && <div className={d4.sideFolder}>{folderTitle(k) ?? ''}</div>}{ls.map(row)}</div>)}
    {repeats}
  </section>;
}
