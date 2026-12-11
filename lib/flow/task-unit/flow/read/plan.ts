// 글 한 편 읽기 (TECH-DESIGN §2-1; stress/sim.mjs parseFlow 462). Flow plan text and pasted text use the same reader.
//
// Lines: '이정표: 이름 [· 다른 이정표 N일 뒤 / 같은 날]' (max 3, chains, loops broken), '묶음: 이름 [· 이정표 X]' (max 8, the 9th
// onward becomes a heading, e3), '● 이름' / '## 이름' headings ('##' only with a space, §10), '>' / '메모:' memos, '※'·'참고'
// notes and link lines (memo of the task above, no date read, §11·§12), noise (dropped, counted), and steps.
import { cleanLine, isChapterList, sectionNumberLines, TIMESTAMP_LEAD_RE, type CleanLine } from './clean-line';
import { nearMilestone } from './near-name';
import { approxDays, readWhen } from './when';
import {
  READ_LIMITS, type ReadDropWhy, type ReadGap, type ReadHeading, type ReadLine, type ReadMilestone, type ReadPlan,
  type ReadSection, type ReadStep,
} from './types';

/** Milestones the text may lean on without declaring them: the folder a paste goes into (its own keys, e.g. task ids). */
export type ReadFolder = { milestones: readonly { key: string; name: string }[] };

