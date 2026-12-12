import type { ReactElement } from 'react';
import { useFirstCut } from '../FirstCut';
import { FIRST_CUT_QA } from '../../../../lib/flow/task-unit/flow/first-cut-qa';
import { REVIEW_QUESTION } from '../../../../lib/flow/task-unit/flow/loopa';
import s from './ReviewPrompt.module.css';

// A native single-line placeholder clips at large text sizes. Keep the input, IME and actual value untouched.
export function ReviewPrompt({ children, bar = false, enabled = true }: { children: ReactElement; bar?: boolean; enabled?: boolean }) {
  const cut = useFirstCut();
  if (!(FIRST_CUT_QA || cut.received.length) || !enabled) return children;
  return <span className={s.prompt}>
    {children}
    <span className={bar ? s.bar : s.detail} aria-hidden="true">{REVIEW_QUESTION}</span>
  </span>;
}
