/**
 * 첫 판 2 · 같은 링크로 고치기 (REQ v1.3 V5): a link's 판 may move on the same address only when its steps are the same steps
 * — the same step ids in the same order — so a step's 후기, follower rows and imports keep pointing at the same step.
 * Words, days, 준비물 and the page may change. Adding, removing or reordering steps is refused ('steps-changed'); that is a
 * new link (끄고 새로). The app's plan, the memory backend and the database (runbooks/mvp-first-db-delta/link-update) keep the
 * id rule; the app also refuses an order change it can see (the same titles in another order: ids are by position,
 * folder-to-flow), which the database cannot see.
 *
 * 첫 판 2 고침 (Fable P1-1, 12/12): ids by place made "the same ids" mean only "as many steps". With the switch on, a step's
 * id is now its own line's (lineStepIds): the same line keeps its id from one 판 to the next and a new line gets a new one,
 * so the database's rule means the same steps. A link sent with place numbers keeps them only while every step title is
 * the same in the same place.
 */
import type { FlowDraft, FlowDraftV14 } from './types';
import { FIRST_CUT_QA } from './first-cut-qa';

/** The switch: [고친 내용 보내기] in the send sheet and the 'link.update' request. Off: the link stays fixed as before. */
export const LINK_SAME_ADDRESS: boolean = FIRST_CUT_QA;

type Steps = readonly { id: string; title: string }[];

/** The database's rule: the same ids, the same order. */
export function sameStepIds(was: Steps, next: Steps): boolean {
  // Fable P2-3: ids must be strings on both sides (a missing id never equals another missing one), as the database.
  return was.length === next.length && was.every((s, i) => typeof s.id === 'string' && s.id === next[i].id);
}

/** The app's rule: the database's, and no step moved to another place (the same titles, another order). */
export function linkStepsChanged(was: Steps, next: Steps): boolean {
  if (!sameStepIds(was, next)) return true;
  const a = was.map(s => s.title.trim()), b = next.map(s => s.title.trim());
  if (a.every((t, i) => t === b[i])) return false;
  // Every title still there but somewhere else: a reorder (ids by position would move each step's 후기 to another step).
  const moved = a.filter((t, i) => t !== b[i]);
  return moved.length > 1 && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
}

/**
 * 첫 판 2 고침: a line's step id, 'step-' and a number made from the folder (or task) id and the line's own key. The same on
 * every device; the ids it is made from never leave (the number says nothing of them). Never below 1,000,000, so never one
 * of the place numbers a link sent before this carries.
 */
export function lineStepId(scope: string, key: string): string {
  // cyrb53 (public domain), 53 bits.
  const s = scope + '\u0000' + key;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return 'step-' + String(1_000_000 + (n % 8_999_999_000_000_000));
}

/** Steps sent with place numbers (step-1, step-2, …), as every link was before 첫 판 2 고침. */
export const placeNumbered = (steps: Steps): boolean => steps.length > 0 && steps.every((s, i) => s.id === `step-${i + 1}`);

/**
 * The ids of the lines going out, in the draft's order. `was`: the link's live 판, when there is one. A link with place
 * numbers keeps them while every title is the same in the same place (nothing moved under another step); otherwise each
 * line takes its own id, and the link's steps count as changed.
 */
export function lineStepIds(scope: string, lines: readonly { key: string; title: string }[], was?: Steps | null): string[] {
  if (was && was.length === lines.length && (was.length === 0 || placeNumbered(was)) && was.every((s, i) => s.title.trim() === lines[i].title.trim()))
    return lines.map((_, i) => `step-${i + 1}`);
  const seen = new Set<string>();
  return lines.map(l => {
    let id = lineStepId(scope, l.key);
    for (let k = 2; seen.has(id); k++) id = lineStepId(scope, l.key + '#' + k);
    seen.add(id);
    return id;
  });
}

/** Stable JSON: keys sorted, undefined left out, so a stored step and a freshly built one compare by value. */
function stable(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']';
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    return '{' + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
  }
  return JSON.stringify(x ?? null);
}

type Draftish = Pick<FlowDraft, 'title' | 'summary'> & { steps: readonly unknown[]; anchors?: unknown; sections?: unknown; planText?: unknown; page?: unknown };
/** "고친 곳 N개": each step that differs, and the title, summary, 기준 날·묶음 and the page words as one place each. */
export function linkChangeCount(was: Draftish, next: Draftish): number {
  let n = 0;
  for (const k of ['title', 'summary'] as const) if ((was[k] ?? '').trim() !== (next[k] ?? '').trim()) n++;
  if (stable(was.anchors ?? []) !== stable(next.anchors ?? []) || stable(was.sections ?? []) !== stable(next.sections ?? [])) n++;
  if (stable(was.page ?? null) !== stable(next.page ?? null)) n++;
  const len = Math.max(was.steps.length, next.steps.length);
  for (let i = 0; i < len; i++) if (stable(was.steps[i]) !== stable(next.steps[i])) n++;
  return n;
}

/** old: a link sent with place numbers whose titles changed (it can move only with every title as it was). */
export type LinkPending = { changed: number; stepsChanged: boolean; old?: true };
/** What the send sheet says about a live link: nothing (null) when the folder is as sent. */
export function linkPending(was: FlowDraft | FlowDraftV14, next: FlowDraft | FlowDraftV14): LinkPending | null {
  const changed = linkChangeCount(was, next);
  if (!changed) return null;
  const stepsChanged = linkStepsChanged(was.steps, next.steps);
  return { changed, stepsChanged, ...(stepsChanged && placeNumbered(was.steps) && !placeNumbered(next.steps) ? { old: true as const } : {}) };
}

export const LINK_UPDATE_COPY = {
  pending: (n: number) => `고친 곳 ${n}개를 아직 링크로 안 보냈어요`,
  send: '고친 내용 보내기',
  sent: '고친 내용을 같은 주소로 보냈어요. 이미 가져간 사람의 일정은 그대로예요.',
  stepsChanged: '단계를 더하거나 빼거나 순서를 바꾼 계획은 같은 주소로 못 보내요. 링크를 끄고 새로 만들어 주세요.',
  stepsChangedOld: '전에 만든 링크는 단계 이름이 모두 그대로일 때만 같은 주소로 보낼 수 있어요. 링크를 끄고 새로 만들어 주세요.',
  fixedOn: (what: string) => `${what} 고친 뒤 [고친 내용 보내기]를 누르면 같은 주소로 나가요`,
  fixedOnSub: '이미 가져간 사람의 일정은 그대로예요. 남긴 후기도 그 단계에 그대로 있어요.',
} as const;
