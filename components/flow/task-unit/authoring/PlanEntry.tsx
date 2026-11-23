'use client';
/**
 * The one way into 계획 만들기 (preview accounts only; the caller shows it only when usePreview() is true). The screen
 * and its 99 examples load only when the button is pressed; the store and FlowAccess come from the folder list, so this
 * code imports nothing the first load already has (a shared module would regroup the first-load chunks for everyone).
 */
import { lazy, Suspense, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { FlowAccess } from '../flows/FlowContext';
import s from './authoring.module.css';

const PlanAuthoring = lazy(() => import('./PlanAuthoring'));

export function PlanEntry({ store, today, flows }: { store: TuStore; today: string; flows: FlowAccess | null }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={s.entry} onClick={() => setOpen(true)} data-plan-entry="">계획 만들기</button>
    {open && <Suspense fallback={null}><PlanAuthoring store={store} today={today} flows={flows} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
