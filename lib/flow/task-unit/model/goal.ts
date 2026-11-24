/**
 * 기록 종류 v3 (11/24, 사용자 승인 13:4x): a task's or repeat's goal and the numbers recorded against it. Shared by the
 * model, the server, the store and the screens (개발-B today line, 개발-C plan text "목표:" and preview). Pure.
 *
 * Where things live (migration 20261124140000_flowme_tu_progress_v1):
 * - a task's goal: tu_tasks_v1.own_values.goal, through task.set group 'extra' (task-extra.ts);
 * - a repeat's goal: tu_repeats_v1.goal (new nullable column), through repeat.put / repeat.split (TuRepeatDraft.goal);
 * - a Flow step's goal: FlowStep.goal (published with the steps; an import gives it to the task or repeat it makes);
 * - the numbers: tu_day_records_v1 / tu_occurrences_v1 amount, started_at, done_kind (new nullable columns), through
 *   record.put / occ.put (ops.ts TuRecordOp, stage3.ts OccPatch). Recorded numbers never go into a Flow.
 *
 * The kind follows the unit: '%' (target 100) is 진행률; 분 · 시간 are time (timer); 번 회 잔 개 세트 알 장 are counts (+1);
 * anything else is an amount. No goal is a plain check.
 */
export type TuGoal = { target: number; unit: string };
export type TuGoalKind = 'check' | 'percent' | 'count' | 'time' | 'amount';
/** How a done task or occurrence ended: the goal met (or the circle, which fills it), or "여기까지" before the goal. */
export type TuDoneKind = 'full' | 'partial';

export const GOAL_TARGET_MAX = 1_000_000;
export const GOAL_UNIT_MAX = 10;
/** A recorded number: 0 … 1,000,000, at most two decimals (0.5시간, 1.25km). */
export const AMOUNT_MAX = 1_000_000;
/** The longest a timer counts in one go; a timer left running past this records this much (자정을 넘겨도 시작한 날의 기록). */
export const TIMER_MAX_MINUTES = 12 * 60;
export const COUNT_UNITS = ['번', '회', '잔', '개', '세트', '알', '장'] as const;
export const TIME_UNITS = ['분', '시간'] as const;
export const PERCENT_GOAL: TuGoal = { target: 100, unit: '%' };

const bad = /[\0\r\n\u0000-\u001f\u007f\uD800-\uDFFF]/u;
const twoDecimals = (x: number) => Math.abs(Math.round(x * 100) - x * 100) < 1e-6;
export function isAmount(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= AMOUNT_MAX && twoDecimals(x);
}
/** A change by +/- (one tap, a timer stopping): non-zero, within ±AMOUNT_MAX, two decimals. */
export function isAmountDelta(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x !== 0 && Math.abs(x) <= AMOUNT_MAX && twoDecimals(x);
}
export function isGoal(x: unknown): x is TuGoal {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const g = x as Record<string, unknown>;
  const keys = Object.keys(g);
  if (keys.length !== 2 || !keys.includes('target') || !keys.includes('unit')) return false;
  if (typeof g.unit !== 'string' || bad.test(g.unit)) return false;
  const unit = g.unit.trim(), len = [...unit].length;
  if (unit !== g.unit || len < 1 || len > GOAL_UNIT_MAX) return false;
  if (!isAmount(g.target) || g.target <= 0) return false;
  return unit !== '%' || g.target === 100;
}
export function goalKind(goal: TuGoal | null | undefined): TuGoalKind {
  if (!goal) return 'check';
  if (goal.unit === '%') return 'percent';
  if ((TIME_UNITS as readonly string[]).includes(goal.unit)) return 'time';
  if ((COUNT_UNITS as readonly string[]).includes(goal.unit)) return 'count';
  return 'amount';
}
/** The percent the older screens and the folder ring read: amount over target, at most 100 (10/8잔 is 100). */
export function goalPercent(amount: number | null | undefined, goal: TuGoal | null | undefined): number | null {
  if (!goal || amount == null) return null;
  return Math.max(0, Math.min(100, Math.floor((amount * 100) / goal.target)));
}
/** Whether a recorded number meets the goal (counts, time, amounts end on their own; 진행률 asks first, V11-1). */
export function meetsGoal(amount: number | null | undefined, goal: TuGoal | null | undefined): boolean {
  return !!goal && goal.unit !== '%' && amount != null && amount >= goal.target;
}
/** Equal by value, whatever the key order (rows and groups are built in different orders). */
export function sameValue(a:unknown,b:unknown):boolean{
  const c=(x:unknown)=>JSON.stringify(x??null,(_k,v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([p],[q])=>p<q?-1:p>q?1:0)):v);
  return c(a)===c(b);
}
/** Adds with two-decimal rounding, kept within 0 … AMOUNT_MAX. */
export function addAmount(current: number | null | undefined, delta: number): number {
  const sum = Math.round(((current ?? 0) + delta) * 100) / 100;
  return Math.max(0, Math.min(AMOUNT_MAX, sum));
}
/**
 * What a stopped timer may add: at most TIMER_MAX_MINUTES (720분, or 12 for '시간'). The server and the store apply it to the
 * add a timer stop sends (record.put started.to null, occ.put startedFrom with started_at null), whatever the screen sent.
 */
export function timerCap(add:number,goal:TuGoal|null|undefined):number{
  const cap=goal?.unit==='분'?TIMER_MAX_MINUTES:goal?.unit==='시간'?TIMER_MAX_MINUTES/60:null;
  return cap!==null && add>cap?cap:add;
}
/** A stopped timer's minutes (or hours for '시간'), from its start, capped at TIMER_MAX_MINUTES. */
export function timerAmount(startedAt: string, stoppedAt: string, unit: string): number {
  const minutes = Math.max(0, Math.min(TIMER_MAX_MINUTES, (Date.parse(stoppedAt) - Date.parse(startedAt)) / 60_000));
  const value = unit === '시간' ? minutes / 60 : minutes;
  return Math.round(value * 100) / 100;
}
