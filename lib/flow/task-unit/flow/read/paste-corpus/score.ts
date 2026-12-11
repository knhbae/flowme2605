// Scores the reader against the corpus (paste-expect/1, PASTE-RULES v1 6절), the way planning's run-current.ts does, with
// the step's subtasks compared too. No base is given: the text's own words must find it (rules v2) or the date is wrong.
// Print: tsx lib/flow/task-unit/flow/read/paste-corpus/score.ts [--on|--off] [id…]
import fs from 'node:fs';
import path from 'node:path';
import { readPlanText } from '../plan';
import type { ReadPlan, ReadPoint, ReadWhen } from '../types';

type Gap = { months: number; days: number };
type Pt = { base: string; gap: Gap } | null;
export type When =
  | { kind: 'none' } | { kind: 'today' }
  | { kind: 'rel'; base: string; gap: Gap; weekday?: number }
  | { kind: 'fixed'; year: number | null; month: number; day: number }
  | { kind: 'repeat'; rule: unknown; start: Pt; end: Pt | { count: number } | null };
export type Step = { title: string; when: When; due?: When | null; subtasks?: string[]; memo?: string[]; minutes?: number; time?: string; done?: boolean; phase?: string };
export type Expected = { id: string; flowTitle: string | null; bases: { key: string; name: string; declared?: boolean }[]; noSplit: boolean; steps: Step[]; dropped: { line: number; why: string }[] };
export type ItemScore = { id: string; allRight: boolean; /** All right but the R7 minutes (not in rules v2 yet). */ rightButMinutes: boolean; split: boolean; steps: number; titleRight: number; datedRight: number; want: number; dated: number; flowTitle: boolean; dropped: number; got: Step[] };
export type Score = { items: ItemScore[]; allRight: number; rightButMinutes: number; split: number; titleRight: number; stepTotal: number; datedRight: number; datedTotal: number; flowTitle: number; dropped: number };

