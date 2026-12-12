// 끝낼 때 한 줄 v2 · 내 할 일 미니바 (planning FINISH-NOTE-v2.md, POLICIES 4절). The pure rules behind the bar that rises after
// one check: when it shows, the device-local ignore count, and the note command it writes. Loaded only from the preview's lazy
// chunk (D4Snackbar → FinishBar); the initial TU path carries only the snack's `finish` marker (preview-context.ts).
import { newOpId } from '../model/ids';
import { cleanRecordText, noteAt, noteFields, PROGRESS_NOTES_WRITE, RECORD_KEYS, sameRecordValues, type TuRecordValues } from '../model/record-extra';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import type { NoteTarget, RecordNote } from '../model/stage3';
import { isImeComposing, type ImeEventLike } from './line-input';

/**
 * Write switch for the feel chips (like PROGRESS_NOTES_WRITE / ONGOING_WRITE):
 * - false: the bar shows after a check and saves the one-line note on the existing notes v2 row; the chips
 *   수월 · 적당 · 힘듦 are not shown, and nothing writes fields.feel (the server would refuse the key).
 * - true (this build; the user approved 안 1 on 11/30): with 20261201090000_flowme_tu_finish_feel_v1 applied, a chip writes fields.feel on
 *   that same tu_record_notes_v1 row with the same note command.
 */
export const FINISH_FEEL_WRITE: boolean = true;

export type FinishFeel = 'easy' | 'ok' | 'hard';
export const FINISH_FEELS: readonly FinishFeel[] = ['easy', 'ok', 'hard'];
const feelSpec = RECORD_KEYS.feel;
export const finishFeelLabel = (feel: FinishFeel): string => (feelSpec?.type === 'choice' && feelSpec.options[feel]) || feel;
export const isFinishFeel = (x: unknown): x is FinishFeel => x === 'easy' || x === 'ok' || x === 'hard';

/** Nothing pressed: the bar goes down after 4 s (one ignore). After a chip it stays 2 s showing the choice. */
export const FINISH_BAR_MS = 4000;
export const FINISH_CHOSEN_MS = 2000;
/** A second check within 3 s is a burst: no bar until the checks stop for 3 s. */
export const FINISH_BURST_MS = 3000;
/** 3 ignores in a row that day turn the bar off for the rest of the day on this device. */
export const FINISH_IGNORE_LIMIT = 3;
export const FINISH_DAY_OFF_TEXT = '오늘은 더 묻지 않을게요';
export const FINISH_NOTE_PLACEHOLDER = '오늘 한 것, 막힌 것 (선택)';

/** This device, this account: today's ignore streak and whether the bar is off for the rest of the day. Never sent. */
export type FinishMemory = { day: string; ignores: number; off: boolean };
/** In memory only: when the last check came and how long the current burst lasts. */
export type FinishClock = { lastCheck: number; burstUntil: number };
export const freshFinishClock = (): FinishClock => ({ lastCheck: Number.NEGATIVE_INFINITY, burstUntil: 0 });

/** Another day starts over: no ignores, the bar on again. */
export function finishMemoryFor(memory: FinishMemory | null | undefined, day: string): FinishMemory {
  return memory && memory.day === day ? memory : { day, ignores: 0, off: false };
}

export type FinishCheck = {
  now: number;
  day: string;
  /** A repeat round or a 하위 할 일: it counts toward a burst but never asks. */
  quiet: boolean;
  /** 설정 '끝낼 때 어땠는지 묻기' (default on). */
  ask: boolean;
  /** The bar can save here and undo the check: a writable, durable store with notes on, and the check's own undo target. */
  canSave: boolean;
};
export type FinishDecision = { show: boolean; burst: boolean; clock: FinishClock; memory: FinishMemory };

