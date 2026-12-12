'use client';
// 끝낼 때 한 줄 v2 · 내 할 일 미니바 (preview accounts, lazy chunk with D4Snackbar). After one check on this device a 56px bar
// rises above the tab bar (PC: the list column's bottom-right, 440px) in place of the "끝냈어요 · 되돌리기" notice:
//   장보기 끝냈어요 · 어땠어요?                 되돌리기 ✕
//   [수월] [적당] [힘듦]   [✎ 한 줄]
// The check is already done when it shows; nothing here blocks it. Rules: lib/flow/task-unit/compute/finish-prompt.ts.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  decideFinishPrompt, FINISH_BAR_MS, FINISH_CHOSEN_MS, FINISH_FEEL_WRITE, FINISH_FEELS, FINISH_NOTE_PLACEHOLDER, finishArrowIndex,
  FINISH_SAVE_FAILED, finishCurrentFields, finishEnterSaves, finishFeelLabel, finishNoteFields, finishNoteOp, finishPlacement, finishStorage, finishTypedNoteOp,
  finishUndoNoteOp, runFinishUndo,
  readFinishAsk, readFinishMemory, writeFinishAsk, type FinishClock, type FinishFeel, type FinishMemory, type FinishStorage,
} from '../../../../lib/flow/task-unit/compute/finish-prompt';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { PROGRESS_NOTES_WRITE, recordLimit } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { NoteOp } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { openSaveStatus, type Snack } from './preview-context';
import { SAVE_STATUS_LABEL, SEND_UNKNOWN_TEXT, SEND_WAITING_TEXT, startSendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { useSendPhase } from './use-send-phase';
import { keyboardInset } from './reveal';
import { nextTaskOffered } from '../../../../lib/flow/task-unit/actions/next-task';
import { AFTER_WRITE } from '../../../../lib/flow/task-unit/model/task-after';
import { openNextTask } from './after/next-task-event';
import { allSubsDoneText, lastSubParent, PARENT_FINISH_LABEL } from '../../../../lib/flow/task-unit/actions/parent-done';
import { finishParent } from './sub-finish';
import type { FootprintToast } from '../../../../lib/flow/task-unit/compute/reward';
import rw from '../reward/Reward.module.css';
import s from './FinishBar.module.css';
import {
  FLOW_NOTE_MAX, FLOW_NOTE_PEN, FLOW_NOTE_PLACEHOLDER, FLOW_NOTE_PUBLIC_LABEL, FLOW_NOTE_PUBLIC_WIDE, FLOW_NOTE_SAVE, FLOW_NOTE_SAVE_PUBLIC, FLOW_FOLLOW_COUNT, FLOW_LINE_COPY, FLOW_NOTES_WRITE, WHAT_IS_PUBLIC_TITLE, flowBarSub, flowStepOf,
  notesPublicOn, type FlowStepOrigin,
} from '../../../../lib/flow/task-unit/flow/loopa';
import { REVIEW_CONTACT_WARNING, reviewContacts, stripReviewContacts } from '../../../../lib/flow/task-unit/flow/review-contact';
import { flowLineText } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import { followDeviceStore, pendingFollowCount, settleFollowCount } from '../../../../lib/flow/task-unit/flow/follow-sheet';
import { useFlows } from '../flows/FlowContext';
import { changeFlowLine, myFlowLinesChanged, rememberFlowNote, unpublishAfterUndo, useFlowNotesCall, type FlowNotesCall } from '../loopa/notes-client';
import { WhatIsPublicSheet } from '../loopa/WhatIsPublic';

export type FinishBarTarget = { taskId: string; day: string; title: string; undo: { firstOpId: string }; redoDone?: string; footprint?: FootprintToast;
  /** 다음 묶음 C① · C④: a 하위 할 일's bar names the task above (its record keeps this); `last` asks to end that task too. */
  parent?: { id: string; title: string; last: boolean } };
/** How the bar went: 'ignored' counts toward the day's 3 (4 s, × or Esc with nothing chosen); the others do not. */
export type FinishBarEnd = 'ignored' | 'closed' | 'undone';

/** The check's own undo target: given, or the command just made (store.peekUndo) when it is this task's alone. */
export function finishUndoTarget(store: Pick<TuStore, 'peekUndo'>, taskId: string, undo: Snack['undo']): { firstOpId: string } | null {
  if (undo && undo !== 'last') return undo;
  if (undo !== 'last') return null;
  const last = store.peekUndo?.();
  return last?.firstOpId && last.ids.length === 1 && last.ids[0] === taskId ? { firstOpId: last.firstOpId } : null;
}

/**
 * What one notice with `finish` does (D4Snackbar): the bar's target when it shows, and the next burst clock. It shows only
 * for a live, done task on a writable store that keeps notes on this device, with the check's own undo target. 다음 묶음
 * C①: a 하위 할 일 under a live task gets it too, naming that task.
 */
export function planFinishBar(store: TuStore, snack: Snack, clock: FinishClock, options: {
  now?: number; storage?: FinishStorage | null; fallback?: FinishMemory | null; writeNotes?: boolean;
  /** 따라 하기 고리 A (c, FLOW_NOTES_WRITE): a Flow step's check is not held back by '그날 세 번 무시하면 그날 끔'. */
  flowStep?: (taskId: string) => boolean;
} = {}): { clock: FinishClock; burst: boolean; target: FinishBarTarget | null; memory: FinishMemory } {
  const f = snack.finish, now = options.now ?? Date.now(), storage = options.storage === undefined ? finishStorage() : options.storage;
  const quiet = !f || 'quiet' in f;
  const task = !f || 'quiet' in f ? undefined : store.getTask(f.taskId);
  const day = f && !('quiet' in f) ? f.day : localToday(new Date(now));
  const undo = task ? finishUndoTarget(store, task.id, snack.undo) : null;
  const above = task?.parent_id ? store.getTask(task.parent_id) : undefined;
  const canSave = !!task && !task.deleted_at && (task.parent_id === null || (!!above && !above.deleted_at)) && task.status === 'done' && !store.readOnly &&
    store.durable !== false && (options.writeNotes ?? PROGRESS_NOTES_WRITE) && !!undo;
  const d = decideFinishPrompt(readFinishMemory(storage, store.owner) ?? options.fallback ?? null, clock,
    { now, day, quiet, ask: readFinishAsk(storage, store.owner), canSave });
  const parent = above ? { id: above.id, title: above.title.trim() || '위 할 일', last: lastSubParent(store.getTasks(), task!.id)?.id === above.id } : null;
  const show = d.show || (!!task && !quiet && !d.burst && canSave && readFinishAsk(storage, store.owner) && !!options.flowStep?.(task.id));
  return { clock: d.clock, burst: d.burst, memory: d.memory,
    target: show && task && undo ? { taskId: task.id, day, title: task.title.trim() || '할 일', undo, ...(snack.redoDone ? { redoDone: snack.redoDone } : {}),
      ...(parent ? { parent } : {}) } : null };
}

type Mode = 'chips' | 'write';

// Check the whole draft and the actual public copy. Filtering invisible characters or
// cutting at 80 can expose a match that was not present in the original text.
function draftContacts(text: string) {
  const hits = reviewContacts(text);
  if (hits.length) return { text, hits };
  const body = flowLineText(text, FLOW_NOTE_MAX)?.body;
  if (!body || body === text) return null;
  const projected = reviewContacts(body);
  return projected.length ? { text: flowLineText(text, text.length)!.body, hits: projected } : null;
}

export const FINISH_CHECK_FAILED = '끝낸 표시를 저장하지 못했어요';
/** The server kept another device's line (kept-other): the held card in 저장 상태 shows both texts; no blind retry. */
export const FINISH_NOTE_CONFLICT = '다른 기기에서 먼저 쓴 한 줄이 있어요.';
const clipNote = (text: string) => text.length > 40 ? text.slice(0, 40) + '…' : text;
const focusVisible = (el: EventTarget) => { try { return el instanceof Element && el.matches(':focus-visible'); } catch { return false; } };
type Timer = { left: number; since: number; handle: ReturnType<typeof setTimeout> | null; done: () => void };

export type FinishNotePutOp = Extract<NoteOp, { kind: 'note.put' }>;
export type FinishNoteWaitOutcome = 'confirmed' | 'rejected' | 'conflict' | 'waiting';

/** Waits for a committed completion-note op to be confirmed (200), conflicted (kept-other), rejected (400 -> held), or paused/offline ('waiting'). */
export function waitForFinishNoteOutcome(
  store: Pick<TuStore, 'sendState' | 'localOpState' | 'isRejected' | 'subscribeStatus' | 'getHeld'> & Partial<Pick<TuStore, 'subscribe' | 'getCommandReceipt'>>,
  opId: string,
  taskId: string,
  timeoutMs = 15_000,
  cmdId?: string | null,
): Promise<FinishNoteWaitOutcome> {
  const evaluate = (): FinishNoteWaitOutcome | null => {
    if (cmdId && typeof store.getCommandReceipt === 'function') {
      const receipt = store.getCommandReceipt(cmdId);
      if (receipt === 'applied' || receipt === 'noop') return 'confirmed';
      if (receipt === 'kept-other') return 'conflict';
      if (receipt === 'rejected') return 'rejected';
      if (receipt === 'unknown') return 'waiting';
    }
    if (store.isRejected?.([opId])) return 'rejected';
    const held = store.getHeld?.() ?? [];
    if (held.some(cmd => !cmd.previousEpoch && cmd.ops.some(op => op.opId === opId))) return 'rejected';
    if (typeof store.sendState !== 'function') return 'confirmed';
    const st = store.sendState([taskId]);
    if (st === 'waiting' || st === 'unknown') return 'waiting';
    if (typeof store.localOpState === 'function') {
      if (store.localOpState(opId) === null) return 'confirmed';
      if (st === 'sent') return 'confirmed';
      return null;
    }
    return st === 'sent' ? 'confirmed' : null;
  };

  const immediate = evaluate();
  if (immediate) return Promise.resolve(immediate);

  return new Promise<FinishNoteWaitOutcome>(resolve => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let unsubStatus: (() => void) | undefined;
    let unsubStore: (() => void) | undefined;
    const finishWait = (outcome: FinishNoteWaitOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      unsubStatus?.();
      unsubStore?.();
      resolve(outcome);
    };
    const check = () => {
      const next = evaluate();
      if (next) finishWait(next);
    };
    if (typeof store.subscribeStatus === 'function') unsubStatus = store.subscribeStatus(check);
    if (typeof store.subscribe === 'function') unsubStore = store.subscribe(check);
    check();
    if (done) return;
    poll = setInterval(check, 50);
    timer = setTimeout(() => finishWait('waiting'), timeoutMs);
  });
}

