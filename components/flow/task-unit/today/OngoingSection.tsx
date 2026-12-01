'use client';
// '하는 중' 1단계 (style-mockup/ongoing-tasks-v2.html ②③⑤, reduced scope of 11/27): the list inside the folded row, the
// one-line trace on today for a day with a record, and the sheet with 잠시 멈춤 · 다시 시작 · 끝내기 · 일반 할 일로.
// The half-filled circle opens the record sheet; it never ends the task. No nudges in step 1.
// 모델 v2 (12/1): a 하는 중 may carry a date and time; its row says when (오늘 20:00), a past one in grey (지난 계획 12/1).
// 12/1 밤: the sheet opens 자세히 (title · date · memo · 하위 할 일 · extras · 지우기), and a row with subtasks says 하위 2/3
// (its subtasks are not on today's list: the parent lives here, not on a day).
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { addDays, daysBetween, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { amountText } from '../../../../lib/flow/task-unit/compute/record-kind';
import { checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import {
  lastRecordDay, ONGOING_WRITE, ongoingOf, ongoingWhenLabel, pauseOngoingOp, recordDays, returnOngoingOp, type TuOngoing,
} from '../../../../lib/flow/task-unit/model/ongoing';
import { noteAt, readRecordNoteFromExt } from '../../../../lib/flow/task-unit/model/record-extra';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { recordTask } from '../line/TuLine';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { snack } from './preview-context';
import { RecordSheetFor, ringTask } from './record/RecordSlots';
import { taskView } from './record/record-model';
import { SheetHead, useSheetClose } from './SheetShell';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
import og from './Ongoing.module.css';

const WEEKDAY = '월화수목금토일';
const ring = <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path className={v4.half} d="M12 3a9 9 0 0 1 0 18z" /></svg>;
/** "오늘", "어제", "3일 전"; null when nothing was recorded. */
export function lastRecordText(day: string | null, today: string): string {
  if (!day) return '기록 없음';
  const n = Math.round(daysBetween(day, today));
  return n <= 0 ? '오늘' : n === 1 ? '어제' : n + '일 전';
}
const dayChip = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8)) + ' ' + WEEKDAY[weekday(day) - 1];

