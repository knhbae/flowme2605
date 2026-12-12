import { randomUUID } from 'node:crypto';
import { FLOW_NOTE_CLEARED, PUBLIC_NOTES_DAY_CAP, PUBLIC_NOTES_PAGE_SIZE, flowStepOf, foldsAtOnce, hasPii, type ReportReason } from '../flow/loopa';
import { exportState } from './flow-state';
import type { TuMemoryBackend } from './memory-backend';
import type { FlowNotesRequest } from './flow-notes-wire';

/**
 * The stage-3 DB functions for the local synthetic backend only (FLOWME_ALPHA_TU_BACKEND=memory): enough of
 * tu_flow_note_v1 · tu_flow_notes_public_v1 · tu_flow_report_v1 · tu_op_act_v1 to see the screens work on 127.0.0.1.
 * The real rules (and their 151 scenarios) live in the database; this copies what the screens can see, not every limit.
 */
type Target = { task: string; repeat: null; day: null } | { task: null; repeat: string; day: string };
type Note = Target & { id: string; owner: string; flowId: string; versionId?: string; stepId: string; body: string; public: boolean;
  hidden: boolean; kept: boolean; at: number; /** 첫 판 6 */ makerHidden: boolean; /** 첫 판 5: when it last turned public */ publicAt: number | null };
type Report = { id: string; flowId: string; noteId: string | null; reason: ReportReason | 'auto'; body: string | null; open: boolean; hits: number; at: number };
type Follow = { owner: string; flowId: string; counted: boolean; finished: boolean };

const month = (at: number) => new Date(at + 9 * 3600_000).toISOString().slice(0, 7);
const DAY = 86400_000, KST = 9 * 3600_000;
/** The start of today in Asia/Seoul, as the database's date_trunc('day', now() at time zone 'Asia/Seoul'). */
const seoulDayStart = (at: number) => Math.floor((at + KST) / DAY) * DAY - KST;

export class FlowNotesMemory {
  private notes: Note[] = [];
  private deleted = new Map<string, { start: number; count: number }>();

  targetFlow(repo: TuMemoryBackend, owner: string, r: FlowNotesRequest) {
    if (r.kind === 'put') {
      const src = this.source(repo, owner, 'task' in r ? { task: r.task, repeat: null, day: null } : { task: null, repeat: r.repeat, day: r.day });
      return typeof src === 'string' ? null : src.flowId;
    }
    if (r.kind === 'maker.hide') return this.notes.find(n => n.id === r.note)?.flowId;
    if ('id' in r) return this.notes.find(n => n.owner === owner && n.id === r.id)?.flowId;
    return 'flowId' in r ? r.flowId : null;
  }
  private reports: Report[] = [];
  private follows: Follow[] = [];
  private calendars = new Map<string, number>();
  readonly operators = new Set<string>();
  /** 첫 판 5: makers the operator invited (tu_flow_public_makers_v1). 후기 show only on their Flows. */
  readonly publicMakers = new Set<string>();
  constructor(private readonly now = Date.now) {}

  private task(repo: TuMemoryBackend, owner: string, id: string) {
    return repo.flowSnapshot(owner).tasks.find(t => t.id === id && !t.deleted_at);
  }
  private origin(repo: TuMemoryBackend, owner: string, taskId: string) {
    const s = repo.flowSnapshot(owner);
    return flowStepOf(exportState(s).imports, s.tasks.find(t => t.id === taskId && !t.deleted_at));
  }
  /** Use the scheduled occurrence day, even if the writer finished it on a different day. */
  private source(repo: TuMemoryBackend, owner: string, key: Target) {
    if (key.task !== null) {
      const t = this.task(repo, owner, key.task);
      if (!t || t.parent_id) return 'not-found';
      if (t.status !== 'done') return 'not-done';
      return this.origin(repo, owner, key.task) ?? 'not-flow';
    }
    const s = repo.flowSnapshot(owner);
    const repeat = s.repeats.find(r => r.id === key.repeat && !r.deleted_at);
    if (!repeat) return 'not-found';
    if (!s.occurrences.some(o => o.repeat_id === key.repeat && o.day === key.day && !o.deleted_at && o.status === 'done')) return 'not-done';
    return flowStepOf(exportState(s).imports, repeat) ?? 'not-flow';
  }
  /** As tu_flow_note_live_v1: still done, still from a live import, step still in the published version. */
  private live(repo: TuMemoryBackend, n: Note) {
    const o = this.source(repo, n.owner, n);
    if (typeof o === 'string') return false;
    return o.flowId === n.flowId && o.stepId === n.stepId && !!repo.publishedFlow(n.flowId)?.steps.some(st => st.id === n.stepId);
  }

