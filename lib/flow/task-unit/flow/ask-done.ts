import { FIRST_CUT_QA } from './first-cut-qa';
import { seoulDay } from './ask';

/**
 * 부탁 링크 [했어요] 누른 수 세기 (12/10 사용자 "숫자만 세기 추가"; DB 20261210120000). One rule: every ask link counts the
 * presses. Only the time is stored, with the hash of an undo token the pressing browser alone keeps. Double counts are held
 * back by this browser's mark and the server's request limits only, so the number is not an exact head count.
 */
export const ASK_DONE_DAY_MAX = 300;
export const ASK_DONE_COUNT_NOTE = '같은 사람이 다른 폰으로 누르면 두 번 셀 수 있어요.';
export const ASK_DONE_MARK_KEY = 'flowme-ask-done/1';
const MARKS_KEPT = 50;
const TOKEN = /^[0-9a-f]{64}$/;
const FLOW = /^flow-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isTime = (x: unknown): x is string => typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x));

export type AskDoneCount = { count: number; last: string };
export type AskMark = { undo: string; at: string };
export type AskPressFailure = 'invalid' | 'limited' | 'not-found' | 'full' | 'unavailable';
export type AskPressReply = { ok: true; undo: string; at: string } | { ok: true; undone: boolean } | { ok: false; reason: AskPressFailure };
export type AskPressAction = 'done' | 'undo';

/** The sent list's word: "했어요 ✓ · 12/13" for one press, "했어요 3회 · 12/14" (the last day, Seoul) for more; null for none. */
export function askDoneLabel(done: AskDoneCount | null | undefined, enabled = FIRST_CUT_QA): string | null {
  if (!done || !(done.count >= 1)) return null;
  if (enabled) return `했어요 ${done.count}회 · ${askDoneDay(done.last)}`;
  return done.count === 1 ? `했어요 ✓ · ${askDoneDay(done.last)}` : `했어요 ${done.count}명 · ${askDoneDay(done.last)}`;
}

/** "12/13": the Seoul day of a press. */
export function askDoneDay(at: string): string {
  const d = seoulDay(at);
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
}

/** What the receiving page says when a press or undo did not go through. */
export function askPressMessage(reason: AskPressFailure): string {
  if (reason === 'limited') return '잠시 뒤 다시 눌러 주세요.';
  if (reason === 'full') return '오늘은 이 부탁에 더 누를 수 없어요.';
  if (reason === 'not-found') return '끈 부탁이에요. 보낸 사람에게 물어봐 주세요.';
  return '누르지 못했어요. 잠시 뒤 다시 해 주세요.';
}

/** The press route's (and the database's) answer, or 'unavailable' for anything else. */
export function readPressReply(value: unknown): AskPressReply {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object') return { ok: false, reason: 'unavailable' };
  if (v.ok === true && typeof v.undo === 'string' && TOKEN.test(v.undo) && isTime(v.at)) return { ok: true, undo: v.undo, at: v.at };
  if (v.ok === true && typeof v.undone === 'boolean') return { ok: true, undone: v.undone };
  if (v.ok === false && ['invalid', 'limited', 'not-found', 'full'].includes(v.reason as string)) return { ok: false, reason: v.reason as AskPressFailure };
  return { ok: false, reason: 'unavailable' };
}

/** flowme_tu_ask_done_mine_v1's answer as flow id → count and last press; null when it is not a good answer. */
export function readDoneCounts(value: unknown): Map<string, AskDoneCount> | null {
  const v = value as { ok?: unknown; done?: unknown } | null;
  if (!v || v.ok !== true || !Array.isArray(v.done)) return null;
  const out = new Map<string, AskDoneCount>();
  for (const x of v.done as Record<string, unknown>[]) {
    if (x && typeof x.flowId === 'string' && FLOW.test(x.flowId) && Number.isSafeInteger(x.count) && (x.count as number) >= 1 && isTime(x.last))
      out.set(x.flowId, { count: x.count as number, last: x.last as string });
  }
  return out;
}

/** A press request the route takes: a link id, 'done' (no token) or 'undo' (its token). */
export function validPressRequest(v: unknown): v is { flowId: string; action: AskPressAction; undo?: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>, keys = Object.keys(r);
  if (!keys.every(k => k === 'flowId' || k === 'action' || k === 'undo')) return false;
  if (typeof r.flowId !== 'string' || !FLOW.test(r.flowId)) return false;
  if (r.action === 'done') return r.undo === undefined;
  return r.action === 'undo' && typeof r.undo === 'string' && TOKEN.test(r.undo);
}

type MarkStore = Pick<Storage, 'getItem' | 'setItem'>;
function readMarks(store: MarkStore): Record<string, AskMark> {
  try {
    const v = JSON.parse(store.getItem(ASK_DONE_MARK_KEY) ?? '{}') as Record<string, Partial<AskMark>>;
    const out: Record<string, AskMark> = {};
    if (v && typeof v === 'object' && !Array.isArray(v))
      for (const [id, m] of Object.entries(v)) if (FLOW.test(id) && m && typeof m.undo === 'string' && TOKEN.test(m.undo) && isTime(m.at)) out[id] = { undo: m.undo, at: m.at };
    return out;
  } catch { return {}; }
}
/** This browser pressed [했어요] on that link: the undo token and when. */
export function readAskMark(store: MarkStore | null, flowId: string): AskMark | null {
  return store ? readMarks(store)[flowId] ?? null : null;
}
/** Keep (or with null drop) this browser's mark; the newest 50 links are kept. False when the storage refuses. */
export function writeAskMark(store: MarkStore | null, flowId: string, mark: AskMark | null): boolean {
  if (!store) return false;
  const all = readMarks(store);
  delete all[flowId];
  const kept = Object.entries(all).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, mark ? MARKS_KEPT - 1 : MARKS_KEPT);
  try {
    store.setItem(ASK_DONE_MARK_KEY, JSON.stringify(Object.fromEntries(mark ? [[flowId, mark], ...kept] : kept)));
    return true;
  } catch { return false; }
}

/** The receiving page's call: POST /api/alpha/ask-done. A failed request reads as 'unavailable'. */
export async function pressAskDone(flowId: string, action: AskPressAction, undo: string | null, fetcher: typeof fetch = fetch): Promise<AskPressReply> {
  try {
    const res = await fetcher('/api/alpha/ask-done', {
      method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'undo' ? { flowId, action, undo } : { flowId, action }),
    });
    return readPressReply(await res.json().catch(() => null));
  } catch { return { ok: false, reason: 'unavailable' }; }
}
