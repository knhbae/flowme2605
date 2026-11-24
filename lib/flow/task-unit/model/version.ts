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
export function withoutVersion(ext: TuJsonObject | null | undefined): TuJsonObject {
  const { version: _version, ...rest } = ext ?? {};
  return rest;
}
export function withVersion(ext: TuJsonObject | null | undefined, s: number, row: number): TuJsonObject {
  return { ...withoutVersion(ext), version: { s, row } };
}
