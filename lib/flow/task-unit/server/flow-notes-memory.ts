import { randomUUID } from 'node:crypto';
import { flowStepOf, hasPii, type ReportReason } from '../flow/loopa';
import { exportState } from './flow-state';
import type { TuMemoryBackend } from './memory-backend';
import type { FlowNotesRequest } from './flow-notes-wire';

/**
 * The stage-3 DB functions for the local synthetic backend only (FLOWME_ALPHA_TU_BACKEND=memory): enough of
 * tu_flow_note_v1 · tu_flow_notes_public_v1 · tu_flow_report_v1 · tu_op_act_v1 to see the screens work on 127.0.0.1.
 * The real rules (and their 151 scenarios) live in the database; this copies what the screens can see, not every limit.
 */
type Note = { id: string; owner: string; task: string; flowId: string; stepId: string; body: string; public: boolean;
  hidden: boolean; kept: boolean; at: number };
type Report = { id: string; flowId: string; noteId: string | null; reason: ReportReason | 'auto'; body: string | null; open: boolean; hits: number; at: number };
type Follow = { owner: string; flowId: string; counted: boolean; finished: boolean };

const month = (at: number) => new Date(at + 9 * 3600_000).toISOString().slice(0, 7);

export class FlowNotesMemory {
  private notes: Note[] = [];
  private reports: Report[] = [];
  private follows: Follow[] = [];
  private calendars = new Map<string, number>();
  readonly operators = new Set<string>();
  constructor(private readonly now = Date.now) {}

  private task(repo: TuMemoryBackend, owner: string, id: string) {
    return repo.flowSnapshot(owner).tasks.find(t => t.id === id && !t.deleted_at);
  }
  private origin(repo: TuMemoryBackend, owner: string, taskId: string) {
    const s = repo.flowSnapshot(owner);
    return flowStepOf(exportState(s).imports, s.tasks.find(t => t.id === taskId && !t.deleted_at));
  }
  /** As tu_flow_note_live_v1: still done, still from a live import, step still in the published version. */
  private live(repo: TuMemoryBackend, n: Note) {
    const t = this.task(repo, n.owner, n.task);
    if (!t || t.status !== 'done') return false;
    const o = this.origin(repo, n.owner, n.task);
    const pub = repo.publishedFlow(n.flowId) as { steps?: { id: string }[] } | null;
    return !!o && o.flowId === n.flowId && !!pub?.steps?.some(st => st.id === n.stepId);
  }

  handle(repo: TuMemoryBackend, owner: string | null, r: FlowNotesRequest): Record<string, unknown> {
    if (r.kind === 'public') return this.read(repo, r.flowId);
    if (r.kind === 'report') return this.report(repo, r.flowId, r.noteId, r.reason, r.body);
    if (r.kind === 'calendar') {
      if (!repo.publishedFlow(r.flowId)) return { ok: false, reason: 'not-found' };
      this.calendars.set(r.flowId, (this.calendars.get(r.flowId) ?? 0) + 1);
      return { ok: true };
    }
    if (!owner) return { ok: false, reason: 'unauthenticated' };
    switch (r.kind) {
      case 'put': {
        const t = this.task(repo, owner, r.task);
        if (!t || t.parent_id) return { ok: false, reason: 'not-found' };
        if (t.status !== 'done') return { ok: false, reason: 'not-done' };
        const o = this.origin(repo, owner, r.task);
        if (!o) return { ok: false, reason: 'not-flow' };
        let n = this.notes.find(x => x.owner === owner && x.task === r.task);
        if (!n) { n = { id: randomUUID(), owner, task: r.task, flowId: o.flowId, stepId: o.stepId, body: r.body, public: r.public, hidden: false, kept: false, at: this.now() }; this.notes.push(n); }
        else { if (n.body !== r.body) n.kept = false; Object.assign(n, { flowId: o.flowId, stepId: o.stepId, body: r.body, public: r.public }); }
        const warned = r.public && hasPii(r.body);
        if (warned && !this.reports.some(x => x.noteId === n!.id && x.reason === 'auto' && x.open))
          this.reports.push({ id: randomUUID(), flowId: n.flowId, noteId: n.id, reason: 'auto', body: null, open: true, hits: 1, at: this.now() });
        if (!warned) for (const x of this.reports) if (x.noteId === n.id && x.reason === 'auto') x.open = false;
        return { ok: true, id: n.id, month: month(n.at), public: n.public, hidden: n.hidden, warned };
      }
      case 'unpublish': {
        const n = this.notes.find(x => x.owner === owner && x.id === r.id);
        if (!n) return { ok: false, reason: 'not-found' };
        n.public = false;
        return { ok: true, public: false };
      }
      case 'delete': {
        const n = this.notes.find(x => x.owner === owner && x.id === r.id);
        if (!n) return { ok: false, reason: 'not-found' };
        if (n.hidden) { n.body = '(지운 글)'; n.public = false; return { ok: true, deleted: true, cleared: true }; }
        this.notes = this.notes.filter(x => x !== n);
        return { ok: true, deleted: true };
      }
      case 'mine':
        return { ok: true, notes: this.notes.filter(n => n.owner === owner).map(n => ({ id: n.id, task: n.task, repeat: null, day: null, flowId: n.flowId,
          stepId: n.stepId, body: n.body, public: n.public, hidden: n.hidden, month: month(n.at) })) };
      case 'follow': {
        let f = this.follows.find(x => x.owner === owner && x.flowId === r.flowId);
        if (!f) { f = { owner, flowId: r.flowId, counted: r.counted ?? true, finished: !!r.finished }; this.follows.push(f); }
        else { if (r.counted !== null) f.counted = r.counted; if (r.finished) f.finished = true; }
        return { ok: true, counted: f.counted, finished: f.finished };
      }
      case 'stats': {
        if (repo.flowAuthor(r.flowId) !== owner) return { ok: false, reason: 'not-found' };
        const people = this.people(repo, r.flowId);
        const live = this.notes.filter(n => n.flowId === r.flowId && n.public && !n.hidden && this.live(repo, n));
        return { ok: true, people: people.length, finished: people.filter(f => f.finished).length, calendar: this.calendars.get(r.flowId) ?? 0, notes: live.length,
          notesWeek: live.filter(n => n.at >= this.now() - 7 * 86400_000).length };
      }
      case 'operator':
        return { ok: true, operator: this.operators.has(owner) };
      case 'op.reports':
        if (!this.operators.has(owner)) return { ok: false, reason: 'forbidden' };
        return { ok: true, reports: this.reports.filter(x => x.open).sort((a, b) => b.at - a.at).map(x => {
          const n = x.noteId ? this.notes.find(y => y.id === x.noteId) : null;
          return { id: x.id, at: new Date(x.at).toISOString(), reason: x.reason, body: x.body, kind: x.noteId ? 'note' : 'flow', flowId: x.flowId, hits: x.hits,
            title: (repo.publishedFlow(x.flowId) as { title?: string } | null)?.title ?? null,
            note: n ? { id: n.id, body: n.body, stepId: n.stepId, public: n.public, hidden: n.hidden, kept: n.kept } : null };
        }) };
      case 'op.act': {
        if (!this.operators.has(owner)) return { ok: false, reason: 'forbidden' };
        const n = this.notes.find(x => x.id === r.note);
        if (!n) return { ok: false, reason: 'not-found' };
        if (r.action === 'hide') n.hidden = true;
        else if (r.action === 'unhide') n.hidden = false;
        else { n.kept = true; n.hidden = false; }
        if (r.action !== 'unhide') for (const x of this.reports) if (x.noteId === n.id) x.open = false;
        return { ok: true, changed: true };
      }
    }
  }

