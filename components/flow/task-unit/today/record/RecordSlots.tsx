'use client';
// 기록 종류 v3 on the today screen (preview accounts, loaded lazily): the ring and chip on a line, the record sheet,
// the goal suggestion under a line just written, the ⋯ menu's 여기까지 row, the goal editor in 자세히 and a repeat
// occurrence's number. They read the store and write through 개발-A's commands (record.put amount · add · started · end,
// occ.put, task.set extra); 진행률 keeps its percent and done commands (V11-1).
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isOpenOngoing } from '../../../../../lib/flow/task-unit/model/ongoing-read';
import { amountText, canEndHere, endedPart, ringResult, setAmount, type Goal, type RecordMode, type RecordResult, type RecordView } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { localToday } from '../../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import { suggestGoal } from '../../../../../lib/flow/task-unit/authoring/goal-suggest';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import {
  nextRecordValues, PROGRESS_NOTES_WRITE, noteAt, noteFields, sameRecordValues,
  type TuRecordValues,
} from '../../../../../lib/flow/task-unit/model/record-extra';
import type { TuOccurrence, TuRepeat } from '../../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { resolveRepeatOccurrence } from '../../../../../lib/flow/task-unit/repeat/projection';
import { clearStagedDetailOp, releaseInFlightDetailOp, stageDetailOp } from '../detail-autosave';
import { takePress } from './press-wait';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { snack } from '../preview-context';
import { useSheetClose } from '../SheetShell';
import { focusOnOpen, useKeyboardLift } from '../sheet-focus';
import { GoalEditor, RecordChip, RecordRing, RecordSheet, SuggestChip, type RecordSheetSaveMeta } from './RecordParts';
import {
  checkOps, recordNoteOp, occurrenceRecordOp, occurrenceView, planOccurrenceRecordSheetCommands,
  planTaskRecordSheetCommands, projected, recordHistory, runningTimer, taskGoalOp,
  taskPercentOps, taskRecordOp, taskView, sheetTaskView, type RecordChange,
} from './record-model';
import s from './record.module.css';
import v4 from '../TuTodayV4.module.css';

/** Re-reads on any store change (a day record can change without the task row changing). */
function useStoreTick(store: TuStore) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe(tick), [store]);
}
const viewOf = (store: TuStore, task: TuTask) => sheetTaskView(task, store.getDayRecords(task.id), localToday());


function flushStoreNow(store: TuStore) {
  const active = store as TuStore & { flush?: () => Promise<void> };
  if (typeof active.flush === 'function') void active.flush().catch(() => {});
}

function openedNote(store: TuStore, target: 'task' | 'repeat', id: string, day: string, legacyExt: unknown) {
  const row = noteAt(store.getRecordNotes(), target, id, day);
  return { noteVersion: row?.version ?? null, fields: noteFields(row, legacyExt) };
}

function recValuesChange(opened: TuRecordValues, text: string | undefined, writeNotes: boolean) {
  if (!writeNotes || text === undefined) return undefined;
  const next = nextRecordValues(opened, 'note', text);
  return sameRecordValues(opened, next) ? undefined : next;
}

// A failed save belongs to the open sheet until a retry commits or the sheet closes.
function useSheetJournal(store: TuStore, open = true) {
  const ids = useRef(new Set<string>()).current;
  useEffect(() => () => {
    for (const id of ids) releaseInFlightDetailOp(store, id);
    ids.clear();
  }, [store, open, ids]);
  return ids;
}

function stageSheetNote(store: TuStore, op: TuOp, journal: Set<string>) {
  stageDetailOp(store, op);
  journal.add(op.opId);
  return [...journal];
}

function clearSheetNotes(store: TuStore, journal: Set<string>, committed: readonly string[]) {
  for (const id of committed) {
    clearStagedDetailOp(store, id);
    journal.delete(id);
  }
}

function commitHiddenNote(store: TuStore, op: TuOp, journal: Set<string>) {
  if (store.readOnly) return;
  const staged = stageSheetNote(store, op, journal);
  if (store.durable === false) return;
  const pending = store.commitOps([op]);
  flushStoreNow(store);
  void pending.then(() => {
    clearSheetNotes(store, journal, staged);
    flushStoreNow(store);
  }, () => {});
}

