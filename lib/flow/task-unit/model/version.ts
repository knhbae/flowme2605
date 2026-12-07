import { sameValue } from './goal';
import type { TuJsonObject } from './types';

/**
 * The version of a day record or a round (기록 종류 v3, Neon review of 17819716 · 총괄 11/25): its seq, or — right after an undo
 * put it back — the version it had before the undone command. The undo writes a new seq (devices sync by seq) and keeps that
 * earlier version in ext.version {s, row}; the mark counts only while the row's seq is still `row`, so any later write lapses
 * it. Stale checks and undo checks read this version, so an undo leaves the row exactly as the command found it.
 */
export function rowVersion(r: { seq: number; ext?: TuJsonObject | null }): number {
  const v = r.ext?.version;
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.s === 'number' && v.row === r.seq) return v.s;
  return r.seq;
}
/**
 * A day row's record version (기록 종류 v3 r7, Neon audit): ext.recVer, the seq of the last command that wrote its record fields
 * (record.put, its undo); a move or its undo keeps it (a row a move makes has 0). The stale check of record.put reads it
 * together with the row's writer and time, which a move keeps too. Rows without it read their row version.
 */
export function recordVersion(r: { seq: number; ext?: TuJsonObject | null }): number {
  const v = r.ext?.recVer;
  return typeof v === 'number' ? v : rowVersion(r);
}
export function withoutVersion(ext: TuJsonObject | null | undefined): TuJsonObject {
  const { version: _version, ...rest } = ext ?? {};
  return rest;
}
/**
 * A task's record version (기록 종류 v3 r6): ext.recVer, set by every write of its record state (withRecordVersion; in SQL the
 * trigger tu_record_version_v1); for a task untouched since before 20261124140000, the done mark's s.
 */
export function taskVersion(t: { seq: number; ext?: TuJsonObject | null; groups: { done?: { s: number } } }): number {
  const v = t.ext?.recVer;
  return typeof v === 'number' ? v : t.groups.done?.s ?? t.seq;
}
/** The task fields whose change moves the task's record version (the SQL trigger tu_record_version_v1 reads the same). */
const RECORD_FIELDS = ['status', 'percent', 'done_on', 'deleted_at', 'do_unit', 'do_date', 'do_time', 'folder_id'] as const;
/**
 * A task row as the server stores it (기록 종류 v3 r6, Codex r5b · 총괄 11/25): every write of a task passes here. One that changes
 * the task's record state — its ending and done mark, its deletion, its placement, its folder or its goal — sets ext.recVer
 * to the row's seq; any other write (a title, a memo, an order, a place) leaves ext as it is (a list does not re-render for a
 * title save); a write that set recVer itself (an undo putting back the version before its command) keeps it.
 */
export function withRecordVersion<T extends { seq: number; ext: TuJsonObject; groups: Record<string, unknown>; own_values?: unknown } & Record<string, unknown>>(old: T | undefined, row: T): T {
  if (!old) return row;
  const same = (a: unknown, b: unknown) => sameValue(a ?? null, b ?? null);
  if (!same(old.ext?.recVer, row.ext?.recVer)) return row;
  const goal = (v: unknown) => v && typeof v === 'object' ? (v as Record<string, unknown>).goal ?? null : null;
  const changed = RECORD_FIELDS.some((k) => !same(old[k], row[k])) || !same(goal(old.own_values), goal(row.own_values)) || !same(old.groups.done, row.groups.done);
  return changed ? { ...row, ext: { ...row.ext, recVer: row.seq } } : row;
}
/** The day-row fields whose change is a record write (the SQL trigger tu_day_record_version_v1 reads the same). */
const DAY_RECORD_FIELDS = ['percent', 'amount', 'started_at', 'done_kind'] as const;
/** A round's record fields (the SQL trigger tu_occ_record_version_v1 reads the same). */
const OCCURRENCE_RECORD_FIELDS = ['status', 'percent', 'done_on', 'done_kind', 'amount', 'started_at', 'done_item_ids'] as const;
type Versioned = { seq: number; ext: TuJsonObject } & Record<string, unknown>;
/** A day row holds a record value (20261125160000: the new-row rule; SQL tu_day_record_version_v1). */
export const dayHasRecord = (row: Record<string, unknown>) => DAY_RECORD_FIELDS.some((k) => row[k] != null);
/** A round holds a record (status other than open, a percent, a number, a timer, an ending, checked items). */
export function occurrenceHasRecord(row: Record<string, unknown>): boolean {
  const items = row.done_item_ids;
  return (row.status ?? 'open') !== 'open' || Number(row.percent ?? 0) !== 0 || row.amount != null || row.started_at != null
    || row.done_kind != null || row.done_on != null || (Array.isArray(items) && items.length > 0);
}
/**
 * 시각 알림 r3 규칙 1 (Codex r2 P0-1): whether a write changed a round's record (the fields that move ext.recVer). The round's
 * writer and time (device_id, at_ms), which the stale check reads with recVer, move only when this is true; an existing
 * round is compared with what it held, a new one asks whether it holds a record. (SQL: 02's last piece, same fields.)
 */
