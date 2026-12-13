'use client';
/**
 * The one way into 계획 만들기 (invited makers only: cut.creator from FirstCutContext, independent of the listing env).
 * The screen and its 99 examples load only when the button is pressed; the store and FlowAccess come from the folder list.
 */
import { lazy, Suspense, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { useFirstCut } from '../FirstCut';
import type { FlowAccess } from '../flows/FlowContext';
import s from './authoring.module.css';

const PlanAuthoring = lazy(() => import('./PlanAuthoring'));

export type PlanEntryProps = {
  store: TuStore;
  today: string;
  flows: FlowAccess | null;
  folders?: readonly TuFolder[];
  tasks?: readonly TuTask[];
  onOpenTask?: (id: string) => void;
  onOpenFolder?: (id: string) => void;
  onDraftsChange?: () => void;
};

export function PlanEntry({ store, today, flows, folders, tasks, onOpenTask, onOpenFolder, onDraftsChange }: PlanEntryProps) {
  const creator = useFirstCut().creator;
  const [open, setOpen] = useState(false);
  if (!creator) return null;
  return <>
    <button type="button" className={s.entry} onClick={() => setOpen(true)} data-plan-entry="">계획 만들기</button>
    {open && <Suspense fallback={null}>
      <PlanAuthoring store={store} today={today} flows={flows} folders={folders} tasks={tasks} initialTab="auto" linkPublishOnly
        onOpenTask={onOpenTask} onOpenFolder={onOpenFolder} onDraftsChange={onDraftsChange} onClose={() => setOpen(false)} />
    </Suspense>}
  </>;
}
