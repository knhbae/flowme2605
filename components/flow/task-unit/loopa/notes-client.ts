import { createContext, useContext } from 'react';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import { noCheck } from '../../../../lib/flow/task-unit/model/event-read';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { ReviewTarget } from '../../../../lib/flow/task-unit/flow/review-state';
import type { FlowNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';

/**
 * 따라 하기 고리 A: the signed-in call to /api/alpha/flow-notes. TuApp gives it only while FLOW_NOTES_WRITE is on (and the
 * public Flow route is open); without it the finish bar and the rest behave exactly as before.
 */
export type FlowNotesCall = (request: FlowNotesRequest) => Promise<Record<string, unknown>>;
export const FlowNotesContext = createContext<FlowNotesCall | null>(null);
export const useFlowNotesCall = () => useContext(FlowNotesContext);

export type ReviewEntry = ReviewTarget & { open: boolean };
export const ReviewEntryContext = createContext<((entry: ReviewEntry | null) => void) | null>(null);
export const useReviewEntry = () => useContext(ReviewEntryContext);

/** Only the checkable top-level tasks of this copy count, even if the same Flow was imported twice.
 * The import also contains 기준 날 rows, which have no checkbox and stay open. */
export function finishedFlowOf(store: TuStore, imports: readonly FlowImport[] | undefined, taskId: string) {
  const task = store.getTask(taskId);
  if (!task?.folder_id || task.parent_id || task.deleted_at || task.status !== 'done' || noCheck(task)) return null;
  const run = imports?.find(r => !r.undone && r.folderId === task.folder_id &&
    r.items.some(i => i.id === taskId && !i.parentId));
  if (!run) return null;
  for (const item of run.items) {
    if (item.parentId || item.kind === 'repeat') continue;
    const row = store.getTask(item.id);
    if (!row || (!row.deleted_at && !noCheck(row) && row.status !== 'done')) return null;
  }
  return run.flow.flowId;
}

/** Makers still need stats and moderation without a copy. Scope the mine cache to the current eligibility. */
export function notesForCopies(send: FlowNotesCall, canReadMine: boolean): FlowNotesCall {
  return body => body.kind === 'mine' && !canReadMine ? Promise.resolve({ ok: true, notes: [] }) : send(body);
}

const failed = { ok: false, reason: 'unavailable' } as const;
/** The calls without sign-in (the receiving page's read and 신고): no token, no cookie. */
export async function anonNotesCall(request: FlowNotesRequest, fetcher: typeof fetch = fetch): Promise<Record<string, unknown>> {
  try {
    const res = await fetcher('/api/alpha/flow-notes', {
      method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
    });
    const reply: unknown = await res.json().catch(() => null);
    return reply && typeof reply === 'object' && typeof (reply as { ok?: unknown }).ok === 'boolean' ? reply as Record<string, unknown> : { ...failed };
  } catch { return { ...failed }; }
}

/** The note id of a task's Flow line on this device, so unchecking can take it off the page (POLICIES 3절). */
const noteKey = (owner: string, taskId: string) => 'flowme:loopa-note:v1:' + owner + ':' + taskId;
export function rememberFlowNote(owner: string, taskId: string, id: string | null) {
  try { if (id) window.localStorage.setItem(noteKey(owner, taskId), id); else window.localStorage.removeItem(noteKey(owner, taskId)); } catch { /* none kept */ }
}
export function flowNoteOf(owner: string, taskId: string): string | null {
  try { return window.localStorage.getItem(noteKey(owner, taskId)); } catch { return null; }
}
/** One of my Flow lines, as flowme_tu_flow_notes_mine_v1 sends it (for 할 일 자세히 and the undo guard). */
export type MyFlowLine = { id: string; task: string | null; repeat?: string; day?: string; flowId: string; body: string; public: boolean; hidden: boolean; /** 첫 판 6 */ makerHidden?: true };
export function readMyLines(raw: unknown): MyFlowLine[] {
  const notes = raw && typeof raw === 'object' && (raw as { ok?: unknown }).ok === true ? (raw as { notes?: unknown }).notes : null;
  if (!Array.isArray(notes)) return [];
  return notes.flatMap(n => {
    const r = n && typeof n === 'object' ? n as Record<string, unknown> : null;
    if (!r || typeof r.id !== 'string' || typeof r.flowId !== 'string' || typeof r.body !== 'string') return [];
    const occurrence = r.task == null && typeof r.repeat === 'string' && typeof r.day === 'string' ? { repeat: r.repeat, day: r.day } : {};
    return [{ id: r.id, task: typeof r.task === 'string' ? r.task : null, ...occurrence, flowId: r.flowId, body: r.body, public: r.public === true, hidden: r.hidden === true, ...(r.makerHidden === true ? { makerHidden: true as const } : {}) }];
  });
}
/**
 * The account's lines, read once per sign-in and shared (Fable P1-4: not 500 rows on every bar). Every write here
 * (put, unpublish, delete) reads it again, and the listeners (할 일 자세히, the guard) redraw.
 */
const mineRead = new WeakMap<FlowNotesCall, Promise<MyFlowLine[]>>();
const mineListeners = new Set<() => void>();
export function myFlowLines(call: FlowNotesCall, fresh = false): Promise<MyFlowLine[]> {
  let p = fresh ? undefined : mineRead.get(call);
  if (!p) {
    // A failed read is not kept: the next look asks again.
    const read: Promise<MyFlowLine[]> = call({ kind: 'mine' }).then(r => (r.ok === true ? readMyLines(r) : Promise.reject(r)))
      .catch(() => { if (mineRead.get(call) === read) mineRead.delete(call); return []; });
    p = read;
    mineRead.set(call, p);
  }
  return p;
}
export function onMyFlowLines(listener: () => void): () => void {
  mineListeners.add(listener);
  return () => { mineListeners.delete(listener); };
}
export function myFlowLinesChanged(call: FlowNotesCall): Promise<MyFlowLine[]> {
  return myFlowLines(call, true).then(list => { for (const l of [...mineListeners]) l(); return list; });
}
/** Take a line off the Flow page or delete it (할 일 자세히, the saved notice); the shared list is read again after. */
export async function changeFlowLine(call: FlowNotesCall, kind: 'unpublish' | 'delete', id: string): Promise<boolean> {
  const reply = await call({ kind, id }).catch(() => null);
  myFlowLinesChanged(call);
  return reply?.ok === true;
}

/**
 * The check went back: the line of that step goes off the page for good (put again to show it again). The database
 * hides it while unchecked, but a later check would show it again; this is called from every way a check goes back on
 * this device (the bar, and FlowLineUndoGuard for the list, 자세히, 일괄 되돌리기 and another device's change arriving
 * here). When this device does not know the line, the account's own list is read.
 */
export async function unpublishAfterUndo(call: FlowNotesCall, owner: string, taskId: string): Promise<void> {
  let id = flowNoteOf(owner, taskId);
  if (!id) id = (await myFlowLines(call)).find(n => n.task === taskId && n.public)?.id ?? null;
  if (id) await changeFlowLine(call, 'unpublish', id);
}