  handle(repo: TuMemoryBackend, owner: string | null, r: FlowNotesRequest): Record<string, unknown> {
    if (r.kind === 'public') return this.readPage(repo, r.flowId, 'afterNote' in r ? r : undefined);
    if (r.kind === 'report') return this.report(repo, r.flowId, r.noteId, r.reason, r.body);
    if (r.kind === 'calendar') {
      if (!repo.publishedFlow(r.flowId)) return { ok: false, reason: 'not-found' };
      this.calendars.set(r.flowId, (this.calendars.get(r.flowId) ?? 0) + 1);
      return { ok: true };
    }
    if (!owner) return { ok: false, reason: 'unauthenticated' };
    switch (r.kind) {
      case 'put': {
        const key: Target = 'task' in r ? { task: r.task, repeat: null, day: null } : { task: null, repeat: r.repeat, day: r.day };
        const o = this.source(repo, owner, key);
        if (typeof o === 'string') return { ok: false, reason: o };
        let n = this.notes.find(x => x.owner === owner && x.task === key.task && x.repeat === key.repeat && x.day === key.day);
        // 첫 판 5: public only on an invited maker's Flow, and at most PUBLIC_NOTES_DAY_CAP turned public today.
        let pub = r.public, closed = false, capped = false;
        if (pub && !this.publicMakers.has(repo.flowAuthor(o.flowId) ?? '')) { pub = false; closed = true; }
        if (pub && !n?.public) {
          const start = seoulDayStart(this.now());
          const deleted = this.deleted.get(owner);
          if ((deleted?.start === start ? deleted.count : 0) + this.notes.filter(x => x.owner === owner && x !== n && x.publicAt !== null && x.publicAt >= start).length >= PUBLIC_NOTES_DAY_CAP) { pub = false; capped = true; }
        }
        // As tu_flow_note_source_v1: edits and late reviews also belong to the imported copy.
        const source = { flowId: o.flowId, versionId: o.versionId, stepId: o.stepId };
        if (!n) { n = { id: randomUUID(), owner, ...key, ...source, body: r.body, public: pub, hidden: false, kept: false, at: this.now(),
          makerHidden: false, publicAt: pub ? this.now() : null }; this.notes.push(n); }
        else { if (n.body !== r.body) n.kept = false; if (pub && !n.public) n.publicAt = this.now(); Object.assign(n, { ...source, body: r.body, public: pub }); }
        const warned = pub && hasPii(r.body);
        if (warned && !this.reports.some(x => x.noteId === n!.id && x.reason === 'auto' && x.open))
          this.reports.push({ id: randomUUID(), flowId: n.flowId, noteId: n.id, reason: 'auto', body: null, open: true, hits: 1, at: this.now() });
        if (!warned) for (const x of this.reports) if (x.noteId === n.id && x.reason === 'auto') x.open = false;
        return { ok: true, id: n.id, month: month(n.at), public: n.public, hidden: n.hidden, warned, ...(closed ? { closed: true } : {}), ...(capped ? { capped: true } : {}) };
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
        // 첫 판 6 (Fable P1-2, as the delta reviews-first-cut): a line the maker hid stays as a row too, so writing it again
        // keeps it hidden (a new row would show it again and free a place under the day cap).
        if (n.hidden || n.makerHidden) {
          n.body = FLOW_NOTE_CLEARED; n.public = false;
          for (const x of this.reports) if (x.noteId === n.id && x.reason === 'auto') x.open = false;
          return { ok: true, deleted: true, cleared: true };
        }
        const start = seoulDayStart(this.now()), deleted = this.deleted.get(owner);
        if (n.publicAt !== null && n.publicAt >= start)
          this.deleted.set(owner, { start, count: (deleted?.start === start ? deleted.count : 0) + 1 });
        this.notes = this.notes.filter(x => x !== n);
        return { ok: true, deleted: true };
      }
      case 'mine':
        return { ok: true, notes: this.notes.filter(n => n.owner === owner).map(n => ({ id: n.id, task: n.task, repeat: n.repeat, day: n.day, flowId: n.flowId,
          stepId: n.stepId, body: n.body, public: n.public, hidden: n.hidden, makerHidden: n.makerHidden, month: month(n.at) })) };
      case 'follow': {
        let f = this.follows.find(x => x.owner === owner && x.flowId === r.flowId);
        if (!f) { f = { owner, flowId: r.flowId, counted: r.counted ?? true, finished: !!r.finished }; this.follows.push(f); }
        else { if (r.counted !== null) f.counted = r.counted; if (r.finished) f.finished = true; }
        return { ok: true, counted: f.counted, finished: f.finished };
      }
      case 'stats': {
        if (repo.flowAuthor(r.flowId) !== owner) return { ok: false, reason: 'not-found' };
        const people = this.people(repo, r.flowId);
        const live = this.notes.filter(n => n.flowId === r.flowId && n.public && !n.hidden && !n.makerHidden && this.live(repo, n));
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
      case 'maker.hide': {
        const n = this.notes.find(x => x.id === r.note);
        if (!n || repo.flowAuthor(n.flowId) !== owner) return { ok: false, reason: 'not-found' };
        // Only a 후기 everyone can see now; one the writer withdrew or the operator hid is not the maker's to hide or bring back.
        if (r.hide) { if (!n.public || n.hidden || !this.live(repo, n)) return { ok: false, reason: 'not-found' }; const changed = !n.makerHidden; n.makerHidden = true; return { ok: true, changed }; }
        const changed = n.makerHidden; n.makerHidden = false;
        return { ok: true, changed };
      }
      case 'maker.hidden': {
        if (repo.flowAuthor(r.flowId) !== owner) return { ok: false, reason: 'not-found' };
        // Fable P1-3: a line a report folded is the operator's to read; it leaves the maker's list as it leaves the count.
        return { ok: true, notes: this.notes.filter(n => n.flowId === r.flowId && n.makerHidden && n.public && !n.hidden && !this.folds(n) && this.live(repo, n))
          .sort((a, b) => b.at - a.at).map(n => ({ id: n.id, stepId: n.stepId, month: month(n.at), body: n.body })) };
      }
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

  /** A line an open 개인정보·욕설 report folds (until the operator keeps it). */
  private folds(n: Note): boolean {
    return !n.kept && this.reports.some(x => x.noteId === n.id && x.open && (x.reason === 'privacy' || x.reason === 'abuse'));
  }

  /**
   * As tu_flow_started_v1 (QA mvp-first #4): a person counts only after finishing a top task (or a repeat's day) of a live
   * import of this Flow; importing alone is not following yet.
   */
  private started(repo: TuMemoryBackend, owner: string, flowId: string): boolean {
    const s = repo.flowSnapshot(owner);
    const ids = new Set(s.imports.filter(i => !i.flow_ref.undone && i.flow_ref.flow?.flowId === flowId).map(i => i.id));
    if (!ids.size) return false;
    const of = (o: unknown) => { const id = (o as { import_id?: unknown } | null)?.import_id; return typeof id === 'string' && ids.has(id); };
    if (s.tasks.some(t => of(t.origin) && !t.parent_id && !t.deleted_at && t.status === 'done')) return true;
    const repeats = new Set(s.repeats.filter(r => of(r.origin) && !r.deleted_at).map(r => r.id));
    return s.occurrences.some(c => repeats.has(c.repeat_id) && c.status === 'done' && !c.deleted_at);
  }
  private people(repo: TuMemoryBackend, flowId: string) {
    const author = repo.flowAuthor(flowId);
    return this.follows.filter(f => f.flowId === flowId && f.counted && f.owner !== author && !this.operators.has(f.owner) && this.started(repo, f.owner, flowId));
  }

  /** The first page covers all steps. Continuations use one step and its last visible note. */
  readPage(repo: TuMemoryBackend, flowId: string, page?: { stepId: string; afterNote: string }): Record<string, unknown> {
    const pub = repo.publishedFlow(flowId);
    if (!pub?.steps || 'ask' in pub) return { ok: false, reason: 'not-found' };
    const people = this.people(repo, flowId), count = people.length, fin = people.filter(f => f.finished).length;
    const peopleOut = { any: count > 0, count: count >= 6 ? count : null, finished: count >= 6 && fin >= 3 ? fin : null };
    // 첫 판 5: 후기 show only on an invited maker's Flow.
    if (!this.publicMakers.has(repo.flowAuthor(flowId) ?? '')) {
      return page ? { ok: false, reason: 'not-found' } : { ok: true, flowId, notes: 0, steps: [], people: peopleOut };
    }
    // Per writer and step, the newest line only; a hidden newest line hides the older ones too.
    const newest = new Map<string, Note>();
    const live = this.notes.filter(n => n.flowId === flowId && (!page || n.stepId === page.stepId) && n.public && this.live(repo, n));
    for (const n of live.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))) {
      const k = n.owner + '\u0000' + n.stepId;
      if (!newest.has(k)) newest.set(k, n);
    }
    // Unversioned snapshots used the legacy folded reply. Versioned pages exclude reports before counting or paging.
    const eligible = [...newest.values()].filter(n => !n.hidden && (pub.versionId || n.makerHidden ? !this.folds(n) : true));
    const steps = pub.steps.flatMap(st => {
      const all = eligible.filter(n => n.stepId === st.id);
      if (!all.length) return [];
      const list = all.filter(n => !n.makerHidden);
      const makerHidden = all.length - list.length;
      const start = page ? list.findIndex(n => n.id === page.afterNote) + 1 : 0;
      if (page && !start) return []; // stale, hidden or from another step
      const end = start + PUBLIC_NOTES_PAGE_SIZE;
      const notes = list.slice(start, end).map(n => {
        const item = { id: n.id, month: month(n.at) };
        if (!pub.versionId) return this.folds(n) ? { ...item, folded: true } : { ...item, body: n.body };
        return { ...item, body: n.body, earlierVersion: !!n.versionId && n.versionId !== pub.versionId };
      });
      return [{ id: st.id, total: list.length, notes, ...(makerHidden ? { makerHidden } : {}),
        ...(end < list.length ? { nextAfter: list[end - 1].id } : {}) }];
    });
    if (page && !steps.length) return { ok: false, reason: 'not-found' };
    return { ok: true, flowId, notes: steps.reduce((a, s) => a + s.total, 0), steps, people: peopleOut };
  }

  private report(repo: TuMemoryBackend, flowId: string, noteId: string | null, reason: ReportReason, body: string | null): Record<string, unknown> {
    if (!repo.publishedFlow(flowId)) return { ok: false, reason: 'not-found' };
    if (noteId && !this.notes.some(n => n.id === noteId && n.flowId === flowId && n.public && !n.hidden && !n.makerHidden && this.live(repo, n))) return { ok: false, reason: 'not-found' };
    // 첫 판 5: one open report per target whatever the reason (the server's own 'auto' warning apart); a 개인정보·욕설 report
    // that joins a 광고·그 밖 one takes its reason, so the line still folds.
    const open = this.reports.find(x => x.flowId === flowId && x.noteId === noteId && x.reason !== 'auto' && x.open);
    if (open) { open.hits++; if (foldsAtOnce(reason) && !foldsAtOnce(open.reason as ReportReason)) open.reason = reason; return { ok: true }; }
    this.reports.push({ id: randomUUID(), flowId, noteId, reason, body, open: true, hits: 1, at: this.now() });
    return { ok: true };
  }
}

const cache = globalThis as typeof globalThis & { flowmeLoopaNotes?: FlowNotesMemory };
export const localFlowNotes = cache.flowmeLoopaNotes ??= new FlowNotesMemory();
