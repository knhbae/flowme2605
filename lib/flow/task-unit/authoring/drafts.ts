/**
 * 계획 만들기 drafts: kept on this device under their own key, apart from the account's tasks and folders (autosave
 * never writes there). One key per account store on this browser (the store's deviceId lives in that account's local
 * database), so two accounts on one browser do not see each other's drafts.
 */
import type { FlowDraftV14 } from '../flow/types';

export type PlanDraft = {
  id: string;
  text: string;
  /** The plan's date the user chose; null = the plan's default. */
  anchorDate: string | null;
  on: string[];
  picks: Record<string, string>;
  /** The example it started from, if any. */
  from: string | null;
  /** Keep the writing after a successful put. Another copy needs confirmation. */
  insertedFolderId?: string;
  /** The exact plan steps put into insertedFolderId (v1.4 paste sheet). */
  insertedPlan?: FlowDraftV14;
  createdAt: number;
  updatedAt: number;
};

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem'>;

const PREFIX = 'flowme-plan-drafts/1:';

export function draftKey(deviceId: string): string {
  return PREFIX + deviceId;
}

export function isDraft(value: unknown): value is PlanDraft {
  if (!value || typeof value !== 'object') return false;
  const d = value as Record<string, unknown>;
  return typeof d.id === 'string' && typeof d.text === 'string' && (d.anchorDate === null || typeof d.anchorDate === 'string') &&
    Array.isArray(d.on) && d.on.every((x) => typeof x === 'string') && !!d.picks && typeof d.picks === 'object' &&
    (d.from === null || typeof d.from === 'string') && typeof d.createdAt === 'number' && typeof d.updatedAt === 'number';
}

export function newDraftId(): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return 'plan-' + rand;
}

export type DraftBox = {
  list(): PlanDraft[];
  get(id: string): PlanDraft | null;
  /** Autosave supplies the version it edited, or null for a new draft. */
  save(draft: PlanDraft, previous?: PlanDraft | null): boolean;
  markInserted(draft: PlanDraft, folderId: string, applied?: PlanDraft): boolean;
  remove(id: string): boolean;
};

type Stored = { ok: true; rows: unknown[] } | { ok: false };

function sameDraft(a: PlanDraft, b: PlanDraft): boolean {
  return a.id === b.id && a.createdAt === b.createdAt && a.updatedAt === b.updatedAt &&
    a.insertedFolderId === b.insertedFolderId &&
    JSON.stringify(a.insertedPlan ?? null) === JSON.stringify(b.insertedPlan ?? null) &&
    a.text === b.text && a.anchorDate === b.anchorDate &&
    a.from === b.from && JSON.stringify(a.on) === JSON.stringify(b.on) && JSON.stringify(a.picks) === JSON.stringify(b.picks);
}

export function draftBox(storage: DraftStorage | null | undefined, deviceId: string): DraftBox {
  const key = draftKey(deviceId);
  const read = (): Stored => {
    if (!storage) return { ok: false };
    try {
      const raw = storage.getItem(key);
      if (!raw) return { ok: true, rows: [] };
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? { ok: true, rows: parsed } : { ok: false };
    } catch {
      return { ok: false };
    }
  };
  // Rows this version cannot read are kept as they are; a list it cannot parse is never written over.
  const write = (rows: unknown[]): boolean => {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(rows));
      return true;
    } catch {
      return false;
    }
  };
  const drafts = (): PlanDraft[] => {
    const stored = read();
    return stored.ok ? stored.rows.filter(isDraft) : [];
  };
  return {
    list: () => drafts().sort((a, b) => b.updatedAt - a.updatedAt),
    get: (id) => drafts().find((d) => d.id === id) ?? null,
    save(draft, previous) {
      const stored = read();
      if (!stored.ok) return false;
      const current = stored.rows.find((row): row is PlanDraft => isDraft(row) && row.id === draft.id);
      // Equal clocks do not identify a version. A put can also change the flag without advancing the clock.
      if (current && sameDraft(current, draft)) return true;
      if (previous === null && current) return false;
      if (previous && (!current || !sameDraft(current, previous))) return false;
      if (current && (current.updatedAt > draft.updatedAt || (previous === undefined && current.updatedAt === draft.updatedAt))) return false;
      const rows = stored.rows.filter((row) => !(isDraft(row) && row.id === draft.id));
      rows.push(draft);
      return write(rows);
    },
    markInserted(draft, folderId, applied = draft) {
      const stored = read();
      if (!stored.ok) return false;
      const index = stored.rows.findIndex(row => isDraft(row) && row.id === draft.id);
      const row = stored.rows[index];
      // A second tab may have edited or removed this draft while the put was saving.
      if (!isDraft(row) || applied.id !== draft.id || !sameDraft(row, draft)) return false;
      stored.rows[index] = { ...row, ...applied, insertedFolderId: folderId };
      return write(stored.rows);
    },
    remove(id) {
      const stored = read();
      if (!stored.ok) return false;
      const rows = stored.rows.filter((row) => !(isDraft(row) && row.id === id));
      return rows.length === stored.rows.length ? true : write(rows);
    },
  };
}

/** A draft is worth keeping once it has a name or any line beyond the 기준 line. */
export function isBlankPlanText(text: string): boolean {
  return text.split('\n').every((line, i) => {
    const t = line.trim();
    return !t || (i <= 1 && /^(?:기준\s*없음|기준\s*날.*|매년\s*달력)$/.test(t));
  });
}
