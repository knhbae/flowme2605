import { isTuDate } from '../compute/dates';
import { FLOW_NOTE_MAX, REPORT_BODY_MAX, isReportReason, type ReportReason } from '../flow/loopa';

/**
 * 따라 하기 고리 A: what the app sends to /api/alpha/flow-notes. Each kind is one of the stage-3 DB functions (applied
 * 12/12, runbooks/mvp-stage3-db-draft/apply.sql); the server passes the reply through.
 * Without sign-in: 'public' (flowme_tu_flow_notes_public_v1) and 'report' (flowme_tu_flow_report_v1).
 * Signed in: the rest; the database reads auth.uid() itself.
 */
export type FlowNotesRequest =
  | { kind: 'public'; flowId: string }
  | { kind: 'public'; flowId: string; stepId: string; afterNote: string }
  /** 첫 판 1c: one calendar file taken from the receiving page (flowme_tu_flow_calendar_take_v1), counted apart from people. */
  | { kind: 'calendar'; flowId: string }
  | { kind: 'report'; flowId: string; noteId: string | null; reason: ReportReason; body: string | null }
  | { kind: 'put'; task: string; body: string; public: boolean }
  | { kind: 'put'; repeat: string; day: string; body: string; public: boolean }
  | { kind: 'unpublish' | 'delete'; id: string }
  | { kind: 'mine' }
  /** counted null (첫 판 3, DB delta follow-keep): keep what the person chose (a new row counts, ★9). */
  | { kind: 'follow'; flowId: string; counted: boolean | null; finished: boolean | null }
  | { kind: 'stats'; flowId: string }
  | { kind: 'operator' }
  | { kind: 'op.reports'; before: string | null }
  | { kind: 'op.act'; action: 'hide' | 'unhide' | 'keep'; note: string }
  /** 첫 판 6 (FLOW_MAKER_HIDE): the maker hides or brings back a 후기 on their own Flow, and reads the ones they hid. */
  | { kind: 'maker.hide'; note: string; hide: boolean }
  | { kind: 'maker.hidden'; flowId: string };
/** Kinds of 첫 판 6: open only with FLOW_MAKER_HIDE (and the public switch). */
export const MAKER_NOTE_KINDS: ReadonlySet<string> = new Set(['maker.hide', 'maker.hidden']);

export const ANON_NOTE_KINDS: ReadonlySet<string> = new Set(['public', 'report', 'calendar']);
/** Kinds of (c): the bar writes and keeps the per-Flow public memory. The rest is (d)·(e). */
export const WRITE_NOTE_KINDS: ReadonlySet<string> = new Set(['put', 'unpublish', 'delete', 'mine', 'follow']);

const FLOW_ID = /^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The same characters tu_flow_note_v1 and tu_flow_report_v1 refuse, written as escapes so an editor cannot drop them
// (Fable P2-11). U+2028·U+2029 too: the database's [[:cntrl:]] may count them (Fable 4절).
const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u115f\u1160\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\u3164\ufeff]/;
const BAD_CHARS_ALL = new RegExp(BAD_CHARS.source, 'g');
/** Length as the database counts it (characters, not UTF-16 halves). */
const charCount = (t: string) => Array.from(t).length;
export const cleanNoteText = (text: string, max: number) => {
  const t = text.trim();
  return charCount(t) >= 1 && charCount(t) <= max && !BAD_CHARS.test(t) ? t : null;
};
/**
 * What a Flow line can carry (Fable P1-2): the refused characters taken out (a joined emoji such as 🏃‍♀️ loses its
 * joiner and shows as two) and cut to max characters. null only when nothing is left.
 */
