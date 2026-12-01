/**
 * 12/1 flow-dates (Codex r4): the start unit × length unit × anchor table that flow-dates-eval.test.ts checks. Each case is
 * one plan: a step whose start is said in days, weeks or months and whose length or due in days, weeks or months, before
 * or after the plan's date, as a plain task and (where a phase gives the span) a daily repeat. `months` says whether
 * anything in it is said in months. flow-dates-table.base.json holds what 5f3289dd (before 12/1) stored for the cases with
 * no months, made by running `tableStored` there (scratch flow-dates/gen-base.ts); those must not change.
 */
import { buildPlanView } from '../authoring/plan-view';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import { planPutOps } from './plan-ops';
import type { FlowDraft } from './types';

export type TableCase = { id: string; start: 'day' | 'week' | 'month'; length: 'day' | 'week' | 'month'; months: boolean; text: string };

const before = (phase: string, task: string) => '행사 준비\n기준 날: 행사 날\n' + phase + '\n' + task + '\n  매일 스트레칭';
const after = (phase: string, task: string) => '아기 돌보기\n기준 날: 아이 생일\n' + phase + '\n' + task + '\n  매일 스트레칭';
const taskBefore = (task: string, due: string) => '행사 준비\n기준 날: 행사 날\n준비\n  ' + task + '\n    마감: ' + due + '\n당일 · 행사\n  행사';
const taskAfter = (task: string, due: string) => '아기 돌보기\n기준 날: 아이 생일\n돌보기\n  ' + task + '\n    마감: ' + due;

export const TABLE: TableCase[] = [
  // start in days
  { id: 'd×d 전', start: 'day', length: 'day', months: false, text: before('10~5일 전 · 준비', '  장소 확인') },
  { id: 'd×d 뒤', start: 'day', length: 'day', months: false, text: taskAfter('D+5 장소 확인', 'D+12') },
  { id: 'd×w 전', start: 'day', length: 'week', months: false, text: taskBefore('D-20 장소 확인', '1주 전') },
  { id: 'd×w 뒤', start: 'day', length: 'week', months: false, text: taskAfter('D+3 장소 확인', '3주 뒤') },
  { id: 'd×m 전', start: 'day', length: 'month', months: true, text: taskBefore('D-70 장소 확인', '1개월 전') },
  { id: 'd×m 뒤', start: 'day', length: 'month', months: true, text: taskAfter('D+10 장소 확인', '2개월 뒤') },
  // start in weeks
  { id: 'w×d 전', start: 'week', length: 'day', months: false, text: taskBefore('3주 전 장소 확인', 'D-10') },
  { id: 'w×w 전', start: 'week', length: 'week', months: false, text: before('8~6주 전 · 준비', '  장소 확인') },
  { id: 'w×w 전 한 주', start: 'week', length: 'week', months: false, text: before('3주 전 · 준비', '  장소 확인') },
  { id: 'w×w 뒤', start: 'week', length: 'week', months: false, text: after('1~2주차 · 돌보기', '  장소 확인') },
  { id: 'w×m 전', start: 'week', length: 'month', months: true, text: taskBefore('10주 전 장소 확인', '1개월 전') },
  { id: 'w×m 뒤', start: 'week', length: 'month', months: true, text: taskAfter('2주 뒤 장소 확인', '3개월 뒤') },
  // start in months
  { id: 'm×d 전', start: 'month', length: 'day', months: true, text: taskBefore('2개월 전 장소 확인', 'D-40') },
  { id: 'm×d 뒤', start: 'month', length: 'day', months: true, text: taskAfter('2개월 뒤 장소 확인', 'D+70') },
  { id: 'm×w 전 (2개월 전부터 3주)', start: 'month', length: 'week', months: true, text: before('2개월 전부터 3주 · 준비', '  장소 확인') },
  { id: 'm×w 뒤 (2개월 뒤부터 2주)', start: 'month', length: 'week', months: true, text: after('2개월 뒤부터 2주 · 돌보기', '  장소 확인') },
  { id: 'm×m 전 (2개월 전 달)', start: 'month', length: 'month', months: true, text: before('2개월 전 · 준비', '  장소 확인') },
  { id: 'm×m 전 (4~2개월 전)', start: 'month', length: 'month', months: true, text: before('4~2개월 전 · 준비', '  장소 확인') },
  { id: 'm×m 뒤 (2개월 뒤)', start: 'month', length: 'month', months: true, text: after('2개월 뒤 · 돌보기', '  장소 확인') },
  { id: 'm×m 뒤 (2~4개월 뒤)', start: 'month', length: 'month', months: true, text: after('2~4개월 뒤 · 돌보기', '  장소 확인') },
  { id: 'm×m 안에 (1개월 안에)', start: 'month', length: 'month', months: true, text: after('1개월 안에 · 돌보기', '  장소 확인') },
];

/** Made from one date, taken with another: [made from, taken with] (month ends and a leap day included). */
export const PAIRS: readonly (readonly [string, string])[] = [
  ['2026-11-15', '2027-05-15'], ['2026-11-15', '2027-01-31'], ['2026-11-15', '2028-02-29'], ['2026-11-15', '2026-12-30'],
  ['2027-01-31', '2027-02-28'], ['2027-01-31', '2028-08-31'], ['2028-02-29', '2029-02-28'],
];

export function tableDraft(text: string, anchorDate: string): FlowDraft {
  return planToFlowDraft(buildPlanView(text, { today: '2000-01-03', anchorDate, on: [], picks: {} })).draft;
}

/** What the put stores for every step of `draft` taken with `anchor` (nothing over yet): day or unit, start ~ due or last day. */
export function tableStored(draft: FlowDraft, anchor: string): string[] {
  const { ops } = planPutOps({ folders: [], tasks: [], repeats: [] },
    { draft, choice: { anchor, selected: draft.steps.map((s) => s.id), past: {} }, folderName: 'x', today: '2000-01-03' }, 1);
  return ops.flatMap((o) => o.kind === 'task.put' && !o.row.parent_id ? [o.row.title + ' ' + o.row.do_unit + ' ' + o.row.do_date + '~' + o.row.due_date]
    : o.kind === 'repeat.put' ? [o.row.title + ' 반복 ' + o.row.start_date + '~' + (o.row.ends.kind === 'until' ? o.row.ends.date : JSON.stringify(o.row.ends))] : []);
}

/** case id → "from → to" → what is stored, for every case and pair. */
export function tableAll(cases: readonly TableCase[] = TABLE): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {};
  for (const c of cases) {
    out[c.id] = {};
    for (const [from, to] of PAIRS) out[c.id][from + ' → ' + to] = tableStored(tableDraft(c.text, from), to);
  }
  return out;
}