async function commitRecordCommands(store: TuStore, commands: readonly TuOp[][], journal: Set<string>, close: () => void, notice?: string) {
  const note = commands.flat().find(op => op.kind === 'note.put' || op.kind === 'note.delete');
  if (!commands.length) { clearSheetNotes(store, journal, [...journal]); close(); return; }
  if (!note) {
    const prior = [...journal];
    close();
    try {
      await store.commitOps(commands[0]);
      clearSheetNotes(store, journal, prior);
      if (notice) snack({ text: notice, undo: { firstOpId: commands[0][0].opId } });
    } catch { snack({ text: '저장하지 못했어요. 다시 해 주세요.' }); }
    return;
  }
  const staged = stageSheetNote(store, note, journal);
  try {
    const ids = await store.commitRecordCommands(commands);
    clearSheetNotes(store, journal, staged);
    close();
    const parts = commands.map(([op], i) => ({ firstOpId: op.opId, cmdId: ids[i], note: op.opId === note.opId }));
    snack({ text: '', record: { undo: false, parts } });
  } catch (error) {
    snack({ text: error instanceof Error && error.message==='note-draft-limit'
      ? '저장 상태에서 가장 오래된 메모를 복사하고 정리해 주세요. 입력한 글은 여기에 있어요.'
      : '기기에 저장하지 못했어요. 입력한 내용을 확인하고 다시 저장해 주세요.' });
  }
}

/** Writes one change to a task, then the notice with 되돌리기. */
function writeTask(
  store: TuStore,
  id: string,
  change: RecordChange,
  notice?: string,
  onDay?: string,
): Promise<void> {
  const task = store.getTask(id);
  if (!task || store.readOnly) return Promise.resolve();
  const view = viewOf(store, task), day = onDay ?? localToday();
  const dayRec = store.getDayRecords(id).find(r => !r.deleted_at && r.day === day);
  const recordBase = Math.max(task.seq, dayRec?.seq ?? 0);
  const ops: TuOp[] = view.mode === 'pct'
    ? taskPercentOps(
        task,
        view,
        projected(view, change),
        day,
        change.kind === 'set' && change.base !== undefined ? change.base : recordBase,
      )
    : [taskRecordOp(task, recordBase, day, view, change)].filter((op): op is TuOp => !!op);
  if (!ops.length) return Promise.resolve();
  return store.commitOps(ops).then(() => { if (notice) snack({ text: notice, undo: { firstOpId: ops[0].opId } }); }, () => snack({ text: '저장하지 못했어요. 다시 해 주세요.' }));
}
/** The ring (and the ⋯ menu's 끝냄): a goal fills to the goal and ends, an ended one reopens with its number. */
export function ringTask(store: TuStore, id: string): Promise<void> {
  const task = store.getTask(id);
  if (!task) return Promise.resolve();
  const result = ringResult(viewOf(store, task));
  return writeTask(store, id, { kind: 'set', result }, result.notice ?? (result.done ? '끝냈어요' : '완료를 풀었어요'));
}
/** What a tap on +1 says: "+1잔 · 4/8잔", or the goal met. */
const plusNotice = (view: RecordView) => {
  const after = projected(view, { kind: 'add', add: 1 });
  return after.notice ?? '+1' + (view.goal?.unit ?? '') + ' · ' + amountText({ ...view, amount: after.amount });
};

/** The controls Tab can land on inside `root`, in order. */
export function focusablesIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
}

/**
 * The sheet over the screen (bottom sheet on a phone, centered on wide screens). It is placed in <body> inside the
 * today-v4 root class, so it takes the screen's colours and dark mode (Codex int-g P2: it was white in dark mode).
 */
function Overlay({ close, children }: { close: () => void; children: ReactNode }) {
  const composingRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Keyboard audit P2 (11/27): the sheet takes focus when it opens, Tab stays inside it, and closing gives focus back to
  // what opened it (the 기록 바꾸기 button, the ring, the line). 부품 규칙 시트 (12/3, sheet-focus): on a phone the panel takes
  // it, not the number field, so no keyboard covers − + and 저장 until the field is pressed; a PC still starts in the field.
  const [opener] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement));
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && typeof panel.querySelector === 'function' && !panel.contains(document.activeElement)) focusOnOpen(panel, focusablesIn(panel)[0]);
    return () => {
      const back = opener as HTMLElement | null;
      if (back && typeof back.focus === 'function' && back.isConnected && (!document.activeElement || document.activeElement === document.body)) {
        back.focus({ preventScroll: true });
      }
    };
  }, [opener]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (isImeComposing(e, composingRef.current)) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  // Parts rules v1.3 (2-1): swipe down on the head closes it too (Esc is handled above, with the IME guard).
  useSheetClose(close, panelRef, { escape: false });
  useKeyboardLift(panelRef);
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={v4.root}><div className={s.scrim} data-record-scrim="" onClick={close}>
    <div className={s.panel} ref={panelRef} tabIndex={-1} data-v4-sheet-panel=""
      onKeyDown={e => {
        if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        const list = focusablesIn(e.currentTarget);
        if (!list.length) return;
        const i = list.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
      }}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={() => { composingRef.current = false; }}
      onClick={e => e.stopPropagation()}>{children}</div></div></div>, document.body);
}