const norm = (s: string) => s.normalize('NFC').replace(/[\s()\[\]{}·・,.:;!?~\-–—'"“”‘’]/g, '').toLowerCase();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function loadCorpus(): { exp: Expected; text: string }[] {
  return fs.readdirSync(__dirname).filter(f => f.endsWith('.expected.json')).sort().map(f => ({
    exp: JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')) as Expected,
    text: fs.readFileSync(path.join(__dirname, f.replace('.expected.json', '.txt')), 'utf8'),
  }));
}

/** The reader's steps in the corpus shape; a milestone is matched to the expected base by its name. */
export function gotSteps(plan: ReadPlan, exp: Expected): Step[] {
  const keyOf = (k: string) => {
    const name = plan.milestones.find(m => m.key === k)?.name;
    return exp.bases.find(b => b.name === name)?.key ?? `?${name ?? k}`;
  };
  const ptOf = (p: ReadPoint | null): Pt => !p ? null : p.kind === 'relative' ? { base: keyOf(p.ref.milestoneKey), gap: p.ref.gap } : { base: 'fixed', gap: { months: p.day.month, days: p.day.day } };
  const whenOf = (w: ReadWhen): When => {
    if (w.kind === 'relative') return { kind: 'rel', base: keyOf(w.ref.milestoneKey), gap: w.ref.gap, ...(w.ref.weekday !== undefined ? { weekday: w.ref.weekday } : {}) };
    if (w.kind === 'fixed') return { kind: 'fixed', year: w.day.year, month: w.day.month, day: w.day.day };
    if (w.kind === 'today') return { kind: 'today' };
    if (w.kind === 'repeat') return { kind: 'repeat', rule: w.rule, start: ptOf(w.start), end: !w.end ? null : 'count' in w.end ? { count: w.end.count } : ptOf(w.end.point) };
    return { kind: 'none' };
  };
  return plan.steps.map(st => ({
    title: st.title, when: whenOf(st.when),
    due: st.due ? (st.due.kind === 'relative' ? whenOf({ kind: 'relative', ref: st.due.ref }) : whenOf({ kind: 'fixed', day: st.due.day, side: 'none', refKey: null })) : null,
    subtasks: st.subtasks, minutes: st.minutes, memo: st.memo, time: st.time?.hhmm, done: st.done, phase: st.phase ?? undefined,
  }));
}

export function scoreCorpus(read: (text: string) => ReadPlan): Score {
  const items: ItemScore[] = [];
  for (const { exp, text } of loadCorpus()) {
    const plan = read(text);
    const got = gotSteps(plan, exp);
    const whenOk = (e: Step, g: Step) => same(e.when, g.when) && same(e.due ?? null, g.due ?? null);
    const restOk = (e: Step, g: Step, minutes = true) => same((e.subtasks ?? []).map(norm), (g.subtasks ?? []).map(norm)) && (!minutes || (e.minutes ?? null) === (g.minutes ?? null))
      && (e.time === undefined || e.time === g.time) && !!e.done === !!g.done && (e.phase === undefined || e.phase === g.phase)
      && (e.memo ?? []).every(m => (g.memo ?? []).some(x => norm(x).includes(norm(m))));
    const used = new Set<number>();
    // a text the reader cannot split is right when it says so (R9), whatever steps it read for '문단마다 한 단계로'
    if (exp.noSplit || plan.noSplit) {
      const ok = !!exp.noSplit && !!plan.noSplit;
      items.push({ id: exp.id, allRight: ok, rightButMinutes: false, split: ok, steps: got.length, titleRight: 0, datedRight: 0, want: exp.steps.length,
        dated: exp.steps.filter(s => s.when.kind !== 'none').length, flowTitle: (plan.title ?? null) === exp.flowTitle, dropped: plan.lines.filter(l => l?.kind === 'dropped').length, got });
      continue;
    }
    let titleRight = 0, datedRight = 0, allRight = got.length === exp.steps.length, butMinutes = allRight;
    exp.steps.forEach((e, i) => {
      const j = got.findIndex((g, k) => !used.has(k) && norm(g.title) === norm(e.title));
      if (j < 0) { allRight = butMinutes = false; return; }
      used.add(j); titleRight++;
      const g = got[j];
      if (e.when.kind !== 'none' && whenOk(e, g)) datedRight++;
      if (!whenOk(e, g) || !restOk(e, g) || j !== i) allRight = false;
      if (!whenOk(e, g) || !restOk(e, g, false) || j !== i) butMinutes = false;
    });
    if (exp.noSplit) allRight = false; // no 'could not split' answer yet (R9)
    const dropped = plan.lines.filter(l => l?.kind === 'dropped').length;
    items.push({
      id: exp.id, allRight, rightButMinutes: butMinutes && !allRight && !exp.noSplit, split: !exp.noSplit && got.length === exp.steps.length && titleRight === exp.steps.length,
      steps: got.length, titleRight, datedRight, want: exp.steps.length, dated: exp.steps.filter(s => s.when.kind !== 'none').length,
      flowTitle: (plan.title ?? null) === exp.flowTitle, dropped, got,
    });
  }
  const sum = (f: (i: ItemScore) => number) => items.reduce((n, i) => n + f(i), 0);
  return {
    items, allRight: sum(i => +i.allRight), rightButMinutes: sum(i => +i.rightButMinutes), split: sum(i => +i.split), titleRight: sum(i => i.titleRight), stepTotal: sum(i => i.want),
    datedRight: sum(i => i.datedRight), datedTotal: sum(i => i.dated), flowTitle: sum(i => +i.flowTitle), dropped: sum(i => i.dropped),
  };
}

export const readOff = (text: string) => readPlanText(text);
/** Every corpus text was pasted on 2026-12-14 (its `today`). */
export const readOn = (text: string) => readPlanText(text, { milestones: [] }, { rulesV2: true, today: '2026-12-14' });

if (require.main === module) {
  const on = !process.argv.includes('--off');
  const only = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const s = scoreCorpus(on ? readOn : readOff);
  const fmt = (w: When | null | undefined): string => !w ? '' : w.kind === 'rel' ? `${w.base}${w.gap.months ? w.gap.months + 'm' : ''}${w.gap.days >= 0 ? '+' : ''}${w.gap.days}${w.weekday !== undefined ? '@' + w.weekday : ''}`
    : w.kind === 'repeat' ? `R${JSON.stringify(w.rule)}[${w.start ? fmt({ kind: 'rel', ...w.start }) : '-'}..${w.end ? ('count' in w.end ? 'x' + w.end.count : fmt({ kind: 'rel', ...w.end })) : '-'}]`
    : w.kind === 'fixed' ? `${w.year ?? ''}${w.month}/${w.day}` : w.kind === 'none' ? '·' : w.kind;
  for (const it of s.items) {
    if (only.length && !only.some(o => it.id.startsWith(o))) continue;
    console.log(`${it.allRight ? 'O' : it.rightButMinutes ? 'm' : 'X'}${it.id}  단계 ${it.steps}/${it.want} · 제목 ${it.titleRight}/${it.want} · 날짜 ${it.datedRight}/${it.dated} · 글 제목 ${it.flowTitle ? 'O' : 'X'} · 버린 줄 ${it.dropped}`);
    if (only.length) for (const g of it.got) console.log(`    * ${g.title} | ${fmt(g.when)}${g.due ? ' due ' + fmt(g.due) : ''}${g.subtasks ? ' sub=' + JSON.stringify(g.subtasks) : ''}${g.memo?.length ? ' memo=' + JSON.stringify(g.memo) : ''}${g.time ? ' t=' + g.time : ''}${g.done ? ' done' : ''}${g.phase ? ' ph=' + g.phase : ''}`);
  }
  console.log(`\n${on ? '켜짐' : '꺼짐'}: 다 맞은 글 ${s.allRight}/27 (시간 덩어리만 다른 글 +${s.rightButMinutes}) ·단계 나눔 ${s.split}/27 · 제목 맞은 단계 ${s.titleRight}/${s.stepTotal} · 날짜 맞은 단계 ${s.datedRight}/${s.datedTotal} · 글 제목 ${s.flowTitle}/27 · 버린 줄 ${s.dropped}`);
}
