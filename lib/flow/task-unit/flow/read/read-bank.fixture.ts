// The stress content bank (planning/20261117-talk/stress/content-bank.json, 52 synthetic plans: 39 + C7 pasted notices 7 +
// U11 phone-typo copies 6) with the simulator's round-2 reading of every line (stress/sim.mjs parseFlow, 12/3), frozen.
// read-bank.test.ts reads each text with the product reader and compares line by line; every line that reads differently
// is listed in `deviations` with the v1.4 rule that makes the difference.
import fs from 'node:fs';
import path from 'node:path';
import type { ReadPlan } from './types';

export type BankItem = { id: string; text: string; variantOf?: string; lineTruth?: string[] };
export type Deviation = { line: number; why: string; sim: string; now: string };
export type Bank = { items: BankItem[]; sim: Record<string, string[]>; deviations: Record<string, Deviation[]> };

export function loadBank(): Bank {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'read-bank.fixture.json'), 'utf8')) as Bank;
}

const g = (m: number, d: number) => `${m},${d}`;
/** One line's reading in the simulator's signature format (sim lineSig, gaps as months,days). */
export function lineSignature(plan: ReadPlan, lineNo: number): string {
  const l = plan.lines[lineNo - 1];
  if (!l) return '?';
  if (l.kind !== 'step') return l.kind;
  const st = plan.steps.find(s => s.key === l.stepKey)!;
  const w = st.when;
  const ms = (k: string) => plan.milestones.find(m => m.key === k)?.name ?? null;
  const pt = (p: import('./types').ReadPoint | null) => !p ? '' : p.kind === 'relative' ? g(p.ref.gap.months, p.ref.gap.days) + ms(p.ref.milestoneKey) : 'F';
  let sig: string = w.kind;
  if (w.kind === 'relative') sig = `rel|${g(w.ref.gap.months, w.ref.gap.days)}|${ms(w.ref.milestoneKey)}`;
  if (w.kind === 'fixed') sig = `fixed|${w.day.year ?? ''}-${w.day.month}-${w.day.day}`;
  if (w.kind === 'repeat') {
    const end = !w.end ? '' : 'count' in w.end ? JSON.stringify({ count: w.end.count })
      : w.end.point.kind === 'fixed' ? JSON.stringify({ until: { month: w.end.point.day.month, day: w.end.point.day.day } }) : pt(w.end.point);
    sig = `repeat|${w.rule.type}|${pt(w.start)}|${end}`;
  }
  if (w.kind === 'none' && w.noBase) sig = `nobase|${g(w.noBase.gap.months, w.noBase.gap.days)}`;
  if (w.kind === 'lunar') sig = 'lunar';
  if (w.kind === 'today') sig = 'today';
  if (st.time) { const [h, m] = st.time.hhmm.split(':').map(Number); sig += `|t${h}:${m}`; }
  if (st.due) sig += `|due:${st.due.kind === 'fixed' ? `${st.due.day.month}-${st.due.day.day}` : pt(st.due)}`;
  return sig;
}