/** 기록 창 for a task: number, − +, quick values, timer, one-line note, earlier days, 여기까지 / 저장. */
export function RecordSheetFor({ store, id, close, progressNotesWrite }: {
  store: TuStore; id: string; close: () => void;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
}) {
  useStoreTick(store);
  const journal = useSheetJournal(store);
  // What the sheet opened with: its save sends only the change over it (another device's +1 meanwhile is kept).
  const [opened] = useState(() => {
    const t = store.getTask(id);
    const today = localToday();
    const todayRec = store.getDayRecords(id).find(r => !r.deleted_at && r.day === today);
    return { ...openedNote(store, 'task', id, today, todayRec?.ext), day: today, amount: t ? viewOf(store, t).amount : 0, base: Math.max(t?.seq ?? 0, todayRec?.seq ?? 0) };
  });
  const task = store.getTask(id);
  if (!task) return null;
  const today = opened.day;
  const dayRecords = store.getDayRecords(id);
  const todayRec = dayRecords.find(r => !r.deleted_at && r.day === today);
  const view = viewOf(store, task), unit = view.goal?.unit ?? '%';
  const writeNotes = progressNotesWrite ?? PROGRESS_NOTES_WRITE;
  const initialNote = opened.fields.note ?? '';
  const save = (result: RecordResult, noteText?: string, meta?: RecordSheetSaveMeta) => {
    const recValues = recValuesChange(opened.fields, noteText, writeNotes);
    const noteOnly = Boolean(meta?.noteOnly);
    const numChanged = !noteOnly && (result.amount !== opened.amount || result.done !== view.done);
    const notice = numChanged
      ? (result.notice ?? '기록했어요 · ' + amountText({ ...view, amount: result.amount }))
      : recValues !== undefined
        ? (recValues === null ? '한 줄을 지웠어요' : '한 줄을 기록했어요')
        : undefined;
    const recordBase = Math.max(task.seq, todayRec?.seq ?? 0);
    const commands = planTaskRecordSheetCommands({
      task,
      view,
      day: today,
      recordBase,
      opened,
      result,
      noteOnly,
      recValues,
      writeNotes,
    });
    return commitRecordCommands(store, commands, journal, close, notice);
  };
  const flushHide = (noteText: string) => {
    if (!writeNotes || store.readOnly) return;
    const recValues = recValuesChange(opened.fields, noteText, writeNotes);
    if (recValues === undefined) return;
    const noteOp = recordNoteOp('task', task.id, today, opened.noteVersion, recValues, writeNotes);
    if (noteOp) commitHiddenNote(store, noteOp, journal);
  };
  const timer = () => {
    close();
    const at = new Date().toISOString();
    // The stop carries the start exactly as saved, on the day it started (the store adds only when they match).
    const running = runningTimer(dayRecords, today);
    if (running) writeTask(store, id, { kind: 'timer-stop', from: running.startedAt, at }, '타이머를 멈추고 기록했어요', running.day);
    else writeTask(store, id, { kind: 'timer-start', at }, '타이머를 시작했어요 · 앱을 닫아도 세요', today);
  };
  // 진행률 changed on another device while the sheet was open: the sheet asks before writing over it (Codex int-g r2 P2).
  const stale = view.mode === 'pct' && view.amount !== opened.amount ? view.amount : null;
  // 하는 중: 여기까지 closes the day only; 끝내기 (the 하는 중 sheet) finishes it.
  return <Overlay close={close}><RecordSheet view={view} title={task.title} onSave={save} onTimer={timer} onClose={close} stale={stale}
    partLabel={isOpenOngoing(task) ? '오늘은 여기까지' : undefined}
    initialNote={initialNote} writeNotes={writeNotes} onFlushHide={flushHide}
    history={recordHistory(dayRecords, today, unit)} /></Overlay>;
}

