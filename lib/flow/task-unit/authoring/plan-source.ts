/**
 * Folder → the plan text it was put in from (11/24 총괄 (나)): when 계획 만들기 puts a plan into FlowMe, this device keeps
 * the copy that went in (the choices of 넣기 전 확인 written into it) under the new folder's id. Publishing that folder
 * later through the existing Flow 공개 flow (flows/Author.tsx, 개발-A) can then send `planText` and a default `page` with
 * draft.create, so the public page shows the plan through the plan engine.
 *
 * Storage: localStorage, one key per account store on this browser (`flowme-plan-sources/1:<deviceId>`, as drafts.ts), a
 * list of PlanSource, newest last, at most 50. No server or DB change: another device, or this one after its site data is
 * cleared, has no source and publishes as before. 되돌리기 of the put removes the entry.
 *
 * For Author.tsx (개발-A):
 *   const draft = signableDraft(store, folderId, anchor);           // the steps built from the folder, as today
 *   const fields = publishPlanFields(window.localStorage, store.deviceId, folderId, draft.steps.map((st) => st.title));
 *   const sent = fields?.same ? { ...draft, planText: fields.planText, page: fields.page } : draft;
 * `same` is false once the folder no longer holds the steps that went in (a task or repeat added, removed or renamed):
 * the text would then show something the folder does not hold, so the caller decides (leave planText out, or ask).
 */

import { planAnchorName } from '../flow/plan-anchor-name';
import type { FolderOrigin, OriginStep } from '../flow/tasks';
import type { FlowStep } from '../flow/types';

export type PlanSource = {
  v: 1;
  folderId: string;
  /** The plan text as it went in. */
  text: string;
  /** The plan's date the put used (null for 순서만). */
  anchorDate: string | null;
  on: string[];
  picks: Record<string, string>;
  /** The catalog example it came from, if any (an example, or a draft started from one). */
  from: string | null;
  /** The example's category and its "남은 확인" note, for the default page words. */
  cat: string | null;
  left: string;
  /** The top tasks that went in, in order (to tell whether the folder still holds them). */
  titles: string[];
  at: number;
  /**
   * 12/1 flow-dates (absent on records kept before): how the plan counted its dates (대회 날 → 'last', 생일 → 'first') and the
   * steps that went in, in order, with their timing and words (설명, 주의), so 'Flow로 만들기' on this folder keeps them
   * (flow/tasks FolderOrigin). The words are the plan's own text, never a task's memo.
   */
  anchor?: 'first' | 'last';
  /** next14 #2: the plan's own anchor name (e.g. '대회 날', '시작하는 날'). Absent on older records (planAnchorName reads text). */
  anchorLabel?: string;
  steps?: OriginStep[];
};

/**
 * The page words a published Flow carries (flow/types FlowPage, 개발-A 8056998e): exactly these keys; check ≤ 40 letters,
 * warn · where · left ≤ 1000, checkedOn a date or null, cover one of the drawn pictures or null.
 */
export type PlanPage = {
  check: string; warn: string; where: string; left: string; checkedOn: string | null;
  cover: { kind: 'bag' | 'walk' | 'car' | 'box'; label: string } | null;
};

export type SourceStorage = Pick<Storage, 'getItem' | 'setItem'>;
const PREFIX = 'flowme-plan-sources/1:';
const MAX = 50;
/** A Flow's plan text holds at most this many characters, counted as code points (not UTF-16 units), the same unit as
 * the server's check (flow-wire, Codex int-20261124e P2). */
export const PLAN_TEXT_MAX = 20000;
export const planTextLength = (text: string): number => Array.from(text).length;

export function planSourceKey(deviceId: string): string {
  return PREFIX + deviceId;
}

const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

