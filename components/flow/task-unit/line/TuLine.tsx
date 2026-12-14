'use client';
import type { TodayLineOrder } from '../today/today-line-order';
import { taskActionLabel } from './task-action-label';
import { lazy, memo, Suspense, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ownPress, ownPressDown } from './own-press';
import { checkless, dueAllowed, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { newFolderId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { fitText, observeText } from './auto-height';
import { dayLabel,whenLabel } from './DateSheet';
import { normalizedFolder } from './FolderSheet';
import { MemoBox } from './MemoBox';
import { PropertyBar,type PropertySheet } from './PropertyBar';
import {useFlows} from '../flows/FlowContext';
import { useReviewEntry } from '../loopa/notes-client';
import { useLineKeys } from './use-line-keys';
import { newTaskNotice } from './write-rules';
import { registerFolderInput } from './folder-line-input';
import { I3_WEEK_PICK } from '../v14-flag';
import { snack, usePreview, v4Part } from '../today/preview-context';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { parentDoneSnack } from '../actions/parent-done-snack';
import { subDoneSnack } from '../today/sub-finish';
import { smallPercent } from '../../../../lib/flow/task-unit/model/record-extra';
import { flushSync } from 'react-dom';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import { RuleEditor } from '../repeat/RuleEditor';
import styles from './TuLine.module.css';
import type { V21Context, V21Handle } from './LineV21';
import v4 from '../today/TuTodayV4.module.css';
import { revealLine } from '../today/reveal';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { formatTaskListTimeLabel } from '../../../../lib/flow/task-unit/compute/line-time';
import { finishFreedText, hasBlockAhead, slotPiecesText } from '../../../../lib/flow/task-unit/model/time-blocks';
import { BaseDayMark, EventMark } from './EventMark';
import { eventEnd, isEvent, isHeading } from '../../../../lib/flow/task-unit/model/event-read';
// 핵심 줄 A: the right end ([반복·알림][언제 알약]) is preview only, so it loads with the v4 parts (Codex FIX 8, G-02).
const LineWhenEnd = v4Part('LineWhenEnd');

/** 기록 종류 v3: a task with a goal records a number. 다음 묶음 C (12/7): an older percent without a goal no longer does —
 * its circle ends it, and the percent stays small on the line (smallPercent). */
export const recordTask = (row: Pick<TuTask, 'own_values' | 'percent' | 'status'>) => row.status !== 'skipped' &&
  !!(row.own_values as {goal?: unknown} | null)?.goal;
/** The line whose edit ended last, and when (today-v4: a … menu opened from a line being written). */
export const lastEditEnd = { id: '', at: 0 };
/**
 * today-v4: focus follows a line to its new place after a move — its instance at that place first, any instance
 * otherwise, tried until it renders (about 1.5 s). `text`, when given, is put in the field first so typing continues
 * from what was committed even if the saved title has not reached the store yet.
 */
const WRITE_LINE_OWN = 'textarea,input,select,a[href],[contenteditable="true"],button:not(:disabled)';
/**
 * 12/8 Codex QA P1: on a write line (no task yet) the circle and the rest of the row stand for its title field. A press there
 * keeps the caret, and a Korean composition, where it is; the tap then puts it in the title. The circle was a disabled 끝냄,
 * so the tap left the field and the typing went nowhere. The field, inputs, links and live buttons keep their own taps.
 */
export function writeLineTap(field: { current: { focus(): void } | null }, active: () => unknown) {
  const row = (e: { target: EventTarget | null }) => !(e.target as { closest?: (q: string) => unknown } | null)?.closest?.(WRITE_LINE_OWN);
  return {
    onMouseDown: (e: { target: EventTarget | null; preventDefault(): void }) => { if (row(e)) e.preventDefault(); },
    onClick: (e: { target: EventTarget | null }) => { const f = field.current; if (row(e) && f && active() !== f) f.focus(); },
  };
}
/**
 * 일정 줄 2단계: pressing the 언제 pill on a blank write line with typed text commits the line first (saving it as a 할 일
 * under this same id), then asks TaskActions for the 언제 창 so 종류 is reachable while writing. An empty blank line keeps
 * today's old date sheet with no row created.
 */
export function commitBlankForWhen(args: {
  hasRow: boolean;
  preview: boolean;
  readOnly: boolean;
  text: string;
  commit: () => void;
  hasSavedRow: () => boolean;
  askWhen: () => boolean;
  openDay: () => void;
}): 'when' | 'day' {
  if (!args.hasRow && args.preview && !args.readOnly && args.text.trim()) {
    args.commit();
    if (args.hasSavedRow() && args.askWhen()) return 'when';
  }
  args.openDay();
  return 'day';
}

export function followLine(id: string, unit: string, date: string | null, text?: string) {
  const sel = 'textarea[data-tu-title="' + CSS.escape(id) + '"]';
  const at = '[data-tu-place][data-tu-unit="' + unit + '"][data-tu-date="' + (date ?? '') + '"] ' + sel;
  const until = performance.now() + 1500;
  const take = (t: HTMLTextAreaElement) => { if (document.activeElement === t) return; if (text !== undefined && t.value !== text) { t.value = text; fitText(t); }
    t.focus({preventScroll: true}); t.setSelectionRange(t.value.length, t.value.length); revealLine(t); };
  const step = () => {
    const a = document.activeElement;
    if (a && a !== document.body && !(a instanceof HTMLTextAreaElement && a.dataset.tuTitle === id) && a.tagName !== 'BUTTON') return;
    const target = [...document.querySelectorAll<HTMLTextAreaElement>(at)].find(e => e.getClientRects().length)
      ?? [...document.querySelectorAll<HTMLTextAreaElement>(sel)].find(e => e.getClientRects().length);
    if (target && (target.closest('[data-tu-place]') as HTMLElement | null)?.dataset.tuDate === (date ?? '')) { take(target); return; }
    if (performance.now() < until) requestAnimationFrame(step);
    else if (target) take(target);
  };
  step();
}
/** 줄 쓰기 v2.1: a new line made by Enter on a memo line is a memo line of the same task. */
export type StartKind = { k: 'memo'; parent: string };
// 줄 쓰기 v2.1 (preview accounts): the write line's kind, hint and board (LineV21) load only for them.
const LineV21 = lazy(() => import('./LineV21').then(m => ({ default: m.LineV21 })));
let lineV21Requested = false;
// 기록 종류 v3 (preview accounts): the ring, the chip and its record sheet, and the goal suggestion load only for them.
const RecordSlot = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.RecordSlot })));
/** 기록 종류 v3: the line just written, kept here too since its row may render as a new TuLine after Enter. */
const justWritten = { id: '', at: 0 };
export type LineActions = {
  place(id: string): TuPlace;
  above(id: string, where: TuPlace): string | null;
  editing(id: string, active: boolean): void;
  /** `lines`: lines typed or pasted at once (saved before the line moves on, 12/8 QA P0-3); otherwise an Enter. */
  split(id: string, field: HTMLTextAreaElement, parts: string[], caret: number, place: TuPlace, entry?: TuJournalEntry, nextKind?: StartKind, lines?: boolean): void;
  back(id: string, field: HTMLTextAreaElement, entry?: TuJournalEntry): void;
  finish(id: string, field: HTMLTextAreaElement, entry?: TuJournalEntry): void;
  menu(id: string): void;
  closeMemo(id: string): void;
};
export const TuLine = memo(function TuLine({id, store, actions, openMemo = false, startKind, nested = false, blankPlaceholder, tag, todayOrder, listUnit, listDay}: {
  id: string; store: TuStore; actions: LineActions; openMemo?: boolean;
  startKind?: StartKind; nested?: boolean;
  /** 폰 달력 (12/2): the write line's words with its date ('+ 12월 5일에 할 일 쓰기'); default '할 일 쓰기'. */
  blankPlaceholder?: string;
  /** 머리 3단계 v2 (다가오는 일): the folder name beside the time ('10:00 · FM'), as the list there has no folder heads. */
  tag?: React.ReactNode;
  todayOrder?: TodayLineOrder;
  /** 핵심 줄 A: the list's unit and day; the [언제] pill leaves out what the list already says (a day block's date). */
  listUnit?: string | null; listDay?: string | null;
}) {
  const subscribe = useCallback((notify: () => void) => store.subscribeTask(id, notify), [store, id]);
  const getSnapshot = useCallback(() => store.getTask(id), [store, id]);
  const flows=useFlows();
  const offerReview = useReviewEntry();
  const preview = usePreview();
  const row = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const doneSendSub = useCallback((notify: () => void) => (preview && row?.status === 'done' && store.sendState ? store.subscribeStatus(notify) : () => {}), [preview, row?.status, store]);
  const readDoneSend = useCallback(() => (preview && row?.status === 'done' && store.sendState ? store.sendState([id]) : 'sent'), [preview, row?.status, store, id]);
  const doneSend = useSyncExternalStore(doneSendSub, readDoneSend, () => 'sent');
  const confirmedDoneRef = useRef(row?.status === 'done' && doneSend === 'sent');
  if (row?.status !== 'done') confirmedDoneRef.current = false;
  else if (doneSend === 'sent') confirmedDoneRef.current = true;
  const donePending = preview && row?.status === 'done' && !confirmedDoneRef.current && doneSend !== 'sent' ? (doneSend === 'sending' ? 'sending' : 'waiting') : null;
  const getBlocksKey = useCallback(() => {
    if (!preview || !store.getTimeBlocks) return '';
    let key = '';
    for (const b of store.getTimeBlocks()) {
      if (!b.deleted_at && b.target_type === 'task' && b.target_id === id) {
        key += b.id + ':' + b.day + ':' + b.start_min + ':' + b.minutes + '|';
      }
    }
    return key;
  }, [preview, store, id]);
  useSyncExternalStore(subscribe, getBlocksKey, getBlocksKey);
  const initialTitle = useRef(row?.title ?? '');
  const field = useRef<HTMLTextAreaElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  const finishingFolder = useRef(false);
  const folderSave = useRef<Promise<void> | null>(null);
  const forgetFolderInput = useRef<(() => void) | null>(null);
  const finishingForRepeat=useRef(false);
  const origin = useRef<TuPlace | null>(null);
  const override = useRef<TuPlace | null>(null);
  const pendingFolder = useRef<Extract<TuOp, {kind:'folder.put'}> | null>(null);
  const leavingTitle = useRef<{before: string; typed: string} | null>(null);
  const [showBar, setShowBar] = useState(false);
  const [blankTyped, setBlankTyped] = useState(false);
  const [requestedSheet,setRequestedSheet]=useState<{sheet:PropertySheet|null;key:number}>({sheet:null,key:0});
  const [memoFocus, setMemoFocus] = useState(false);
  const [hints,setHints]=useState<{sheet:PropertySheet;label:string}[]>([]);
  const [titleLimited, setTitleLimited] = useState(false);
  const [repeatDraft,setRepeatDraft]=useState<TuRepeatDraft|null>(null);
  const [repeatError,setRepeatError]=useState('');
  /** 기록 종류 v3: this line was just written with a number in it (the goal suggestion may show until another tap). */
  const [fresh,setFresh]=useState(() => preview && justWritten.id === id && Date.now() - justWritten.at < 4000);
  /** The title when this edit began (Enter saves the title before the edit ends, so "just written" compares with this). */
  const beganWith=useRef('');
  // Autosave can create the row while the user is still writing it.
  const writingNew = useRef(false);
  function announceNewTask() {
    if (!writingNew.current) return;
    writingNew.current = false;
    // A folder change queues its move in the same event, just after blur.
    queueMicrotask(() => {
      const notice = newTaskNotice(store, id);
      if (notice) snack(notice);
    });
  }
  const place = () => override.current ?? actions.place(id);
  const hideSuggest = useCallback(() => setFresh(false), []);
  const restoreFocus = () => { if (field.current !== document.activeElement) field.current?.focus({preventScroll: true}); };
  // 줄 쓰기 v2.1 (preview accounts): LineV21 holds the line's kind and board; TuLine asks it through this handle.
  const v21 = useRef<V21Handle | null>(null);
  const chosenHost = useRef<HTMLSpanElement>(null);
  if (preview && !lineV21Requested) { lineV21Requested = true; void import('./LineV21').catch(() => { lineV21Requested = false; }); }
  function ensureFolder() {
    if (!pendingFolder.current) return;
    const op = pendingFolder.current;
    pendingFolder.current = null;
    void store.putFolder(op.id, op.row.title, op.row.sort_key);
  }
  const keys = useLineKeys({id, store, field, place,
    split: (parts, caret, entry, lines) => {
      if (!field.current || (preview && v21.current?.memoSplit(parts))) return;
      // A multi-line paste has its own count and undo. Enter can replace the field without a blur.
      if (lines || !parts[0].trim()) writingNew.current = false;
      actions.split(id, field.current, parts, caret, place(), entry, preview ? v21.current?.nextKind() : undefined, lines);
      announceNewTask();
    },
    back: entry => { if (field.current) { v21.current?.off(); actions.back(id, field.current, entry); } },
    finish: entry => { if (field.current) actions.finish(id, field.current, entry); },
    limit: () => setTitleLimited(true),
    // 줄 쓰기 v2.1: Enter on the empty line steps out one level (하위·메모 → 할 일 → out of the folder) before writing ends.
    outward: () => preview && !!v21.current?.outward(),
    // 줄 쓰기 v2.1 (Codex P1 r3·r4): a memo line that no longer fits the memo above is a task line before the edit is taken.
    check: preview ? text => v21.current?.fitMemo(text) : undefined,
  });

  useLayoutEffect(() => { if (field.current) return observeText(field.current); }, []);
  useLayoutEffect(() => () => {
    forgetFolderInput.current?.();
    if (editing.current) {
      editing.current = false;
      keys.end();
      actions.editing(id, false);
    }
  }, [actions, id, keys]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || editing.current || el === document.activeElement) return;
    const next = row?.title ?? '';
    const leaving = leavingTitle.current;
    // endEdit completes the local transaction asynchronously. Keep the typed text while it settles.
    if (leaving && leaving.before === next && leaving.typed === el.value) return;
    leavingTitle.current = null;
    if (el.value !== next) { el.value = next; fitText(el); }
  }, [row?.title, showBar]);
  function begin() {
    if (store.readOnly) return;
    if (!editing.current) {
      editing.current = true;
      const initial = store.getTask(id);
      beganWith.current = initial?.title ?? '';
      writingNew.current = preview && !initial && !nested && !startKind;
      origin.current = actions.place(id);
      keys.begin();
      actions.editing(id, true);
      const page = I3_WEEK_PICK && preview && field.current?.closest('[data-v14-folder-page]');
      if (page) forgetFolderInput.current = registerFolderInput(page, finishForFolder);
    }
    setShowBar(true);
    setFresh(false);
  }
  function finishForFolder(): Promise<void> {
    if (folderSave.current) return folderSave.current;
    const el = field.current;
    if (!editing.current || !el) return Promise.resolve();
    finishingFolder.current = true;
    const save = keys.settleFolderTitle(el).then(() => {
      if (field.current === el && editing.current) end();
    }).catch(error => {
      if (el.isConnected) el.focus({ preventScroll: true });
      throw error;
    }).finally(() => { folderSave.current = null; finishingFolder.current = false; });
    folderSave.current = save;
    return save;
  }
  function end() {
    if (!editing.current) return;
    forgetFolderInput.current?.();
    forgetFolderInput.current = null;
    lastEditEnd.id = id; lastEditEnd.at = Date.now();
    const el = field.current;
    if (el) keys.prepareEnd(el);
    // 줄 쓰기 v2.1: a memo line's text goes into the memo of the task above with the typed input (no task is made for it).
    const memoDone = preview && !!v21.current?.beforeEnd();
    const before = store.getTask(id)?.title ?? '';
    leavingTitle.current = !memoDone && el && el.value !== before ? {before, typed:el.value} : null;
    if (preview && !memoDone && el && el.value !== beganWith.current && /[0-9]/.test(el.value)) { justWritten.id = id; justWritten.at = Date.now(); setFresh(true); }
    editing.current = false;
    keys.end();
    actions.editing(id, false);
    // A sub-task line joins the task above; a sub-task turned back into a task leaves it (after its text is saved).
    if (preview) v21.current?.afterEnd();
    if (!memoDone && el?.value.trim() && !el.value.includes('\n')) announceNewTask();
    override.current = null;
    pendingFolder.current = null;
    setBlankTyped(false);
    setHints([]); setTitleLimited(false); setShowBar(false); setRepeatError('');
    setRequestedSheet({sheet:null,key:0});
  }
  /**
   * today-v4 (QA2 principle B): a move never happens under a live line. First the line is committed: the composition
   * ends, the field's final text is saved to this same id and the edit closes. Then the move is applied, and focus
   * follows the line to its new place (caret at the end).
   */
  function commitThenMove(next: TuPlace, newFolder?: Extract<TuOp, {kind:'folder.put'}>) {
    const el = field.current;
    if (!el || store.readOnly) return;
    const now = place();
    if (!el.value && !store.getTask(id) && next.do_date === now.do_date && next.do_unit === now.do_unit && next.do_time === now.do_time && next.due_date === now.due_date) {
      // An empty line given only a folder keeps its edit: leaving it would drop the phone keyboard, which a later focus
      // does not bring back (원하는 줄에 쓰기 [새 폴더], Gemini review P1-3).
      if (newFolder) void store.commitOps([newFolder]).catch(() => {});
      if (todayOrder && next.folder_id !== now.folder_id && !next.parent_id) {
        const last = todayOrder.siblings(next).at(-1);
        const sort_key = keyBetween(last?.sort_key ?? null, null, store.deviceId.slice(-2));
        if (sort_key) next = { ...next, sort_key };
      }
      override.current = next; keys.refreshPlace(); setHints([]); restoreFocus(); return;
    }
    keys.commitComposition(el); // the composed text is now the line's recorded input
    const text = el.value;
    el.blur();
    if (editing.current) end();
    const task = store.getTask(id);
    if (!task) { // nothing was typed yet: just open the write line at the chosen place
      // A folder made for it here is made now (Codex P2: otherwise its tasks would point to a folder that never came).
      if (newFolder) void store.commitOps([newFolder]).catch(() => {});
      override.current = next; restoreFocus(); begin(); return;
    }
    // end() saved the final text to this id (endEdit); the move below is queued after it.
    if(next.folder_id===task.folder_id&&next.do_date!==task.do_date&&flows?.move(task,{do_unit:next.do_unit,do_date:next.do_date,do_time:next.do_time??null}))return;
    flushSync(() => {
      if (newFolder) void store.commitOps([newFolder, {kind: 'task.set', id, opId: newOpId(), at: Date.now(), group: 'folder', value: {folder_id: next.folder_id}, base: store.getTask(id)?.seq ?? task.seq}]);
      else if (task.folder_id !== next.folder_id) void store.setFolder(id, next.folder_id);
      if (task.do_date !== next.do_date || task.do_unit !== next.do_unit || task.do_time !== next.do_time)
        void store.moveTask(id, {do_date: next.do_date, do_unit: next.do_unit, do_time: next.do_unit === 'day' ? next.do_time ?? null : null}, next.sort_key, localToday());
      if (task.due_date !== next.due_date) void store.commitOps([{kind: 'task.set', group: 'due', id, opId: newOpId(), at: Date.now(), base: store.getTask(id)?.seq ?? task.seq, value: {due_date: next.due_date ?? null}}]);
    });
    // Focus follows the line, with the committed text in the field (the saved title may not have reached the store).
    followLine(id, next.do_unit ?? 'day', next.do_date ?? null, text);
  }
  function changePlace(next: TuPlace, newFolder?: Extract<TuOp, {kind:'folder.put'}>) {
    if (store.readOnly) return;
    if (preview) { commitThenMove(next, newFolder); return; }
    const original = origin.current ?? place();
    const prior = place();
    const task = store.getTask(id);
    if(task&&next.folder_id===task.folder_id&&next.do_date!==prior.do_date&&flows?.move(task,{do_unit:next.do_unit,do_date:next.do_date,do_time:next.do_time??null}))return;
    override.current = next;
    if (newFolder) pendingFolder.current = newFolder;
    else if (prior.folder_id !== next.folder_id) pendingFolder.current = null;
    if (task) {
      if (newFolder) {
        void store.commitOps([newFolder, {kind: 'task.set', id, opId: newOpId(), at: Date.now(), group: 'folder',
          value: {folder_id: next.folder_id}, base: task.seq}]);
        pendingFolder.current = null;
      } else if (prior.folder_id !== next.folder_id) void store.setFolder(id, next.folder_id);
      if (prior.do_date!==next.do_date || prior.do_unit!==next.do_unit || prior.do_time!==next.do_time)
        void store.moveTask(id,{do_date:next.do_date,do_unit:next.do_unit,do_time:next.do_unit==='day'?next.do_time??null:null},next.sort_key,localToday());
      if(prior.due_date!==next.due_date)void store.commitOps([{kind:'task.set',group:'due',id,opId:newOpId(),at:Date.now(),
        base:task.seq,value:{due_date:next.due_date??null}}]);
    } else if (field.current?.value) ensureFolder();
    keys.refreshPlace();
    const labels:{sheet:PropertySheet;label:string}[]=[];
    if (original.do_date!==next.do_date || original.do_unit!==next.do_unit || original.do_time!==next.do_time)
      labels.push({sheet:'day',label:whenLabel({...next,do_time:next.do_time??null})});
    if(original.due_date!==next.due_date)labels.push({sheet:'due',label:next.due_date?'마감 '+dayLabel(next.due_date):'마감일 없음'});
    if (original.folder_id !== next.folder_id) labels.push({sheet:'folder',label:newFolder?.row.title ?? pendingFolder.current?.row.title ??
      store.getFolders().find(folder => folder.id === next.folder_id)?.title ?? '폴더 없음'});
    setHints(labels);
    restoreFocus();
  }
  function openProperty(sheet:PropertySheet){
    // 줄 쓰기 v2.1: on the preview board the time before the title opens the 날짜 panel (Codex P3).
    if (preview && v21.current) { restoreFocus(); begin(); v21.current.openDate(); return; }
    restoreFocus();begin();setRequestedSheet(prior=>({sheet,key:prior.key+1}));
  }
  function openBlankWhen() {
    const el = field.current;
    commitBlankForWhen({
      hasRow: !!row,
      preview,
      readOnly: store.readOnly,
      text: el?.value ?? '',
      commit: () => {
        if (!el) return;
        keys.commitComposition(el);
        el.blur();
        if (editing.current) end();
      },
      hasSavedRow: () => !!store.getTask(id),
      askWhen: () => {
        const from = shell.current;
        return !!from && !from.dispatchEvent(new CustomEvent('tu-open-when', { bubbles: true, cancelable: true, detail: { id } }));
      },
      openDay: () => openProperty('day'),
    });
  }
  function createFolder(title: string) {
    const folders = store.getFolders();
    const existing = folders.find(folder => !folder.deleted_at && normalizedFolder(folder.title) === normalizedFolder(title));
    if (existing) { changePlace({...place(), folder_id: existing.id}); return; }
    const id = newFolderId();
    const last = folders.reduce<string | null>((k, f) => k === null || k < f.sort_key ? f.sort_key : k, null);
    const sort_key = keyBetween(last, null, store.deviceId.slice(-2)) ?? (last || 'U');
    changePlace({...place(), folder_id: id}, {kind: 'folder.put', id, row: {title, sort_key}, opId: newOpId(), at: Date.now()});
  }
  function openRuleEditor(button: HTMLButtonElement) {
    keys.afterComposition(()=>{
      try{setRepeatDraft(draftFromLine(store,id,field.current?.value??'',place()));setRepeatError('');}
      catch(e){setRepeatError(e instanceof Error?e.message:'반복을 열 수 없습니다.');}
    },()=>{
      finishingForRepeat.current=true;
      try{button.focus({preventScroll:true});}finally{finishingForRepeat.current=false;}
    });
  }
  const props=place();
  const timeText = preview && !props.parent_id
    ? formatTaskListTimeLabel(
      { id, do_unit: props.do_unit, do_date: props.do_date, do_time: props.do_time ?? null, own_values: row?.own_values ?? null },
      store.getTimeBlocks?.(),
      localToday(),
    )
    : (props.do_time ? props.do_time.slice(0, 5) : null);
  // B 1단계 (mockup B ⑥ '초안 화 19:00 · 수 19:00'): a subtask's time pieces from today on (slotPiecesText).
  const subSlots=preview && props.parent_id ? slotPiecesText({id,do_unit:props.do_unit,do_date:props.do_date,do_time:props.do_time??null},store.getTimeBlocks?.()??[],localToday()) : null;
  // 핵심 줄 A (preview): the time is no longer above the title; it is the [언제] pill at the right end (RowWhen below).
  const timeButton=!preview && !hints.some(h=>h.sheet==='day') && !props.parent_id && timeText ? <button type="button" onMouseDown={e=>e.preventDefault()}
    onClick={()=>openProperty('day')}>{timeText}</button> : null;
  const folderTag = todayOrder ? todayOrder.folderTag(props.folder_id) : tag;
  const tagged=!!folderTag && !!row && !props.parent_id;
  // 다음 묶음 C: a percent recorded without a goal (the record window, or an older task) shows small after the time ('· 40%').
  const pctSmall=preview ? smallPercent(row) : null;
  const pctNote=pctSmall!==null ? <span data-v4-line-pct="">{timeButton ? ' · ' : ''}{pctSmall}%</span> : null;
  // 일정 줄 2a: an 일정's pill is purple (LineWhenEnd reads the row); with no day it is a 소제목.
  const rowEvent=row && isEvent(row) ? {end:eventEnd(row)} : null;
  // A past 일정 is faint on its day and after (never 밀림): its last day is before today.
  const eventPast=!!rowEvent && props.do_unit==='day' && !!props.do_date && (rowEvent.end ?? props.do_date)<localToday();
  // V12-3: a line dated before today (the past view): an open one shows 밀림; its date is not changed here (no chips).
  const pastLine=preview && props.do_unit==='day' && !!props.do_date && props.do_date<localToday();
  // 핵심 줄 A: [반복·알림 icons][언제 pill] at the right end (LineWhenEnd). A blank writing line (no row yet) shows the
  // time its place already holds, or the 언제 pill once text is typed so the 언제 창 (and 종류) is reachable while writing.
  const blankTime=preview && !row && !props.parent_id && !hints.some(h=>h.sheet==='day') ? timeText : null;
  const blankPill=preview && !row && !props.parent_id && !store.readOnly && !pastLine && blankTyped;
  const rowEnd=preview && (row || blankTime || blankPill) ? <LineWhenEnd store={store} id={id} row={row} past={pastLine} openDay={openBlankWhen}
    blankHasText={blankPill}
    at={{do_unit:props.do_unit,do_date:props.do_date,do_time:props.do_time??null,due_date:props.due_date??null,parent_id:props.parent_id??null}}
    list={listUnit===undefined && listDay===undefined ? null : {unit:listUnit,date:listDay}} time={props.parent_id ? null : timeText} subSlots={subSlots} /> : null;
  // 기록 종류 v3 (preview): a task with a goal, or an older one with a percent, shows the ring and the chip (RecordSlots).
  const goalSet = !!row && !!(row.own_values as {goal?: unknown} | null)?.goal;
  const recordLine = preview && !!row && recordTask(row);
  // P2: an 이정표 shows its flag and no 끝냄 (model/task-base milestoneFlag); a done one (older data) can still be reopened.
  // 일정 줄 2a: an 일정 shows the two-tone calendar; tapping it opens 언제 (it has no 끝냄).
  // 일정 줄 2a: the calendar mark opens the 언제 창 like the pill (LineWhenEnd askWhen: the same event, inline so the
  // first load does not carry LineWhenEnd); the old date sheet where no TaskActions takes it.
  // Codex FIX 13: a 소제목 (an 일정 with no day) draws no mark, only its place.
  const mark = row && isHeading(row) ? <span className={styles.mark} aria-hidden="true" data-event-heading-mark="" />
    : rowMark(row) === 'event' ? <EventMark className={styles.mark} disabled={store.readOnly} onOpen={pastLine ? undefined : () => {
      const from = shell.current;
      if (!from || from.dispatchEvent(new CustomEvent('tu-open-when', { bubbles: true, cancelable: true, detail: { id } }))) openProperty('day');
    }} />
    : checkless(row) ? <BaseDayMark className={styles.mark} />
    : <button type="button" data-tu-check="" aria-label={taskActionLabel(row?.title, row?.status === 'done' ? '끝냄 취소' : '끝내기')} aria-pressed={row?.status === 'done'} data-record-wait={recordLine ? 't' + id : undefined}
    className={styles.mark} disabled={!row || store.readOnly} onPointerDown={ownPressDown} onClick={e => { if (!ownPress(e)) return; end(); if (!row) return; const done = row.status !== 'done', title = row.title, day = localToday();
          // B 1단계: finishing empties the time still ahead; the notice says so ('남은 시간 1칸(…)은 비웠어요') and stays (quiet).
          const freed = done && preview ? finishFreedText(id, store) : null;
          // fix1 P1-6: a 하위 할 일 always gets its 끝내기 막대 (sub-finish-entry subFinish's rule), freed time or not.
          const quiet = !!freed && !props.parent_id;
          // today-v4 D: "“X”를 끝냈어요 · 되돌리기" for 5 s (undoing it offers 다시 끝내기). 끝낼 때 한 줄 v2: a check may get the 미니바 instead
          // (다음 묶음 C①: a 하위 할 일 too; its last one asks to end the task above — in the notice when the freed time keeps it quiet).
          void store.setDone(id, done, day).then(() => {
            if (done && row.folder_id) offerReview?.({ target: 'task', id, day, open: false });
            if (preview && title.trim()) snack(subDoneSnack(store, id, done, parentDoneSnack(store, id, title, done, { text: doneText(title, done), ...(freed ? { sub: freed } : {}), undo: 'last', redoDone: done ? id : undefined,
            ...(done ? { finish: quiet ? { quiet: true } as const : { taskId: id, day } } : {}) }))); }); }}>
        <span aria-hidden="true">{row?.status === 'done' ? '✓' : ''}</span>
      </button>;
  const v21Context: V21Context | null = preview ? { id, store, row, actions, keys, field, shell, chosenHost, override,
    pendingFolderTitle: () => pendingFolder.current?.row.title ?? null,
    startKind, nested, board: showBar && !pastLine, writingNew: writingNew.current,
    place, restoreFocus, changePlace: next => changePlace(next), createFolder, openRuleEditor, setRepeatError,
    maxDay: row ? flows?.limit(row) : undefined, onAnchor: row?.folder_id && flows ? () => flows.openRun(row.folder_id!, 'anchor') : undefined, blankPlaceholder,
    clearLeaving: () => { leavingTitle.current = null; }, isEditing: () => editing.current } : null;
  const titleField = <textarea ref={field} data-tu-title={id} data-tu-blank={!row} defaultValue={initialTitle.current} rows={1}
        className={styles.title} aria-label={row ? '할 일 제목' : '새 할 일'} placeholder={row ? undefined : blankPlaceholder ?? '할 일 쓰기'}
        readOnly={store.readOnly} onFocus={begin} onClick={begin}
        onInput={event => {
          const el = event.currentTarget;
          if (!editing.current && document.activeElement !== el) {
            el.value = store.getTask(id)?.title ?? ''; fitText(el); return;
          }
          if (!row) setBlankTyped(!!el.value.trim());
          if (el.value) ensureFolder();
          const native = event.nativeEvent as InputEvent;
          keys.input(el, native.isComposing, native.inputType);
        }}
        onKeyDown={keys.key} onPaste={event => { if (event.clipboardData.getData('text/plain')) ensureFolder(); keys.paste(event); }}
        onCompositionStart={keys.compositionStart} onCompositionEnd={event => { if (!row) setBlankTyped(!!event.currentTarget.value.trim()); keys.compositionEnd(event.currentTarget); }} />;
  const writeTap = !row && !store.readOnly ? writeLineTap(field, () => document.activeElement) : undefined;
  return <div ref={shell} className={styles.line} data-tu-line={id} data-tu-sub={preview && props.parent_id ? '' : undefined}
    data-event={rowEvent ? '' : undefined} data-event-heading={row && isHeading(row) ? '' : undefined} data-event-past={eventPast ? '' : undefined} onBlur={event => {
    if (editing.current && !finishingForRepeat.current && !finishingFolder.current && !(event.relatedTarget instanceof Node && shell.current?.contains(event.relatedTarget))) {
      if (forgetFolderInput.current && event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-v4-folder-menu-open]')) {
        void finishForFolder().catch(() => snack({ text: '입력한 줄을 저장하지 못했어요. 다시 눌러 주세요.' }));
      } else end();
    }
  }}>
    <div className={styles.main + (preview ? ' ' + v4.main5 + (pctNote ? ' ' + v4.mainTimed : '') : '') + (row?.status === 'done' && !rowEvent ? ' ' + styles.complete : row?.status==='skipped' && !rowEvent?' '+styles.skipped:'')}
      data-v4-done={preview && row?.status === 'done' ? '' : undefined}
      data-v4-skipped={preview && row?.status === 'skipped' ? '' : undefined} {...writeTap}>
      {recordLine ? <Suspense fallback={mark}><RecordSlot part="ring" store={store} id={id} disabled={store.readOnly} onBefore={end} /></Suspense> : mark}
      {preview ? <div className={v4.titleCol + (pctNote ? ' ' + v4.titleColTimed : '')} data-v4-title-col="">
        {pctNote && <div className={v4.timeAbove} data-v4-time-above="">{pctNote}</div>}
        {titleField}
        {tagged && <span data-v4-folder-tag="">{folderTag}</span>}
        {donePending && <div className={v4.donePending} data-tu-done-pending={donePending}><i className={v4.donePendingDot} aria-hidden="true" />{donePending === 'sending' ? '저장하는 중…' : '연결되면 저장돼요'}</div>}
      </div> : titleField}
      <span className={styles.tag}>{hints.map(({sheet,label})=><button key={sheet} type="button" onMouseDown={e=>e.preventDefault()}
          onClick={()=>openProperty(sheet)}>→ {label}</button>)}
        {row?.status==='skipped' && '안 함'}
        {preview ? <>
          <span ref={chosenHost} className={styles.chosen} />
          {/* Preview (11/26): no right-side %/record badge; progress/record entry lives on the left ring and meta line. */}
          {/* 하는 중 모델 v2 (12/1): a 하는 중 on a past day is never 밀림; it reads 지난 계획 in grey. */}
          {pastLine && row?.status==='open' && !rowEvent && (isOpenOngoing(row) ? <span className={v4.pastPlan} data-v4-past-plan="">지난 계획</span>
              : hasBlockAhead(id, store.getTimeBlocks?.() ?? [], localToday()) ? null : <span className={v4.late} data-v4-late="">밀림</span>)}
          {rowEnd}
          {fresh && row && !goalSet && !recordLine && <Suspense fallback={null}><RecordSlot part="suggest" store={store} id={id} onDone={hideSuggest} /></Suspense>}
        </> : <>
        {row?.status==='open' && row.percent>0 && row.percent+'%'}
        {timeButton}
        {showBar && !hints.some(h=>h.sheet==='due') && props.due_date && <button type="button" onMouseDown={e=>e.preventDefault()}
          onClick={()=>openProperty('due')}>마감 {dayLabel(props.due_date)}</button>}</>}
      </span>
      <button type="button" className={styles.menu} data-tu-handle="" aria-label={taskActionLabel(row?.title, '메뉴')} disabled={!row || store.readOnly}
        onClick={() => { end(); actions.menu(id); }}>{preview ? '⋯' : '…'}</button>
    </div>
    {/* 옮기기 v2 (preview, PC with a mouse): the ⋮⋮ grip at the line's left edge drags it; hidden on touch screens. */}
    {preview && !store.readOnly && <span data-tu-grip="" aria-hidden="true">⋮⋮</span>}
    {row && <button type="button" className={styles.selectLine} data-tu-select-line="" aria-label={row.title+' 선택'} aria-pressed="false">✓</button>}
    {titleLimited && <p className={styles.limit} role="status">할 일 제목은 2,000자까지 씁니다.</p>}
    {repeatError && <p role="status">{repeatError}</p>}
    {(row?.memo != null || openMemo || memoFocus) && <div>
      <MemoBox id={id} store={store} memo={row?.memo ?? null} open={openMemo}
        place={place} onEditing={active => {
          if (active) { end(); setMemoFocus(true); }
          actions.editing(id, active);
        }}
        close={() => { setMemoFocus(false); actions.closeMemo(id); }} />
    </div>}
    {/* 줄 쓰기 v2.1 (preview accounts): the hint, the line's kind and the board above the keyboard, sub-task lines included. */}
    {v21Context && <Suspense fallback={null}><LineV21 handle={v21} ctx={v21Context} /></Suspense>}
    {!preview && showBar && !props.parent_id && !pastLine && <PropertyBar maxDay={row&&flows?.limit(row)} onAnchor={row?.folder_id&&flows?()=>flows.openRun(row.folder_id!,'anchor'):undefined} key={requestedSheet.key} initialSheet={requestedSheet.sheet}
      when={{...props,do_time:props.do_time??null}} due={props.due_date??null} folderId={props.folder_id} folders={store.getFolders()}
      onDay={when=>changePlace({...place(),...when})} onDue={dueAllowed(row)?due_date=>changePlace({...place(),due_date}):undefined}
      onRepeat={openRuleEditor}
      onFolder={folder => changePlace({...place(), folder_id: folder})} createFolder={createFolder}
      close={() => { restoreFocus(); setShowBar(false); }} done={() => field.current?.blur()} />}
    {repeatDraft && <RuleEditor draft={repeatDraft} minDay={localToday()} close={()=>setRepeatDraft(null)}
      save={draft=>createFromLine(store,id,draft,keys.currentInput())}/>}
  </div>;
});
