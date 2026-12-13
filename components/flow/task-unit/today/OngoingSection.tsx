'use client';
// '하는 중' 1단계 (style-mockup/ongoing-tasks-v2.html ②③⑤, reduced scope of 11/27): the list inside the folded row, the
// one-line trace on today for a day with a record, and the sheet with 잠시 멈춤 · 다시 시작 · 끝내기 · 일반 할 일로.
// The half-filled circle opens the record sheet; it never ends the task. No nudges in step 1.
// 모델 v2 (12/1): a 하는 중 may carry a date and time; its row says when (오늘 20:00), a past one in grey (지난 계획 12/1).
// 12/1 밤: the sheet opens 자세히 (title · date · memo · 하위 할 일 · extras · 지우기), and a row with subtasks says 하위 2/3
// (its subtasks are not on today's list: the parent lives here, not on a day).
import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { EventMark, BaseDayMark } from '../line/EventMark';
import { createPortal } from 'react-dom';
import { formatSlotStarts } from '../../../../lib/flow/task-unit/compute/line-time';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  buildOngoingSubtaskCreateOps, cleanSubtaskDraft, ONGOING_DETAIL_SUB, nextLaterSubtask, ongoingLaterSummary,
  ongoingSubtaskProgress, ongoingSubtasks, shouldSubmitSubtaskKey, splitOngoingSubtasks, subtaskWhenLabel,
} from '../../../../lib/flow/task-unit/compute/ongoing-subtasks';
import {
  formatPcOngoingSummary, isPcOngoingNarrow, PC_ONGOING_EXPANDED_LIMIT, pcOngoingMoreLabel,
  readPcOngoingOpen, writePcOngoingOpen,
} from '../../../../lib/flow/task-unit/compute/pc-ongoing';
import { bigKept, isBigOngoing, keepBig, ongoingListWhen, ongoingLowerLine, ongoingMoreText, shownSubs } from '../../../../lib/flow/task-unit/compute/ongoing-row';
import { addDays, daysBetween, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { amountText } from '../../../../lib/flow/task-unit/compute/record-kind';
import { checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { doneText, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import {
  lastRecordDay, ONGOING_WRITE, ongoingOf, ongoingWhenLabel, pauseOngoingOp, recordDays, returnOngoingOp, type TuOngoing,
} from '../../../../lib/flow/task-unit/model/ongoing';
import { noteAt, readRecordNoteFromExt, smallPercent } from '../../../../lib/flow/task-unit/model/record-extra';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

import { deleteTaskConfirmText, followersOf } from '../../../../lib/flow/task-unit/model/task-after';
import { localDayMinutes, minutesClock, taskSlots, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { recordTask } from '../line/TuLine';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { snack } from './preview-context';
import { subDoneSnack } from './sub-finish';
import { finishSub } from './sub-finish-entry';
import { RecordSheetFor, ringTask } from './record/RecordSlots';
import { taskView } from './record/record-model';
import { menuIcons, menuList, quickChips, TaskMenuSheet, type MenuRowSpec, type MenuTileSpec, type QuickWhen } from './LineMenu';
import v4 from './TuTodayV4.module.css';
import og from './Ongoing.module.css';

const WEEKDAY = '월화수목금토일';
const NO_BLOCKS: readonly TuTimeBlock[] = [];
const ring = <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path className={v4.half} d="M12 3a9 9 0 0 1 0 18z" /></svg>;
/** "오늘", "어제", "3일 전"; null when nothing was recorded. */
export function lastRecordText(day: string | null, today: string): string {
  if (!day) return '기록 없음';
  const n = Math.round(daysBetween(day, today));
  return n <= 0 ? '오늘' : n === 1 ? '어제' : n + '일 전';
}
const dayChip = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8)) + ' ' + WEEKDAY[weekday(day) - 1];

type Row = { task: TuTask; state: TuOngoing; folder: string | null; last: string | null; today: boolean; progress: string; note: string | null; sub: string; subtasks: TuTask[] };
/** '하위 2/3' (done/all, live subtasks); '' without any. */
export function subtaskText(all: readonly TuTask[], parentId: string): string {
  const progress = ongoingSubtaskProgress(ongoingSubtasks(all, parentId));
  return progress.total ? '하위 ' + progress.label : '';
}
export function rowsOf(store: TuStore, tasks: readonly TuTask[], folders: readonly TuFolder[], today: string): Row[] {
  const notes = store.getRecordNotes(), all = store.getTasks();
  const out: Row[] = [];
  for (const task of tasks.slice().sort(compareOrder)) {
    const state = ongoingOf(task);
    if (!state || task.status !== 'open') continue;
    const records = store.getDayRecords(task.id);
    const days = recordDays(task.id, records, notes);
    const view = taskView(task, records, today);
    const n = noteAt(notes, 'task', task.id, today);
    const note = n ? (n.fields.note ?? null) : readRecordNoteFromExt(records.find(r => r.day === today && !r.deleted_at)?.ext);
    const subtasks = ongoingSubtasks(all, task.id);
    const progress = ongoingSubtaskProgress(subtasks);
    out.push({ task, state, folder: folders.find(f => f.id === task.folder_id && !f.deleted_at)?.title ?? null,
      last: lastRecordDay(task.id, records, notes), today: days.includes(today), progress: view.mode === 'check' ? '' : amountText(view), note,
      sub: progress.total ? '하위 ' + progress.label : '', subtasks });
  }
  return out;
}
/** 모델 v2 + Time Blocks: today's slots first ("오늘 20:00" / "오늘 10:00 · 15:00" / "오늘 10:00 외 2"), plus any other date/period label. */
function WhenPart({ task, today, timeBlocks }: { task: TuTask; today: string; timeBlocks?: readonly TuTimeBlock[] }) {
  const slots = taskSlots(task, timeBlocks ?? [], today);
  const slotText = formatSlotStarts(slots.map(s => s.start));
  const when = ongoingWhenLabel(task, today);
  if (slotText) {
    const todayLabel = `오늘 ${slotText}`;
    const showWhen = when && !(task.do_unit === 'day' && task.do_date === today);
    return <>
      <span className={og.when} data-v4-ongoing-when="">{todayLabel}</span>
      {showWhen && <>{' · '}<span className={when.past ? og.past : og.when} data-v4-ongoing-when={when.past ? 'past' : ''}>{when.text}</span></>}
      {' · '}
    </>;
  }
  if (!when) return null;
  return <><span className={when.past ? og.past : og.when} data-v4-ongoing-when={when.past ? 'past' : ''}>{when.text}</span>{' · '}</>;
}
function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={v4.root}>{children}</div>, document.body);
}
async function send(store: TuStore, op: Parameters<typeof checkCommand>[0][number], text: string, sub?: string) {
  const ops = checkCommand([op]);
  await store.commitOps(ops);
  snack({ text, sub, undo: { firstOpId: ops[0].opId } });
}