export function isPlanSource(x: unknown): x is PlanSource {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return r.v === 1 && typeof r.folderId === 'string' && typeof r.text === 'string' && (r.anchorDate === null || typeof r.anchorDate === 'string')
    && strings(r.on) && !!r.picks && typeof r.picks === 'object' && (r.from === null || typeof r.from === 'string')
    && (r.cat === null || typeof r.cat === 'string') && typeof r.left === 'string' && strings(r.titles) && typeof r.at === 'number'
    && (r.anchor === undefined || r.anchor === 'first' || r.anchor === 'last')
    && (r.anchorLabel === undefined || typeof r.anchorLabel === 'string')
    && (r.steps === undefined || (Array.isArray(r.steps) && r.steps.every(isOriginStep)));
}

const UNITS = ['none', 'day', 'week', 'month', 'monthday'];
const isOffset = (x: unknown): boolean => Number.isSafeInteger(x) || (!!x && typeof x === 'object' && Number.isSafeInteger((x as Record<string, unknown>).months)
  && Number.isSafeInteger((x as Record<string, unknown>).days) && [undefined, true].includes((x as Record<string, unknown>).first as true | undefined));
function isOriginStep(x: unknown): x is OriginStep {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>, w = r.when as Record<string, unknown> | null, rep = r.repeat as Record<string, unknown> | null | undefined;
  return ['description', 'completion', 'sourceUrl', 'caution'].every((k) => typeof r[k] === 'string')
    && !!w && typeof w === 'object' && UNITS.includes(String(w.unit)) && Number.isSafeInteger(w.offset)
    && (r.dueOffset === undefined || r.dueOffset === null || isOffset(r.dueOffset))
    && (rep === undefined || rep === null || (typeof rep === 'object' && (rep.untilOffset === null || isOffset(rep.untilOffset))))
    && (r.shared === undefined || typeof r.shared === 'string');
}

/**
 * The steps a plan source keeps for the steps that went in: timing and words, and (flow-a1 #5) the words each one shares by
 * default when its folder is sent (authoring/to-flow-draft PlanImport.shared: "7~8월에만", "준비물: …").
 */
export function originSteps(steps: readonly FlowStep[], shared?: Readonly<Record<string, string>>): OriginStep[] {
  return steps.map((st) => ({
    when: { ...st.when }, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
    dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
    ...(shared?.[st.id] ? { shared: shared[st.id] } : {}),
  }));
}

/**
 * 12/1 flow-dates: what a folder put in from this plan counts from, for 'Flow로 만들기' (flow/tasks folderDraft). null for a
 * record kept before (it does not say whether the plan counted forward or back) or a plan with no date.
 */
export function planOrigin(source: PlanSource | null): FolderOrigin | null {
  if (!source?.anchor || !source.anchorDate) return null;
  const byTitle = new Map<string, OriginStep[]>();
  source.steps?.forEach((step, i) => {
    const title = source.titles[i];
    if (title === undefined) return;
    const list = byTitle.get(title);
    if (list) list.push(step); else byTitle.set(title, [step]);
  });
  const label = source.anchorLabel?.trim() || planAnchorName(source.text) || null;
  return { anchor: source.anchor, date: source.anchorDate, ...(label ? { label } : {}), byTitle, ...(CALENDAR_PLAN_RE.test(source.text) ? { calendar: true } : {}) };
}

/**
 * flow-a1 #5: what Flow 보내기 reads from this device's plan source: planOrigin, or for a plan with no date (순서만) its steps'
 * words alone (date null: nothing counts from it), so the plan's 주의 and shared words still go with each step.
 */
export function planSendOrigin(source: PlanSource | null): FolderOrigin | null {
  if (!source) return null;
  const dated = planOrigin(source);
  if (dated || !source.steps?.length) return dated;
  const byTitle = new Map<string, OriginStep[]>();
  source.steps.forEach((step, i) => {
    const title = source.titles[i];
    if (title === undefined) return;
    const list = byTitle.get(title);
    if (list) list.push(step); else byTitle.set(title, [step]);
  });
  return { anchor: source.anchor ?? 'first', date: null, byTitle, ...(CALENDAR_PLAN_RE.test(source.text) ? { calendar: true } : {}) };
}

/** A 매년 달력 plan's 기준 line (authoring/flow-text ANCHOR_CALENDAR_RE, read here without loading the parser). */
const CALENDAR_PLAN_RE = /^[ \t]*(?:기준\s*[:：]\s*)?매년\s*달력(?:\s*[:：]\s*\d{4}년?)?[ \t]*$/m;

