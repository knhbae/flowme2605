/** Date chips of the authoring screen (v6.2): which words to offer and the date each one lands on. Pure. */
import { parseFlowText, resolveDates } from './flow-text';
import type { PlanKind } from './plan-doc';

export const TASK_DATE_CHIPS = ['1달 전', '2주 전', '1주 전', '3일 전', '전날', '당일'] as const;
export const REPEAT_TASK_CHIPS = ['1일째', '2일째', '7일째', '14일째'] as const;
export const PHASE_DATE_CHIPS = ['1달 전', '2주 전', '1주 전', '3일 전', '전날', '당일'] as const;
/** Week chips only in repeat plans (v6.1: hidden in 정해진 날 plans). */
export const PHASE_WEEK_CHIPS = ['1주차', '1~2주차', '3~4주차', '1~4주차', '1~6주차'] as const;

export function taskChips(kind: PlanKind): readonly string[] {
  return kind === 'repeat' ? REPEAT_TASK_CHIPS : TASK_DATE_CHIPS;
}

export function phaseChips(kind: PlanKind): readonly string[] {
  return kind === 'repeat' ? PHASE_WEEK_CHIPS : PHASE_DATE_CHIPS;
}

/** The day (or first day) a date word lands on from `anchor`, for the "전날 11/29" chip label. */
export function chipDate(token: string, anchor: string | null): string | null {
  if (!anchor) return null;
  const doc = parseFlowText('x\n기준 날: x\n\n  ' + token + ' x');
  const task = resolveDates(doc, anchor).tasks[0];
  if (!task) return null;
  const s = task.schedule;
  return s.kind === 'day' ? s.date : s.kind === 'range' ? s.start : null;
}

/** Whether two date words mean the same chip ("2주 전" and "2주전"). */
export function sameToken(a: string | null, b: string | null): boolean {
  return !!a && !!b && a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}

export const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** "5월 15일" / "5월" from the 매년 month and day selects (day 0 = the whole month). */
export function calendarToken(month: number, day: number): string {
  return day > 0 ? month + '월 ' + day + '일' : month + '월';
}

export function parseCalendarToken(token: string | null): { month: number; day: number } | null {
  const m = token ? /^(?:매년\s*)?(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?$/.exec(token.trim()) : null;
  return m ? { month: Number(m[1]), day: m[2] ? Number(m[2]) : 0 } : null;
}