export function flowLineText(text: string, max: number): { body: string; cut: boolean } | null {
  const plain = text.replace(BAD_CHARS_ALL, '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(plain);
  const body = chars.slice(0, max).join('').trim();
  return body ? { body, cut: chars.length > max } : null;
}
const keysAre = (o: Record<string, unknown>, keys: string[]) => {
  const got = Object.keys(o).sort();
  return got.length === keys.length && [...keys].sort().every((k, i) => k === got[i]);
};
export function validNotesRequest(body: unknown): body is FlowNotesRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  switch (b.kind) {
    case 'public':
      if (typeof b.flowId !== 'string' || !FLOW_ID.test(b.flowId)) return false;
      return keysAre(b, ['kind', 'flowId']) || (keysAre(b, ['kind', 'flowId', 'stepId', 'afterNote'])
        && typeof b.stepId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(b.stepId)
        && typeof b.afterNote === 'string' && UUID.test(b.afterNote));
    case 'stats': case 'calendar': case 'maker.hidden':
      return keysAre(b, ['kind', 'flowId']) && typeof b.flowId === 'string' && FLOW_ID.test(b.flowId);
    case 'report':
      return keysAre(b, ['kind', 'flowId', 'noteId', 'reason', 'body']) && typeof b.flowId === 'string' && FLOW_ID.test(b.flowId)
        && (b.noteId === null || (typeof b.noteId === 'string' && UUID.test(b.noteId))) && isReportReason(b.reason)
        && (b.body === null || (typeof b.body === 'string' && cleanNoteText(b.body, REPORT_BODY_MAX) !== null));
    case 'put': {
      if (typeof b.body !== 'string' || !cleanNoteText(b.body, FLOW_NOTE_MAX) || typeof b.public !== 'boolean') return false;
      const id = 'task' in b ? b.task : b.repeat;
      if (typeof id !== 'string' || id.length < 1 || id.length > 160) return false;
      return keysAre(b, ['kind', 'task', 'body', 'public'])
        || (keysAre(b, ['kind', 'repeat', 'day', 'body', 'public']) && isTuDate(b.day));
    }
    case 'unpublish': case 'delete':
      return keysAre(b, ['kind', 'id']) && typeof b.id === 'string' && UUID.test(b.id);
    case 'mine': case 'operator':
      return keysAre(b, ['kind']);
    case 'follow':
      return keysAre(b, ['kind', 'flowId', 'counted', 'finished']) && typeof b.flowId === 'string' && FLOW_ID.test(b.flowId)
        && (b.counted === null || typeof b.counted === 'boolean') && (b.finished === null || typeof b.finished === 'boolean');
    case 'op.reports':
      return keysAre(b, ['kind', 'before']) && (b.before === null || (typeof b.before === 'string' && UUID.test(b.before)));
    case 'op.act':
      return keysAre(b, ['kind', 'action', 'note']) && (b.action === 'hide' || b.action === 'unhide' || b.action === 'keep')
        && typeof b.note === 'string' && UUID.test(b.note);
    case 'maker.hide':
      return keysAre(b, ['kind', 'note', 'hide']) && typeof b.note === 'string' && UUID.test(b.note) && typeof b.hide === 'boolean';
    default:
      return false;
  }
}

/** The RPC each kind calls and its named arguments (public.flowme_tu_* signatures in apply.sql 20절). */
export function notesRpc(r: FlowNotesRequest): { fn: string; args: Record<string, unknown> } {
  switch (r.kind) {
    case 'public': return 'afterNote' in r
      ? { fn: 'flowme_tu_flow_notes_page_v1', args: { flow_id: r.flowId, step_id: r.stepId, after_note: r.afterNote } }
      : { fn: 'flowme_tu_flow_notes_public_v1', args: { flow_id: r.flowId } };
    case 'calendar': return { fn: 'flowme_tu_flow_calendar_take_v1', args: { flow_id: r.flowId } };
    case 'report': return { fn: 'flowme_tu_flow_report_v1', args: { flow_id: r.flowId, note_id: r.noteId, reason: r.reason, body: r.body } };
    case 'put': {
      const target = 'task' in r ? { task: r.task } : { repeat: r.repeat, day: r.day };
      return { fn: 'flowme_tu_flow_note_v1', args: { op: { action: 'put', ...target, body: r.body, public: r.public } } };
    }
    case 'unpublish': case 'delete': return { fn: 'flowme_tu_flow_note_v1', args: { op: { action: r.kind, id: r.id } } };
    case 'mine': return { fn: 'flowme_tu_flow_notes_mine_v1', args: {} };
    case 'follow': return { fn: 'flowme_tu_flow_follow_v1', args: { flow_id: r.flowId, counted: r.counted, finished: r.finished } };
    case 'stats': return { fn: 'flowme_tu_flow_owner_stats_v1', args: { flow_id: r.flowId } };
    case 'operator': return { fn: 'flowme_tu_am_operator_v1', args: {} };
    case 'op.reports': return { fn: 'flowme_tu_op_reports_v1', args: { lim: 50, before_id: r.before } };
    case 'op.act': return { fn: 'flowme_tu_op_act_v1', args: { op: { action: r.action, note: r.note } } };
    case 'maker.hide': return { fn: 'flowme_tu_flow_maker_hide_v1', args: { note_id: r.note, hide: r.hide } };
    case 'maker.hidden': return { fn: 'flowme_tu_flow_maker_hidden_v1', args: { flow_id: r.flowId } };
  }
}

/** A reply is passed on only as an object with a boolean ok (the database's own shape); anything else is 'unavailable'. */
export function readNotesReply(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) && typeof (raw as { ok?: unknown }).ok === 'boolean'
    ? raw as Record<string, unknown> : { ok: false, reason: 'unavailable' };
}