type Row = { task: TuTask; state: TuOngoing; folder: string | null; last: string | null; today: boolean; progress: string; note: string | null; sub: string };
/** '하위 2/3' (done/all, live subtasks); '' without any. */
export function subtaskText(all: readonly TuTask[], parentId: string): string {
  const kids = all.filter(t => t.parent_id === parentId && !t.deleted_at);
  return kids.length ? '하위 ' + kids.filter(t => t.status === 'done').length + '/' + kids.length : '';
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
    out.push({ task, state, folder: folders.find(f => f.id === task.folder_id && !f.deleted_at)?.title ?? null,
      last: lastRecordDay(task.id, records, notes), today: days.includes(today), progress: view.mode === 'check' ? '' : amountText(view), note,
      sub: subtaskText(all, task.id) });
  }
  return out;
}
function metaText(r: Row, today: string): string {
  // A row written before the start was clamped (11/30) reads today, never a future start.
  return ['시작 ' + slashDay(r.state.started_on > today ? today : r.state.started_on), r.last ? '마지막 기록 ' + lastRecordText(r.last, today) : '기록 없음', r.progress, r.sub,
    r.task.due_date ? '마감 ' + slashDay(r.task.due_date) : ''].filter(Boolean).join(' · ');
}
/** 모델 v2: the row's date first (오늘 20:00 · 이번 주 안에), a past one grey (지난 계획 12/1); nothing without a date. */
function WhenPart({ task, today }: { task: TuTask; today: string }) {
  const when = ongoingWhenLabel(task, today);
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

/** ② The list under the folded row's 하는 중 sub-head: active ones, then 잠시 멈춘 일 (kept even when every one is paused). */
export function OngoingSection({ store, tasks, folders, today, writable = ONGOING_WRITE, limit }: {
  store: TuStore; tasks: readonly TuTask[]; folders: readonly TuFolder[]; today: string;
  /** ONGOING_WRITE: without it the list is read and recorded on, but no state change is offered. */
  writable?: boolean;
  /** today v5 (묶음 4): the open section under today shows this many active rows, then '하는 중 N개 더 ›' (접기 after). */
  limit?: number;
}) {
  // Notes and day records change without a task row changing.
  useSyncExternalStore(store.subscribe, store.getRecordNotes, store.getRecordNotes);
  const [record, setRecord] = useState<string | null>(null), [sheet, setSheet] = useState<string | null>(null);
  const [showPaused, setShowPaused] = useState(false), [all, setAll] = useState(false);
  const actions = useOptionalTaskActions();
  const rows = rowsOf(store, tasks, folders, today);
  const active = rows.filter(r => r.state.mode === 'active'), paused = rows.filter(r => r.state.mode === 'paused');
  // 옮기기 v2: a 하는 중 row drags like a line (phone long press, PC ⋮⋮ grip); on a day it gets that date and stays 하는 중
  // (모델 v2, task.move keeps the marker).
  const item = (r: Row) => <div key={r.task.id} className={og.row} data-v4-ongoing={r.task.id} data-v4-ongoing-mode={r.state.mode} data-tu-drag={store.readOnly ? undefined : r.task.id}>
    {!store.readOnly && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
    <button type="button" className={og.ring} aria-label={'기록 남기기 · ' + r.task.title} disabled={store.readOnly}
      onClick={() => setRecord(r.task.id)}>{ring}</button>
    <button type="button" className={og.main} onClick={() => setSheet(r.task.id)}>
      <span className={og.title}>{r.task.title}{r.folder && <span className={og.folder}>{r.folder}</span>}</span>
      <span className={og.meta} data-v4-ongoing-meta=""><WhenPart task={r.task} today={today} />{metaText(r, today)}</span></button>
    {r.state.mode === 'paused'
      ? (writable && !store.readOnly ? <button type="button" className={og.act} onClick={() => void send(store, pauseOngoingOp(r.task, { opId: newOpId(), at: Date.now(), today }, true),
        '다시 하는 중으로 열었어요', '“' + r.task.title + '”').catch(() => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }))}>다시 시작</button> : null)
      : r.today ? <span className={og.logged} data-v4-ongoing-logged="">오늘 기록함</span>
        : <button type="button" className={og.act} disabled={store.readOnly} onClick={() => setRecord(r.task.id)}>{limit ? '+ 기록' : '오늘 기록'}</button>}
  </div>;
  const open = sheet ? rows.find(r => r.task.id === sheet) : undefined;
  const cut = limit && !all && active.length > limit ? limit : active.length;
  return <div className={og.list} data-v4-ongoing-list="">
    {active.slice(0, cut).map(item)}
    {cut < active.length && <button type="button" className={og.more} data-v4-ongoing-more="" aria-expanded="false" onClick={() => setAll(true)}>하는 중 {active.length - cut}개 더 ›</button>}
    {limit && all && active.length > limit && <button type="button" className={og.more} data-v4-ongoing-more="" aria-expanded="true" onClick={() => setAll(false)}>접기 ▴</button>}
    {!active.length && <p className={og.empty}>지금 이어 가는 일이 없어요.</p>}
    {paused.length > 0 && <>
      <button type="button" className={og.pausedHead} aria-expanded={showPaused} data-v4-ongoing-paused=""
        onClick={() => setShowPaused(v => !v)}>잠시 멈춘 일 {paused.length} {showPaused ? '▴' : '▾'}</button>
      {showPaused && paused.map(item)}</>}
    {record && <RecordSheetFor store={store} id={record} close={() => setRecord(null)} />}
    {open && <Portal><OngoingSheet store={store} row={open} today={today} writable={writable} close={() => setSheet(null)} record={() => { setSheet(null); setRecord(open.task.id); }}
      detail={actions ? () => { setSheet(null); actions.openDetail(open.task.id); } : undefined} /></Portal>}
  </div>;
}

/**
 * ⑤ 자세히 · 기록하기 · 잠시 멈춤 · 다시 시작 · 끝내기 · 일반 할 일로 (v2: with a date, only the marker goes; without one, a date
 * is picked). detail opens the same 자세히 as an ordinary task (absent outside TaskActionsProvider). The caller wraps it in Portal.
 */