export type FinishNoteSubmitResult =
  | { status: 'noop' }
  | { status: 'confirmed' | 'waiting'; written: string; had: string; wasRetry: boolean }
  | { status: 'rejected'; opId: string | null; failedOp: FinishNotePutOp | null }
  | { status: 'conflict'; opId: string | null; failedOp: FinishNotePutOp | null };

/**
 * next14c r3 #1: Submits a completion note and awaits its server receipt.
 * A retry sends the current input with the failed command's expected version and other fields.
 * - A prior feel choice is never stripped on retry.
 * - If another device saved a note in the meantime, the server returns `kept-other` (no overwrite) and the held note
 *   comparison card stays intact with both texts.
 * - The store reconciles held cards on acknowledgement, including when this bar has closed.
 */
export async function submitFinishNote(
  store: TuStore,
  params: {
    taskId: string;
    day: string;
    text: string;
    feelWrite: boolean;
    legacyExt?: unknown;
    failedOp?: FinishNotePutOp | null;
    lastFailedOpId?: string | null;
    force?: boolean;
    timeoutMs?: number;
  },
): Promise<FinishNoteSubmitResult> {
  const {
    taskId,
    day,
    text,
    feelWrite,
    legacyExt,
    failedOp = null,
    lastFailedOpId = null,
    force = false,
    timeoutMs,
  } = params;

  const had = typeof store.getSavedNote === 'function'
    ? store.getSavedNote('task', taskId, day).text
    : (finishCurrentFields(store.getRecordNotes(), taskId, day, legacyExt).note ?? '');

  const heldList = store.getHeld?.() ?? [];
  const matchedHeld = lastFailedOpId
    ? heldList.find(cmd => !cmd.previousEpoch && cmd.ops.length === 1 && cmd.ops[0].opId === lastFailedOpId)
    : undefined;
  const origOp: FinishNotePutOp | null = failedOp
    ?? (matchedHeld?.ops[0]?.kind === 'note.put' ? matchedHeld.ops[0] : null);

  let op: FinishNotePutOp;
  if (origOp) {
    const clean = finishNoteFields({}, { note: text }, false).note ?? '';
    if (!clean) return { status: 'noop' };
    op = {
      ...origOp,
      opId: newOpId(),
      at: Date.now(),
      values: { ...origOp.values, note: clean },
    };
  } else {
    const built = finishNoteOp(store.getRecordNotes(), taskId, day, { note: text }, { feelWrite, legacyExt, force: force || Boolean(lastFailedOpId) });
    if (!built || built.kind !== 'note.put') return { status: 'noop' };
    op = built;
  }

  const written = op.values.note ?? '';
  let cmdId: string | null = null;
  try {
    if (typeof store.commitRecordCommands === 'function' && store.durable !== false) {
      const ids = await store.commitRecordCommands([[op]]);
      cmdId = ids[0] ?? null;
    } else {
      await store.commitOps([op]);
    }
  } catch {
    return { status: 'rejected', opId: lastFailedOpId, failedOp: origOp ?? op };
  }

  if (store.getStatus?.().stopped && typeof store.retrySync === 'function') {
    try { await store.retrySync(); } catch { /* outcome evaluated below */ }
  }

  const outcome = await waitForFinishNoteOutcome(store, op.opId, taskId, timeoutMs, cmdId);
  if (outcome === 'conflict' || outcome === 'rejected') {
    return { status: outcome, opId: op.opId, failedOp: origOp ?? op };
  }

  return { status: outcome, written, had, wasRetry: Boolean(origOp) };
}

