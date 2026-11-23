/**
 * "내 달력에 넣기": what a plan becomes in the user's FlowMe — one folder named after the plan, and its included tasks
 * with their dates. Pure.
 *
 * MERGE POINT (개발-A, claude/dev-a-public-import-20261123): the real write goes through the flow-import path
 * (lib/flow/task-unit/server/flow-import.ts, FlowWrite 'import.create'). Until that branch's three server changes land,
 * the screen only shows this plan of the import (a stand-in) and writes nothing.
 */
import type { PlanView, ViewTask } from './plan-view';

export type ImportEntry = {
  title: string;
  phase: string | null;
  /** day = one date; week = a week to do it `count` times; period = between start and end; none = no date. */
  when:
    | { unit: 'day'; date: string }
    | { unit: 'week'; start: string; end: string; count: number; weekdays: number[] | null }
    | { unit: 'period'; start: string; end: string }
    | { unit: 'none' };
  time: string | null;
  details: string[];
  checks: string[];
};

export type ImportPlan = { folderName: string; anchor: { label: string; date: string } | null; entries: ImportEntry[]; calendarCount: number };

function entriesOf(task: ViewTask, phase: string | null): ImportEntry[] {
  const time = task.details.find((d) => d.key === 'time')?.value ?? null;
  const details = task.details.filter((d) => d.kind !== 'check' && d.key !== 'time' && d.key !== 'repeat').map((d) => d.label + ': ' + d.value);
  const checks = task.details.filter((d) => d.kind === 'check').map((d) => d.value);
  const base = { title: task.title || task.name, phase, time, details, checks };
  const w = task.when;
  switch (w.kind) {
    case 'day': return [{ ...base, when: { unit: 'day', date: w.date } }];
    case 'repeat': return w.dates.map((date) => ({ ...base, when: { unit: 'day' as const, date } }));
    case 'weekly': {
      const out: ImportEntry[] = [];
      for (let i = 0; i < w.weeks; i++) {
        const start = addWeeks(w.start, i);
        const endCandidate = addWeeks(w.start, i + 1, -1);
        const end = endCandidate > w.end ? w.end : endCandidate;
        out.push({ ...base, when: { unit: 'week', start, end, count: w.count, weekdays: w.weekdays } });
      }
      return out;
    }
    case 'range': return [{ ...base, when: { unit: 'period', start: w.start, end: w.end } }];
    default: return [{ ...base, when: { unit: 'none' } }];
  }
}

function addWeeks(date: string, weeks: number, extraDays = 0): string {
  return new Date(new Date(date + 'T12:00:00.000Z').getTime() + (weeks * 7 + extraDays) * 86_400_000).toISOString().slice(0, 10);
}

/** The folder and tasks "내 달력에 넣기" makes from the plan as it is shown (only included items). */
export function planToImport(view: PlanView): ImportPlan {
  const entries: ImportEntry[] = [];
  for (const task of view.loose) if (task.included) entries.push(...entriesOf(task, null));
  for (const phase of view.phases) {
    if (!phase.included) continue;
    for (const task of phase.tasks) if (task.included) entries.push(...entriesOf(task, phase.title || null));
  }
  return {
    folderName: view.title.trim() || '제목 없는 계획',
    anchor: view.anchorDate && (view.kind === 'date' || view.kind === 'repeat') ? { label: view.anchorLabel, date: view.anchorDate } : null,
    entries,
    calendarCount: view.entryCount,
  };
}