export function OngoingSheet({ store, row, today, writable, close, record, detail }: {
  store: TuStore; row: Row; today: string; writable: boolean; close: () => void; record: () => void; detail?: () => void;
}) {
  const [pick, setPick] = useState(false), [day, setDay] = useState(addDays(today, 1)), [error, setError] = useState('');
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box);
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
  const choices = [today, addDays(today, 1), addDays(today, 7)];
  return <div className={styles.overlay} data-v4-scrim="" onClick={close}><section ref={box} className={styles.sheet + ' ' + og.sheet} role="dialog" aria-modal="true"
    aria-label={'하는 중 · ' + t.title} data-v4-sheet="box" onClick={e => e.stopPropagation()}>
    <SheetHead title={t.title} close={close}><span className={og.badge}>{row.state.mode === 'paused' ? '잠시 멈춤' : '하는 중'}</span>
      {detail && <button type="button" className={og.detailLink} data-v4-ongoing-detail="head" onClick={detail}>자세히 ›</button>}</SheetHead>
    <p className={og.meta}><WhenPart task={t} today={today} />{(row.folder ? '폴더: ' + row.folder + ' · ' : '') + metaText(row, today)}</p>
    {detail && <button type="button" className={og.opt} data-v4-ongoing-detail="" onClick={detail}>
      <b>자세히</b><span>제목·날짜·메모·하위 할 일을 고치거나 지워요</span></button>}
    <button type="button" className={og.opt} disabled={store.readOnly} onClick={record}><b>기록하기</b><span>오늘 한 만큼과 한 줄을 남겨요</span></button>
    {writable && (row.state.mode === 'paused'
      ? <button type="button" className={og.opt} disabled={store.readOnly} data-v4-ongoing-resume=""
          onClick={() => run(() => send(store, pauseOngoingOp(t, h(), true), '다시 하는 중으로 열었어요', '“' + t.title + '”'))}>
          <b>다시 시작</b><span>하는 중으로 다시 열어요</span></button>
      : <button type="button" className={og.opt} disabled={store.readOnly} data-v4-ongoing-pause=""
          onClick={() => run(() => send(store, pauseOngoingOp(t, h()), '잠시 멈췄어요', '“' + t.title + '” · 기록은 그대로 있어요'))}>
          <b>잠시 멈춤</b><span>오늘 화면에서 빼 두고, 지금까지 기록은 그대로 보관해요</span></button>)}
    <button type="button" className={og.opt} disabled={store.readOnly} data-v4-ongoing-finish="" onClick={finish}>
      <b>끝내기</b><span>{row.folder ? row.folder + ' 폴더 ‘지금까지 한 것’에 날짜별 기록과 함께 쌓여요' : '날짜별 기록과 함께 끝낸 일로 남아요'}</span></button>
    {writable && dated && <button type="button" className={og.opt} disabled={store.readOnly} data-v4-ongoing-return="keep"
      onClick={keep}><b>일반 할 일로</b><span>날짜·시각은 그대로 두고 하는 중 표시만 빼요</span></button>}
    {writable && !dated && <button type="button" className={og.opt} disabled={store.readOnly} aria-expanded={pick} data-v4-ongoing-return=""
      onClick={() => setPick(v => !v)}><b>일반 할 일로 되돌리기</b><span>정해진 날짜에 끝낼 일이라면 날짜를 다시 골라 옮겨요</span></button>}
    {writable && !dated && pick && <div className={og.pick} role="group" aria-label="어느 날짜의 일반 할 일로 옮길까요?">
      <p>어느 날짜의 일반 할 일로 옮길까요?</p>
      <div className={og.chips}>{choices.map((d, i) => <button type="button" key={d} aria-pressed={day === d} onClick={() => setDay(d)}>
        {(i === 0 ? '오늘 ' : i === 1 ? '내일 ' : '') + '(' + dayChip(d) + ')'}</button>)}
        <label className={og.dateField}>직접 고르기<input type="date" value={day} min={today} onChange={e => { if (e.target.value) setDay(e.target.value); }} /></label></div>
      <button type="button" className={og.confirm} disabled={store.readOnly || day < today} onClick={back}>{slashDay(day)} 일반 할 일로 되돌리기</button>
    </div>}
    {error && <p role="alert" className={og.error}>{error}</p>}
  </section></div>;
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