/** Toggles a subtask: 끝내기 is the one 하위 끝내기 (sub-finish finishSub, fix1 P1-6); 끝내기 취소 as an ordinary subtask. */
async function toggleSubtask(store: TuStore, sub: TuTask, today: string) {
  if (store.readOnly || checkless(sub)) return;
  const now = store.getTask(sub.id) ?? sub;
  if (now.status === 'open') { await finishSub(store, now.id, today); return; }
  if (recordTask(now)) {
    await ringTask(store, now.id);
    return;
  }
  const nextDone = now.status !== 'done';
  await store.setDone(now.id, nextDone, today);
  // 다음 묶음 C①: the same 끝내기 막대 as any task; the last one asks to end the task above.
  if (now.title.trim()) {
    snack(subDoneSnack(store, now.id, nextDone, {
      text: doneText(now.title, nextDone),
      undo: 'last',
      redoDone: nextDone ? now.id : undefined,
      ...(nextDone ? { finish: { taskId: now.id, day: today } } : {}),
    }));
  }
}

/** D1 (today2-v2.html s4a · s4sheet): square check row shared by Today's 하는 중 list and OngoingSheet. */
function OngoingSubRow({ store, sub, today, inSheet = false, onOpenDetail, onOpenMenu, onError }: {
  store: TuStore; sub: TuTask; today: string; inSheet?: boolean;
  onOpenDetail?: (id: string) => void; onOpenMenu?: (id: string) => void; onError?: (msg: string) => void;
}) {
  const title = sub.title.trim() || '제목 없음';
  const done = sub.status === 'done';
  const milestone = checkless(sub);
  // fix1 P1-4: its when reads all its slots (own day and time blocks) as a task's: today's slot first ('오늘 19:00').
  const when = subtaskWhenLabel(sub, store.getTimeBlocks?.() ?? NO_BLOCKS, today);
  // 다음 묶음 C: a % recorded on a 하위 (in the window above) shows small at the end of its line.
  const pct = done ? null : smallPercent(sub);
  const meta = (when || pct !== null) && <span className={og.subMeta} {...(when ? { 'data-v4-ongoing-sub-when': '' } : {})}>
    {when}{pct !== null && <span data-v4-ongoing-sub-pct="">{(when ? ' · ' : '') + pct + '%'}</span>}</span>;
  // 12/4 live feedback: a 하는 중 subtask drags onto the timetable like any subtask line (phone long press, PC ⋮⋮),
  // getting its own day and time (D5 commitOwnTime). Not in the sheet, not a 이정표, not a done one.
  const drag = !inSheet && !milestone && !done && !store.readOnly;
  return (
    <div
      className={og.subRow + (inSheet ? ' ' + og.sheetSubRow : '')}
      data-v4-ongoing-sub={sub.id}
      data-v4-done={done ? '' : undefined}
      data-tu-drag={drag ? sub.id : undefined}
    >
      {drag && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
      {rowMark(sub) === 'event' ? <EventMark className={og.subCheck} /> : milestone ? (
        <BaseDayMark className={og.subCheck} />
      ) : (
        <button
          type="button"
          className={og.subCheck}
          aria-pressed={done}
          aria-label={(done ? '끝내기 취소 · ' : '끝내기 · ') + title}
          disabled={store.readOnly}
          onClick={() => {
            void toggleSubtask(store, sub, today).catch(() => {
              const msg = '저장하지 못했어요. 다시 시도해 주세요.';
              if (onError) onError(msg);
              else snack({ text: msg });
            });
          }}
        >
          <span aria-hidden="true">{done ? '✓' : ''}</span>
        </button>
      )}
      {onOpenDetail ? (
        <button type="button" className={og.subMain} onClick={() => onOpenDetail(sub.id)}>
          <span className={og.subTitle + (done ? ' ' + og.subDone : '')}>{title}</span>
          {meta}
        </button>
      ) : (
        <div className={og.subMain}>
          <span className={og.subTitle + (done ? ' ' + og.subDone : '')}>{title}</span>
          {meta}
        </div>
      )}
      {onOpenMenu && !store.readOnly && (
        <button
          type="button"
          className={og.subMenu}
          aria-label={'할 일 메뉴 · ' + title}
          onClick={() => onOpenMenu(sub.id)}
        >⋯</button>
      )}
    </div>
  );
}

/** ② The list under the folded row's 하는 중 sub-head: active ones, then 잠시 멈춘 일 (kept even when every one is paused). */
export function OngoingSection({ store, tasks, folders, today, todayList = false, writable = ONGOING_WRITE, limit, moreLabel = 'delta', initialExpandedSubs, storage, folderConvert }: {
  store: TuStore; tasks: readonly TuTask[]; folders: readonly TuFolder[]; today: string;
  todayList?: boolean;
  /** ONGOING_WRITE: without it the list is read and recorded on, but no state change is offered. */
  writable?: boolean;
  /** today v5 (묶음 4): the open section under today shows this many active rows, then '하는 중 N개 더 ›' (접기 after). */
  limit?: number;
  /** 'delta' (phone default): '하는 중 M개 더 ›'; 'all' (PC top bar): '하는 중 N개 모두 보기 ›'. */
  moreLabel?: 'delta' | 'all';
  /** Tests: the task whose 하위 start open (one at a time: the first). */
  initialExpandedSubs?: readonly string[];
  /** Tests: where '이대로 두기' is kept (default localStorage). */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Tests: the nudge's 폴더로 옮기기 (default the task actions' 폴더로 만들기 ask). */
  folderConvert?: (id: string) => void;
}) {
  // Tasks (subtasks), notes, day records and time blocks may change independently of the parent list prop.
  useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  useSyncExternalStore(store.subscribe, store.getRecordNotes, store.getRecordNotes);
  const timeBlocks = store.getTimeBlocks?.() ?? [];
  const [nowMin, setNowMin] = useState(() => localDayMinutes(Date.now()).min);
  useEffect(() => {
    if (!todayList) return;
    const refresh = () => setNowMin(localDayMinutes(Date.now()).min);
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => clearInterval(timer);
  }, [todayList, today]);
  const [record, setRecord] = useState<string | null>(null), [sheet, setSheet] = useState<string | null>(null);
  const [showPaused, setShowPaused] = useState(false), [all, setAll] = useState(false);
  // 다음 묶음 E②: one task's 하위 open at a time (this visit only: a new visit starts folded), five then '하위 N개 더'.
  const [openSubs, setOpenSubs] = useState<string | null>(() => initialExpandedSubs?.[0] ?? null);
  const [allSubs, setAllSubs] = useState(false);
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const toggleSubs = (id: string) => { setAllSubs(false); setOpenSubs(cur => cur === id ? null : id); };
  // Opening scrolls the list so its last 하위 clears the + button (the list's scroll-margin keeps the room).
  useEffect(() => {
    if (!openSubs) return;
    const list = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-v4-ongoing-subs]') ?? [])].find(el => el.dataset.v4OngoingSubs === openSubs);
    list?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [openSubs]);
  const actions = useOptionalTaskActions();
  const toFolder = folderConvert ?? actions?.folderConvert;
  const prefs = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const rows = rowsOf(store, tasks, folders, today);
  const active = rows.filter(r => r.state.mode === 'active'), paused = rows.filter(r => r.state.mode === 'paused');
  // 옮기기 v2: a 하는 중 row drags like a line (phone long press, PC ⋮⋮ grip); on a day it gets that date and stays 하는 중
  // (모델 v2, task.move keeps the marker).
  const item = (r: Row) => {
    const id = r.task.id, expanded = openSubs === id && r.subtasks.length > 0;
    // 오늘 화면 정리 3 (12/5): a subtask with its own later day is on that day's list; here one line sums them up.
    const { here, later } = splitOngoingSubtasks(r.subtasks, today, timeBlocks);
    const { shown, more, canFold } = shownSubs(here, allSubs);
    const laterSub = todayList && later.length ? nextLaterSubtask(later, timeBlocks) : null;
    const laterText = laterSub
      ? <>{slashDay(laterSub.s.day)} {laterSub.t.title.trim() || '제목 없음'}
          {laterSub.s.start !== null && <span className={v4.clock}>{minutesClock(laterSub.s.start)}</span>}</>
      : later.length ? ongoingLaterSummary(r.subtasks, later, timeBlocks) : null;
    // E③: once, quietly, in the open list only; '폴더로 옮기기' asks as the menu's 폴더로 만들기 does.
    const big = expanded && !!toFolder && !store.readOnly && !r.task.origin && isBigOngoing(r.subtasks.length, r.state.started_on, today)
      && !kept.has(id) && !bigKept(prefs, id);
    const when = todayList ? ongoingListWhen(r.task, timeBlocks, today, nowMin) : null;
    const next = !expanded && r.subtasks.find(s => s.status === 'open');
    const plan = when?.time && r.task.do_unit === 'day' ? null : ongoingWhenLabel(r.task, today);
    const lower = when ? [
      next ? '다음은 ' + (next.title.trim() || '제목 없음') : plan?.text,
      expanded && r.sub,
      when.due && r.task.due_date !== today && when.due,
    ].filter(Boolean).join(' · ') : ongoingLowerLine({ subs: r.subtasks, expanded, recordedToday: r.today, progress: r.progress, due: r.task.due_date, startedOn: r.state.started_on, today });
    return <Fragment key={id}>
      <div className={og.row} data-v4-ongoing={id} data-v4-ongoing-mode={r.state.mode} data-tu-drag={store.readOnly ? undefined : r.task.id}>
        {!store.readOnly && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
        {/* 다음 묶음 D①: the circle, the title and the lower line open the record window; ⌄ and ⋯ sit apart on the right. */}
        <button type="button" className={og.ring} aria-label={'기록 남기기 · ' + r.task.title} disabled={store.readOnly}
          onClick={() => setRecord(id)}>{ring}<span className={og.recordLabel} aria-hidden="true">기록</span></button>
        <button type="button" className={og.main} data-v4-ongoing-open="" onClick={() => setRecord(id)}>
          <span className={og.title}>{r.task.title}{r.folder && <span className={og.folder}>{r.folder}</span>}</span>
          {(!when || lower) && <span className={og.meta} data-v4-ongoing-meta="">
            {!when && <WhenPart task={r.task} today={today} timeBlocks={timeBlocks} />}{lower}</span>}
        </button>
        <span className={og.tail}>
          {when && (when.time || r.task.due_date === today) && <span className={og.clocks} data-soon={when.soon || r.task.due_date === today || undefined}>
            {r.task.due_date === today && <span className={v4.clock} data-tone="due">{when.due}</span>}
            {when.time && <span className={v4.clock} data-v4-ongoing-time="">{when.time}</span>}
          </span>}
          {r.state.mode === 'paused' && writable && !store.readOnly && <button type="button" className={og.act} onClick={() => void send(store, pauseOngoingOp(r.task, { opId: newOpId(), at: Date.now(), today }, true),
            '다시 하는 중으로 열었어요', '“' + r.task.title + '”').catch(() => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }))}>다시 시작</button>}
          {r.subtasks.length > 0
            ? <button type="button" className={og.fold} aria-expanded={expanded} data-v4-ongoing-fold={id}
              aria-label={(expanded ? '하위 접기 · ' : '하위 펼치기 · ') + r.task.title} onClick={() => toggleSubs(id)}><span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span></button>
            : !todayList && <span className={og.foldGap} aria-hidden="true" />}
          <button type="button" className={og.dots} data-v4-ongoing-menu={id} aria-label={'하는 중 메뉴 · ' + r.task.title}
            onClick={() => setSheet(id)}><span aria-hidden="true">⋯</span></button>
        </span>
      </div>
      {expanded && (
        <div className={og.subList} data-v4-ongoing-subs={id}>
          {shown.map(sub => (
            <OngoingSubRow
              key={sub.id}
              store={store}
              sub={sub}
              today={today}
              onOpenDetail={actions?.openDetail}
              onOpenMenu={actions?.openMenu}
            />
          ))}
          {more && <button type="button" className={og.subMore} data-v4-ongoing-sub-more={id} aria-expanded="false" onClick={() => setAllSubs(true)}>{more}</button>}
          {canFold && <button type="button" className={og.subMore} data-v4-ongoing-sub-more={id} aria-expanded="true" onClick={() => setAllSubs(false)}>접기 ▴</button>}
          {laterText && (actions
            ? <button type="button" className={og.subMore} data-v4-ongoing-sub-later={id} onClick={() => actions.openDetail(laterSub?.t.id ?? id)}>{laterText}</button>
            : <span className={og.subMore} data-v4-ongoing-sub-later={id}>{laterText}</span>)}
          {big && <p className={og.big} data-v4-ongoing-big={id}>
            {'일이 커졌어요 · '}<button type="button" data-v4-ongoing-big-folder="" onClick={() => toFolder?.(id)}>폴더로 옮기기</button>
            {' · '}<button type="button" data-v4-ongoing-big-keep="" onClick={() => { keepBig(prefs, id); setKept(k => new Set([...k, id])); }}>이대로 두기</button></p>}
        </div>
      )}
    </Fragment>;
  };
  const open = sheet ? rows.find(r => r.task.id === sheet) : undefined;
  const cut = limit && !all && active.length > limit ? limit : active.length;
  // E①: '1개 더 · 주간 회고' (the PC top bar keeps '하는 중 N개 모두 보기 ›').
  const moreText = moreLabel === 'all'
    ? (pcOngoingMoreLabel(active.length, limit) ?? ('하는 중 ' + active.length + '개 모두 보기 ›'))
    : ongoingMoreText(active.slice(cut).map(r => r.task));
  return <div className={og.list} data-today-list={todayList || undefined} ref={listRef} data-v4-ongoing-list="">
    {active.slice(0, cut).map(item)}
    {cut < active.length && <button type="button" className={og.more} data-v4-ongoing-more="" aria-expanded="false" onClick={() => setAll(true)}>{moreText}</button>}
    {limit && all && active.length > limit && <button type="button" className={og.more} data-v4-ongoing-more="" aria-expanded="true" onClick={() => setAll(false)}>접기 ▴</button>}
    {!active.length && <p className={og.empty}>지금 이어 가는 일이 없어요.</p>}
    {paused.length > 0 && <>
      <button type="button" className={og.pausedHead} aria-expanded={showPaused} data-v4-ongoing-paused=""
        onClick={() => setShowPaused(v => !v)}>잠시 멈춘 일 {paused.length} {showPaused ? '▴' : '▾'}</button>
      {showPaused && paused.map(item)}</>}
    {record && <RecordSheetFor store={store} id={record} close={() => setRecord(null)} />}
    {open && <Portal><OngoingSheet store={store} row={open} today={today} writable={writable} close={() => setSheet(null)} record={() => { setSheet(null); setRecord(open.task.id); }}
      detail={actions ? () => { setSheet(null); actions.openDetail(open.task.id); } : undefined} actions={actions} /></Portal>}
  </div>;
}

