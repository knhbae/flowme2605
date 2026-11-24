/**
 * 공개 Flow → 내 FlowMe (총괄 11/24). The public page cannot reach the app's store, so 넣기 keeps the visitor's choices on
 * this device and opens the app; the app (FlowProvider) reads them once, puts the plan with putPlan as 계획 만들기 does,
 * and says so. Small on purpose: the app's first load reads only the key; the plan engine loads only when one is kept.
 * - PUBLIC_PUT_KEY: what to put (an example by catalog id, or a published Flow with its plan text), kept for a day.
 * - PUBLIC_RESUME_KEY: 넣기 was pressed before signing in; back on the page signed in, 넣기 확인 opens again (30 minutes).
 */
export const PUBLIC_PUT_KEY = 'flowme-public-put/v1';
export const PUBLIC_RESUME_KEY = 'flowme-public-resume/v1';
export const PUT_FRESH_MS = 24 * 3600_000;
export const RESUME_FRESH_MS = 30 * 60_000;
const PLAN_TEXT_MAX = 20000;

type Choices = { anchorDate: string | null; on: string[]; picks: Record<string, string>; folderName: string };
/** id: an example's catalog id, or a published Flow's flowId (then versionId and the plan text it showed). */
export type PublicPut = Choices & { v: 1; id: string; versionId?: string; text?: string; at: number };
export type PublicResume = Choices & { v: 1; id: string; dated: boolean; at: number };

type Source = { id: string; anchorDate: string | null; selection: { on: readonly string[]; picks: Readonly<Record<string, string>> }; request: { folderName: string } };
export function keepPublicPut(storage: Pick<Storage, 'setItem'>, put: Source, extra: { versionId?: string; text?: string } = {}, at = Date.now()): PublicPut {
  const kept: PublicPut = { v: 1, id: put.id, ...(extra.versionId ? { versionId: extra.versionId } : {}), ...(extra.text ? { text: extra.text } : {}),
    anchorDate: put.anchorDate, on: [...put.selection.on], picks: { ...put.selection.picks }, folderName: put.request.folderName, at };
  storage.setItem(PUBLIC_PUT_KEY, JSON.stringify(kept));
  return kept;
}

const isDate = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x + 'T00:00:00Z'));
const isLine = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max && !/[\r\n\u0000]/.test(x);
function choices(x: Record<string, unknown>): boolean {
  return (x.anchorDate === null || isDate(x.anchorDate)) && Array.isArray(x.on) && x.on.length <= 500 && x.on.every((k) => isLine(k, 2000))
    && !!x.picks && typeof x.picks === 'object' && !Array.isArray(x.picks) && Object.keys(x.picks).length <= 100
    && Object.values(x.picks).every((v) => isLine(v, 2000)) && isLine(x.folderName, 100) && String(x.folderName).trim().length > 0;
}
function record(raw: string | null): Record<string, unknown> | null {
  if (!raw || raw.length > 200_000) return null;
  try { const x: unknown = JSON.parse(raw); return x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null; } catch { return null; }
}

/** The kept put, when it is whole and less than a day old; null for anything else (it is then simply dropped). */
export function parsePublicPut(raw: string | null, now: number): PublicPut | null {
  const x = record(raw);
  if (!x || x.v !== 1 || !isLine(x.id, 140) || !/^[A-Za-z0-9-]+$/.test(x.id) || !choices(x) || typeof x.at !== 'number' || now - x.at > PUT_FRESH_MS || x.at - now > 60_000) return null;
  if (x.versionId !== undefined && !(typeof x.versionId === 'string' && /^fver-[0-9a-f-]{36}$/.test(x.versionId))) return null;
  // Characters (code points), the unit of the write check and the public projection (Codex review 11/24 P2).
  if (x.text !== undefined && !(typeof x.text === 'string' && x.text.trim() && [...x.text].length <= PLAN_TEXT_MAX && !x.text.includes('\u0000'))) return null;
  return x as unknown as PublicPut;
}

export function keepResume(storage: Pick<Storage, 'setItem'>, r: Omit<PublicResume, 'v' | 'at'>, at = Date.now()): void {
  storage.setItem(PUBLIC_RESUME_KEY, JSON.stringify({ v: 1, ...r, at }));
}
/** The choices to carry on with on this page (same plan, less than 30 minutes old). */
export function parseResume(raw: string | null, id: string, now: number): PublicResume | null {
  const x = record(raw);
  if (!x || x.v !== 1 || x.id !== id || typeof x.dated !== 'boolean' || !choices(x) || typeof x.at !== 'number' || now - x.at > RESUME_FRESH_MS || x.at - now > 60_000) return null;
  return x as unknown as PublicResume;
}

/** "입학 준비", "입학 준비 2", … : the first name no folder uses yet (the put refuses a name already in use). */
export function freeFolderName(name: string, taken: (name: string) => boolean): string {
  const base = name.trim().slice(0, 96) || '가져온 폴더';
  if (!taken(base)) return base;
  for (let n = 2; n < 100; n++) if (!taken(base + ' ' + n)) return base + ' ' + n;
  return base + ' ' + Date.now().toString(36).slice(-4);
}
