/**
 * 기록 종류 v3 (11/24, approved 13:4x; PROGRESS-TYPES-v1-NOTES-20261124.md "개발 브리프용 변경 목록" 6, mockup
 * progress-types-v3.html): a task's goal is a number and a unit ("8잔", "30분", "300쪽"). The unit decides how it is
 * recorded (횟수 +1, 분·시간 with a timer, the rest in the record window); the period is never written — it comes from the
 * repeat (매일·요일 → each day, 요일 없는 주 N회 → each week, no repeat → until it is done).
 * Pure and small: the plan parser (flow-text "목표:" lines), the preview and the public page, and the today screen's
 * suggestion chip ("목표로 · 8잔", 개발-B) share it. The goal is 개발-A's TuGoal (model/goal.ts: kinds, limits, isGoal);
 * only its type is imported, so the authoring chunk shares no code with the first load.
 */
import type { TuGoal } from '../model/goal';

export type Goal = TuGoal;
/** Each day (매일, 요일, N일마다) · each week (요일 없는 주 N회) · until done (no repeat). */
export type GoalPer = 'day' | 'week' | 'task';

/** The unit chips the edit sheet offers (the unit itself is free text, at most 10 letters). */
export const COMMON_UNITS: readonly string[] = ['잔', '번', '회', '분', '시간', '쪽', 'km', '문제', '회독'];
/** model/goal GOAL_UNIT_MAX · GOAL_TARGET_MAX (authoring/goal.test.ts checks they agree). */
export const UNIT_MAX = 10;
export const TARGET_MAX = 1_000_000;

// Period words an older plan text may carry ("하루 8잔", "한 주에 90분", "한 번에 30분"): read and dropped (v3 brief 6).
const PERIOD_RE = /^(?:하루(?:에)?|매일|날마다|한\s*주(?:에)?|일주일(?:에)?|매주|주(?:에)?|한\s*번(?:에)?|회당|매번)\s*(?=\d)/;
const GOAL_RE = /^(\d{1,6}(?:\.\d{1,2})?)\s*([^\s\d.,]{1,10})$/;

/**
 * "8잔", "하루 8잔", "한 번에 30분", "300 쪽", "1.5시간", "100%" → the goal; anything else → null. What it returns passes
 * model/goal isGoal (진행률 is only "100%").
 */
export function parseGoal(value: string): Goal | null {
  let v = value.trim().replace(/\s*(?:이상|씩|목표)$/, '').trim();
  for (let i = 0; i < 2; i++) v = v.replace(PERIOD_RE, '').trim();
  const m = GOAL_RE.exec(v);
  if (!m) return null;
  const target = Number(m[1]);
  const unit = m[2];
  if (!(target > 0) || target > TARGET_MAX || [...unit].length > UNIT_MAX || (unit === '%' && target !== 100)) return null;
  return { target, unit };
}

export function formatAmount(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** "8잔", "30분", "1.5시간" */
export function goalText(goal: Goal): string {
  return formatAmount(goal.target) + goal.unit;
}

/** The chip beside a task in the preview and on the public page: "하루 8잔", "한 번 30분", "한 주에 90분", "목표 300쪽". */
export function goalLabel(goal: Goal, per: GoalPer, everyDay: boolean): string {
  if (per === 'week') return '한 주에 ' + goalText(goal);
  if (per === 'day') return (everyDay ? '하루 ' : '한 번 ') + goalText(goal);
  return '목표 ' + goalText(goal);
}

/** The line a goal writes in a plan text, an export memo or a calendar note: "목표: 8잔". */
export function goalLine(goal: Goal): string {
  return '목표: ' + goalText(goal);
}

const SUGGEST_RE = /(\d+)\s*(잔|번|회|개|세트|알|장|분|시간|쪽|km|문제|회독|페이지|단어)(?![가-힣]*\s*(?:전|후|뒤|안에))/;

/**
 * The today screen's suggestion ("목표로 · 8잔") for a line just written: a number and a unit that reads like a goal.
 * Not for a time before or after something (회의 30분 전, 3일째), a count of places, copies, kinds or people (견적 3곳,
 * 이력서 2부, 2가지, 5명 — not goal units), or shopping (우유 2팩, 사기, 주문). Writing alone never sets a goal (v2).
 */
export function suggestGoal(title: string): Goal | null {
  const m = SUGGEST_RE.exec(title);
  if (!m) return null;
  const after = title.slice(m.index + m[0].length, m.index + m[0].length + 3);
  if (/(?:전|후|뒤|안에|째)/.test(after)) return null;
  if (/(?:사기|사 오기|주문|팩)/.test(title)) return null;
  return { target: Number(m[1]), unit: m[2] };
}