export function occurrenceRecordChanged(old: Record<string, unknown> | undefined, row: Record<string, unknown>): boolean {
  if (!old) return occurrenceHasRecord(row);
  const same = (a: unknown, b: unknown) => sameValue(a ?? null, b ?? null);
  return OCCURRENCE_RECORD_FIELDS.some((k) => !same(old[k], row[k]));
}
function carryRecordVersion<T extends Versioned>(fields: readonly string[], hasRecord: (row: T) => boolean, old: T | undefined, row: T): T {
  const same = (a: unknown, b: unknown) => sameValue(a ?? null, b ?? null);
  if (!old) return row;
  // A write that puts a row back (an undo; its ext.version names this very write) keeps the versions it was given (r10, Neon
  // r6f P1): recVer as before the undone command, or none — then the row reads the version the undo put back.
  const put = row.ext?.version;
  if (put && typeof put === 'object' && !Array.isArray(put) && put.row === row.seq) return row;
  if (typeof row.ext?.recVer === 'number' && !same(old.ext?.recVer, row.ext?.recVer)) return row;
  // 20261125160000 (Neon r6g P2): a deleted row that comes back is a new row — 0, or its seq when it holds a record value.
  if (old.deleted_at && !row.deleted_at) return { ...row, ext: { ...row.ext, recVer: hasRecord(row) ? row.seq : 0 } };
  const changed = fields.some((k) => !same(old[k], row[k]));
  return { ...row, ext: { ...row.ext, recVer: changed ? row.seq : recordVersion(old) } };
}
/**
 * A round a write makes (r10, Neon r6f P2-1): record version 0 unless it holds a record (status other than open, a percent, a
 * number, a timer, an ending, checked items), then its seq. A round given one keeps it. (SQL: tu_dispatch_stage3's write loop.)
 */
export function newOccurrenceRecordVersion<T extends Versioned>(row: T): T {
  if (typeof row.ext?.recVer === 'number') return row;
  return { ...row, ext: { ...row.ext, recVer: occurrenceHasRecord(row) ? row.seq : 0 } };
}
/**
 * A round as the server stores it (기록 종류 v3 r9, Neon r6e P2-2): the same rule as a day row. A write of its record fields
 * (status, percent, ending, number, timer, checked items, deletion) moves ext.recVer to the round's seq; any other write (a
 * memo) carries it, or the round's seq when it has none (made before it). A new round keeps what it is given.
 */
export function withOccurrenceRecordVersion<T extends Versioned>(old: T | undefined, row: T): T {
  return carryRecordVersion(OCCURRENCE_RECORD_FIELDS, occurrenceHasRecord, old, row);
}
/**
 * A day row as the server stores it (기록 종류 v3 r8, Codex r6d P1-4): every day-row write passes here. A write of its record
 * fields moves ext.recVer to the row's seq; any other write (a move, its undo) carries it — a row without one (made before
 * 20261124140000) gets its seq, the version it had; a write that set recVer itself (record.put, its undo) keeps it. A new row
 * keeps what it is given, as the SQL trigger (UPDATE only) does: a row without recVer reads its seq.
 */
export function withDayRecordVersion<T extends Versioned>(old: T | undefined, row: T): T {
  return carryRecordVersion(DAY_RECORD_FIELDS, dayHasRecord, old, row);
}
export function withVersion(ext: TuJsonObject | null | undefined, s: number, row: number): TuJsonObject {
  return { ...withoutVersion(ext), version: { s, row } };
}