const SEP = /\s*[·・･]\s*/;
const MS_LINE = /^이정표\s*[:：]\s*(.+)$/;
const SECTION_LINE = /^묶음\s*[:：]\s*(.+)$/;
const HEADING_LINE = /^(?:●\s*|#{2,}\s+)(.+)$/;

function chainOf(rest: string): { parentName: string; gap: ReadGap } | null {
  let x: RegExpExecArray | null;
  if ((x = /^(.*?)\s*(같은\s*날|당일)$/.exec(rest))) return { parentName: x[1].trim(), gap: { months: 0, days: 0 } };
  if ((x = /^(.*?)\s*전날$/.exec(rest))) return { parentName: x[1].trim(), gap: { months: 0, days: -1 } };
  if ((x = /^(.*?)\s*다음\s*날$/.exec(rest))) return { parentName: x[1].trim(), gap: { months: 0, days: 1 } };
  // '출발일 3일 뒤', '잔금일 2주 전', '입학 1개월 뒤': read the trailing gap with the shared reader (no milestones in reach)
  const r = readWhen(rest, { milestones: [{ key: '_', name: '\u0000' }], sectionMilestoneKey: null, firstMilestoneKey: '_' });
  if (r.when.kind === 'relative' && r.when.ref.via === 'folder') {
    const i = rest.lastIndexOf(r.when.ref.phrase);
    if (i > 0) return { parentName: rest.slice(0, i).trim(), gap: r.when.ref.gap };
  }
  return null;
}

/**
 * ✅ / ✔️ / ☑️ written as bullets (PASTE-RULES R4 위험, 12/11): a list — the step lines between blank lines and headings — whose
 * every line (2+) starts with the same mark is a bulleted list, not a list of done things. One unmarked line right above the
 * marks is the list's name ('챙길 것' + '✔️ 수영복' …). When only some lines carry the mark, or the marks differ (☐/☑), the
 * marked lines stay done.
 */
function unmarkBulletLists(plan: ReadPlan, cleaned: readonly CleanLine[]) {
  let run: { step: ReadStep; mark: string | null }[] = [];
  const flush = () => {
    const from = run.length && !run[0].mark ? 1 : 0, list = run.slice(from);
    const mark = list[0]?.mark;
    if (list.length >= 2 && mark && list.every(x => x.mark === mark))
      for (const { step } of list) { step.done = false; step.checks = step.checks.filter(k => k !== 'checkmark'); }
    run = [];
  };
  plan.lines.forEach((l, i) => {
    if (!l || l.kind === 'memo' || l.kind === 'dropped') return; // a note or a dropped line does not end a list
    if (l.kind !== 'step') { flush(); return; }
    run.push({ step: plan.steps.find(s => s.key === l.stepKey)!, mark: cleaned[i].leadMark });
  });
  flush();
}

/**
 * Read a Flow plan or a pasted text. Pure: no dates are placed here (the preview places them with the milestone dates and
 * the import day); every step keeps what its date leans on.
 */
export function readPlanText(text: string, folder: ReadFolder = { milestones: [] }): ReadPlan {
  const raws = String(text ?? '').split(/\r?\n/);
  const chapterList = isChapterList(raws);
  const sections = sectionNumberLines(raws);
  const cleaned: (CleanLine & { lineNo: number; raw: string })[] = raws.map((raw, i) => ({ lineNo: i + 1, raw, ...cleanLine(raw, { chapterList, sectionNumber: sections.has(i) }) }));
  const plan: ReadPlan = { milestones: [], sections: [], headings: [], steps: [], lines: [], demotedSections: [], asks: [], brokenChains: [] };
  const line = (l: ReadLine) => { plan.lines[l.lineNo - 1] = l; };

  // pass 1: milestones (a folder's own milestones come first: P6's 'folder milestone' is the folder's first)
  type Decl = ReadMilestone & { parent: { name: string; gap: ReadGap } | null };
  const declared: Decl[] = [];
  for (const c of cleaned) {
    const mm = c.note ? null : MS_LINE.exec(c.text);
    if (!mm) continue;
    const parts = mm[1].split(SEP);
    const rest = parts.slice(1).join(' ').trim();
    const ch = rest ? chainOf(rest) : null;
    declared.push({ key: `m${declared.length + 1}`, name: parts[0].trim(), lineNo: c.lineNo, chain: null, parent: ch ? { name: ch.parentName, gap: ch.gap } : null });
    line({ lineNo: c.lineNo, raw: c.raw, kind: 'milestone' });
  }
  const all = [...folder.milestones.map(m => ({ key: m.key, name: m.name })), ...declared.map(m => ({ key: m.key, name: m.name }))];
  for (const ms of declared) {
    if (!ms.parent) continue;
    const others = all.filter(o => o.key !== ms.key);
    const p = others.find(o => o.name === ms.parent!.name) ?? nearMilestone(ms.parent.name, others)?.m;
    if (p) ms.chain = { parentKey: p.key, gap: ms.parent.gap };
  }
  // a chain that closes a loop is broken at the later line (validDraft refuses loops)
  for (const ms of declared) {
    const seen = new Set([ms.key]);
    let cur: ReadMilestone | undefined = ms;
    while (cur?.chain) {
      if (seen.has(cur.chain.parentKey)) { plan.brokenChains.push({ key: cur.key, lineNo: cur.lineNo }); cur.chain = null; break; }
      seen.add(cur.chain.parentKey);
      cur = declared.find(o => o.key === cur!.chain!.parentKey);
    }
  }
  plan.milestones = declared.map(({ key, name, lineNo, chain }) => ({ key, name, lineNo, chain }));
  if (all.length > READ_LIMITS.milestones) plan.asks.push({ kind: 'milestone-limit', count: all.length });

  // where the closing '※' block starts: '※' lines after a blank line at the very end are not put in (§12)
  let closingFrom = Infinity;
  {
    let i = cleaned.length - 1;
    while (i >= 0 && !cleaned[i].raw.trim()) i--;
    let j = i;
    while (j >= 0 && cleaned[j].note === 'note') j--;
    if (j < i && j >= 0 && !cleaned[j].raw.trim()) closingFrom = cleaned[j + 1].lineNo;
  }

  // pass 2: sections, headings, steps, memos, noise
  let section: ReadSection | null = null, phase: string | null = null, lastStep: ReadStep | null = null;
  const seenText = new Map<string, number>();
  for (const c of cleaned) {
    if (plan.lines[c.lineNo - 1]) continue;
    const drop = (why: ReadDropWhy) => line({ lineNo: c.lineNo, raw: c.raw, kind: 'dropped', why });
    if (!c.raw.trim()) { line({ lineNo: c.lineNo, raw: c.raw, kind: 'blank' }); continue; }
    if (c.drop) { drop(c.drop); continue; }
    if (c.note) {
      if (c.lineNo >= closingFrom) { drop('closing-note'); continue; }
      if (!lastStep) { drop('no-task-above'); continue; }
      lastStep.memo.push([c.text, ...c.urls].filter(Boolean).join(' '));
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'memo', stepKey: lastStep.key, memoKind: c.note });
      continue;
    }
    let x: RegExpExecArray | null;
    if ((x = SECTION_LINE.exec(c.text))) {
      // §10 parser bug 1: the 묶음 milestone is what follows the word '이정표' (or a last part that is a known milestone name),
      // so a '·' inside the name stays ('서류·지원금 · 이정표 출생일' → '서류·지원금')
      let name = x[1].trim(), ref = '';
      const k = /\s*[·・･]\s*이정표\s+(.+)$/.exec(name);
      if (k) { ref = k[1].trim(); name = name.slice(0, k.index).trim(); }
      else {
        const parts = name.split(SEP);
        if (parts.length > 1 && all.some(m => m.name === parts[parts.length - 1])) { ref = parts.pop()!; name = parts.join('·'); }
      }
      const hit = ref ? all.find(m => m.name === ref) ?? nearMilestone(ref, all)?.m : undefined;
      lastStep = null;
      if (plan.sections.length >= READ_LIMITS.sections) {
        // e3: from the 9th 묶음 on, a heading line (info flag), never refused
        plan.demotedSections.push({ name, lineNo: c.lineNo });
        plan.headings.push({ name, lineNo: c.lineNo, demoted: true });
        phase = name; section = null;
        line({ lineNo: c.lineNo, raw: c.raw, kind: 'heading' });
        continue;
      }
      section = { key: `s${plan.sections.length + 1}`, name, lineNo: c.lineNo, milestoneKey: hit?.key ?? null };
      plan.sections.push(section);
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'section' });
      continue;
    }
    if ((x = HEADING_LINE.exec(c.text))) {
      phase = x[1].trim(); lastStep = null;
      plan.headings.push({ name: phase, lineNo: c.lineNo, demoted: false });
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'heading' });
      continue;
    }
    const ctx = { milestones: all, sectionMilestoneKey: section?.milestoneKey ?? null, firstMilestoneKey: all[0]?.key ?? null };
    const r = c.text ? readWhen(c.text, ctx) : null;
    // a link line (§12): a URL with no date word outside it, or a promoted link ('▶ …'), is a memo of the task above
    if (c.urls.length && (!r || c.arrowLead || ['none', 'unreadable'].includes(r.when.kind) && !r.due)) {
      if (lastStep) {
        lastStep.memo.push([c.text, ...c.urls].filter(Boolean).join(' '));
        line({ lineNo: c.lineNo, raw: c.raw, kind: 'memo', stepKey: lastStep.key, memoKind: 'link' });
      } else drop('no-task-above');
      continue;
    }
    if (!r) { drop('emoji'); continue; }
    // a clock at the start is the step's time ('05:30 기상, 물 한 잔' → 기상, 물 한 잔 at 05:30): it moves to the time, not the title
    const lead = r.time && TIMESTAMP_LEAD_RE.exec(c.text);
    const title = lead && !lead[3] && `${lead[1]}:${lead[2]}` === r.time!.raw && r.title.startsWith(lead[0].trim())
      && r.title.slice(lead[0].trim().length).replace(/^[\s:,·\-–—]+/, '').trim() || r.title;
    const step: ReadStep = {
      key: `p${plan.steps.length + 1}`, lineNo: c.lineNo, text: c.text, title, sectionKey: section?.key ?? null, phase,
      when: r.when, due: r.due, time: r.time, checks: [...r.checks], memo: c.urls.length ? [c.urls.join(' ')] : [], done: c.checkmark, fixes: c.fixes,
    };
    if (c.fixes.length) step.checks.push('typo');
    if (c.checkmark) step.checks.push('checkmark');
    const dupKey = c.text.replace(/\s+/g, '');
    if (seenText.has(dupKey)) step.checks.push('duplicate'); else seenText.set(dupKey, c.lineNo);
    step.checks = [...new Set(step.checks)];
    plan.steps.push(step);
    lastStep = step;
    line({ lineNo: c.lineNo, raw: c.raw, kind: 'step', stepKey: step.key });
  }
  unmarkBulletLists(plan, cleaned);
  if (plan.steps.length > READ_LIMITS.steps) plan.asks.push({ kind: 'step-limit', count: plan.steps.length });

  // pass 3: rule '라' (§10, §11) — a year-less date leans on its 묶음 milestone (else the folder's first); the nearest linked
  // line above (same milestone) says before/after, else the nearest below, else after. A line is linked by its date, or by
  // its 마감 when its date is not ('신청 출산 예정일 2주 전까지' says 'before' as much as 'D-14 신청').
  for (const st of plan.steps) {
    const w = st.when;
    if (w.kind !== 'fixed' || w.day.year !== null) continue;
    const ref = plan.sections.find(s => s.key === st.sectionKey)?.milestoneKey ?? all[0]?.key ?? null;
    w.refKey = ref;
    if (!ref) { w.side = 'none'; continue; }
    const gapTo = (o: ReadStep) => o.when.kind === 'relative' ? (o.when.ref.milestoneKey === ref ? o.when.ref.gap : null)
      : o.due?.kind === 'relative' && o.due.ref.milestoneKey === ref ? o.due.ref.gap : null;
    const linked = plan.steps.filter(o => o !== st && gapTo(o));
    const above = [...linked].reverse().find(o => o.lineNo < st.lineNo), below = linked.find(o => o.lineNo > st.lineNo);
    const pick = above ?? below;
    w.side = pick && approxDays(gapTo(pick)!) < 0 ? 'before' : 'after';
  }
  return plan;
}
