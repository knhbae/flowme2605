import type { ReactElement } from 'react';
import { FIRST_CUT_QA } from '../../../../lib/flow/task-unit/flow/first-cut-qa';
import { FLOW_NOTE_PLACEHOLDER } from '../../../../lib/flow/task-unit/flow/loopa';
import s from './ReviewPrompt.module.css';

// A native single-line placeholder clips at large text sizes. Keep the input, IME and actual value untouched.
export function ReviewPrompt({ children, bar = false, enabled = true }: { children: ReactElement; bar?: boolean; enabled?: boolean }) {
  if (!FIRST_CUT_QA || !enabled) return children;
  return <span className={s.prompt}>
    {children}
    <span className={bar ? s.bar : s.detail} aria-hidden="true">{FLOW_NOTE_PLACEHOLDER}</span>
  </span>;
}
