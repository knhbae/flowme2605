'use client';
/**
 * The one way into 계획 만들기 (preview accounts only; the caller shows it only when usePreview() is true). The screen
 * and its 99 examples load only when the button is pressed.
 */
import { lazy, Suspense, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import s from './authoring.module.css';

const PlanAuthoring = lazy(() => import('./PlanAuthoring'));

export function PlanEntry({ store, today }: { store: TuStore; today: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={s.entry} onClick={() => setOpen(true)} data-plan-entry="">계획 만들기</button>
    {open && <Suspense fallback={null}><PlanAuthoring store={store} today={today} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
