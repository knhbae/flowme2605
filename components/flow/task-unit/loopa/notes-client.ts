import { createContext, useContext } from 'react';
import type { FlowNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';

/**
 * 따라 하기 고리 A: the signed-in call to /api/alpha/flow-notes. TuApp gives it only while FLOW_NOTES_WRITE is on (and the
 * public Flow route is open); without it the finish bar and the rest behave exactly as before.
 */
export type FlowNotesCall = (request: FlowNotesRequest) => Promise<Record<string, unknown>>;
export const FlowNotesContext = createContext<FlowNotesCall | null>(null);
export const useFlowNotesCall = () => useContext(FlowNotesContext);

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
/**
 * The check went back: the line of that step goes off the page for good (put again to show it again). The database already
 * hides it while unchecked; this keeps a later check from showing an old line again. When this device does not know the
 * line, the account's own list is read.
 */
export async function unpublishAfterUndo(call: FlowNotesCall, owner: string, taskId: string): Promise<void> {
  let id = flowNoteOf(owner, taskId);
  if (!id) {
    const mine = await call({ kind: 'mine' }).catch(() => null);
    const list = Array.isArray(mine?.notes) ? mine!.notes as { id?: unknown; task?: unknown; public?: unknown }[] : [];
    const hit = list.find(n => n.task === taskId && n.public === true);
    id = typeof hit?.id === 'string' ? hit.id : null;
  }
  if (id) await call({ kind: 'unpublish', id }).catch(() => null);
}
