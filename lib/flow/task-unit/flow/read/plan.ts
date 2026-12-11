// 글 한 편 읽기 (TECH-DESIGN §2-1; stress/sim.mjs parseFlow 462). Flow plan text and pasted text use the same reader.
//
// Lines: '이정표: 이름 [· 다른 이정표 N일 뒤 / 같은 날]' (max 3, chains, loops broken), '묶음: 이름 [· 이정표 X]' (max 8, the 9th
// onward becomes a heading, e3), '● 이름' / '## 이름' headings ('##' only with a space, §10), '>' / '메모:' memos, '※'·'참고'
// notes and link lines (memo of the task above, no date read, §11·§12), noise (dropped, counted), and steps.
import { cleanLine, isChapterList, normalizeDates, sectionNumberLines, TIMESTAMP_LEAD_RE, type CleanLine } from './clean-line';
import { nearMilestone } from './near-name';
import { approxDays, headRepeatOf, LOOK_BACK_AFTER_RE, maxWeekOf, readMinutes, readWhen, type WhenResult, type WhenV2 } from './when';
import { findBases, readShape, type Shape } from './shape';
import { readTables } from './table';
import { readTodayWord } from './today-words';
import { noSplitOf } from './no-split';
import { capPastedText } from './line-cap';
import {
  READ_LIMITS, type ReadDropWhy, type ReadGap, type ReadHeading, type ReadLine, type ReadMilestone, type ReadPlan,
  type ReadSection, type ReadStep,
} from './types';

/** Milestones the text may lean on without declaring them: the folder a paste goes into (its own keys, e.g. task ids). */
export type ReadFolder = { milestones: readonly { key: string; name: string }[] };
/**
 * `rulesV2` (PASTE-RULES v1 R1·R2·R3·R5 with the R4 shape they stand on, 12/11): off by default, and off reads exactly as
 * before. On, a pasted text also gets: its first line as the title and the lines under it as a preface, a heading with its
 * list as one step with small checks, 재료·준비물 lists as one step, 기준 날 names found in the text (or '시작 날' for 주차·Day,
 * or a name from the title for a bare 'D-7'), 주차·Day dates, and the title's or preface's repeat on every 주차 step.
 */
export type ReadOptions = {
  rulesV2?: boolean;
  /** Rules v2 R11: the paste day ('YYYY-MM-DD'), so '내일', '다음 주 화요일' become dates (`ReadStep.fromToday`). Not given: not read. */
  today?: string;
};