export type PlanSourceBox = {
  get(folderId: string): PlanSource | null;
  /** Keeps one (replacing the same folder's); false when the browser refused it or the stored list could not be read. */
  keep(source: PlanSource): boolean;
  drop(folderId: string): boolean;
};

export function planSourceBox(storage: SourceStorage | null | undefined, deviceId: string): PlanSourceBox {
  const key = planSourceKey(deviceId);
  const read = (): unknown[] | null => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
  };
  // A list this version cannot read is never written over.
  const write = (rows: unknown[]): boolean => {
    if (!storage) return false;
    try { storage.setItem(key, JSON.stringify(rows)); return true; } catch { return false; }
  };
  return {
    get(folderId) {
      const rows = read() ?? [];
      for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]; if (isPlanSource(r) && r.folderId === folderId) return r; }
      return null;
    },
    keep(source) {
      const rows = read();
      if (!rows) return false;
      const next = [...rows.filter((r) => !(isPlanSource(r) && r.folderId === source.folderId)), source];
      return write(next.slice(Math.max(0, next.length - MAX)));
    },
    drop(folderId) {
      const rows = read();
      if (!rows) return false;
      const next = rows.filter((r) => !(isPlanSource(r) && r.folderId === folderId));
      return next.length === rows.length ? true : write(next);
    },
  };
}

/** The user-facing "남은 확인: …" part of a catalog example's check note (its review notes stay out). */
export function leftNote(check: string): string {
  const m = /남은\s*확인\s*[:：]\s*(.+)$/.exec(check.trim());
  return m ? ('남은 확인: ' + m[1].trim()).slice(0, 1000) : '';
}

const COVERS: { re: RegExp; kind: NonNullable<PlanPage['cover']>['kind']; label: string }[] = [
  { re: /입학|학교|등교|책가방|준비물/, kind: 'bag', label: '책가방과 실내화' },
  { re: /걷기|산책|달리기|러닝|운동/, kind: 'walk', label: '운동화와 산책길' },
  { re: /자동차|차량|내 차|정비|타이어/, kind: 'car', label: '자동차와 공구' },
  { re: /이사|짐\s*싸|이삿짐|상자/, kind: 'box', label: '이삿짐 상자' },
];

/** The page words a Flow published from this plan starts with; the person publishing can change them on the 공개 screen. */
export function defaultPage(source: Pick<PlanSource, 'text' | 'left'>): PlanPage {
  const title = source.text.split('\n').find((l) => l.trim())?.trim() ?? '';
  const cover = COVERS.find((c) => c.re.test(title)) ?? null;
  return {
    check: source.left ? '확인 필요' : '',
    warn: '',
    where: '',
    left: source.left,
    checkedOn: null,
    cover: cover ? { kind: cover.kind, label: cover.label } : null,
  };
}

/** Whether the folder still holds the top tasks that went in (same titles, same count, any order). */
export function sameTitles(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const norm = (x: readonly string[]) => [...x].map((t) => t.trim()).sort();
  const x = norm(a), y = norm(b);
  return x.every((t, i) => t === y[i]);
}

export type PublishPlanFields = { planText: string; page: PlanPage; same: boolean; source: PlanSource };

/**
 * What a publish of `folderId` can add to its draft: the plan text that went in and default page words. null when this
 * device has no source for the folder, or the text is empty or too long for a Flow (20,000 code points).
 */
export function publishPlanFields(storage: SourceStorage | null | undefined, deviceId: string, folderId: string,
  topTitles: readonly string[] | null): PublishPlanFields | null {
  const source = planSourceBox(storage, deviceId).get(folderId);
  if (!source) return null;
  const planText = source.text.replace(/\r\n?/g, '\n');
  if (!planText.trim() || planTextLength(planText) > PLAN_TEXT_MAX) return null;
  return { planText, page: defaultPage(source), same: topTitles === null || sameTitles(source.titles, topTitles), source };
}