/** One check from this device (mockup finish-note-v2.html `check`). A burst closes an open bar without counting an ignore. */
export function decideFinishPrompt(memory: FinishMemory | null | undefined, clock: FinishClock, check: FinishCheck): FinishDecision {
  const mem = finishMemoryFor(memory, check.day);
  const burst = check.now - clock.lastCheck < FINISH_BURST_MS || check.now < clock.burstUntil;
  const next: FinishClock = { lastCheck: check.now, burstUntil: burst ? check.now + FINISH_BURST_MS : clock.burstUntil };
  return { show: !check.quiet && !burst && check.ask && !mem.off && check.canSave, burst, clock: next, memory: mem };
}
/** The bar went down by itself (4 s) or by × / Esc / a swipe without anything chosen. The third in a row turns the day off once. */
export function finishIgnored(memory: FinishMemory | null | undefined, day: string): { memory: FinishMemory; announce: boolean } {
  const mem = finishMemoryFor(memory, day);
  const ignores = mem.ignores + 1;
  const announce = !mem.off && ignores >= FINISH_IGNORE_LIMIT;
  return { memory: { day: mem.day, ignores, off: mem.off || announce }, announce };
}
/** A chip or a line was used: the streak starts over. */
export function finishEngaged(memory: FinishMemory | null | undefined, day: string): FinishMemory {
  return { ...finishMemoryFor(memory, day), ignores: 0 };
}

export type FinishStorage = Pick<Storage, 'getItem' | 'setItem'>;
const memoryKey = (owner: string) => 'flowme:tu-finish-bar:v1:' + owner;
const askKey = (owner: string) => 'flowme:tu-finish-ask:v1:' + owner;
/** localStorage, or null where it cannot be reached (private window, blocked site data). */
export function finishStorage(): FinishStorage | null {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null; } catch { return null; }
}
export function readFinishMemory(storage: FinishStorage | null, owner: string): FinishMemory | null {
  try {
    const raw = storage?.getItem(memoryKey(owner));
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object') return null;
    const { day, ignores, off } = v as Record<string, unknown>;
    return typeof day === 'string' && Number.isInteger(ignores) && (ignores as number) >= 0 && typeof off === 'boolean'
      ? { day, ignores: ignores as number, off } : null;
  } catch { return null; }
}
export function writeFinishMemory(storage: FinishStorage | null, owner: string, memory: FinishMemory): void {
  try { storage?.setItem(memoryKey(owner), JSON.stringify(memory)); } catch { /* the count lives in memory until reload */ }
}
/** 설정 '끝낼 때 어땠는지 묻기': on unless this device turned it off. */
export function readFinishAsk(storage: FinishStorage | null, owner: string): boolean {
  try { return storage?.getItem(askKey(owner)) !== 'off'; } catch { return true; }
}
export function writeFinishAsk(storage: FinishStorage | null, owner: string, on: boolean): void {
  try { storage?.setItem(askKey(owner), on ? 'on' : 'off'); } catch { /* stays as it was */ }
}

export type FinishNotePatch = { feel?: FinishFeel | null; note?: string };
/** The fields a bar action leaves on the day's row: the feel set or cleared (only with the switch on), the note cleaned (empty removes it). */
export function finishNoteFields(current: TuRecordValues, patch: FinishNotePatch, feelWrite = FINISH_FEEL_WRITE): TuRecordValues {
  const next = { ...current };
  if (patch.feel !== undefined && feelWrite) {
    if (patch.feel) next.feel = patch.feel; else delete next.feel;
  }
  if (patch.note !== undefined) {
    const clean = cleanRecordText('note', patch.note);
    if (clean) next.note = clean; else delete next.note;
  }
  return next;
}
export type FinishNoteOptions = { target?: NoteTarget; feelWrite?: boolean; writeNotes?: boolean; legacyExt?: unknown; at?: number;
  /** After a failed save in this bar the shown value is not trusted to be stored: write the fields even when they look the same
   * (the server answers 'noop' if they really are). */
  force?: boolean };
/** The day's fields as the bar sees them (the notes v2 row, or an earlier rec_values on the day record). */
export function finishCurrentFields(rows: readonly RecordNote[], taskId: string, day: string, legacyExt?: unknown): TuRecordValues {
  return noteFields(noteAt(rows, 'task', taskId, day), legacyExt);
}
/**
 * The existing note command (note.put / note.delete on tu_record_notes_v1, task or repeat occurrence) for one bar action, or null
 * when nothing changes or notes are off. It carries every field the row keeps, so a note leaves the feel and the other way round.
 */
