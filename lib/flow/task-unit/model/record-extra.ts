// Shared record values registry (오늘 한 것) for BOTH normal day records (tu_day_records_v1.ext.rec_values)
// and repeat occurrences (tu_occurrences_v1.ext.rec_values).
// Mirrors EXTRA_KEYS in task-extra.ts and SQL flowme_private.tu_record_values_valid_v1(jsonb).
// Adding a future record field is a one-line addition to RECORD_KEYS (and the matching row in tu_record_values_valid_v1).
import type { TuOp } from './ops';
import type { TuOccurrence } from './stage3';
import { readGoal } from './task-extra';
import type { TuDayRecord, TuTask } from './types';

export type RecordFieldSpec = {
  /** Korean UI label shown in RecordSheet and held-text copy. */
  label: string;
  /** Value kind; currently 'text' (Unicode code point length between min and max). */
  type: 'text';
  /** Minimum Unicode code points (matches SQL char_length). */
  min: number;
  /** Maximum Unicode code points (matches SQL char_length). */
  max: number;
  /** When true, rejects control characters and line breaks (CR/LF/TAB/etc.). */
  singleLine?: boolean;
};

/**
 * Single shared key registry for day-record and occurrence `ext.rec_values`.
 * Adding a new key here automatically enables validation (record.put, occ.put, pull read-compat),
 * reading, normalization, and held-text formatting for both tasks and repeats.
 */
export const RECORD_KEYS: Record<'note', RecordFieldSpec> & Record<string, RecordFieldSpec> = {
  note: { label: '오늘 한 것', type: 'text', min: 1, max: 300, singleLine: true },
};

/**
 * Two-step deploy gate for progress record notes (`ext.rec_values`):
 * - false (Step 1, read-compat): wire/store/timeline/folder-history read and display existing `ext.rec_values`,
 *   while RecordSheet hides the note input and no write/replay ever includes `rec_values` (stripped at send time).
 * - true (Step 2, after DB migration 20261127090000): RecordSheet shows "오늘 한 것 (선택)" and commands carry `rec_values`.
 */
export const PROGRESS_NOTES_WRITE: boolean = false;

export const TU_RECORD_KEYS = ['note'] as const;
export type TuRecordKey = typeof TU_RECORD_KEYS[number];
export type TuRecordValues = Record<string, string>;
export const TU_RECORD_NOTE_LIMIT = 300;

export function recordKeys(): string[] {
  return Object.keys(RECORD_KEYS);
}
export function recordLabel(key: string): string {
  return RECORD_KEYS[key]?.label ?? key;
}
export function recordLimit(key: string): number {
  return RECORD_KEYS[key]?.max ?? TU_RECORD_NOTE_LIMIT;
}