type LineSlot = { part: 'ring' | 'chip' | 'suggest'; store: TuStore; id: string; disabled?: boolean;
  /** The ring ends the line's edit first (as the plain circle does); the suggestion hides itself through onDone. */
  onBefore?: () => void; onDone?: () => void;
  /** Optional override invoked when tapping the left ring (defaults to opening RecordSheetFor). */
  onOpenRecord?: () => void };
/** One lazy entry for the today line (TuLine): the ring with its record sheet, the chip, or the goal suggestion. */
export function RecordSlot(props: LineSlot) {
  useStoreTick(props.store);
  const task = props.store.getTask(props.id);
  if (!task) return null;
  if (props.part === 'ring') return <LineRing {...props} task={task} />;
  if (props.part === 'chip') return <LineChip {...props} task={task} />;
  return <LineSuggest {...props} task={task} />;
}

function LineRing({ store, task, disabled, onBefore, onOpenRecord }: LineSlot & { task: TuTask }) {
  const [open, setOpen] = useState(false);
  const view = viewOf(store, task), host = useRef<HTMLSpanElement>(null);
  const part = endedPart(view);
  const openEntry = () => {
    onBefore?.();
    if (onOpenRecord) onOpenRecord();
    else setOpen(true);
  };
  const tap = useWaitedTap('t' + task.id, openEntry);
  // 여기까지 is ended but the title is not struck through (the line keeps .complete for its colour).
  useLayoutEffect(() => {
    const title = host.current?.closest('[data-tu-line]')?.querySelector<HTMLElement>('textarea[data-tu-title]');
    title?.classList.toggle(s.partTitle, part);
    return () => title?.classList.remove(s.partTitle);
  }, [part]);
  return <span ref={host} className={s.ringHost}>
    <RecordRing view={view} title={task.title} disabled={disabled} onTap={tap} />
    {open && <RecordSheetFor store={store} id={task.id} close={() => setOpen(false)} />}
  </span>;
}

function LineChip({ store, task, disabled }: LineSlot & { task: TuTask }) {
  const [open, setOpen] = useState(false);
  const view = viewOf(store, task);
  return <>
    <RecordChip view={view} title={task.title} disabled={disabled} onSheet={() => setOpen(true)}
      onPlus={() => writeTask(store, task.id, { kind: 'add', add: 1 }, plusNotice(view))} />
    {open && <RecordSheetFor store={store} id={task.id} close={() => setOpen(false)} />}
  </>;
}