export function FinishBar({ store, target, feelWrite = FINISH_FEEL_WRITE, afterWrite = AFTER_WRITE, showInList, end, engaged, notice, initialMode = 'chips', initialError = '',
  loopa = { write: FLOW_NOTES_WRITE, public: notesPublicOn() } }: {
  store: TuStore; target: FinishBarTarget; feelWrite?: boolean;
  /** 따라 하기 고리 A (c): FLOW_NOTES_WRITE and the public switch (tests turn them on). */
  loopa?: { write: boolean; public: boolean };
  showInList?: () => void;
  /** 이어진 일: '+ 다음 할 일' opens NextTaskSheet straight away (12/5: no chip step). */
  afterWrite?: boolean;
  /** The bar is gone; D4Snackbar unmounts it and keeps the day's count. */
  end: (how: FinishBarEnd) => void;
  /** A chip or the line was used: the ignore streak starts over. */
  engaged: () => void;
  /** A short notice in the usual snackbar spot (한 줄을 남겼어요., 되돌렸어요 · 다시 끝내기, 저장하지 못했어요.). */
  notice: (s: Snack) => void;
  initialMode?: Mode;
  initialError?: string;
}) {
  const { taskId, day } = target;
  // 따라 하기 고리 A (c): a task from a received Flow's step. Null (the bar as before) unless FLOW_NOTES_WRITE gave the call.
  const notesCall = useFlowNotesCall();
  const flowImports = useFlows()?.imports;
  const [origin] = useState<FlowStepOrigin | null>(() => (notesCall && loopa.write ? flowStepOf(flowImports, store.getTask(taskId)) : null));
  const pubOn = !!origin && loopa.write && loopa.public;
  const [pub, setPub] = useState(false);
  const [whatOpen, setWhatOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [chosen, setChosen] = useState<FinishFeel | null>(null);
  const [paused, setPaused] = useState(false);
  const [timerKey, setTimerKey] = useState(0);
  const [timerMs, setTimerMs] = useState(FINISH_BAR_MS);
  const [dock, setDock] = useState<CSSProperties | undefined>(undefined);
  const root = useRef<HTMLElement>(null), input = useRef<HTMLInputElement>(null);
  const over = useRef({ hover: false, focus: false }), composing = useRef(false), draft = useRef<string | null>(null);
  const timer = useRef<Timer | null>(null), ended = useRef(false), touched = useRef(false);
  const live = useRef({ mode, chosen, publish: false }); live.current = { mode, chosen, publish: pubOn && pub };
  const legacyExt = () => store.getDayRecords(taskId).find(r => !r.deleted_at && r.day === day)?.ext;
  const fields = () => finishCurrentFields(store.getRecordNotes(), taskId, day, legacyExt());
  const [hasNote, setHasNote] = useState(() => !!fields().note);
  const [draftText, setDraftText] = useState(() => fields().note ?? '');
  const [saving, setSaving] = useState(false);
  // A save that failed keeps the bar and the typed text, with the reason in the bar itself (not a notice that can be replaced).
  const [error, setError] = useState(initialError);
  const busy = useRef(false), failed = useRef(Boolean(initialError)), lastFailedOpId = useRef<string | null>(null);
  // r3 #1: the failed write's original command (base version, feel and text), resent as is by [다시 시도].
  const failedOpRef = useRef<FinishNotePutOp | null>(null);
  // The server kept another device's line: nothing is resent from here; the held card in 저장 상태 has both texts.
  const conflicted = useRef(false);
  // 저장 믿음 (12/1): the check (and what this bar writes for the task) on its way to the server. A rejection or a wait shows
  // in the bar with 저장 상태, and the bar stays until it is closed.
  const [watch] = useState(() => startSendWatch(store, [taskId], target.undo.firstOpId));
  const phase = useSendPhase(store, watch);
  const trouble = phase === 'failed' ? FINISH_CHECK_FAILED : phase === 'waiting' ? SEND_WAITING_TEXT : phase === 'unknown' ? SEND_UNKNOWN_TEXT : '';

  function commit(op: TuOp | null, report = true): Promise<boolean> {
    if (!op) return Promise.resolve(true);
    return store.commitOps([op]).then(() => true, () => { if (report) notice({ text: FINISH_SAVE_FAILED }); return false; });
  }
  function saveFailed(conflict = false) { failed.current = true; setMode('write'); setError(conflict ? FINISH_NOTE_CONFLICT : FINISH_SAVE_FAILED); }
  function stopTimer() { const t = timer.current; if (t?.handle) clearTimeout(t.handle); timer.current = null; }
  function runTimer() {
    const t = timer.current;
    if (!t || t.handle || held()) return;
    t.since = Date.now();
    t.handle = setTimeout(() => { if (timer.current === t) { timer.current = null; t.done(); } }, t.left);
  }
  function startTimer(ms: number, done: () => void) {
    stopTimer();
    timer.current = { left: ms, since: Date.now(), handle: null, done };
    setTimerMs(ms); setTimerKey(k => k + 1);
    runTimer();
  }
  /** A mouse over the bar holds the timer (PC); so does keyboard focus inside it until a chip or the line is used. A tap does not. */
  function held() { return over.current.hover || (over.current.focus && !touched.current); }
  function hold(kind: 'hover' | 'focus', on: boolean) {
    over.current[kind] = on;
    const t = timer.current, stop = held();
    setPaused(stop);
    if (!t) return;
    if (stop && t.handle) { clearTimeout(t.handle); t.handle = null; t.left = Math.max(0, t.left - (Date.now() - t.since)); }
    else if (!stop) runTimer();
  }
  function finish(how: FinishBarEnd) {
    if (ended.current) return;
    ended.current = true; stopTimer();
    // A Flow step's bar is never one of the day's three ignores (REQ c v1.1).
    end(origin && how === 'ignored' ? 'closed' : how);
  }
  function touch() { if (!touched.current) { touched.current = true; engaged(); setPaused(held()); } }
  /** × · Esc · a swipe: nothing chosen is one ignore; after a chip or a line it just closes. */
  function dismiss() {
    // ✕ after a failed save closes without another try (the user saw the failure and chose to close).
    if (live.current.mode === 'write' && !failed.current) {
      const current = input.current?.value ?? draft.current ?? draftText;
      if (current.trim()) { void saveLine(); return; }
    }
    finish(touched.current ? 'closed' : 'ignored');
  }
  function pickFeel(feel: FinishFeel) {
    if (!feelWrite || ended.current) return;
    touch();
    setChosen(feel);
    void commit(finishNoteOp(store.getRecordNotes(), taskId, day, { feel }, { feelWrite, legacyExt: legacyExt() }));
    startTimer(FINISH_CHOSEN_MS, () => finish('closed'));
  }
  function openLine() {
    if (ended.current) return;
    touch(); stopTimer();
    // Rendered and focused inside the tap, so a phone opens its keyboard.
    flushSync(() => setMode('write'));
    input.current?.focus({ preventScroll: true });
  }
  /** Only the public button publishes. With the switch on, Enter leaves the draft open.
   * Empty input cannot be saved (next14c 2차 E). HTTP 400 or local failure keeps the bar open with the original text,
   * '저장하지 못했어요.' and [다시 시도][✕] (next14c r2 #6E). */
  async function saveLine(source: 'close' | 'outside' | 'enter' | 'button' = 'close') {
    if (ended.current || busy.current || conflicted.current) return;
    const text = input.current?.value ?? draft.current ?? draftText;
    const wantsPublic = live.current.publish;
    if (source === 'enter' && wantsPublic) return;
    const makePublic = source === 'button' && wantsPublic;
    if (makePublic && draftContacts(text)) return;
    if (!text.trim()) {
      if (source === 'outside') { finish(touched.current ? 'closed' : 'ignored'); return; }
      input.current?.focus({ preventScroll: true });
      return;
    }
    stopTimer();
    draft.current = text;
    setDraftText(text);
    busy.current = true; setSaving(true); setError('');
    const result = await submitFinishNote(store, {
      taskId,
      day,
      text,
      feelWrite,
      legacyExt: legacyExt(),
      failedOp: failed.current ? failedOpRef.current : null,
      lastFailedOpId: failed.current ? lastFailedOpId.current : null,
      force: failed.current,
    });
    busy.current = false;
    if (ended.current) {
      // A different task can replace this bar before a private close finishes saving.
      if (!makePublic && origin && notesCall && result.status !== 'rejected' && result.status !== 'conflict')
        void sendFlowLine(notesCall, text, false, false, wantsPublic);
      return;
    }
    setSaving(false);
    if (result.status === 'rejected' || result.status === 'conflict') {
      // A failed close must never turn its retry into a public write.
      if (!makePublic) setPub(false);
      lastFailedOpId.current = result.opId;
      if (result.failedOp) failedOpRef.current = result.failedOp;
      if (result.status === 'conflict') conflicted.current = true;
      saveFailed(result.status === 'conflict');
      return;
    }
    failed.current = false;
    lastFailedOpId.current = null;
    failedOpRef.current = null;
    finish('closed');
    if (result.status !== 'noop' && result.written && (result.wasRetry || result.written !== result.had)) {
      // QA mvp-first #11: a Flow step's line is a 후기 (switch on); other tasks keep 한 줄.
      if (origin) notice({ text: '후기를 남겼어요.', pending: '후기 보내는 중이에요', track: [taskId], sub: '“' + clipNote(result.written) + '”' });
      else notice({ text: '한 줄을 남겼어요.', pending: '한 줄 보내는 중이에요', track: [taskId], sub: '“' + clipNote(result.written) + '”' });
    }
    // (c) The same line goes to the Flow step too (flowme_tu_flow_note_v1), public only when the switch was turned on.
    if (origin && notesCall) void sendFlowLine(notesCall, text, makePublic, false, wantsPublic && !makePublic);
  }
  async function sendFlowLine(call: FlowNotesCall, text: string, makePublic: boolean, again = false, keptPrivate = false) {
    // Fable P1-2: refused characters out and cut to 80 rather than nothing sent; the writer is told when it was cut.
    const line = flowLineText(text, FLOW_NOTE_MAX);
    if (!line) { if (makePublic) notice({ text: FLOW_LINE_COPY.unsendable }); return; }
    if (makePublic && draftContacts(text)) { notice({ text: REVIEW_CONTACT_WARNING }); return; }
    const reply = await call({ kind: 'put', task: taskId, body: line.body, public: makePublic }).catch(() => null);
    if (reply?.reason === 'contact') { notice({ text: REVIEW_CONTACT_WARNING }); return; }
    if (reply?.ok === true && typeof reply.id === 'string') {
      const id = reply.id;
      rememberFlowNote(store.owner, taskId, id);
      const fresh = myFlowLinesChanged(call);
      // Fable P1-3: a line the operator hid stays hidden when written again; say so instead of '보여요'.
      if (reply.hidden === true) notice({ text: FLOW_LINE_COPY.hidden });
      else if (keptPrivate) notice({ text: FLOW_LINE_COPY.keptPrivate });
      // 첫 판 5: [공개로 저장] on a Flow whose maker is not invited, or past the day's cap: saved 나만 보여요, said in one line.
      else if (makePublic && reply.public !== true && reply.closed === true) notice({ text: FLOW_LINE_COPY.closed });
      else if (makePublic && reply.public !== true && reply.capped === true) notice({ text: FLOW_LINE_COPY.capped });
      // QA mvp-first #6: the put reply names the operator's hide only; the account's list says whether the maker hid it.
      else if (reply.public === true && (await fresh).some(n => n.id === id && n.makerHidden)) notice({ text: FLOW_LINE_COPY.makerHidden });
      else if (reply.public === true) notice({ text: line.cut ? FLOW_LINE_COPY.shownCut : FLOW_LINE_COPY.shown, action: { label: '공개 끄기', run: () => {
        void changeFlowLine(call, 'unpublish', id).then(ok => { if (!ok) notice({ text: FLOW_LINE_COPY.offFailed }); });
      } } });
      return;
    }
    // Fable P1-3: not sent (offline, slow, too many, the check not on the server yet): one [다시 보내기], and the line
    // stays in 내 기록. A private line that did not go says so too, since 자세히 would not show it.
    if (again) { notice({ text: FLOW_LINE_COPY.failedAgain }); return; }
    notice({ text: makePublic ? FLOW_LINE_COPY.failedPublic : FLOW_LINE_COPY.failedPrivate,
      action: { label: '다시 보내기', run: () => { void sendFlowLine(call, text, makePublic, true, keptPrivate); } } });
  }
  /** + 다음 할 일 (next-task-link-v1 ⑤, 12/5): the 다음 할 일 sheet opens at once (date and time are chosen in it). */
  function openNext() {
    if (ended.current || busy.current) return;
    touch();
    finish('closed');
    openNextTask(taskId);
  }
  /** C④ [끝내기]: a line being written is kept first, then the task above ends and its own bar takes this one's place. */
  function endAbove() {
    const above = target.parent;
    if (ended.current || busy.current || !above) return;
    touch();
    const typed = live.current.mode === 'write' ? input.current?.value ?? draft.current : null;
    void commit(finishTypedNoteOp(store.getRecordNotes(), taskId, day, typed ?? null, { feelWrite, legacyExt: legacyExt() }));
    finish('closed');
    void finishParent(store, above.id, localToday());
  }
  function removeChosenFeel() {
    void commit(finishUndoNoteOp(store.getRecordNotes(), taskId, day, live.current.chosen, { legacyExt: legacyExt() }));
  }
  async function undoCheck() {
    if (ended.current || busy.current) return;
    // A line being written stays (the note is kept on an uncheck): saved first, then the check and this bar's feel go.
    // If it cannot be saved, nothing is undone and the bar keeps the text (Codex r2).
    const typed = live.current.mode === 'write' ? input.current?.value ?? draft.current : null;
    busy.current = true; stopTimer(); setError('');
    const result = await runFinishUndo({
      saveTyped: () => commit(finishTypedNoteOp(store.getRecordNotes(), taskId, day, typed ?? null,
        { feelWrite, legacyExt: legacyExt(), force: failed.current }), false),
      undoCheck: () => store.undo(target.undo),
      removeFeel: removeChosenFeel,
    });
    busy.current = false;
    if (result === 'save-failed') { saveFailed(); return; }
    ended.current = true; stopTimer();
    if (result === 'undo-failed') { end('closed'); notice({ text: '되돌리지 못했어요' }); return; }
    end('undone');
    if (origin && notesCall) void unpublishAfterUndo(notesCall, store.owner, taskId);
    const redo = target.redoDone;
    notice({ text: '되돌렸어요', pending: '되돌리는 중이에요', track: [taskId], ...(redo ? { action: { label: '다시 끝내기', run: () => { void store.setDone(redo, true, localToday()); } } } : {}) });
  }

  // 4 s, then down (one ignore). Esc anywhere but a field or an open dialog closes it the same way.
  useEffect(() => {
    ended.current = false;
    // (c) v1.2: a Flow step's bar stays until it is closed (✕, a tap elsewhere, another check).
    if (!origin) startTimer(FINISH_BAR_MS, () => finish(touched.current ? 'closed' : 'ignored'));
    if (origin && notesCall && FLOW_FOLLOW_COUNT) {
      // ★9 (own switch, Fable P1-1): counted by default once a step is done; '끝까지' when every step of that folder is done.
      const run = flowImports?.find(r => !r.undone && r.flow.flowId === origin.flowId);
      const tops = run?.items.filter(i => !i.parentId).map(i => store.getTask(i.id)).filter(t => t && !t.deleted_at) ?? [];
      // 첫 판 3: counted null keeps what the person chose in the follow sheet or the folder's ⋯ (a new row counts, ★9).
      // Fable P2-2: a choice the import could not send goes now instead of null (a new row would count).
      const pending = pendingFollowCount(followDeviceStore(), origin.flowId);
      void notesCall({ kind: 'follow', flowId: origin.flowId, counted: pending,
        finished: tops.length > 0 && tops.every(t => t!.status === 'done') ? true : null })
        .then(r => { if (r.ok === true) settleFollowCount(followDeviceStore(), origin.flowId, pending); }).catch(() => null);
      // The public switch starts off on every step (Gemini 12/12, replacing REQ v1.1's per-Flow memory): a switch
      // left on from step 1 would publish a private line written days later.
    }
    return () => {
      // Replaced by a newer notice or another check while writing: what was typed is kept (non-empty only).
      if (!ended.current && !busy.current && !failed.current && live.current.mode === 'write' && draft.current?.trim()) {
        const text = draft.current;
        const op = finishNoteOp(store.getRecordNotes(), taskId, day, { note: text }, { feelWrite, legacyExt: legacyExt() });
        if (op?.kind === 'note.put') void commit(op).then(saved => {
          if (saved && origin && notesCall) void sendFlowLine(notesCall, text, false, false, live.current.publish);
        });
      }
      ended.current = true; stopTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A check the server turned down keeps the bar (and its 저장 상태) until it is closed; a wait only says so. After the
  // mount effect above, so a refusal already known when the bar opens stops its first timer too.
  useEffect(() => { if (phase === 'failed' && live.current.mode === 'chips') stopTimer(); }, [phase]);
  // The check undone elsewhere (the line's circle, 자세히, another device) while the bar is open: the chosen feel goes, the note stays.
  useEffect(() => store.subscribe(() => {
    if (ended.current || busy.current) return;
    const task = store.getTask(taskId);
    setHasNote(!!fields().note);
    if (!task || task.deleted_at || task.status !== 'done') {
      ended.current = true; stopTimer(); queueMicrotask(removeChosenFeel); end('undone');
      if (origin && notesCall) void unpublishAfterUndo(notesCall, store.owner, taskId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [store, taskId]);
  // PC: Tab from the checked line goes to the first chip; Esc closes (not while composing or inside a field or a dialog).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ended.current || !root.current) return;
      const active = document.activeElement as HTMLElement | null;
      const inBar = !!active && root.current.contains(active);
      const onLine = !!active?.closest(`[data-tu-line="${CSS.escape(taskId)}"]`);
      if (e.key === 'Tab' && !e.shiftKey && onLine && live.current.mode === 'chips') {
        const first = root.current.querySelector<HTMLElement>('[data-finish-row] button');
        if (first) { e.preventDefault(); first.focus(); }
      } else if (e.key === 'Escape' && !inBar && !e.isComposing && live.current.mode === 'chips'
          && !document.querySelector('[role="dialog"][aria-modal="true"]')
          && (!active || active === document.body || (onLine && !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)))) {
        e.preventDefault(); dismiss();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
  // Touching another task line quietly dismisses the chips bar without getting in the way.
  useEffect(() => {
    if (mode !== 'chips') return;
    const onDown = (e: PointerEvent) => {
      if (ended.current || !root.current) return;
      const targetEl = e.target instanceof Element ? e.target : null;
      if (!targetEl || root.current.contains(targetEl)) return;
      const otherLine = targetEl.closest('[data-tu-line], [data-v4-repeat-row], [data-v4-done-item]');
      if (!otherLine) return;
      const lineId = otherLine.getAttribute('data-tu-line') ?? otherLine.getAttribute('data-v4-done-item');
      if (lineId === taskId || lineId === 'task:' + taskId) return;
      finish(touched.current ? 'closed' : 'ignored');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, taskId]);
  // Writing: a tap outside saves and closes; the field takes the focus and the keyboard.
  useEffect(() => {
    if (mode !== 'write') return;
    const el = input.current;
    if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); }
    const onDown = (e: PointerEvent) => { if (!failed.current && root.current && !root.current.contains(e.target as Node)) void saveLine('outside'); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  // Where it sits: PC docks to the list column's bottom-right; on a phone it rides above the keyboard while writing.
  useLayoutEffect(() => {
    const ws = root.current?.closest('[data-tu-workspace]') ?? document.querySelector('[data-tu-workspace]');
    // The list column (the workspace's main pane), not the side panes.
    const column = ws ? ws.querySelector(':scope > [data-tu-pane]') ?? ws.querySelector('[data-tu-pane]') : null;
    // Layout mode and column are read fresh every time: the workspace switches phone/tablet/pc after the resize event.
    const place = () => setDock(finishPlacement(ws?.getAttribute('data-v4-layout'), column?.getBoundingClientRect(),
      document.documentElement.clientWidth || window.innerWidth, mode === 'write' ? keyboardInset(window.visualViewport, window.innerHeight) : 0));
    let frame = 0;
    const onResize = () => { place(); cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    place();
    const vv = window.visualViewport;
    window.addEventListener('resize', onResize);
    vv?.addEventListener('resize', place); vv?.addEventListener('scroll', place);
    const layout = ws && typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (ws) layout?.observe(ws, { attributes: true, attributeFilter: ['data-v4-layout'] });
    const sized = column && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (column) sized?.observe(column);
    return () => {
      cancelAnimationFrame(frame); layout?.disconnect(); sized?.disconnect();
      window.removeEventListener('resize', onResize); vv?.removeEventListener('resize', place); vv?.removeEventListener('scroll', place);
    };
  }, [mode]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && live.current.mode === 'chips' && !e.nativeEvent.isComposing) { e.preventDefault(); dismiss(); return; }
    const row = root.current?.querySelector('[data-finish-row]');
    const buttons = row ? [...row.querySelectorAll<HTMLButtonElement>('button')] : [];
    const at = buttons.indexOf(e.target as HTMLButtonElement);
    const next = at < 0 ? null : finishArrowIndex(at, buttons.length, e.key);
    if (next !== null) { e.preventDefault(); buttons[next].focus(); }
  };
  const publicSave = pubOn && pub && mode === 'write';
  const contacts = publicSave ? draftContacts(draftText) : null;
  const canSaveLine = draftText.trim().length > 0 && !saving && !contacts;
  const isErrorState = Boolean(error);
  return <section ref={root} className={s.bar + (mode === 'write' ? ' ' + s.write : '') + (isErrorState ? ' ' + s.barError : '')} style={dock} aria-label="끝낸 일 기록"
    data-v4-finish-bar="" data-finish-mode={mode} data-finish-error={isErrorState ? 'true' : undefined} onKeyDown={onKeyDown}
    onPointerEnter={e => { if (e.pointerType === 'mouse') hold('hover', true); }} onPointerLeave={e => { if (e.pointerType === 'mouse') hold('hover', false); }}
    onFocus={e => hold('focus', focusVisible(e.target))} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold('focus', false); }}>
    <div className={s.head}>
      {isErrorState ? (
        <>
          <span className={s.say} role="alert" data-v4-finish-error="">{error}</span>
          {error === FINISH_NOTE_CONFLICT
            ? <button type="button" className={s.retry} data-v4-finish-status="" onClick={openSaveStatus}>{SAVE_STATUS_LABEL}</button>
            : <button type="button" className={s.retry} data-v4-finish-retry="" disabled={saving || (publicSave && !canSaveLine)} onClick={() => void saveLine('button')}>{publicSave ? FLOW_NOTE_SAVE_PUBLIC : '다시 시도'}</button>}
          <button type="button" className={s.x} aria-label="닫기" data-v4-finish-close="" onClick={dismiss}>✕</button>
        </>
      ) : (
        <>
          <span className={s.say} role="status" aria-live="polite">{showInList
            ? <><b className={s.title}>{`'${target.title}'`}</b> 끝냄</>
            : <><b className={s.title}>{target.title}</b> 끝냈어요 · {feelWrite ? '어땠어요?' : '한 줄 남길까요?'}</>}</span>
          {showInList && phase !== 'failed' && <button type="button" className={s.showInList} onClick={showInList}>목록에서 보기 ›</button>}
          {!store.readOnly && phase !== 'failed' && <button type="button" className={s.undo} data-v4-finish-undo="" onClick={() => void undoCheck()}>되돌리기</button>}
          <button type="button" className={s.x} aria-label="닫기" data-v4-finish-close="" onClick={dismiss}>✕</button>
        </>
      )}
    </div>
    {origin && !isErrorState && <p className={s.above} data-loopa-bar-sub="">{flowBarSub(origin)}</p>}
    {target.footprint && phase === 'sent' && !isErrorState && (
      <div className={rw.scope + ' ' + rw.fpBarLine} data-reward-footprint-line="" data-milestone={target.footprint.milestone ? '' : undefined}>
        <span className={rw.fpMark + ' ' + rw.fpMarkBar + (target.footprint.milestone ? ' ' + rw.fpMarkMilestone : '')} aria-hidden="true" />
        <span>{target.footprint.text}</span>
      </div>
    )}
    {(mode === 'write' || showInList || isErrorState) && <div className={s.row}>
          <input ref={input} className={s.line} value={draftText} placeholder={origin ? FLOW_NOTE_PLACEHOLDER : showInList ? '끝낸 한 줄 남기기 (선택)' : FINISH_NOTE_PLACEHOLDER} aria-label={origin ? '후기' : '한 줄'}
            maxLength={recordLimit('note') * 2} enterKeyHint="done" autoComplete="off" data-v4-finish-input="" readOnly={saving || error === FINISH_NOTE_CONFLICT}
            onFocus={() => { if (mode === 'chips') { touch(); stopTimer(); setMode('write'); } }}
            onChange={e => { const v = e.currentTarget.value; draft.current = v; setDraftText(v); }}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                if (finishEnterSaves(e, composing.current)) { e.preventDefault(); void saveLine('enter'); }
                return;
              }
              if (e.key === 'Escape' && !isImeComposing(e, composing.current)) { e.preventDefault(); dismiss(); }
            }} />
          {!isErrorState && <button type="button" className={s.go} data-v4-finish-save="" disabled={!canSaveLine} onClick={() => void saveLine('button')}>{saving ? '저장 중…' : publicSave ? FLOW_NOTE_SAVE_PUBLIC : FLOW_NOTE_SAVE}</button>}
        </div>}
    {pubOn && mode === 'write' && error !== FINISH_NOTE_CONFLICT && <div className={s.loopaPub} data-loopa-public-row="">
      <label className={s.loopaSwitch}>
        <input type="checkbox" role="switch" checked={pub} data-loopa-public="" disabled={saving}
          onChange={e => setPub(e.currentTarget.checked)} />
        <span>{FLOW_NOTE_PUBLIC_LABEL}<small className={s.loopaWide} data-loopa-public-wide="">{FLOW_NOTE_PUBLIC_WIDE}</small></span>
      </label>
      <button type="button" className={s.loopaInfo} aria-label={WHAT_IS_PUBLIC_TITLE} data-loopa-what="" onClick={() => setWhatOpen(true)}>ⓘ</button>
    </div>}
    {contacts && <p className={s.loopaPii} role="status" data-loopa-pii="">{REVIEW_CONTACT_WARNING}
      <span style={{ overflowWrap: 'anywhere', maxHeight: '3em', overflowY: 'auto' }}>
        {contacts.hits.map(({ start, end }) => <mark key={start}>{contacts.text.slice(start, end)}</mark>)}
      </span>
      <button type="button" data-loopa-pii-strip="" onClick={() => {
        const next = stripReviewContacts(contacts.text, contacts.hits);
        draft.current = next; setDraftText(next); input.current?.focus({ preventScroll: true });
      }}>그 부분 지우기</button></p>}
    {whatOpen && <WhatIsPublicSheet close={() => setWhatOpen(false)} />}
    {mode === 'chips' && !isErrorState && <div className={s.row} role="group" aria-label="어땠어요" data-finish-row="">
          {feelWrite && FINISH_FEELS.map(feel => <button key={feel} type="button" className={s.feel + ' ' + s[feel]} data-v4-finish-feel={feel}
            aria-pressed={chosen === feel} onClick={() => pickFeel(feel)}>{finishFeelLabel(feel)}{chosen === feel ? ' ✓' : ''}</button>)}
          {!showInList && <button type="button" className={s.pen + (hasNote ? ' ' + s.has : '')} data-v4-finish-pen="" onClick={openLine}>{hasNote ? (origin ? '후기 있음' : '한 줄 있음') : origin ? FLOW_NOTE_PEN : '한 줄 남기기'}</button>}
          {nextTaskOffered(store, taskId, afterWrite) && (
            <button type="button" className={s.next} aria-haspopup="dialog" data-v4-finish-next="" onClick={openNext}>+ 다음 할 일</button>
          )}
        </div>}
    {target.parent && !isErrorState && (target.parent.last
      ? <p className={s.above} data-v4-finish-above="last">{allSubsDoneText(target.parent.title)}
        <button type="button" className={s.aboveGo} data-v4-finish-parent="" disabled={store.readOnly} onClick={endAbove}>{PARENT_FINISH_LABEL}</button></p>
      : <p className={s.above} data-v4-finish-above="">{target.parent.title} 기록에 남아요</p>)}
    {!error && trouble && <p className={s.error} role="status" data-v4-finish-send={phase}>{trouble}
      <button type="button" className={s.status} onClick={openSaveStatus}>{SAVE_STATUS_LABEL}</button></p>}
    {mode === 'chips' && phase !== 'failed' && !isErrorState && !origin && <span key={timerKey} className={s.tm} data-paused={paused ? '' : undefined} style={{ animationDuration: timerMs + 'ms' }} aria-hidden="true" />}
  </section>;
}

/** 설정: '끝낼 때 어땠는지 묻기' (default on), this device only. */
export function FinishAskSetting({ owner }: { owner: string }) {
  const [on, setOn] = useState(() => readFinishAsk(finishStorage(), owner));
  return <button type="button" aria-pressed={on} data-v4-finish-ask="" onClick={() => { writeFinishAsk(finishStorage(), owner, !on); setOn(!on); }}>
    끝낼 때 어땠는지 묻기 · {on ? '켬' : '끔'}</button>;
}