/**
 * ⑤ The 하는 중 menu (D1, mockup today2-v2.html s4sheet): head (하는 중 · 잠시 멈춤 badge, no small 자세히 ›) →
 * subtasks list (direct check) + '+ 하위 할 일' write line → 4 tiles → full-width 52px '자세히 보기' row →
 * 옮기기 (the marker stays) → 폴더 바꾸기 · 일반 할 일로 바꾸기 → 지우기.
 */
export type OngoingMenuActions = {
  moveWhen: (id: string, quick: QuickWhen) => void;
  pickFolder: (id: string) => void;
  remove: (id: string) => void;
  openMenu?: (id: string) => void;
  openDetail?: (id: string) => void;
};
export function OngoingSheet({ store, row, today, writable, close, record, detail, actions }: {
  store: TuStore; row: Row; today: string; writable: boolean; close: () => void; record: () => void; detail?: () => void;
  actions?: OngoingMenuActions | null;
}) {
  const allTasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const [pick, setPick] = useState(false), [day, setDay] = useState(addDays(today, 1)), [error, setError] = useState('');
  const [subDraft, setSubDraft] = useState(''), [subBusy, setSubBusy] = useState(false);
  const subComposing = useRef(false);
  const subInput = useRef<HTMLInputElement>(null);
  const t = row.task, h = () => ({ opId: newOpId(), at: Date.now(), today });
  const run = (work: () => Promise<void>) => { setError(''); work().then(close, e => setError(e instanceof RangeError ? e.message : '저장하지 못했어요. 다시 시도해 주세요.')); };
  const finish = () => run(async () => {
    if (recordTask(t)) await ringTask(store, t.id); else await store.setDone(t.id, true, today);
    snack({ text: '끝냈어요', sub: '“' + t.title + '”', undo: 'last', finish: { taskId: t.id, day: today } });
  });
  const back = () => run(async () => {
    const move = transferTasks(store, [t.id], { when: { do_unit: 'day', do_date: day } }, 'move', today).find(op => op.kind === 'task.move' && op.id === t.id);
    if (!move || move.kind !== 'task.move') throw new RangeError('옮길 자리를 찾지 못했어요.');
    await send(store, returnOngoingOp(t, move.to, move.sort_key, h()), slashDay(day) + ' 할 일로 옮겼어요', '“' + t.title + '”');
  });
  // 모델 v2: a dated 하는 중 keeps its date, time and order; the current place goes as to (the server drops only the marker).
  const dated = t.do_unit !== 'none' && !!t.do_date;
  const keep = () => run(() => send(store, returnOngoingOp(t, { do_unit: t.do_unit, do_date: t.do_date, do_time: t.do_time }, t.sort_key, h()),
    '일반 할 일로 바꿨어요', '“' + t.title + '” · 날짜는 그대로예요'));
  const paused = row.state.mode === 'paused', ro = store.readOnly;
  const pause = () => run(() => paused ? send(store, pauseOngoingOp(t, h(), true), '다시 하는 중으로 열었어요', '“' + t.title + '”')
    : send(store, pauseOngoingOp(t, h()), '잠시 멈췄어요', '“' + t.title + '” · 기록은 그대로 있어요'));
  const choices = [today, addDays(today, 1), addDays(today, 7)];
  const startDay = row.state.started_on > today ? today : row.state.started_on;
  const subtasks = ongoingSubtasks(allTasks, t.id);
  const subProgress = ongoingSubtaskProgress(subtasks);
  const submitSubtask = async () => {
    if (ro || subBusy) return;
    const plan = buildOngoingSubtaskCreateOps(store, t.id, subDraft);
    if (!plan) return;
    setSubBusy(true);
    setError('');
    try {
      await store.commitOps(plan.ops);
      setSubDraft('');
      subInput.current?.focus({ preventScroll: true });
    } catch (e) {
      setError(e instanceof RangeError ? e.message : '저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSubBusy(false);
    }
  };
  const subTop = (subtasks.length > 0 || !ro) ? (
    <div className={og.sheetSubs} data-v4-ongoing-sheet-subs="">
      <div className={og.sheetSubHead} data-v4-ongoing-sheet-subhead="">
        <span>하위 할 일</span>
        {subProgress.label && <span className={og.sheetSubCount} data-v4-ongoing-sub-count="">{subProgress.label}</span>}
      </div>
      {subtasks.map(sub => (
        <OngoingSubRow
          key={sub.id}
          store={store}
          sub={sub}
          today={today}
          inSheet
          onOpenDetail={actions?.openDetail ? id => { close(); actions.openDetail!(id); } : undefined}
          onOpenMenu={actions?.openMenu ? id => { close(); actions.openMenu!(id); } : undefined}
          onError={setError}
        />
      ))}
      {!ro && (
        <div className={og.subWriteRow} data-v4-ongoing-sub-write="">
          <input
            ref={subInput}
            type="text"
            className={og.subInput}
            value={subDraft}
            placeholder="+ 하위 할 일"
            aria-label="하위 할 일 추가"
            autoComplete="off"
            enterKeyHint="done"
            disabled={subBusy}
            onChange={e => {
              const raw = e.currentTarget.value;
              const inComp = subComposing.current || Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing);
              setSubDraft(inComp ? raw : cleanSubtaskDraft(raw));
            }}
            onCompositionStart={() => { subComposing.current = true; }}
            onCompositionEnd={e => {
              subComposing.current = false;
              setSubDraft(cleanSubtaskDraft(e.currentTarget.value));
            }}
            onKeyDown={e => {
              if (isImeComposing(e, subComposing.current)) {
                if (e.key === 'Escape') e.stopPropagation();
                return;
              }
              if (shouldSubmitSubtaskKey(e, subComposing.current)) {
                e.preventDefault();
                void submitSubtask();
              }
            }}
          />
          {subDraft.trim() && (
            <button
              type="button"
              className={og.subAddBtn}
              disabled={subBusy}
              onMouseDown={e => e.preventDefault()}
              onClick={() => void submitSubtask()}
            >추가</button>
          )}
        </div>
      )}
    </div>
  ) : undefined;
  const tiles: MenuTileSpec[] = [
    { key: 'done', label: '끝내기', glyph: menuIcons.done, disabled: ro, onClick: finish },
    { key: 'progress', label: '기록하기', glyph: menuIcons.progress, disabled: ro, onClick: record },
    { key: 'pause', label: paused ? '다시 시작' : '잠시 멈추기', glyph: paused ? menuIcons.play : menuIcons.pause, disabled: ro || !writable, onClick: pause },
    // 메모 lives in 자세히 (a 하는 중 is not a line on the list).
    { key: 'memo', label: '메모', glyph: menuIcons.memo, disabled: !detail, onClick: () => detail?.() },
  ];
  const later = (q: QuickWhen) => { if (!actions) return; close(); actions.moveWhen(t.id, q); };
  const tomorrow = addDays(today, 1);
  const rows = menuList<MenuRowSpec>([
    actions && { key: 'folder-pick', label: '폴더 바꾸기', em: row.folder ?? '폴더 없음', glyph: menuIcons.move, disabled: ro,
      onClick: () => { close(); actions.pickFolder(t.id); } },
    writable && dated && { key: 'return', label: '일반 할 일로 바꾸기', sub: '하는 중 표시만 빼요. 날짜는 그대로예요', glyph: menuIcons.cal, disabled: ro,
      attrs: { 'data-v4-ongoing-return': 'keep' }, onClick: keep },
    writable && !dated && { key: 'return', label: '일반 할 일로 바꾸기', sub: '날짜를 골라 그날 할 일로 옮겨요', glyph: menuIcons.cal, disabled: ro, expanded: pick,
      attrs: { 'data-v4-ongoing-return': '' }, onClick: () => setPick(v => !v) },
  ]);
  return <TaskMenuSheet kind="ongoing" label={'하는 중 · ' + t.title} title={t.title} close={close} escape
    badge={<span className={og.badge}>{paused ? '잠시 멈춤' : '하는 중'}</span>}
    meta={<><WhenPart task={t} today={today} timeBlocks={store.getTimeBlocks?.()} />{[row.folder, '시작 ' + slashDay(startDay)].filter(Boolean).join(' · ')}</>}
    detail={detail} detailSub={ONGOING_DETAIL_SUB} top={subTop} tiles={tiles}
    date={actions ? { label: '옮기기', note: '옮겨도 하는 중 표시는 남아요', chips: quickChips({
      today: t.do_unit === 'day' && t.do_date === today, tomorrow: t.do_unit === 'day' && t.do_date === tomorrow }, later,
      ro ? { today: true, tomorrow: true, 'next-week': true, pick: true } : {}) } : null}
    rows={rows}
    after={writable && !dated && pick && <div className={og.pick} role="group" aria-label="어느 날짜의 일반 할 일로 옮길까요?">
      <p>어느 날짜의 일반 할 일로 옮길까요?</p>
      <div className={og.chips}>{choices.map((d, i) => <button type="button" key={d} aria-pressed={day === d} onClick={() => setDay(d)}>
        {(i === 0 ? '오늘 ' : i === 1 ? '내일 ' : '') + '(' + dayChip(d) + ')'}</button>)}
        <label className={og.dateField}>직접 고르기<input type="date" value={day} min={today} onChange={e => { if (e.target.value) setDay(e.target.value); }} /></label></div>
      <button type="button" className={og.confirm} disabled={ro || day < today} onClick={back}>{slashDay(day)} 일반 할 일로 되돌리기</button>
    </div>}
    danger={actions ? [{ key: 'delete', label: '지우기', glyph: menuIcons.trash, disabled: ro, onClick: () => {
      const liveTasks = store.getTasks();
      if (followersOf(liveTasks, t.id).length > 0 && !window.confirm(deleteTaskConfirmText(liveTasks, t.id))) return;
      close(); actions.remove(t.id);
    } }] : []}
    error={error && <p role="alert" className={og.error}>{error}</p>} />;
}