/** "목표로 · 8잔" on a check line just written; any other tap hides it for good, adopting it makes the goal (되돌리기). */
function LineSuggest({ store, task, onDone }: LineSlot & { task: TuTask }) {
  // 개발-C's rules (goal-suggest.ts): 물 8잔 → 8잔; not 30분 전, 2번 버스, 우유 2팩, 견적 3곳 ….
  const found = suggestGoal(task.title), goal: Goal | null = found ? { target: found.target, unit: found.unit } : null, host = useRef<HTMLSpanElement>(null);
  const show = !!goal && task.status === 'open' && !store.readOnly;
  useEffect(() => {
    if (!show) return;
    const away = (e: PointerEvent) => { if (!(e.target instanceof Node && host.current?.contains(e.target))) onDone?.(); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [show, onDone]);
  if (!show) return null;
  return <span ref={host} className={s.suggestHost}><SuggestChip goal={goal!} onAdopt={() => {
    onDone?.();
    const now = store.getTask(task.id);
    if (!now) return;
    const op = taskGoalOp(now, goal!);
    void store.commitOps([op]).then(() => snack({ text: goal!.target + goal!.unit + '을 목표로 했어요', undo: { firstOpId: op.opId } }), () => {});
  }} /></span>;
}

/** The ⋯ menu's row for a goal or 진행률 task not ended yet: "여기까지 하고 끝내기 (3/8잔)". */
export function RecordMenuRow({ store, id, close, className, subClass }: { store: TuStore; id: string; close: () => void; className?: string; subClass?: string }) {
  const task = store.getTask(id);
  if (!task || store.readOnly) return null;
  const view = viewOf(store, task);
  if (view.mode === 'check' || !canEndHere(view)) return null;
  return <button type="button" className={className} data-record-part-menu="" onClick={() => {
    close();
    const result = setAmount(view, view.amount, { part: true });
    // Only the end goes (the number shown stays as stored, so a +1 not yet seen here is not overwritten).
    const today = localToday();
    const todayRec = store.getDayRecords(id).find(r => !r.deleted_at && r.day === today);
    writeTask(store, id, { kind: 'set', result, from: view.amount, base: Math.max(task.seq, todayRec?.seq ?? 0) }, result.notice);
  }}><span>여기까지 하고 끝내기</span><span className={subClass}>{amountText(view)}</span></button>;
}

/** 자세히: [체크 | 진행률 | 목표], the goal's number and unit, the period note, 오늘 기록 and 기록 바꾸기. */
export function RecordDetail({ store, id, rowClass, labelClass }: { store: TuStore; id: string; rowClass?: string; labelClass?: string }) {
  useStoreTick(store);
  const [sheet, setSheet] = useState(false);
  // 목표 chosen but no number and unit yet: the editor shows the goal fields until they make a goal.
  const [draft, setDraft] = useState<RecordMode | null>(null);
  const task = store.getTask(id);
  if (!task) return null;
  const view = viewOf(store, task), mode = draft ?? view.mode;
  const change = (mode: RecordMode, goal: Goal | null) => {
    const now = store.getTask(id);
    if (!now || store.readOnly) return;
    if (mode === 'goal' && !goal) { setDraft('goal'); return; } // wait for a number and a unit
    setDraft(null);
    if (mode === view.mode && JSON.stringify(goal) === JSON.stringify(mode === 'pct' ? { target: 100, unit: '%' } : view.goal)) return;
    const ops = [taskGoalOp(now, goal), ...checkOps(now, mode)];
    void store.commitOps(ops).then(() => snack({ text: mode === 'check' ? '체크로 바꿨어요' : mode === 'pct' ? '진행률로 바꿨어요' : '목표를 ' + goal!.target + goal!.unit + '로 했어요', undo: { firstOpId: ops[0].opId } }), () => {});
  };
  return <>
    <div className={rowClass}><span className={labelClass}>기록</span></div>
    <GoalEditor key={view.mode + JSON.stringify(view.goal)} mode={mode} goal={view.goal} period={view.period} onChange={change}
      onRecord={view.mode === mode ? () => setSheet(true) : undefined} disabled={store.readOnly}>
      {view.mode !== 'check' && <p className={s.sub} data-record-today="">{view.mode === 'pct' ? '진행률 ' : '기록 '}{amountText(view)}{view.done ? (endedPart(view) ? ' · 여기까지' : ' · 끝냄') : ''}</p>}
    </GoalEditor>
    {sheet && <RecordSheetFor store={store} id={id} close={() => setSheet(false)} />}
  </>;
}

/**
 * A repeat occurrence with a goal on the today screen, through occ.put: the ring (fills to the goal, or reopens) and the
 * chip (+1 for counts) with its sheet. 이번 주 3회 is one counter on the week's occurrence.
 */
/**
 * The ring's tap, and a press the row's stand-in kept while the ring loaded (press-wait), run once as it comes; a click
 * right after that run is the same press (Codex int-g r3 P2).
 */
function useWaitedTap(key: string, run: () => void) {
  const runRef = useRef(run), ranAt = useRef(0);
  runRef.current = run;
  useEffect(() => { if (key && takePress(key)) { ranAt.current = Date.now(); runRef.current(); } }, [key]);
  return () => { if (Date.now() - ranAt.current < 600) return; runRef.current(); };
}
function resolveLiveOccurrence(
  store: TuStore,
  repeat: TuRepeat,
  day: string,
  occurrence: TuOccurrence | undefined,
  today: string,
) {
  const repeats = store.getRepeats();
  const storeOccs = store.getOccurrences();
  const occurrences = occurrence && !storeOccs.some(o => o.repeat_id === occurrence.repeat_id && o.day === occurrence.day)
    ? [...storeOccs, occurrence]
    : storeOccs;
  const anchor = occurrence && occurrence.repeat_id !== repeat.id
    ? (repeats.find(r => r.id === occurrence.repeat_id) ?? repeat)
    : repeat;
  return resolveRepeatOccurrence(repeats, occurrences, anchor, day, today);
}

type PinnedOccurrenceSheet = ReturnType<typeof openedNote> & {
  repeatId: string;
  repeat: TuRepeat;
  day: string;
  unit: 'day' | 'week' | 'month';
  amount: number;
  base: number;
  fallbackOcc?: TuOccurrence;
};

function pinOccurrenceSheet(
  store: TuStore,
  repeat: TuRepeat,
  day: string,
  occurrence: TuOccurrence | undefined,
  unit: 'day' | 'week' | 'month',
  today: string,
  lockTarget = false,
): PinnedOccurrenceSheet {
  const { repeat: targetRepeat, occurrence: liveOcc } = lockTarget
    ? { repeat, occurrence }
    : resolveLiveOccurrence(store, repeat, day, occurrence, today);
  const view = occurrenceView(targetRepeat, liveOcc, unit);
  const inStore = liveOcc
    ? store.getOccurrences().some(o => o.repeat_id === liveOcc.repeat_id && o.day === liveOcc.day)
    : false;
  return {
    ...openedNote(store, 'repeat', targetRepeat.id, day, liveOcc?.ext),
    repeatId: targetRepeat.id,
    repeat: targetRepeat,
    day,
    unit,
    amount: view.amount,
    base: liveOcc?.seq ?? 0,
    fallbackOcc: liveOcc && !inStore ? liveOcc : undefined,
  };
}

function readPinnedOccurrence(store: TuStore, pinned: PinnedOccurrenceSheet): {
  repeat: TuRepeat;
  occurrence: TuOccurrence | undefined;
} {
  const repeat = store.getRepeats().find(r => r.id === pinned.repeatId) ?? pinned.repeat;
  const storeOcc = store.getOccurrences().find(o => o.repeat_id === pinned.repeatId && o.day === pinned.day);
  const occurrence = storeOcc
    ? (storeOcc.deleted_at ? undefined : storeOcc)
    : pinned.fallbackOcc;
  return { repeat, occurrence };
}

function renderPinnedOccurrenceSheet(params: {
  store: TuStore;
  pinned: PinnedOccurrenceSheet;
  currentToday: string;
  writeNotes: boolean;
  journal: Set<string>;
  close: () => void;
}) {
  const { store, pinned, currentToday, writeNotes, journal, close } = params;
  const { repeat: pinnedRepeat, occurrence: pinnedOcc } = readPinnedOccurrence(store, pinned);
  const view = occurrenceView(pinnedRepeat, pinnedOcc, pinned.unit);
  if (view.mode === 'check') return null;
  const initialNote = pinned.fields.note ?? '';
  const writePinned = (change: RecordChange, notice?: string) => {
    const op = store.readOnly ? null : occurrenceRecordOp(pinnedRepeat, pinnedOcc, pinned.day, view, change, currentToday);
    if (op) void store.commitOps([op])
      .then(() => { if (notice) snack({ text: notice, undo: { firstOpId: op.opId } }); }, () => snack({ text: '저장하지 못했어요. 다시 해 주세요.' }));
  };
  const flushHide = (noteText: string) => {
    if (!writeNotes || store.readOnly) return;
    const recValues = recValuesChange(pinned.fields, noteText, writeNotes);
    if (recValues === undefined) return;
    const noteOp = recordNoteOp('repeat', pinned.repeatId, pinned.day, pinned.noteVersion, recValues, writeNotes);
    if (noteOp) commitHiddenNote(store, noteOp, journal);
  };
  const timer = () => {
    close();
    const at = new Date().toISOString();
    if (pinnedOcc?.started_at) writePinned({ kind: 'timer-stop', from: pinnedOcc.started_at, at }, '타이머를 멈추고 기록했어요');
    else writePinned({ kind: 'timer-start', at }, '타이머를 시작했어요 · 앱을 닫아도 세요');
  };
  return <Overlay close={close}><RecordSheet view={view} title={pinnedOcc?.title_snapshot ?? pinnedRepeat.title} onClose={close} onTimer={timer}
    stale={view.mode === 'pct' && view.amount !== pinned.amount ? view.amount : null}
    initialNote={initialNote} writeNotes={writeNotes} onFlushHide={flushHide}
    onSave={(result, noteText, meta) => {
      const recValues = recValuesChange(pinned.fields, noteText, writeNotes);
      const noteOnly = Boolean(meta?.noteOnly);
      const numChanged = !noteOnly && (result.amount !== pinned.amount || result.done !== view.done);
      const notice = numChanged
        ? (result.notice ?? '기록했어요 · ' + amountText({ ...view, amount: result.amount }))
        : recValues !== undefined
          ? (recValues === null ? '한 줄을 지웠어요' : '한 줄을 기록했어요')
          : undefined;
      const commands = planOccurrenceRecordSheetCommands({
        repeat: pinnedRepeat,
        occurrence: pinnedOcc,
        day: pinned.day,
        pressedOn: currentToday,
        view,
        opened: pinned,
        result,
        noteOnly,
        recValues,
        writeNotes,
      });
      return commitRecordCommands(store, commands, journal, close, notice);
    }} /></Overlay>;
}

export function OccurrenceRecord({ part, store, repeat, day, occurrence, unit, today, disabled, onOpenRecord, progressNotesWrite }: { part: 'ring' | 'chip'; store: TuStore; repeat: TuRepeat; day: string;
  occurrence?: TuOccurrence; unit: 'day' | 'week' | 'month'; today?: string; disabled?: boolean; onOpenRecord?: () => void; progressNotesWrite?: boolean }) {
  useStoreTick(store);
  const currentToday = today ?? localToday();
  // Always read and write through the single shared repeat-occurrence selector so today row, detail, and record sheet never diverge.
  const { repeat: targetRepeat, occurrence: liveOcc } = resolveLiveOccurrence(store, repeat, day, occurrence, currentToday);
  // Pin the (repeatId, day, seq) chosen at open time so sync switching selection while open never redirects saves.
  const [opened, setOpened] = useState<PinnedOccurrenceSheet | null>(null);
  const journal = useSheetJournal(store, !!opened);
  const view = occurrenceView(targetRepeat, liveOcc, unit);
  const writeNotes = progressNotesWrite ?? PROGRESS_NOTES_WRITE;
  const openEntry = () => {
    if (onOpenRecord) onOpenRecord();
    else setOpened(pinOccurrenceSheet(store, targetRepeat, day, liveOcc, unit, currentToday, true));
  };
  const ringTap = useWaitedTap(part === 'ring' ? 'o' + targetRepeat.id + '/' + day : '', openEntry);
  const write = (change: RecordChange, notice?: string) => {
    const op = store.readOnly ? null : occurrenceRecordOp(targetRepeat, liveOcc, day, view, change, currentToday);
    if (op) void store.commitOps([op])
      .then(() => { if (notice) snack({ text: notice, undo: { firstOpId: op.opId } }); }, () => snack({ text: '저장하지 못했어요. 다시 해 주세요.' }));
  };
  const close = () => setOpened(null);
  const sheet = opened
    ? renderPinnedOccurrenceSheet({ store, pinned: opened, currentToday, writeNotes, journal, close })
    : null;
  if (view.mode === 'check') return sheet;
  if (part === 'ring') return <><RecordRing view={view} title={targetRepeat.title} disabled={disabled || store.readOnly} onTap={ringTap} />{sheet}</>;
  return <>
    <RecordChip view={view} title={targetRepeat.title} disabled={disabled} onSheet={openEntry}
      onPlus={() => write({ kind: 'add', add: 1 }, plusNotice(view))} />
    {sheet}
  </>;
}

/** 기록 창 for a repeat occurrence (used by unified detail's 오늘 진행 기록 row). Writes through occ.put with base. */
export function OccurrenceRecordSheet({ store, repeat, day, occurrence, unit, today, close, progressNotesWrite, lockTarget = false }: {
  store: TuStore; repeat: TuRepeat; day: string; occurrence?: TuOccurrence;
  unit: 'day' | 'week' | 'month'; today?: string; close: () => void;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
  /** When true, pin the caller's already-resolved (repeat, day, occurrence) directly on open. */
  lockTarget?: boolean;
}) {
  useStoreTick(store);
  const journal = useSheetJournal(store);
  const currentToday = today ?? localToday();
  // Pin the (repeatId, day, seq) chosen when opened; re-opening after close resolves fresh.
  const [opened] = useState<PinnedOccurrenceSheet>(() =>
    pinOccurrenceSheet(store, repeat, day, occurrence, unit, currentToday, lockTarget),
  );
  const writeNotes = progressNotesWrite ?? PROGRESS_NOTES_WRITE;
  return renderPinnedOccurrenceSheet({ store, pinned: opened, currentToday, writeNotes, journal, close });
}
