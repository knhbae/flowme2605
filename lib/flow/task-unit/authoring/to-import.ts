/**
 * "내 달력에 넣기" preview: what the plan becomes in the user's FlowMe, computed by the same code the server import runs
 * (planToFlowDraft → resolveFlowSelection, as in createImport). The stand-in sheet shows this; nothing is written.
 *
 * MERGE POINT (개발-A, claude/dev-a-public-import-20261123): when the server takes a draft without publishing it, the
 * screen sends `planToFlowDraft(view)` — {draft, choice, folderName} plus today — instead of opening the preview
 * (PlanScreen `insert` → PlanAuthoring `onInsert`). See to-flow-draft.ts for the mapping.
 */
import { flowTaskUnit,resolveFlowSelection,weekSpan } from '../flow/projection';
import { ruleLabel } from '../repeat/engine';
import type { PlanView } from './plan-view';
import { planToFlowDraft, type PlanImport } from './to-flow-draft';

export type ImportEntry = {
  title: string;
  phase: string | null;
  unit: 'day' | 'week' | 'month' | 'none';
  date: string | null;
  /** The plan placed it before today; the import asks what to do with it (오늘로 · 했어요 · 다른 날 · 빼기). */
  past: boolean;
  repeat: string | null;
  checks: number;
};

export type ImportPlan = {
  folderName: string;
  anchor: { label: string; date: string } | null;
  entries: ImportEntry[];
  /** The "내 달력에 N개 넣기" number. */
  calendarCount: number;
  request: PlanImport;
};

export function previewImport(view: PlanView, today: string): ImportPlan {
  const request = planToFlowDraft(view);
  const placed = request.draft.steps.length ? resolveFlowSelection(request.draft, request.choice, today, { followDates: false }).steps : [];
  const entries = placed.map(({ step, date, wasPast }): ImportEntry => {
    const phase = /^단계 · (.+)$/m.exec(step.description)?.[1] ?? null;
    return {
      title: step.title, phase, unit: date ? (wasPast ? 'day' : weekSpan(step, request.choice.anchor) ? 'week' : flowTaskUnit(step.when.unit)) : 'none', date, past: wasPast,
      repeat: step.repeat ? ruleLabel(step.repeat.rule) : null, checks: step.subchecks.length,
    };
  });
  return {
    folderName: request.folderName,
    anchor: request.choice.anchor && (view.kind === 'date' || view.kind === 'repeat') ? { label: view.anchorLabel, date: request.choice.anchor } : null,
    entries,
    calendarCount: view.entryCount,
    request,
  };
}