const SEP = /\s*[·・･]\s*/;
const MS_LINE = /^이정표\s*[:：]\s*(.+)$/;
const SECTION_LINE = /^묶음\s*[:：]\s*(.+)$/;
const HEADING_LINE = /^(?:●\s*|#{2,}\s+)(.+)$/;
/** Rules v2 R10: blog sign-offs and 'no ad' lines. */
const BLOG_TAIL_RE = /공감.*눌러|이웃\s*추가|서로\s*이웃|댓글.*남겨|저장.*두고|구독.*좋아요|좋아요.*구독|협찬\s*(?:없음|아님|X)|광고\s*아님|유료\s*광고를?\s*포함하지/;
/** Rules v2 R8: a chapter that is only a greeting or a sign-off. */
const CHAPTER_NOISE_WORD_RE = /^(?:인트로|인사|오프닝|시작|마무리|아웃트로|엔딩|구독|좋아요|알림\s*설정|intro|outro|opening|ending)/i;
/**
 * A chapter that is only greetings ('인트로', '마무리 & 구독', '구독 좋아요 알림 설정'). Read word by word: one regex with nested
 * repeats took seconds on '시작 시작 … x' (F 12/12).
 */
function isChapterNoise(text: string): boolean {
  let s = text.replace(/[.!]+$/, '').trim();
  if (!s) return false;
  while (s) {
    const m = CHAPTER_NOISE_WORD_RE.exec(s);
    if (!m) return false;
    s = s.slice(m[0].length).replace(/^\s*(?:[&/,+]|및|와|과|하기)?\s*/i, '');
  }
  return true;
}
/** A line that only names the chapter list ('타임라인', '목차:'): not a task (F 12/12). */
const CHAPTER_LIST_WORD_RE = /^(?:타임\s*라인|챕터|목차|timeline|chapters?|timestamps?)\s*[:：]?$/i;
/** Rules v2 R8 (G): 2+ lines start with a clock, and the first clock's hour is 0 ('00:15', not '05:30') or the text says 챕터·목차. */
function chapterWordsList(raws: readonly string[]): boolean {
  const clocks = raws.map(r => TIMESTAMP_LEAD_RE.exec(r)).filter(Boolean) as RegExpExecArray[];
  // ('타임라인' is not one of the words: a wedding or event 타임라인 is a day's times, G 12/12)
  return clocks.length >= 2 && (Number(clocks[0][1]) === 0 || raws.some(r => /챕터|목차|chapters/i.test(r)));
}

const NO_BASE_V2 = { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null, v2: { startKey: null, weeks: true } };
const NO_BASE_OFF = { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null };
/**
 * Rules v2 R6 (F 12/12 holdout 2): a table row's words, its dates spelled as any other line's ('2027.01.04' → 2027년 1월 4일).
 * A date column is never read with less date than the rules off read it: when the off reading of the row's date cell finds a
 * calendar day and the row finds none, that day goes in front of the row. (Other cells are not asked: '두부⇥1/2' is an amount.)
 */
function tableRowText(text: string, dateText: string): string {
  const on = normalizeDates(text, true);
  if (!dateText) return on;
  const offW = readWhen(cleanLine(dateText).text, NO_BASE_OFF).when;
  if (offW.kind !== 'fixed') return on;
  const onR = readWhen(on, NO_BASE_V2);
  if (onR.when.kind !== 'none' && onR.when.kind !== 'unreadable' || onR.due) return on;
  const d = offW.day;
  return `${d.year ? `${d.year}년 ` : ''}${d.month}월 ${d.day}일 ${on}`;
}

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
export function readPlanText(text: string, folder: ReadFolder = { milestones: [] }, opts: ReadOptions = {}): ReadPlan {
  const v2 = !!opts.rulesV2;
  // (12/12) on, a text past READ_LINE_CAP lines is read from its first lines only (plan.cut); off reads it whole, as before
  const capped = v2 ? capPastedText(String(text ?? '')) : null;
  const raws = String(capped ? capped.text : text ?? '').split(/\r?\n/);
  const chapterList = isChapterList(raws);
  const sections = sectionNumberLines(raws);
  const cleaned: (CleanLine & { lineNo: number; raw: string })[] = raws.map((raw, i) => ({ lineNo: i + 1, raw, ...cleanLine(raw, { chapterList, sectionNumber: sections.has(i), v2 }) }));
  // rules v2 R8: in a video chapter list a chapter is a step and its clock a memo ('영상 00:45'), not a time of day; greetings
  // and sign-offs ('00:00 인트로', '18:05 마무리 & 구독') stay out. A list whose first clock starts with 0 ('00:15 오프닝') or
  // that says 챕터·목차 is one too (G).
  const chapterAt = new Map<number, string>();
  // (G 12/12) Excel's '01:00:00 새벽 배치' rows are times of day: h:mm:ss with every second ':00' and nothing else video-like
  // is not a chapter list, so those lines are read again as times
  const zeroSecondsOnly = v2 && chapterList && (() => {
    const clocks = raws.map(r => TIMESTAMP_LEAD_RE.exec(r)).filter(Boolean) as RegExpExecArray[];
    const hms = clocks.filter(x => x[3]);
    return hms.length > 0 && hms.every(x => x[3] === ':00') && !clocks.some(x => (+x[1] === 0 && +x[2] === 0) || (!x[3] && +x[1] >= 24))
      && !cleaned.some(c => c.drop === 'promo');
  })();
  if (zeroSecondsOnly) cleaned.forEach((c, i) => { if (c.drop === 'timestamp') Object.assign(c, cleanLine(c.raw, { chapterList: false, sectionNumber: sections.has(i), v2 })); });
  const chapters = v2 && !zeroSecondsOnly && (chapterList || chapterWordsList(raws));
  if (chapters) cleaned.forEach((c, i) => {
    const lead = TIMESTAMP_LEAD_RE.exec(c.raw);
    if (!lead && !c.drop && !c.note && CHAPTER_LIST_WORD_RE.test(c.text)) { Object.assign(c, { drop: 'timestamp' }); return; }
    if (!lead || (c.drop && c.drop !== 'timestamp')) return;
    const rest = cleanLine(c.raw.slice(lead[0].length).replace(/^[\s:\-–—|·]+/, ''), { v2 });
    if (!rest.text || isChapterNoise(rest.text)) { Object.assign(c, { drop: 'timestamp' }); return; }
    Object.assign(c, rest);
    chapterAt.set(i, lead[0].trim().replace(/^\(|\)$/g, ''));
  });
  // rules v2 R6: a pasted table's rows are read as lines of text ('1주차 월요일 영단어 30개 외우기'); its header is not a task
  const tables = v2 ? readTables(raws) : null;
  if (tables) cleaned.forEach((c, i) => {
    const plain = { note: null, urls: [], arrowLead: false, leadMark: null, fixes: [], numberAsDate: false };
    if (tables.header.has(i)) Object.assign(c, plain, { drop: 'table-header', checkmark: false });
    else if (tables.separator.has(i)) Object.assign(c, plain, { drop: 'table-separator', checkmark: false });
    else if (tables.skipped.has(i)) Object.assign(c, plain, { drop: 'table-skip', checkmark: false });
    else if (tables.rows.has(i)) Object.assign(c, plain, { text: tableRowText(tables.rows.get(i)!.text, tables.rows.get(i)!.dateText), drop: null, checkmark: tables.rows.get(i)!.done });
  });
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
  // rules v2: the text's shape (title, preface, headings and their lists) and the 기준 날 it leans on without declaring them
  let shape: Shape | null = null, whenV2: WhenV2 | undefined, defaultKey: string | null = null;
  const found = new Map<string, NonNullable<ReadMilestone['found']>>();
  if (v2) {
    const grammar = declared.length > 0 || cleaned.some(c => !c.note && SECTION_LINE.test(c.text));
    shape = readShape(raws, cleaned, { grammar });
    if (tables) {
      // a table line is a row, never a title, heading or list item
      const inTable = (i: number) => tables.header.has(i) || tables.separator.has(i) || tables.skipped.has(i) || tables.rows.has(i);
      for (const m of [shape.role, shape.headOf, shape.headText, shape.commaSubs] as Map<number, unknown>[])
        for (const k of [...m.keys()]) if (inTable(k) || (m === shape.headOf && inTable(shape.headOf.get(k)!))) m.delete(k);
      if (shape.title !== null && inTable(shape.title)) { shape.title = null; shape.titleText = null; }
      shape.preface = shape.preface.filter(i => !inTable(i));
      if (shape.title === null) { for (const i of shape.preface) shape.role.delete(i); shape.preface = []; }
    }
    let startKey: string | null = null, noWeeks = false;
    if (!declared.length) {
      const bases = findBases(cleaned.filter((c, i) => !shape!.role.has(i) || shape!.role.get(i) !== 'title' && shape!.role.get(i) !== 'preface'),
        shape.titleText, shape.preface.map(i => cleaned[i].text), folder.milestones);
      for (const b of bases.list) {
        const key = `m${declared.length + 1}`;
        declared.push({ key, name: b.name, lineNo: b.lineNo, chain: null, parent: b.parent });
        found.set(key, { role: b.role, example: b.example });
        if (b.role === 'start') startKey = key;
        if (b.name === bases.defaultName) defaultKey = key;
      }
      if (shape.titleText !== null) shape.titleText = bases.title ?? shape.titleText;
      noWeeks = bases.noWeeks;
    }
    // '마지막 주' = the plan's length when the title or preface says it ('4주 계획', '8주간'), else the largest 주차 written
    const spanOf = (s: string | null) => Math.max(0, ...[...(s ?? '').matchAll(/(?<![\d.])(\d{1,2})\s*주(?:간)?(?![가-힣])/g)].map(x => Number(x[1])));
    const span = Math.max(spanOf(shape.titleText), ...shape.preface.map(i => spanOf(cleaned[i].text)));
    // (a fold, not Math.max(...): 15만 줄 overflowed the call stack, F 12/12)
    const lastWeek = cleaned.reduce((n, c) => c.note || c.drop ? n : Math.max(n, maxWeekOf(c.text)), span);
    whenV2 = { startKey, weeks: !noWeeks, ...(lastWeek ? { lastWeek } : {}) };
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
  plan.milestones = declared.map(({ key, name, lineNo, chain }) => ({ key, name, lineNo, chain, ...(found.has(key) ? { found: found.get(key)! } : {}) }));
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
  /** rules v2: the step a heading line made (its list lines become its subtasks). */
  const headSteps = new Map<number, ReadStep>();
  /** rules v2: the date of the heading over the numbered steps that follow (they take it when they have none). */
  let phaseDate: { head: number; r: WhenResult } | null = null;
  /** rules v2: the title's or preface's repeat (R3, set on the steps after this pass). */
  const headRule = shape ? [shape.titleText ?? '', ...shape.preface.map(i => cleaned[i].text)].map(headRepeatOf).find(Boolean) ?? null : null;
  const phaseCtx = () => ({
    milestones: all, sectionMilestoneKey: section?.milestoneKey ?? null,
    // rules v2: a nameless 'D-7' leans on the found 기준 날 (not on 시작 날, which only 주차·Day words use)
    firstMilestoneKey: found.size && !folder.milestones.length ? defaultKey : all[0]?.key ?? null,
    ...(whenV2 ? { v2: whenV2 } : {}),
  });
  for (const c of cleaned) {
    if (plan.lines[c.lineNo - 1]) continue;
    const drop = (why: ReadDropWhy) => line({ lineNo: c.lineNo, raw: c.raw, kind: 'dropped', why });
    if (!c.raw.trim()) { line({ lineNo: c.lineNo, raw: c.raw, kind: 'blank' }); continue; }
    const role = shape?.role.get(c.lineNo - 1);
    if (role === 'title' || role === 'preface') { line({ lineNo: c.lineNo, raw: c.raw, kind: role }); continue; }
    if (c.drop) { drop(c.drop); continue; }
    if (role === 'prose') { drop('trailing-prose'); continue; }
    // R10: a short blog sign-off ('공감 ♥ 눌러 주시면', '이웃 추가', '댓글 남겨 주세요') is left out like an ad line (a title stays)
    if (v2 && c.text.length <= 40 && BLOG_TAIL_RE.test(c.text)) { drop('promo'); continue; }
    if (role === 'subtask' && !c.note) {
      const head = headSteps.get(shape!.headOf.get(c.lineNo - 1)!);
      if (head) {
        const sub = c.text || c.raw.trim();
        (head.subtasks ??= []).push(sub);
        line({ lineNo: c.lineNo, raw: c.raw, kind: 'subtask', stepKey: head.key });
        continue;
      }
    }
    if (role === 'phase-head') {
      phase = shape!.headText.get(c.lineNo - 1) ?? c.text; lastStep = null;
      // R4 (G): a heading with a date over numbered steps gives them its date ('명절 1주 전' + '1. 장보기' …)
      const hr = readWhen(phase, phaseCtx());
      phaseDate = hr.when.kind === 'none' || hr.when.kind === 'unreadable' ? null : { head: c.lineNo - 1, r: hr };
      if (phaseDate) phase = hr.title;
      plan.headings.push({ name: phase, lineNo: c.lineNo, demoted: false });
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'heading' });
      continue;
    }
    if (c.note) {
      if (c.lineNo >= closingFrom) { drop('closing-note'); continue; }
      if (!lastStep) { drop('no-task-above'); continue; }
      lastStep.memo.push([c.text, ...c.urls].filter(Boolean).join(' '));
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'memo', stepKey: lastStep.key, memoKind: c.note });
      continue;
    }
    let x: RegExpExecArray | null;
    const headStep = role === 'head-step';
    if (!headStep && (x = SECTION_LINE.exec(c.text))) {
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
    if (!headStep && (x = HEADING_LINE.exec(c.text))) {
      phase = x[1].trim(); lastStep = null;
      plan.headings.push({ name: phase, lineNo: c.lineNo, demoted: false });
      line({ lineNo: c.lineNo, raw: c.raw, kind: 'heading' });
      continue;
    }
    const ctx = phaseCtx();
    const readText = headStep ? shape!.headText.get(c.lineNo - 1) ?? c.text : c.text;
    let r = readText ? readWhen(readText, ctx) : null;
    // R11: '다음 주 화요일 치과' counts from the paste day, when the screen gives it; the step says so (fromToday)
    // (its 요일 is not a weekly repeat, and a line with its own date keeps that date)
    // (under a dated heading the heading's date wins: '12월 20일' + '1. 내일 챙길 짐 싸기' is 12/20, G 12/12)
    // (nor in a routine: a line opening with a clock, or a text whose title says '매일' — '21:30 내일 도시락 싸 두기' is every night, F 12/12)
    const underDated = !!phaseDate && shape?.headOf.get(c.lineNo - 1) === phaseDate.head;
    const routine = !!headRule || TIMESTAMP_LEAD_RE.test(c.text);
    let tw = v2 && opts.today && readText && !underDated && !routine ? readTodayWord(readText, opts.today) : null;
    if (tw && !tw.day) { r = { ...readWhen(tw.rest, ctx), when: { kind: 'none', noBase: null }, due: null, title: readText }; tw = null; }
    else if (tw && tw.day) {
      const r2 = readWhen(tw.rest, ctx);
      if ((r2.when.kind === 'none' || r2.when.kind === 'unreadable') && !r2.due) r = { ...r2, when: { kind: 'fixed', day: tw.day, side: 'none', refKey: null } };
      else tw = null;
    }
    // R2 (G 12/12): a look back is not a plan ('시험 2주 전에 풀었던 기출 다시 보기'): the line keeps its words and no date
    if (v2 && r && r.when.kind === 'relative' && r.when.ref.via !== 'start') {
      const at = readText.indexOf(r.when.ref.phrase);
      if (at >= 0 && LOOK_BACK_AFTER_RE.test(readText.slice(at + r.when.ref.phrase.length)))
        r = { ...r, when: { kind: 'none', noBase: null }, due: null, title: readText };
    }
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
    let title = lead && (!lead[3] || (v2 && lead[3] === ':00')) && `${lead[1]}:${lead[2]}` === r.time!.raw && r.title.startsWith(lead[0].trim())
      && r.title.slice(lead[0].trim().length).replace(/^[\s:,·\-–—]+/, '').trim() || r.title;
    if (v2) {
      // R10: 'ㅋㅋ', 'ㅠ' (only 자모) leave the title; so does the '!!' left after the date words were cut ('보험 갱신 12/28까지!!')
      // (a bracket ends a word too: '(2번째임 ㅡㅡ)' → '(2번째임)')
      const tidy = title.replace(/(^|\s)[ㄱ-ㅎㅏ-ㅣ]+(?=\s|$|\))/g, '$1').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim();
      title = (tidy && (r.when.kind !== 'none' || r.due) && tidy !== readText ? tidy.replace(/\s*[!！~]{2,}$/, '') : tidy) || title;
    }
    const step: ReadStep = {
      key: `p${plan.steps.length + 1}`, lineNo: c.lineNo, text: c.text, title, sectionKey: section?.key ?? null, phase,
      when: r.when, due: r.due, time: r.time, checks: [...r.checks], memo: c.urls.length ? [c.urls.join(' ')] : [], done: c.checkmark, fixes: c.fixes,
    };
    if (c.fixes.length) step.checks.push('typo');
    if (c.checkmark) step.checks.push('checkmark');
    const dupKey = c.text.replace(/\s+/g, '');
    if (seenText.has(dupKey)) step.checks.push('duplicate'); else seenText.set(dupKey, c.lineNo);
    step.checks = [...new Set(step.checks)];
    if (r.askRepeat) step.askRepeat = true;
    if (tw && r.when.kind === 'fixed') step.fromToday = tw.phrase;
    if (v2) {
      const row = tables?.rows.get(c.lineNo - 1);
      const mins = row ? row.minutes : readMinutes(readText);
      if (mins) step.minutes = mins;
      if (row) step.memo.push(...row.memo);
      if (chapterAt.has(c.lineNo - 1)) step.memo.push(`영상 ${chapterAt.get(c.lineNo - 1)}`);
      if (phaseDate && shape!.headOf.get(c.lineNo - 1) === phaseDate.head && step.when.kind === 'none' && !step.when.noBase && !step.due) {
        const copy = structuredClone(phaseDate.r);
        step.when = copy.when; step.due = copy.due;
        if (copy.time && !step.time) step.time = copy.time;
      }
    }
    const commas = shape?.commaSubs.get(c.lineNo - 1);
    if (commas) step.subtasks = [...commas];
    plan.steps.push(step);
    lastStep = step;
    if (headStep) headSteps.set(c.lineNo - 1, step);
    line({ lineNo: c.lineNo, raw: c.raw, kind: 'step', stepKey: step.key });
  }
  unmarkBulletLists(plan, cleaned);
  if (shape) {
    plan.title = shape.titleText;
    plan.preface = shape.preface.map(i => cleaned[i].text).filter(Boolean);
    // R3 (결정 c): the title's or preface's repeat goes on every 주차 step (its week as the repeat's span) and every step
    // with no date at all; the preview shows it and the maker turns it off where it does not fit ('10km 완주!')
    const rule = [shape.titleText ?? '', ...plan.preface].map(headRepeatOf).find(Boolean) ?? null;
    plan.headRepeat = rule;
    // (F 12/12 holdout 2, 확신이 없으면 날짜를 만들지 않는다) in a 주차 plan the rhythm is the 주차 lines'; a line with no date there
    // ('수강료 문의는 원장실 내선 204번') is not part of it
    const weekPlan = plan.steps.some(s => s.when.kind === 'relative' && s.when.ref.via === 'start');
    if (rule) for (const st of plan.steps) {
      const w = st.when;
      if (w.kind === 'relative' && w.ref.via === 'start' && w.ref.weekday === undefined && st.due?.kind === 'relative') {
        st.when = { kind: 'repeat', rule, start: { kind: 'relative', ref: w.ref }, end: { point: st.due } };
        st.due = null; st.headRepeat = true;
      } else if (w.kind === 'none' && !w.noBase && !st.due && !st.done && !weekPlan) {
        st.when = { kind: 'repeat', rule, start: null, end: null };
        st.headRepeat = true;
      }
    }
    // R7: the title's or preface's '하루 20분' / '한 번에 20분' is each session's length: it goes on the steps the head repeat
    // went on, unless they say their own
    const headMinutes = [shape.titleText ?? '', ...plan.preface].map(readMinutes).find(Boolean) ?? null;
    if (headMinutes) for (const st of plan.steps) if (st.headRepeat && !st.minutes) st.minutes = headMinutes;
  }
  // R8: a chapter list with nothing left but greetings is '단계로 나눌 곳을 못 찾았어요', not an empty plan to fix by hand
  if (chapters && !plan.steps.length) plan.noSplit = { why: 'chapters' };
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
  // R9: '단계로 나눌 곳을 못 찾았어요' — a long line or prose with no split marks, or one long step with nothing to place it
  // (a text with its own '이정표:' or '묶음:' lines is a Flow plan, never prose)
  if (v2 && !plan.noSplit && !declared.some(m => !found.has(m.key)) && !plan.sections.length) {
    const marked = (i: number) => !!(tables?.rows.has(i) || tables?.header.has(i) || chapterAt.has(i)
      || ['head-step', 'phase-head', 'subtask'].includes(shape?.role.get(i) ?? ''));
    const why = noSplitOf(raws.map((raw, i) => ({ raw, marked: marked(i) })),
      plan.steps.map(s => ({
        text: s.text, dated: s.when.kind !== 'none' || !!s.due || !!s.time,
        // (a '내일' read from the paste day does not split a run-on line: corpus 14)
        calendar: (s.when.kind === 'fixed' && !s.fromToday) || s.when.kind === 'repeat' || s.due?.kind === 'fixed',
      })));
    if (why) plan.noSplit = { why };
  }
  if (capped?.cut) plan.cut = capped.cut;
  return plan;
}