/** ③ One line per 하는 중 task recorded today, on today's list (the trace). Tapping opens the same record sheet. */
export function OngoingTrace({ store, tasks, folders, today }: { store: TuStore; tasks: readonly TuTask[]; folders: readonly TuFolder[]; today: string }) {
  useSyncExternalStore(store.subscribe, store.getRecordNotes, store.getRecordNotes);
  const [record, setRecord] = useState<string | null>(null);
  const rows = rowsOf(store, tasks, folders, today).filter(r => r.today);
  if (!rows.length) return null;
  return <div className={og.trace} data-v4-ongoing-trace="">{rows.map(r =>
    <button type="button" key={r.task.id} className={og.traceRow} data-v4-ongoing-trace-row={r.task.id} onClick={() => setRecord(r.task.id)}>
      <span className={og.traceRing}>{ring}</span>
      <span className={og.traceT}>{r.folder ? r.folder + ' · ' : ''}{r.task.title}</span>
      <span className={og.traceP}>{['오늘 기록', r.progress, r.note].filter(Boolean).join(' · ')}</span></button>)}
    {record && <RecordSheetFor store={store} id={record} close={() => setRecord(null)} />}</div>;
}

const pcRing = <svg viewBox="0 0 24 24" className={og.pcIcon} aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path className={v4.half} d="M12 3.5a8.5 8.5 0 0 1 0 17z" /></svg>;