  private people(repo: TuMemoryBackend, flowId: string) {
    const author = repo.flowAuthor(flowId);
    return this.follows.filter(f => f.flowId === flowId && f.counted && f.owner !== author && !this.operators.has(f.owner));
  }

  private read(repo: TuMemoryBackend, flowId: string): Record<string, unknown> {
    const pub = repo.publishedFlow(flowId) as { steps?: { id: string }[] } | null;
    if (!pub?.steps) return { ok: false, reason: 'not-found' };
    // Per writer and step, the newest line only; a hidden newest line hides the older ones too.
    const newest = new Map<string, Note>();
    for (const n of this.notes.filter(x => x.flowId === flowId && x.public && this.live(repo, x)).sort((a, b) => b.at - a.at)) {
      const k = n.owner + '\u0000' + n.stepId;
      if (!newest.has(k)) newest.set(k, n);
    }
    const shown = [...newest.values()].filter(n => !n.hidden);
    const steps = pub.steps.flatMap(st => {
      const list = shown.filter(n => n.stepId === st.id).sort((a, b) => b.at - a.at);
      if (!list.length) return [];
      return [{ id: st.id, total: list.length, notes: list.slice(0, 20).map(n => {
        const folded = !n.kept && this.reports.some(x => x.noteId === n.id && x.open && (x.reason === 'privacy' || x.reason === 'abuse'));
        return folded ? { id: n.id, month: month(n.at), folded: true } : { id: n.id, month: month(n.at), body: n.body };
      }) }];
    });
    const people = this.people(repo, flowId), count = people.length, fin = people.filter(f => f.finished).length;
    return { ok: true, flowId, notes: steps.reduce((a, s) => a + s.total, 0), steps,
      people: { any: count > 0, count: count >= 6 ? count : null, finished: count >= 6 && fin >= 3 ? fin : null } };
  }

  private report(repo: TuMemoryBackend, flowId: string, noteId: string | null, reason: ReportReason, body: string | null): Record<string, unknown> {
    if (!repo.publishedFlow(flowId)) return { ok: false, reason: 'not-found' };
    if (noteId && !this.notes.some(n => n.id === noteId && n.flowId === flowId && n.public && !n.hidden && this.live(repo, n))) return { ok: false, reason: 'not-found' };
    const open = this.reports.find(x => x.flowId === flowId && x.noteId === noteId && x.reason === reason && x.open);
    if (open) { open.hits++; return { ok: true }; }
    this.reports.push({ id: randomUUID(), flowId, noteId, reason, body, open: true, hits: 1, at: this.now() });
    return { ok: true };
  }
}

const cache = globalThis as typeof globalThis & { flowmeLoopaNotes?: FlowNotesMemory };
export const localFlowNotes = cache.flowmeLoopaNotes ??= new FlowNotesMemory();
