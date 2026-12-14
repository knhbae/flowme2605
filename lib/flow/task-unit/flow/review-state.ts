import { cleanRecordText, noteAt, noteFields } from '../model/record-extra';
import type { NoteTarget } from '../model/stage3';
import type { TuStore } from '../model/store-port';
import { flowLineText, type FlowNotesRequest } from '../server/flow-notes-wire';
import { FLOW_NOTE_CLEARED, FLOW_NOTE_MAX, FLOW_LINE_COPY } from './loopa';
import { REVIEW_CONTACT_WARNING, reviewContacts } from './review-contact';

export type ReviewTarget = { target: NoteTarget; id: string; day: string };
export type ReviewLine = { id: string; body: string; public: boolean; hidden: boolean; makerHidden?: boolean; reason?: string };
type Call = (r: FlowNotesRequest) => Promise<Record<string, unknown>>;
export const REVIEW_UNDO_MS = 5000;
export const REVIEW_STALE = '다른 곳에서 기록이 바뀌었어요. 다시 열어 확인해 주세요.';
export const REVIEW_LOAD_FAILED = '후기 상태를 확인하지 못했어요.';
export const REVIEW_PENDING = '못 보냄';
export const reviewBody = (text: string) => flowLineText(text, FLOW_NOTE_MAX)?.body;
export const reviewBlocked = (line?: ReviewLine | null) => !!(line?.hidden || line?.makerHidden);

/** Check both the original draft and what remains after filtering and the 80-character cut. */
export function draftContacts(text: string) {
  const hits = reviewContacts(text);
  if (hits.length) return { text, hits };
  const body = reviewBody(text);
  if (!body || body === text) return null;
  const projected = reviewContacts(body);
  return projected.length ? { text: flowLineText(text, text.length)!.body, hits: projected } : null;
}

/** mine also contains repeat/day and, when supplied, the moderation reason. Never match two null task ids. */
export async function readReview(call: Call, key: ReviewTarget): Promise<ReviewLine | null> {
  const reply = await call({ kind: 'mine' });
  if (reply.ok !== true || !Array.isArray(reply.notes)) throw Error('mine');
  const row = reply.notes.find(n => n && (key.target === 'task'
    ? n.task === key.id : n.repeat === key.id && n.day === key.day));
  if (!row) return null;
  if (typeof row.id !== 'string' || typeof row.body !== 'string' || typeof row.public !== 'boolean') throw Error('line');
  const reason = row.hiddenReason ?? row.hideReason;
  return { id: row.id, body: row.body, public: row.public, hidden: row.hidden === true,
    makerHidden: row.makerHidden === true, ...(typeof reason === 'string' ? { reason } : {}) };
}

function legacy(store: TuStore, k: ReviewTarget) {
  return k.target === 'task' ? store.getDayRecords(k.id).find(r => !r.deleted_at && r.day === k.day)?.ext
    : store.getOccurrences().find(o => !o.deleted_at && o.repeat_id === k.id && o.day === k.day)?.ext;
}
export function reviewRecord(store: TuStore, k: ReviewTarget) {
  return noteFields(noteAt(store.getRecordNotes(), k.target, k.id, k.day), legacy(store, k)).note ?? '';
}
export function reviewDone(store: TuStore, k: ReviewTarget) {
  if (k.target === 'repeat') return store.getOccurrences().some(o =>
    o.repeat_id === k.id && o.day === k.day && !o.deleted_at && o.status === 'done');
  const t = store.getTask(k.id);
  return !!t && !t.deleted_at && t.status === 'done' && t.done_on === k.day;
}

/** A replay is an explicit user action. Keep the pre-edit text so that a later edit cannot be overwritten. */
export type ReviewChange = {
  action: 'save' | 'delete' | 'restore';
  text: string;
  before: string;
  publish: boolean;
  prior?: Pick<ReviewLine, 'id' | 'body' | 'public'> | null;
};
export function previousReview(line: ReviewLine | null) {
  return line && { id: line.id, body: line.body, public: line.public };
}

const retries = new Map<string, ReviewChange>();
const retryKey = (owner: string, k: ReviewTarget) => 'flowme:review-retry:v1:' + JSON.stringify([owner, k.target, k.id, k.day]);
export function keepReview(owner: string, k: ReviewTarget, change: ReviewChange | null) {
  const key = retryKey(owner, k);
  try {
    if (change) window.localStorage.setItem(key, JSON.stringify(change));
    else window.localStorage.removeItem(key);
    retries.delete(key);
  } catch {
    // Blocked site data: keep the latest decision only for this session.
    if (change) retries.set(key, change); else retries.delete(key);
  }
}
export function pendingReview(owner: string, k: ReviewTarget): ReviewChange | null {
  const key = retryKey(owner, k);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return retries.get(key) ?? null;
    const v = JSON.parse(raw);
    if (v && ['save', 'restore', 'delete'].includes(v.action) && typeof v.text === 'string' && typeof v.before === 'string'
        && typeof v.publish === 'boolean' && (v.action === 'save' || !v.publish)) return v;
    return null;
  } catch { return retries.get(key) ?? null; }
}

