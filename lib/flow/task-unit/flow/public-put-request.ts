/**
 * The app side of 공개 Flow → 내 FlowMe: the kept choices become the same put 계획 만들기 makes (buildPlanView →
 * planToFlowDraft → putPlan). Loaded by FlowProvider only when a put is kept, so the plan engine and the examples stay out
 * of the app's first load.
 */
import { loadCatalog } from '../authoring/catalog';
import { buildPlanView } from '../authoring/plan-view';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import type { PlanPut } from './plan-ops';
import type { PublicPut } from './public-put';

/** The plan text: the published Flow's own (kept with the put), or the FlowMe example's. */
export async function publicPutText(put: PublicPut): Promise<string | null> {
  if (put.versionId) return put.text ?? null;
  const item = (await loadCatalog()).find((x) => x.id === put.id);
  return item?.text ?? null;
}

export function publicPutRequest(put: PublicPut, text: string, today: string, folderName: string): PlanPut {
  const view = buildPlanView(text, { today, anchorDate: put.anchorDate, on: put.on, picks: put.picks });
  const { draft, choice } = planToFlowDraft(view);
  return { draft, choice, folderName, today };
}
