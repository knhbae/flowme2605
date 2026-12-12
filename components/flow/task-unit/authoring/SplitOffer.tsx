'use client';
/**
 * 첫 판 4 · '단계로 나눌 곳을 못 찾았어요' after a paste in 1분 만들기 (REQ (b), 시안 장면 2-1·2-2). Shown only while
 * PASTE_SPLIT_AI is on and the reader could not split the text. [AI로 단계 나누기] is the main button, with the one-line
 * notice under it: pressing it is the consent. Nothing leaves the phone before that press. [문단마다 한 단계로] needs no AI.
 * Both make plan text that goes through the same v1.4 reader and import preview as any paste (onPlanText).
 */
import { createContext, useContext, useState } from 'react';
import {
  SPLIT_AI_COPY, maskContacts, paragraphSteps, splitPlanText, splitSentences, stepsFromRanges, readRanges,
} from '../../../../lib/flow/task-unit/flow/split-ai';
import s from './authoring.module.css';

/** The signed-in call to /api/alpha/paste-split; given by TuApp only while PASTE_SPLIT_AI is on. */
export type PasteSplitCall = (body: { sentences: string[]; own: true }) => Promise<Record<string, unknown>>;
export const PasteSplitContext = createContext<PasteSplitCall | null>(null);
export const usePasteSplitCall = () => useContext(PasteSplitContext);

/** What [AI로 단계 나누기] gives: plan text, or the line to show instead. Exported for tests. */
export async function aiSplitText(call: PasteSplitCall, text: string): Promise<{ text: string } | { failed: string }> {
  const { sentences } = splitSentences(text);
  if (sentences.length < 2) return { failed: SPLIT_AI_COPY.failed };
  // Masked on the phone too (the server masks again): a contact never leaves it.
  const reply = await call({ own: true, sentences: sentences.map(maskContacts) }).catch(() => null);
  if (reply?.ok !== true) return { failed: reply?.reason === 'limited' ? SPLIT_AI_COPY.limited : SPLIT_AI_COPY.failed };
  const ranges = readRanges(reply.ranges, sentences.length);
  if (!ranges) return { failed: SPLIT_AI_COPY.failed };
  return { text: splitPlanText(stepsFromRanges(sentences, ranges)) };
}

export function SplitOfferSheet({ text, call, own, onPlanText, close }: {
  text: string;
  call: PasteSplitCall | null;
  /** '다른 사람 글' is never sent out (REQ (b), 5절 권리): no AI button. */
  own?: boolean;
  /** The plan text made, and the line to say over the preview; false when it did not read as a plan. */
  onPlanText: (planText: string, note: string) => Promise<boolean>;
  close: () => void;
}) {
  const [state, setState] = useState<'idle' | 'busy'>('idle');
  const [failed, setFailed] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const mine = own === true || (own === undefined && confirmed);
  const cut = splitSentences(text).cut;
  async function ai() {
    if (!call || !mine || state === 'busy') return;
    setState('busy'); setFailed(null);
    const r = await aiSplitText(call, text);
    if ('failed' in r || !(await onPlanText(r.text, SPLIT_AI_COPY.draft))) { setFailed('failed' in r ? r.failed : SPLIT_AI_COPY.failed); setState('idle'); return; }
    setState('idle');
  }
  async function byParagraph() {
    if (state === 'busy') return;
    if (!(await onPlanText(splitPlanText(paragraphSteps(text)), SPLIT_AI_COPY.paragraphs))) setFailed(SPLIT_AI_COPY.failed);
  }
  // Rendered inside the authoring Sheet (title SPLIT_AI_COPY.head); the notice sits right under the AI button's words.
  return (
    <div className={s.makeRows} data-split-offer="">
      {call && own === undefined && <label className={s.makeRow}>
        <input type="checkbox" checked={confirmed} disabled={state === 'busy'} data-split-own=""
          onChange={event => setConfirmed(event.currentTarget.checked)} /> 제가 직접 쓴 글이에요
      </label>}
      {call && mine && (
        <button type="button" className={s.makeRow} disabled={state === 'busy'} data-split-ai="" onClick={() => void ai()}>
          <b>{state === 'busy' ? SPLIT_AI_COPY.busy : SPLIT_AI_COPY.ai}</b>
          <small data-split-consent="">{SPLIT_AI_COPY.consent}{cut ? ' ' + SPLIT_AI_COPY.cut : ''}</small>
        </button>
      )}
      <button type="button" className={s.makeRow} disabled={state === 'busy'} data-split-paragraph="" onClick={() => void byParagraph()}>
        <b>{SPLIT_AI_COPY.byParagraph}</b>
      </button>
      <button type="button" className={s.makeRow} disabled={state === 'busy'} data-split-keep="" onClick={close}><b>{SPLIT_AI_COPY.keep}</b></button>
      {failed && <p role="alert" data-split-failed="">{failed}</p>}
    </div>
  );
}
