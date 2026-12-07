import type { TuOp } from './ops';
import type { RecordNote, NoteTarget } from './stage3';

export type RecordTextSpec = {
  /** Korean UI label shown in RecordSheet and held-text copy. */
  label: string;
  /** 'text': Unicode code point length between min and max. */
  type: 'text';
  /** Minimum Unicode code points (matches SQL char_length). */
  min: number;
  /** Maximum Unicode code points (matches SQL char_length). */
  max: number;
  /** When true, rejects control characters and line breaks (CR/LF/TAB/etc.). */
  singleLine?: boolean;
};
/** 'choice': one of the listed values (stored as the key, shown as its Korean label). */
export type RecordChoiceSpec = { label: string; type: 'choice'; options: Record<string, string> };
export type RecordFieldSpec = RecordTextSpec | RecordChoiceSpec;

export const RECORD_KEYS: Record<'note', RecordTextSpec> & Record<string, RecordFieldSpec> = {
  note: { label: '오늘 한 것', type: 'text', min: 1, max: 300, singleLine: true },
  // 끝낼 때 한 줄 v2 (안 1): how finishing felt, on the same notes v2 row. The server accepts it once
  // 20261201090000_flowme_tu_finish_feel_v1 is applied; the app writes it only with FINISH_FEEL_WRITE (compute/finish-prompt.ts).
  feel: { label: '어땠는지', type: 'choice', options: { easy: '수월', ok: '적당', hard: '힘듦' } },
};

// Enable after the independent note migration is installed.
export const PROGRESS_NOTES_WRITE: boolean = true;
/**
 * 다음 묶음 C (coordinator 12/7: 174 tasks have a percent and no goal, 21 still open): the circle always ends a task without a
 * goal, and the percent it already has stays visible small at the end of its line ('· 40%'). Null when there is none to show.
 */
export function smallPercent(row: { status: string; percent: number; own_values?: unknown } | null | undefined): number | null {
  if (!row || row.status !== 'open' || !(row.percent > 0)) return null;
  return (row.own_values as { goal?: unknown } | null | undefined)?.goal ? null : Math.min(100, Math.round(row.percent));
}

export type TuRecordValues = Record<string, string>;

export function recordKeys(): string[] {
  return Object.keys(RECORD_KEYS);
}
export function recordLabel(key: string): string {
  return RECORD_KEYS[key]?.label ?? key;
}
export function recordLimit(key: string): number {
  const spec = RECORD_KEYS[key];
  return spec?.type === 'text' ? spec.max : RECORD_KEYS.note.max;
}
/** The text a stored value reads as: a choice shows its label (힘듦), text shows itself. */
export function recordValueText(key: string, value: string): string {
  const spec = RECORD_KEYS[key];
  return spec?.type === 'choice' ? spec.options[value] ?? value : value;
}
/** One day's record line after the date: "힘듦 · 영수증 정리하다 30분 더 걸림", or null when nothing is left. */
export function recordNoteLine(fields: TuRecordValues): string | null {
  const parts = [fields.feel ? recordValueText('feel', fields.feel) : '', fields.note ?? ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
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
  if (spec.type === 'choice') return typeof v === 'string' && Object.hasOwn(spec.options, v);
  return false;
}

/**
 * Shared rec_values validator (mirrors SQL flowme_private.tu_record_values_valid_v2).
 * Accepts null (when allowNull is true) or a plain object whose keys are in RECORD_KEYS.
 */
export function isValidRecordValues(x: unknown, options: { allowNull?: boolean } = { allowNull: true }): boolean {
  if (x === null) return Boolean(options.allowNull);
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.entries(x as Record<string, unknown>).every(([k, v]) => {
    if (!Object.hasOwn(RECORD_KEYS, k)) return false;
    return validRecordFieldValue(v, RECORD_KEYS[k]);
  });
}

/** Read compatibility for the earlier extension. */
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
  const collapsed = spec?.type === 'text' && spec.singleLine === false
    ? text.replace(/\0/g, '').trim()
    : text.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
  const chars = [...collapsed];
  return chars.length > max ? chars.slice(0, max).join('') : collapsed;
}

/** Builds the next independent fields object for one key update; empty text removes the key and returns null when none remain. */
export function nextRecordValues(existingValues: unknown, key: string, text: string): TuRecordValues | null {
  const next = { ...readRecordValues(existingValues) };
  if (!Object.hasOwn(RECORD_KEYS, key)) return Object.keys(next).length ? next : null;
  const spec = RECORD_KEYS[key];
  // A choice keeps only one of its values; anything else (an empty text included) removes the key.
  const clean = spec.type === 'choice' ? (validRecordFieldValue(text, spec) ? text : '') : cleanRecordText(key, text);
  if (clean) next[key] = clean; else delete next[key];
  return Object.keys(next).length ? next : null;
}

export function noteAt(rows: readonly RecordNote[], target: NoteTarget, id: string, day: string) {
  return rows.find(row => row.target_type === target && row.target_id === id && row.day === day);
}

export function noteFields(row: RecordNote | undefined, legacyExt?: unknown): TuRecordValues {
  return row ? row.fields : readRecordValuesFromExt(legacyExt);
}

/**
 * next14c #6: confirmed completion-day memo line ("수월 · 한 줄" or "한 줄") for a done task/repeat row.
 * Reads confirmed server notes when `store.getSavedNote` is present so held-only/deleted/other-day notes stay hidden.
 */
export function resolvedDoneNoteLine(
  store: {
    getRecordNotes?: () => readonly RecordNote[];
    getDayRecords?: (taskId: string) => readonly { day: string; deleted_at?: string | null; ext?: unknown }[];
    getSavedNote?: (target: NoteTarget, id: string, day: string) => { text: string };
  },
  target: NoteTarget,
  id: string,
  day: string | null | undefined,
  legacyExt?: unknown,
): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const row = typeof store.getRecordNotes === 'function' ? noteAt(store.getRecordNotes(), target, id, day) : undefined;
  if (typeof store.getSavedNote === 'function') {
    const saved = store.getSavedNote(target, id, day).text.trim();
    const feel = row && !row.deleted_at ? row.fields.feel : undefined;
    return recordNoteLine({ ...(feel ? { feel } : {}), ...(saved ? { note: saved } : {}) });
  }
  const ext = legacyExt !== undefined ? legacyExt
    : target === 'task' && typeof store.getDayRecords === 'function'
      ? store.getDayRecords(id).find(r => !r.deleted_at && r.day === day)?.ext
      : undefined;
  return recordNoteLine(noteFields(row, ext));
}

/** Earlier unreleased queues sometimes bundled a stale copy of a value with a note.
 * Its intent cannot be reconstructed from the current row. Never replay that snapshot as a value command. */
export function legacyRecordNote(op: TuOp): string | undefined {
  const body = op.kind === 'record.put' ? op : op.kind === 'occ.put' ? op.value : undefined;
  if (!body || !('rec_values' in body)) return undefined;
  const fields = body.rec_values;
  return fields && typeof fields === 'object' && 'note' in fields && typeof fields.note === 'string'
    ? fields.note : undefined;
}
export function gateRecordOpForSend(op: TuOp, writeNotes = PROGRESS_NOTES_WRITE): TuOp | null {
  if (op.kind === 'record.put' && Object.hasOwn(op, 'rec_values') ||
      op.kind === 'occ.put' && Object.hasOwn(op.value, 'rec_values')) return null;
  return !writeNotes && op.kind.startsWith('note.') ? null : op;
}
