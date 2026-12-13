// Codex next1 r1 FIX 2 (12/4): what Flow 보내기 copies reads back the same in this app. Its plan text (folder-to-flow
// planTextOf: '● 제목', '이정표:' and '묶음:' lines, step lines at the start of the line, '> ' words) pasted into 계획 만들기 →
// 붙여 넣기 is read by the v1.4 reader (read/plan readPlanText → read/to-draft planToFlowDraftV14) and taken through the
// import preview into a new folder (FlowSendNewFolder → flow/put-v14), not by the older plan grammar (authoring/plan-doc),
// which counted 이정표 · 묶음 lines and '> -' 하위 할 일 as tasks and left '12/19' in titles. Any other text keeps its path.
// Loaded on demand from the authoring screen; never on the first load.
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import { capPastedText, cutNotice, type ReadCut } from './read/line-cap';
import { READ_LIMITS } from './read/types';
export { cutNotice } from './read/line-cap';
import type { FlowDraftV14 } from './types';

const HEAD = /^\s*●\s*(.*?)\s*$/;
/** The older grammar puts its 할 일 under a 단계 with two spaces; the v1.4 text has none. */
const INDENTED = /^[ \t]+\S/;
/** A '> - ' line as the reader keeps it in the step's words: a 하위 할 일. */
const SUB = /^- (.*)$/;
/** Steps and 하위 할 일 in one Flow (validDraftV14). */
const STEP_TOTAL = READ_LIMITS.steps;
/** Codex next1 r2 B.2: a line of the step's words (a memo line) that would read back as a 하위 할 일, or as this mark itself. */
const WORD_MARK = '메모: ';
const NEEDS_MARK = /^(- |메모:)/;
/**
 * A line of a step's words as planTextOf writes it under '> ': as it is, or as '메모: …' when it starts like a 하위 할 일
 * ('- 종이 상자 크기 확인') or like this mark, so the copy reads back with each line where it was.
 */
export function planWordLine(line: string): string {
  return NEEDS_MARK.test(line) ? WORD_MARK + line : line;
}

/**
 * The v1.4 draft a text reads as, or null when it is not v1.4 plan text. It is when it declares 이정표 or 묶음, or opens with
 * the copied text's '● 제목' line (the older grammar opens with the plan's name; its '●' lines are 단계 further down) —
 * also right after a name typed above it, when no line is indented as the older grammar's 할 일 are.
 */
export function pastedV14Draft(text: string, opts: PasteV14Options = {}): FlowDraftV14 | null {
  return pastedV14Read(text, opts).draft;
}

/** How the paste is read. Off by default (the paste rules v2 switch); off reads as before. */
export type PasteV14Options = {
  /** Paste rules v2 (read/plan `rulesV2`). */
  rulesV2?: boolean;
  /** The paste day, so '내일' / '다음 주 화요일' become dates (rules v2 R11). Only read with `rulesV2`. */
  today?: string;
};

/**
 * pastedV14Draft, and whether the text ran past READ_LINE_CAP lines (12/12): then only its first lines are read and the
 * screen says so (cutNotice). A paste goes into the person's own new folder, so dates counted from the paste day stay
 * (`keepTodayDates`); with the switch off no line has one, and the draft is the same as before.
 */
export function pastedV14Read(text: string, opts: PasteV14Options = {}): { draft: FlowDraftV14 | null; cut: ReadCut | null; notice?: string; body?: string } {
  const capped = capPastedText(String(text ?? ''));
  const res = draftOf(capped.text, opts);
  if (typeof res === 'string') return {draft: null, cut: null, notice: capped.cut ? cutNotice(capped.cut) + ' ' + res : res};
  return { draft: res?.draft ?? null, cut: res ? capped.cut : null, ...(res ? { body: res.body } : {}) };
}

/** A string explains a recognized plan that cannot be imported. Null keeps the ordinary text path. */
function draftOf(text: string, opts: PasteV14Options): { draft: FlowDraftV14; body: string } | string | null {
  const lines = text.split(/\r?\n/);
  const filled = lines.map((l, i) => ({ l, i })).filter(x => x.l.trim());
  if (!filled.length) return null;
  let body = lines, title: string | null = null;
  const first = HEAD.exec(filled[0].l);
  if (first) title = first[1];
  else if (filled.length > 1 && HEAD.test(filled[1].l) && !lines.some(l => INDENTED.test(l))) {
    // a name typed as 계획 이름 before the paste: the name, then the copied text
    title = filled[0].l.trim();
    body = lines.filter((_, i) => i !== filled[0].i);
  }
  const bodyText = body.join('\n');
  const plan = readPlanText(bodyText, { milestones: [] },
    opts.rulesV2 ? { rulesV2: true, ...(opts.today ? { today: opts.today } : {}) } : {});
  if (title === null && !plan.milestones.length && !plan.sections.length) return null;
  if (plan.asks.some(ask => ask.kind === 'step-limit'))
    return `한 번에 ${STEP_TOTAL}단계까지 넣을 수 있어요. 글을 나눠서 붙여 넣어 주세요.`;
  if (!plan.steps.length && plan.lines.some(line => line.why === 'timestamp'))
    return '영상 챕터를 빼면 넣을 할 일이 없어요. 할 일로 넣으려면 앞의 시간을 지워 주세요.';
  const heading = title || plan.headings[0]?.name || '';
  const { draft } = planToFlowDraftV14(plan, { title: (heading.trim() || '붙여 넣은 계획').slice(0, 100), keepTodayDates: true });
  if (!draft || !draft.steps.length) return null;
  // planTextOf writes a step's time just before its title ('매주 화 목 07:30 화분 물 주기'); the reader takes the time and keeps
  // the words as written, so the title would come back as '07:30 화분 물 주기'. The time is the step's own; the title is not.
  // Its 하위 할 일 are '> - ' lines, which the reader keeps as the step's words: they go back to 하위 할 일 (within the Flow's
  // 500), so the new folder has the rows the copied folder had. A '> 메모: ' line (planWordLine) is a line of the words.
  let total = 0;
  const steps = draft.steps.map((s, n) => {
    const title = s.time && s.title.startsWith(s.time + ' ') && s.title.length > s.time.length + 1 ? s.title.slice(s.time.length + 1) : s.title;
    const words: string[] = [], all: string[] = [], checks: string[] = [];
    for (const line of s.description ? s.description.split('\n') : []) {
      if (line.startsWith(WORD_MARK)) {
        words.push(line.slice(WORD_MARK.length));
        all.push(line.slice(WORD_MARK.length));
        continue;
      }
      const check = s.subchecks.length ? '' : SUB.exec(line)?.[1].trim() ?? '';
      if (check) checks.push(check.slice(0, 2000));
      else words.push(line);
      all.push(line);
    }
    total += 1 + s.subchecks.length + checks.length;
    return { step: { ...s, title }, words, all, checks, n };
  });
  return {
    body: bodyText,
    draft: {
      ...draft,
      // past the Flow's 500 the '- ' lines stay words, as the reader read them
      steps: steps.map(({ step, words, all, checks, n }) => (total > STEP_TOTAL || !checks.length ? { ...step, description: all.join('\n') } : {
        ...step,
        description: words.join('\n'),
        subchecks: checks.map((title, i) => ({ id: `check-${n + 1}-${i + 1}`, title })),
      })),
    },
  };
}