/** The record can be longer than the public copy. A mismatched day's note belongs to the writer, never to delete. */
export function matchesReview(text: string, line: ReviewLine | null) {
  return !line || line.body === FLOW_NOTE_CLEARED || reviewBody(text) === line.body;
}

async function writeRecord(store: TuStore, k: ReviewTarget, before: string, next: string) {
  const { finishNoteOp, waitForFinishNoteOutcome } = await import('../compute/finish-prompt');
  const current = reviewRecord(store, k);
  if (current !== before && current !== next) return 'conflict';
  const op = finishNoteOp(store.getRecordNotes(), k.id, k.day, { note: next }, { target: k.target, legacyExt: legacy(store, k) });
  if (!op) {
    if (current !== next) return 'rejected';
    // A local overlay from a pending command is not a server acknowledgement.
    if (store.getSavedNote && store.getSavedNote(k.target, k.id, k.day).text !== next) {
      await store.retrySync?.();
      return store.getSavedNote(k.target, k.id, k.day).text === next ? 'confirmed' : 'waiting';
    }
    return 'confirmed';
  }
  let cmd: string | undefined;
  if (store.commitRecordCommands) [cmd] = await store.commitRecordCommands([[op]]);
  else await store.commitOps([op]);
  if (store.getStatus?.().stopped) await store.retrySync?.();
  return waitForFinishNoteOutcome(store, op.opId, k.id, undefined, cmd);
}

export type ReviewResult = { ok: boolean; message?: string; retry?: boolean; id?: string; public?: boolean; body?: string; deleted?: boolean };
const unsent = { ok: false, retry: true } as const;
const stale = { ok: false, message: REVIEW_STALE } as const;

/** The two resources have separate acknowledgements. Save the private copy first. On deletion take the
 * public copy down first. Each retry re-reads both sides, skipping an already confirmed write. */
export async function applyReview(store: TuStore, call: Call, k: ReviewTarget, change: ReviewChange, canPublish: boolean): Promise<ReviewResult> {
  const { action, before, publish, prior } = change;
  const text = cleanRecordText('note', change.text);
  const body = reviewBody(text);
  if (store.readOnly || store.durable === false || !text || (action === 'save' && !reviewDone(store, k))) return stale;
  if (publish && (action !== 'save' || !canPublish || !body || body === FLOW_NOTE_CLEARED)) return stale;
  if (publish && (draftContacts(change.text) || draftContacts(text))) return { ok: false, message: REVIEW_CONTACT_WARNING };
  let remoteDeleted = false;
  try {
    const line = await readReview(call, k);
    const current = reviewRecord(store, k);
    const next = action === 'delete' ? '' : text;
    if (current !== before && current !== next) return stale;
    const cleared = !line || line.body === FLOW_NOTE_CLEARED;
    const saved = line && line.body === body && line.public === publish;
    if (action === 'restore' && !cleared) return stale;
    if (publish && reviewBlocked(line)) return { ok: false, message: line?.hidden ? '운영자가 숨겼어요' : '만든 사람이 숨겼어요' };
    if (action === 'delete') {
      if (!cleared) {
        if (prior?.id !== line.id || prior.body !== line.body) return stale;
        const result = await call({ kind: 'delete', id: line.id });
        if (!result.ok) return unsent;
        remoteDeleted = true;
      } else if (!line && prior?.id) {
        const result = await call({ kind: 'delete', id: prior.id });
        if (!result.ok) return unsent;
        remoteDeleted = true;
      }
      if (!before || before !== text) return { ok: true };
    } else if (action === 'save' && !saved && prior !== undefined &&
        (prior?.id !== line?.id || prior?.body !== line?.body || prior?.public !== line?.public)) return stale;

    const receipt = await writeRecord(store, k, before, next);
    if (receipt === 'conflict') return stale;
    if (receipt !== 'confirmed') return remoteDeleted ? { ...unsent, deleted: true } : unsent;
    // Undo restores just the full personal record. The next publication always needs fresh consent.
    if (action !== 'save' || !body) return { ok: true };
    if (saved && line) return { ok: true, id: line.id, body: line.body, ...(line.public && !line.hidden && !line.makerHidden ? { public: true } : {}) };
    // A private occurrence needs only its record until a separate review exists.
    if (k.target === 'repeat' && !publish && cleared) return { ok: true };
    if (!reviewDone(store, k) || reviewRecord(store, k) !== text) return stale;
    const target = k.target === 'repeat' ? { repeat: k.id, day: k.day } : { task: k.id };
    const reply = await call({ kind: 'put', ...target, body, public: publish });
    if (reply.reason === 'contact') return { ok: false, message: REVIEW_CONTACT_WARNING };
    if (!reply.ok || typeof reply.id !== 'string') return unsent;
    const message = reply.closed ? FLOW_LINE_COPY.closed : reply.capped ? FLOW_LINE_COPY.capped :
      reply.hidden ? FLOW_LINE_COPY.hidden : line?.makerHidden ? FLOW_LINE_COPY.makerHidden : undefined;
    const confirmedPublic = reply.public === true && !reply.closed && !reply.capped && !reply.hidden && !line?.makerHidden;
    return { ok: true, id: reply.id, message, body, ...(confirmedPublic ? { public: true } : {}) };
  } catch { return remoteDeleted ? { ...unsent, deleted: true } : unsent; }
}
