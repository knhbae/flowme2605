// 반복을 지울지 멈출지 (12/8, 서버 판정): the server decides when it applies a repeat.delete. A repeat holding a record (a live
// round row, record note or time block, any day, from any device) is stopped instead, from today (its start at the latest);
// one holding none goes to the trash. model/stage3-decision.ts (the store's own view and the synthetic server) and SQL
// tu_apply_internal_v1 (20261208150000) apply the same rule. Every path that takes a repeat away sends repeat.delete, the
// user's intent: 반복 지우기, 묶음 빼기 (FolderV2Detail) and 폴더 지우기 → 할 일도 같이 지우기 (store deleteFolder). What
// this device reads here only words the confirmations (r4 rule 4 / r5d, Codex r3 P0-05 and r5c: today even when today holds
// one). The ordinary 반복 그만두기 (repeat/commands stopSeries) picks its own day and does not use this.
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat } from '../model/types';

type Notes = readonly { target_type: string; target_id: string; day: string; deleted_at: string | null }[];
type Rounds = readonly Pick<TuOccurrence, 'repeat_id' | 'day' | 'deleted_at'>[];

/** The day a repeat holding a record stops on: `today`, never before its start (one rule with the server). */
export const stopFrom = (start: string, today: string) => (today > start ? today : start);
/** Seoul's day of a command's time: the server reads a repeat.delete's day so (as an occurrence's done_on). */
export const seoulDay = (t: number) => new Date(t + 9 * 3600000).toISOString().slice(0, 10);

/** A repeat read to hold nothing (a screen that has not read it yet). */
export const NO_RECORDS: { readonly any: boolean; readonly today: boolean } = { any: false, today: false };
/** What this device reads a repeat to hold: any record, and one on `today`. */
export function repeatRecords(id: string, occurrences: Rounds, notes: Notes, today: string): { any: boolean; today: boolean } {
  const rounds = occurrences.filter(o => o.repeat_id === id && !o.deleted_at);
  const written = notes.filter(n => n.target_type === 'repeat' && n.target_id === id && !n.deleted_at);
  return { any: rounds.length + written.length > 0, today: rounds.some(o => o.day === today) || written.some(n => n.day === today) };
}

/**
 * The day a repeat holding a record (a live round row or record note, any day) stops on instead of being deleted: always today
 * (r5d, Codex r5c: a round of today holding only a memo stayed a to-do under '폴더 없음' when it stopped tomorrow), never
 * before its start. Its rows stay on it; from that day it has no round to do (repeat/projection). Null: it holds none.
 * What this device reads, for the confirmations: the server decides with what it holds when it applies the delete.
 */
export function repeatStopDay(r: Pick<TuRepeat, 'id' | 'start_date'>, occurrences: Rounds, notes: Notes, today: string): string | null {
  return repeatRecords(r.id, occurrences, notes, today).any ? stopFrom(r.start_date, today) : null;
}

/** The ops taking a folder's running repeats away with it: each a repeat.delete in `deleteBatch` (the server stops one holding a record). */
export function folderRepeatOps(repeats: readonly TuRepeat[], folderId: string, deleteBatch: string,
  head: (id: string) => { id: string; opId: string; at: number }): TuOp[] {
  return repeats.filter(r => r.folder_id === folderId && !r.deleted_at && !r.stopped_on)
    .map(r => ({ ...head(r.id), kind: 'repeat.delete', base: r.seq, deleteBatch }) as TuOp);
}

const md = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8));
/**
 * The line of the 반복 그만두기 · 반복 지우기 confirmation (12/8). 지우기 of a repeat holding a record says it stops instead
 * (the server's rule); one holding none keeps the line it had. 그만두기 says from which day and that today's record stays too
 * when today holds one (Codex r5d P2: '지난 회차의 기록은 남습니다' left today's memo unclear).
 */
export function repeatEndLine(kind: 'stop' | 'delete', held: { any: boolean; today: boolean }, from: string, today: string): string {
  if (kind === 'delete') return held.any ? '기록이 있어서 지우지 않고 멈춰요. 오늘부터 안 나오고 기록은 그대로 남아요.' : '지난 회차의 기록은 남습니다.';
  if (from > today) return md(from) + '부터 안 나와요. 기록은 그대로 남아요.';
  return held.today ? '오늘부터 안 나와요. 오늘 기록까지 모두 남아요.' : '오늘부터 안 나와요. 지난 기록은 남아요.';
}
/** The notice after 반복 지우기: '반복을 지웠어요', or, for a repeat this device read to hold a record, that it stopped. */
export const repeatDeletedText = (held: { any: boolean }) => (held.any ? '기록이 있어서 지우지 않고 멈췄어요' : '반복을 지웠어요');
/** The sync notice (store-port 'repeat-kept'): the server stopped a repeat this device deleted, for a record it had not read. */
export const REPEAT_KEPT_NOTICE = '다른 기기에서 쓴 기록이 있어 지우지 않고 멈췄어요.';
