/**
 * 첫 판 2 · 같은 링크로 고치기 (REQ v1.3 V5): a link's 판 may move on the same address only when its steps are the same steps
 * — the same step ids in the same order — so a step's 후기, follower rows and imports keep pointing at the same step.
 * Words, days, 준비물 and the page may change. Adding, removing or reordering steps is refused ('steps-changed'); that is a
 * new link (끄고 새로). The app's plan, the memory backend and the database (runbooks/mvp-first-db-delta/link-update) keep the
 * id rule; the app also refuses an order change it can see (the same titles in another order: ids are by position,
 * folder-to-flow), which the database cannot see.
 */
import type { FlowDraft, FlowDraftV14 } from './types';

/** The switch: [고친 내용 보내기] in the send sheet and the 'link.update' request. Off: the link stays fixed as before. */
export const LINK_SAME_ADDRESS: boolean = false;

type Steps = readonly { id: string; title: string }[];

/** The database's rule: the same ids, the same order. */
export function sameStepIds(was: Steps, next: Steps): boolean {
  return was.length === next.length && was.every((s, i) => s.id === next[i].id);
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

export type LinkPending = { changed: number; stepsChanged: boolean };
/** What the send sheet says about a live link: nothing (null) when the folder is as sent. */
export function linkPending(was: FlowDraft | FlowDraftV14, next: FlowDraft | FlowDraftV14): LinkPending | null {
  const changed = linkChangeCount(was, next);
  return changed ? { changed, stepsChanged: linkStepsChanged(was.steps, next.steps) } : null;
}

export const LINK_UPDATE_COPY = {
  pending: (n: number) => `고친 곳 ${n}개를 아직 링크로 안 보냈어요`,
  send: '고친 내용 보내기',
  sent: '고친 내용을 같은 주소로 보냈어요. 이미 가져간 사람의 일정은 그대로예요.',
  stepsChanged: '단계를 더하거나 빼거나 순서를 바꾼 계획은 같은 주소로 못 보내요. 링크를 끄고 새로 만들어 주세요.',
  fixedOn: (what: string) => `${what} 고친 뒤 [고친 내용 보내기]를 누르면 같은 주소로 나가요`,
  fixedOnSub: '이미 가져간 사람의 일정은 그대로예요. 남긴 후기도 그 단계에 그대로 있어요.',
} as const;