const badSingleLine = /[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/u;
const badMultiLine = /[\0\uD800-\uDFFF]/u;

function validRecordFieldValue(v: unknown, spec: RecordFieldSpec): boolean {
  if (spec.type === 'text') {
    const bad = spec.singleLine ? badSingleLine : badMultiLine;
    if (typeof v !== 'string' || bad.test(v) || v.length > spec.max * 2) return false;
    const len = [...v].length;
    return len >= spec.min && len <= spec.max;
  }
  return false;
}

/**
 * Shared rec_values validator (mirrors SQL flowme_private.tu_record_values_valid_v1).
 * Accepts null (when allowNull is true) or a plain object whose keys are in RECORD_KEYS.
 */
export function isValidRecordValues(x: unknown, options: { allowNull?: boolean } = { allowNull: true }): boolean {
  if (x === null) return Boolean(options.allowNull);
  if (typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.entries(x as Record<string, unknown>).every(([k, v]) => {
    if (!Object.hasOwn(RECORD_KEYS, k)) return false;
    return validRecordFieldValue(v, RECORD_KEYS[k]);
  });
}

/** Shape accepted on record.put rec_values, occ.put value.rec_values, and pulled ext.rec_values. */
export function isRecordValues(x: unknown): x is TuRecordValues | null {
  return isValidRecordValues(x, { allowNull: true });
}

/** Reads only registered text fields from a rec_values object (ignores unknown/invalid values). */
export function readRecordValues(val: unknown): TuRecordValues {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return {};
  const out: TuRecordValues = {};
  for (const [k, spec] of Object.entries(RECORD_KEYS)) {
    const v = (val as Record<string, unknown>)[k];
    if (validRecordFieldValue(v, spec)) out[k] = v as string;
  }
  return out;
}

/** Reads registered rec_values from a day record or occurrence `ext` object. Old rows without `rec_values` yield `{}`. */
export function readRecordValuesFromExt(ext: unknown): TuRecordValues {
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return {};
  return readRecordValues((ext as Record<string, unknown>).rec_values);
}

/** Reads the one-line progress note from a row's `ext`, or null when absent/empty. */
export function readRecordNoteFromExt(ext: unknown): string | null {
  return readRecordValuesFromExt(ext).note ?? null;
}

/** Reads the one-line progress note from a day record / occurrence row (or directly from its `ext`), or null when absent/empty. */
export function readRecordNote(rowOrExt: unknown): string | null {
  if (!rowOrExt || typeof rowOrExt !== 'object' || Array.isArray(rowOrExt)) return null;
  const obj = rowOrExt as Record<string, unknown>;
  if (Object.hasOwn(obj, 'ext')) return readRecordNoteFromExt(obj.ext);
  return readRecordNoteFromExt(obj);
}

/** True when `ext.rec_values` holds at least one valid registered record value. */
export function hasRecordValues(ext: unknown): boolean {
  return Object.keys(readRecordValuesFromExt(ext)).length > 0;
}

/** True when two `rec_values` payloads hold the exact same registered key-value pairs (treats null/undefined/{} as equal). */
export function sameRecordValues(a: unknown, b: unknown): boolean {
  const left = readRecordValues(a);
  const right = readRecordValues(b);
  const keysA = Object.keys(left);
  const keysB = Object.keys(right);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(k => left[k] === right[k]);
}

/** Collapses line breaks/tabs to spaces, strips control characters, trims, and clips to max Unicode code points. */
export function cleanRecordText(key: string, text: string): string {
  const max = recordLimit(key);
  const spec = RECORD_KEYS[key];
  const collapsed = spec?.singleLine === false
    ? text.replace(/\0/g, '').trim()
    : text.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
  const chars = [...collapsed];
  return chars.length > max ? chars.slice(0, max).join('') : collapsed;
}

/** Builds the next `rec_values` payload for one key update; empty text removes the key and returns null when none remain. */
export function nextRecordValues(existingExt: unknown, key: string, text: string): TuRecordValues | null {
  const next = { ...readRecordValuesFromExt(existingExt) };
  if (!Object.hasOwn(RECORD_KEYS, key)) return Object.keys(next).length ? next : null;
  const clean = cleanRecordText(key, text);
  if (clean) next[key] = clean; else delete next[key];
  return Object.keys(next).length ? next : null;
}

export type GateRecordTask = Pick<TuTask, 'percent' | 'own_values'> & Partial<Pick<TuTask, 'status'>>;
export type GateRecordExtra = {
  dayRecords?: readonly TuDayRecord[];
  occurrence?: TuOccurrence | null;
};
export type GateRecordLookup = {
  getTask?: (id: string) => GateRecordTask | null | undefined;
  getDayRecords?: (id: string) => readonly TuDayRecord[];
  getOccurrence?: (repeatId: string, day: string) => TuOccurrence | null | undefined;
};

function sameOccField(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === undefined || a === null) && (b === undefined || b === null)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return false;
}

/** True when an op is a dedicated note-only edit carrying only `rec_values` and no value/ending fields. */
export function isNoteOnlyRecordOp(op: TuOp): boolean {
  if (op.kind === 'record.put') {
    return Object.hasOwn(op, 'rec_values') &&
      op.percent === undefined && op.amount === undefined && op.add === undefined &&
      op.started === undefined && op.end === undefined && op.undoOf === undefined;
  }
  if (op.kind === 'occ.put') {
    return Object.hasOwn(op.value, 'rec_values') && Object.keys(op.value).length === 1 && !Object.hasOwn(op, 'add');
  }
  return false;
}

/**
 * Strips `rec_values` from a single `record.put` or `occ.put` at send/replay time when `writeNotes` is false (Step 1 gate).
 * - For `occ.put`: removes `value.rec_values`; returns `null` if no other value fields and no `add` remain, or if every
 *   remaining field in `value` matches the stored occurrence (so a memo-only command never becomes a spurious write).
 * - For `record.put`: removes `rec_values`; drops the op completely when it was a dedicated note-only edit (no `percent`),
 *   or (for any legacy bundled op) whenever the remaining op changes nothing else (no add/started/end/undoOf and either a
 *   non-% goal task, an already-done/partial task, or unchanged percent/amount on task or day record) so it never
 *   inadvertently undoes a partial completion or alters status/done_on on a pre-migration server.
 */
export function gateRecordOpForSend(
  op: TuOp,
  writeNotes = PROGRESS_NOTES_WRITE,
  task?: GateRecordTask | null,
  extra?: GateRecordExtra,
): TuOp | null {
  if (writeNotes) return op;
  if (op.kind === 'record.put') {
    if (!Object.hasOwn(op, 'rec_values')) return op;
    const { rec_values: _omit, ...rest } = op;
    if (rest.percent === undefined) return null;
    if (rest.add !== undefined || rest.started !== undefined || rest.end !== undefined || rest.undoOf !== undefined) {
      return rest;
    }
    const goal = task ? readGoal(task.own_values) : null;
    const isNonPctGoal = Boolean(goal && goal.unit !== '%');
    const liveRecords = (extra?.dayRecords ?? []).filter(r => !r.deleted_at);
    const onDay = liveRecords.find(r => r.day === rest.day);
    const latest = liveRecords
      .filter(r => r.day <= rest.day)
      .sort((a, b) => a.day.localeCompare(b.day))
      .at(-1);
    const matchesStoredPct = (p: number) =>
      Boolean(task && task.percent === p) ||
      Boolean(onDay && (onDay.percent === p || (onDay.amount != null && Math.min(100, onDay.amount) === p))) ||
      Boolean(latest?.done_kind === 'partial' && latest.amount != null && Math.min(100, latest.amount) === p);

    if (rest.amount === undefined) {
      if (isNonPctGoal || task?.status === 'done' || matchesStoredPct(rest.percent)) return null;
      return rest;
    }
    if (onDay && onDay.amount != null && rest.amount === onDay.amount) {
      if (isNonPctGoal || task?.status === 'done' || matchesStoredPct(rest.percent)) return null;
    }
    return rest;
  }
  if (op.kind === 'occ.put') {
    if (!Object.hasOwn(op.value, 'rec_values')) return op;
    const { rec_values: _omit, ...value } = op.value;
    const keys = Object.keys(value);
    if (keys.length === 0 && !Object.hasOwn(op, 'add')) return null;
    const occ = extra?.occurrence && !extra.occurrence.deleted_at ? extra.occurrence : null;
    if (occ && !Object.hasOwn(op, 'add') && op.startedFrom === undefined && keys.length > 0) {
      const occRecord = occ as unknown as Record<string, unknown>;
      const valRecord = value as Record<string, unknown>;
      const allUnchanged = keys.every(k => {
        if (k === 'item' || k === 'own_values') return false;
        const incoming = valRecord[k];
        if (k === 'percent') {
          if (occ.percent === incoming) return true;
          return occ.status === 'done' && occ.done_kind === 'partial' && occ.amount != null && Math.min(100, occ.amount) === incoming;
        }
        return sameOccField(occRecord[k], incoming);
      });
      if (allUnchanged) return null;
    }
    return { ...op, value };
  }
  return op;
}

/** Strips `rec_values` from a command's ops at send/replay time when `writeNotes` is false. */
export function gateRecordCommandOpsForSend(
  ops: readonly TuOp[],
  writeNotes = PROGRESS_NOTES_WRITE,
  lookup?: ((id: string) => GateRecordTask | null | undefined) | GateRecordLookup,
): TuOp[] {
  if (writeNotes) return [...ops];
  const getTask = typeof lookup === 'function' ? lookup : lookup?.getTask;
  const getDayRecords = typeof lookup === 'function' ? undefined : lookup?.getDayRecords;
  const getOccurrence = typeof lookup === 'function' ? undefined : lookup?.getOccurrence;
  const out: TuOp[] = [];
  for (const op of ops) {
    const gated = gateRecordOpForSend(
      op,
      false,
      op.kind === 'record.put' ? getTask?.(op.id) : undefined,
      op.kind === 'record.put'
        ? (getDayRecords ? { dayRecords: getDayRecords(op.id) } : undefined)
        : op.kind === 'occ.put'
          ? (getOccurrence ? { occurrence: getOccurrence(op.id, op.day) } : undefined)
          : undefined,
    );
    if (gated) out.push(gated);
  }
  return out;
}
