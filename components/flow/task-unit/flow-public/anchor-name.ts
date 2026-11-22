// flow-import-v1: the anchor is asked by its own name ("돌잔치 날이 언제인가요?"), never as "기준일". A Flow has no name
// field for it yet, so the name is suggested from the Flow and kept on this device only (display only, nothing is sent).
import type { FlowPublic } from '../../../../lib/flow/task-unit/flow/types';

type KeyStore = Pick<Storage, 'getItem' | 'setItem'>;
const key = (id: string) => 'flowme:tu:flow-anchor-name:' + id;
export const ANCHOR_NAME_LIMIT = 30;

/** A Flow counted back from its last day names it after the step on that day; one counted forward starts on 시작하는 날. */
export function suggestedAnchorName(flow: Pick<FlowPublic, 'anchor' | 'steps'>): string {
  if (flow.anchor === 'first') return '시작하는 날';
  const onDay = flow.steps.find(step => step.when.unit === 'day' && step.when.offset === 0);
  const title = onDay?.title.replace(/\s+/g, ' ').trim() ?? '';
  return title && title.length <= ANCHOR_NAME_LIMIT ? title : '마지막 날';
}
export function cleanAnchorName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, ANCHOR_NAME_LIMIT);
}
export function readAnchorName(storage: KeyStore | undefined, id: string): string | null {
  try { const value = storage?.getItem(key(id)); return value ? cleanAnchorName(value) || null : null; } catch { return null; }
}
export function saveAnchorName(storage: KeyStore | undefined, id: string, name: string) {
  try { storage?.setItem(key(id), cleanAnchorName(name)); } catch { /* the suggested name shows instead */ }
}
/** "돌잔치 날이 언제인가요?" / "시작하는 날은 언제인가요?" with the particle that fits the last syllable. */
export function anchorQuestion(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  const hangul = last >= 0xac00 && last <= 0xd7a3;
  const batchim = hangul ? (last - 0xac00) % 28 !== 0 : false;
  return name + (hangul ? (batchim ? '이' : '가') : '은(는)') + ' 언제인가요?';
}
