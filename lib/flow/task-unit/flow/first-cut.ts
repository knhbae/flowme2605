import { FIRST_CUT_QA } from './first-cut-qa';

/** A browser gets only its own capabilities and the ids of eligible copies it already owns. */
export type FirstCut = {
  creator: boolean;
  repeatScope?: boolean;
  operator?: boolean;
  ai: boolean;
  visitor: boolean;
  received: string[];
};
export const closedCut: FirstCut = { creator: false, ai: false, visitor: false, received: [] };
export const localCut: FirstCut = FIRST_CUT_QA ? { creator: true, operator: true, ai: true, visitor: true, received: [] } : closedCut;
export function canReview(cut: FirstCut, flowId?: string) {
  return !!flowId && (FIRST_CUT_QA || cut.received.includes(flowId));
}
export function readCut(value: unknown): FirstCut {
  if (!value || typeof value !== 'object') return closedCut;
  const x = value as FirstCut;
  if (typeof x.creator !== 'boolean' || typeof x.visitor !== 'boolean' || typeof x.ai !== 'boolean'
      || !Array.isArray(x.received) || !x.received.every(id => typeof id === 'string')) return closedCut;
  return { creator: x.creator, operator: x.operator === true, ai: x.creator && x.ai, visitor: x.visitor, received: x.received,
    ...(x.creator && x.repeatScope === true && {repeatScope: true}) };
}