export function finishNoteOp(rows: readonly RecordNote[], taskId: string, day: string, patch: FinishNotePatch, options: FinishNoteOptions = {}): TuOp | null {
  if (!(options.writeNotes ?? PROGRESS_NOTES_WRITE)) return null;
  const target = options.target ?? 'task';
  const row = noteAt(rows, target, taskId, day);
  const current = noteFields(row, options.legacyExt);
  const next = finishNoteFields(current, patch, options.feelWrite ?? FINISH_FEEL_WRITE);
  if (sameRecordValues(current, next) && !(options.force && Object.keys(next).length)) return null;
  const head = { id: taskId, opId: newOpId(), at: options.at ?? Date.now(), target, day, expected: row?.version ?? null };
  return Object.keys(next).length ? { ...head, kind: 'note.put', values: next } : { ...head, kind: 'note.delete' };
}
/** 되돌리기, or the check undone while the bar is open: the feel this bar chose goes, the note stays (FINISH-NOTE-v2 §3, §6-3). */
export function finishUndoNoteOp(rows: readonly RecordNote[], taskId: string, day: string, chosen: FinishFeel | null, options: FinishNoteOptions = {}): TuOp | null {
  if (!chosen || finishCurrentFields(rows, taskId, day, options.legacyExt).feel !== chosen) return null;
  return finishNoteOp(rows, taskId, day, { feel: null }, { ...options, feelWrite: true });
}
/**
 * 되돌리기 while writing (Codex 12/01): the typed line is kept like any note on an uncheck, so it is saved first with the same
 * note command; an empty or unchanged field sends nothing.
 */
export function finishTypedNoteOp(rows: readonly RecordNote[], taskId: string, day: string, typed: string | null, options: FinishNoteOptions = {}): TuOp | null {
  if (typed === null || !cleanRecordText('note', typed)) return null;
  return finishNoteOp(rows, taskId, day, { note: typed }, options);
}
/**
 * PC: the bar sits at the list column's bottom-right, 24px in from its right edge, min(440px, column − 48px) wide, and never
 * past the viewport (8px margin). Null when the column is too narrow; the phone placement (CSS) applies then.
 */
export function finishDock(column: { left: number; right: number } | null | undefined, viewportWidth: number):
    { right: number; width: number } | null {
  if (!column) return null;
  const barRight = Math.min(column.right - 24, viewportWidth - 8);
  const left = Math.max(column.left + 24, 8);
  const width = Math.min(440, column.right - column.left - 48, barRight - left);
  return width >= 200 ? { right: Math.round(viewportWidth - barRight), width: Math.round(width) } : null;
}
export type FinishPlacement = { left?: 'auto'; right?: number; width?: number; maxWidth?: 'none'; bottom?: number; margin?: number };
/**
 * Where the bar sits for the workspace layout right now (Codex r2: recomputed whenever the layout or the column changes, so
 * 1280 → 1024 → 1280 lands back in the list column): PC docks in the list column, a tablet or phone keeps the CSS spot,
 * lifted above the keyboard while writing. undefined = the CSS spot.
 */
export function finishPlacement(layout: string | null | undefined, column: { left: number; right: number } | null | undefined,
    viewportWidth: number, keyboard: number): FinishPlacement | undefined {
  if (layout === 'pc') {
    const at = finishDock(column, viewportWidth);
    if (at) return { left: 'auto', right: at.right, width: at.width, maxWidth: 'none', bottom: 20, margin: 0 };
  }
  return keyboard > 0 ? { bottom: keyboard + 8 } : undefined;
}
export const FINISH_SAVE_FAILED = '저장하지 못했어요.';
/**
 * 되돌리기 (Codex r2): the typed line is saved first; when that save fails nothing is undone, the bar stays with the text and says
 * so. Only after it is saved (or there is nothing to save) the check goes, then this bar's feel.
 */
export async function runFinishUndo(steps: { saveTyped: () => Promise<boolean>; undoCheck: () => Promise<void>; removeFeel: () => void }):
    Promise<'save-failed' | 'undo-failed' | 'undone'> {
  if (!(await steps.saveTyped())) return 'save-failed';
  try { await steps.undoCheck(); } catch { return 'undo-failed'; }
  steps.removeFeel();
  return 'undone';
}
/** Enter saves the line, except while a Korean syllable is still composing (the Enter that ends composing is not a save). */
export function finishEnterSaves(event: ImeEventLike & { key?: string }, composing = false): boolean {
  return event.key === 'Enter' && !isImeComposing(event, composing);
}
/** ←/→ between the bar's buttons, wrapping around. */
export function finishArrowIndex(index: number, count: number, key: string): number | null {
  if (count <= 0 || (key !== 'ArrowRight' && key !== 'ArrowLeft')) return null;
  return (index + (key === 'ArrowRight' ? 1 : -1) + count) % count;
}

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