/** PC(넓은 화면) 날짜 머리 아래 '하는 중' 접힘/펼침 칸: 기본은 한 줄 요약, 누르면 최대 3줄 + 모두 보기. */
export function PcOngoingSection({
  store, tasks, folders, today, writable = ONGOING_WRITE, initialOpen, storage, initialWidth,
}: {
  store: TuStore; tasks: readonly TuTask[]; folders: readonly TuFolder[]; today: string;
  writable?: boolean;
  /** 테스트용 초기 펼침 상태(미지정 시 localStorage 기기별 기억, 없으면 접힘). */
  initialOpen?: boolean;
  /** 테스트용 storage 주입(미지정 시 localStorage). */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** 테스트용 폭 주입(px); 미지정 시 ResizeObserver로 왼쪽 열 폭을 측정한다. */
  initialWidth?: number | null;
}) {
  const prefStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const [open, setOpen] = useState<boolean>(() => initialOpen !== undefined ? initialOpen : readPcOngoingOpen(prefStorage));
  const [widthPx, setWidthPx] = useState<number | null>(initialWidth ?? null);
  const boxRef = useRef<HTMLElement>(null);
  const panelId = useId();
  const rows = rowsOf(store, tasks, folders, today);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (initialWidth !== undefined) { setWidthPx(initialWidth); return; }
    const el = boxRef.current;
    if (!hasRows || !el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidthPx(prev => (prev === Math.round(w) ? prev : Math.round(w)));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [initialWidth, hasRows]);
  if (!hasRows) return null;
  const active = rows.filter(r => r.state.mode === 'active');
  const paused = rows.filter(r => r.state.mode === 'paused');
  const orderedTitles = [...active, ...paused].map(r => r.task.title);
  const narrow = isPcOngoingNarrow(widthPx);
  const summary = formatPcOngoingSummary(orderedTitles, { totalCount: rows.length, narrow });
  if (!summary) return null;
  const toggle = () => {
    setOpen(prev => {
      const next = !prev;
      writePcOngoingOpen(prefStorage, next);
      return next;
    });
  };
  return (
    <section
      ref={boxRef}
      className={og.pcBox}
      data-v4-ongoing-group=""
      data-v4-pc-ongoing={open ? 'open' : 'closed'}
      data-v4-pc-ongoing-narrow={narrow ? 'true' : undefined}
      aria-label="하는 중"
    >
      <button
        type="button"
        className={og.pcBar + (open ? ' ' + og.pcBarOpen : '')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-v4-pc-ongoing-toggle=""
        onClick={toggle}
      >
        {pcRing}
        <span className={og.pcLabel}>하는 중 <b>{summary.count}</b></span>
        {!open && summary.preview && <>
          <span className={og.pcDot} aria-hidden="true">·</span>
          <span className={og.pcPreview} data-v4-pc-ongoing-preview="">{summary.preview}</span>
          {summary.extra && <span className={og.pcExtra} data-v4-pc-ongoing-extra="">{summary.extra}</span>}
        </>}
        <span className={og.pcCaret} aria-hidden="true">{open ? '접기 ▴' : '›'}</span>
      </button>
      {open && (
        <div id={panelId} className={og.pcPanel} data-v4-pc-ongoing-panel="">
          <OngoingSection
            store={store}
            tasks={tasks}
            folders={folders}
            today={today}
            writable={writable}
            limit={PC_ONGOING_EXPANDED_LIMIT}
            moreLabel="all"
          />
        </div>
      )}
    </section>
  );
}
