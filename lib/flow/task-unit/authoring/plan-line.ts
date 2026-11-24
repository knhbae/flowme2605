/**
 * 줄 쓰기 v2.1 in 계획 만들기 (11/24, LINE-INPUT-v2-NOTES §8.7, mockup line-input-v2.html f-empty … f-stage): the line
 * being written in a plan. The plan text stays the only source. A line goes into the text as soon as it has words —
 * a task "  이름", a 하위 할 일 "    - 이름", a 메모 "    글", a 단계 "이름" — changes kind in place, and leaves the text
 * again when it is emptied. Lines nobody writes stay byte for byte. Pure functions, no I/O.
 */
import type { FlowLineLayer, FlowTextDoc } from './flow-text';
import {
  NOTE_INDENT, TASK_INDENT, findPhase, findTask, headerEnd, parsePlan, phaseBlockEnd, phaseLineParts, setField, setKind, setPhaseToken,
  setTaskToken, splitLines, taskBlockEnd, taskEditParts, taskLineParts, type PlanKind,
} from './plan-doc';

export type PlanLineKind = 'task' | 'sub' | 'memo' | 'stage';
export type PlanLine = {
  /** The line's index in the plan text: where it is, or where it goes in once it has words. */
  at: number;
  inText: boolean;
  kind: PlanLineKind;
  /** A task's leading date word, a stage's date word. */
  token: string | null;
  /** A stage's own date sits after its name ("운영체제 · 12월 14일"); a date word otherwise goes first. */
  last: boolean;
  /** A repeat chosen while the line had no words yet ("매일 · 6주"). */
  repeat: string | null;
  /** The start of a line read back from the text (indent, list mark, ●, [선택]), kept as written. */
  lead?: string;
};
export type PlanBoardKey = 'sub' | 'up' | 'memo' | 'task' | 'stage' | 'when' | 'repeat' | 'span';
/** Labels keep their words together at large text (no-break spaces), as on today's board. */
export const PLAN_BOARD_LABEL: Record<PlanBoardKey, string> = {
  sub: '→ 하위로', up: '← 위로', memo: '메모', task: '할 일로', stage: '+ 단계', when: '언제', repeat: '반복', span: '기간',
};
export type PlanSlot = {
  kind: PlanLineKind;
  /** A task (or its 하위 할 일 · 메모) right above in the same group: → 하위로 and 메모 attach the line to it. */
  above: boolean;
  /** The line right under a stage line. */
  firstInStage: boolean;
  /** The line's task already has detail lines of its own, so it cannot become a 하위 할 일 or a 메모. */
  hasDetails: boolean;
  /** The plan counts days (정해진 날 · 반복): 반복 is offered. */
  repeats: boolean;
  /** The stage's date is "N개월 전": 기간 (그 달 안에 | 그날부터 N주) is offered. */
  span: boolean;
};

export const newLine = (at: number, kind: PlanLineKind = 'task'): PlanLine => ({ at, inText: false, kind, token: null, last: false, repeat: null });

/** The hint in the empty line (mockup placeOf). */
export function planPlaceholder(s: PlanSlot): string {
  if (s.kind === 'sub') return '하위 할 일';
  if (s.kind === 'memo') return '메모';
  if (s.kind === 'stage') return '단계 이름 (예: 1개월 전 · 생활 리듬)';
  if (s.firstInStage) return '이 단계의 첫 할 일';
  return s.above ? '다음 할 일' : '할 일 쓰기';
}
/** The buttons above the keyboard, in order; 완료 always comes after them (mockup optsOf, flow screen). */
export function planBoardKeys(s: PlanSlot): PlanBoardKey[] {
  if (s.kind === 'memo') return ['task'];
  if (s.kind === 'sub') return ['up', 'memo', 'when'];
  if (s.kind === 'stage') return s.span ? ['task', 'when', 'span'] : ['task', 'when'];
  const keys: PlanBoardKey[] = s.above && !s.hasDetails ? ['sub', 'memo'] : [];
  keys.push('stage', 'when');
  if (s.repeats) keys.push('repeat');
  return keys;
}
/** Enter on an empty line: 하위 · 메모 → 할 일; a task or a stage ends the writing (no new stage from Enter). */
export function planEmptyEnter(kind: PlanLineKind): 'to-task' | 'finish' {
  return kind === 'sub' || kind === 'memo' ? 'to-task' : 'finish';
}

const clean = (value: string) => value.replace(/\s*\n\s*/g, ' ').trim();
const join = (lines: readonly string[]) => lines.join('\n');
function layerAt(doc: FlowTextDoc, index: number): FlowLineLayer | undefined {
  return doc.lines.find((l) => l.lineIndex === index)?.layer;
}
function rawOf(line: PlanLine, value: string): string {
  const v = clean(value);
  switch (line.kind) {
    case 'task': return (line.lead ?? TASK_INDENT) + (line.token ? line.token + (v ? ' ' + v : '') : v);
    case 'sub': return (line.lead ?? NOTE_INDENT + '- ') + v;
    case 'memo': return (line.lead ?? NOTE_INDENT) + v;
    case 'stage': return (line.lead ?? '') + (line.token ? (v ? (line.last ? v + ' · ' + line.token : line.token + ' · ' + v) : line.token) : v);
  }
}

/** Where the line stands among the others: what its board offers and its hint. */
export function planSlot(text: string, line: PlanLine, kind: PlanKind, span = false): PlanSlot {
  const doc = parsePlan(text);
  const prev = layerAt(doc, line.at - 1);
  const task = line.inText && line.kind === 'task' ? findTask(doc, line.at) : undefined;
  return {
    kind: line.kind, above: prev === 'task' || prev === 'note', firstInStage: prev === 'phase',
    hasDetails: !!task && task.notes.length > 0, repeats: kind === 'date' || kind === 'repeat', span: line.kind === 'stage' && span,
  };
}

/** The end of the body: after its last written line (the place "+ 할 일 · 단계 쓰기" writes). */
export function bodyEnd(text: string): number {
  const lines = splitLines(text);
  const head = headerEnd(parsePlan(text), lines);
  let end = lines.length;
  while (end > head && lines[end - 1].trim() === '') end--;
  return end;
}
/** Right after a task's block (its detail lines): "아래에 할 일 쓰기" and Enter on a task. */
export function afterTask(text: string, taskLine: number): number {
  const task = findTask(parsePlan(text), taskLine);
  return task ? taskBlockEnd(task) + 1 : taskLine + 1;
}
/** The end of a stage (its last task's block): "이 단계에 할 일 쓰기". */
export function stageEnd(text: string, stageLine: number): number {
  const phase = findPhase(parsePlan(text), stageLine);
  return phase ? phaseBlockEnd(phase) + 1 : stageLine + 1;
}

/** A written line has lines that belong to it (a task's details, a stage's tasks): emptying it keeps it in the text. */
function holdsBlock(doc: FlowTextDoc, line: PlanLine): boolean {
  if (line.kind === 'task') return (findTask(doc, line.at)?.notes.length ?? 0) > 0;
  if (line.kind === 'stage') { const p = findPhase(doc, line.at); return !!p && (p.tasks.length > 0 || p.notes.length > 0); }
  return false;
}
/**
 * A stage line with no tasks under it yet reads as a task, so it goes in with the phase mark "● " (flow-text). Once its
 * first task is written under it, the mark goes again when the line still reads as the same stage without it.
 */
function markStage(text: string, at: number): { text: string; lead?: string } {
  if (findPhase(parsePlan(text), at)) return { text };
  const lines = splitLines(text);
  lines[at] = '● ' + lines[at].trimStart();
  return { text: join(lines), lead: '● ' };
}
function unmarkStage(text: string, taskAt: number): string {
  const lines = splitLines(text);
  const at = taskAt - 1;
  if (at < 0 || !/^● /.test(lines[at] ?? '')) return text;
  const phase = findPhase(parsePlan(text), at);
  if (!phase || phase.tasks.length !== 1) return text;
  const plain = [...lines];
  plain[at] = lines[at].slice(2);
  const next = join(plain);
  const again = findPhase(parsePlan(next), at);
  return again && again.title === phase.title && again.tasks.length === 1 ? next : text;
}

/**
 * Writes the line's words into the plan text: a line with no words yet goes in (a blank line keeps it apart from the
 * plan's name and 기준 line, and a new stage from the tasks above it); a line in the text is rewritten; an emptied one
 * comes out (unless lines below belong to it). Returns the new text and where the line is now.
 */
export function putLine(text: string, line: PlanLine, value: string): { text: string; line: PlanLine } {
  const v = clean(value);
  const lines = splitLines(text);
  const doc = parsePlan(text);
  if (!line.inText) {
    if (!v) return { text, line };
    const head = headerEnd(doc, lines);
    let at = Math.max(head, Math.min(line.at, lines.length));
    const gap = at > 0 && (lines[at - 1] ?? '').trim() !== '' && (at === head || line.kind === 'stage');
    lines.splice(at, 0, ...(gap ? ['', rawOf(line, v)] : [rawOf(line, v)]));
    if (gap) at++;
    let next = join(lines);
    let lead = line.lead;
    if (line.kind === 'stage') ({ text: next, lead } = markStage(next, at));
    if (line.kind === 'task') {
      if (line.repeat) next = setField(next, at, 'repeat', line.repeat);
      next = unmarkStage(next, at);
    }
    return { text: next, line: { ...line, at, inText: true, repeat: null, lead } };
  }
  if (!v) {
    if (holdsBlock(doc, line)) return { text, line };
    lines.splice(line.at, 1);
    return { text: join(lines), line: { ...line, inText: false, lead: line.lead === '● ' ? undefined : line.lead } };
  }
  lines[line.at] = rawOf(line, v);
  let next = join(lines);
  let lead = line.lead;
  if (line.kind === 'stage' && !lead?.includes('●')) ({ text: next, lead } = markStage(next, line.at));
  return { text: next, line: { ...line, lead } };
}

/** Reads a written line back as the line being written (Backspace on an empty line goes to the line above). */
export function lineAt(text: string, index: number): { line: PlanLine; value: string } | null {
  const doc = parsePlan(text);
  const raw = splitLines(text)[index];
  if (raw === undefined) return null;
  const phase = findPhase(doc, index);
  if (phase) {
    const parts = phaseLineParts(phase);
    return { line: { at: index, inText: true, kind: 'stage', token: parts.token, last: !!parts.token && !parts.tokenFirst, repeat: null,
      lead: parts.prefix + parts.variant }, value: parts.name };
  }
  const task = findTask(doc, index);
  if (task) {
    const parts = taskLineParts(raw);
    const { token, rest } = taskEditParts(task);
    // A date word in the middle of the sentence stays in the words (taskEditParts); the line is rebuilt as written.
    const lead = parts.indent + parts.marker + (parts.optional ? '[선택] ' : '');
    return { line: { at: index, inText: true, kind: 'task', token, last: false, repeat: null, lead },
      value: token ? rest : parts.body.replace(/^\[선택\]\s*/, '') };
  }
  const note = doc.tasks.flatMap((t) => t.notes).find((n) => n.lineIndex === index);
  if (!note || (note.kind !== 'bullet' && note.kind !== 'text')) return null;
  const indent = raw.slice(0, raw.length - raw.trimStart().length);
  if (note.kind === 'bullet') {
    const mark = /^(?:[-*•]|\d{1,3}[.)])[ \t]+|^-\s+/.exec(raw.trimStart());
    return { line: { at: index, inText: true, kind: 'sub', token: null, last: false, repeat: null, lead: indent + (mark ? mark[0] : '- ') }, value: note.content };
  }
  return { line: { at: index, inText: true, kind: 'memo', token: null, last: false, repeat: null, lead: indent }, value: raw.trimStart() };
}

/**
 * The line shown right above `at`, read back for writing (Backspace on an empty line). Lines that are not shown as lines
 * (a "반복:" or "주의:" detail, blank lines) are passed over, up to the plan's name and 기준 line.
 */
export function lineAbove(text: string, at: number): { line: PlanLine; value: string } | null {
  const doc = parsePlan(text);
  const head = headerEnd(doc, splitLines(text));
  for (let i = at - 1; i >= head; i--) {
    const found = lineAt(text, i);
    if (found) return found;
    const layer = layerAt(doc, i);
    if (layer !== 'note' && layer !== 'blank') return null;
  }
  return null;
}

/** Changes what the line is, in place (→ 하위로 · 메모 · ← 위로 · 할 일로, and + 단계 on an empty line). */
export function changeKind(text: string, line: PlanLine, value: string, kind: PlanLineKind): { text: string; line: PlanLine } {
  if (kind === line.kind) return { text, line };
  // The date word and the repeat do not travel (mockup: 하위 · 메모 have none; a stage's date word is not a task's).
  const next: PlanLine = { ...line, kind, lead: undefined, token: null, last: false, repeat: kind === 'task' ? line.repeat : null };
  if (!line.inText || !clean(value)) return { text, line: next };
  const lines = splitLines(text);
  lines[line.at] = rawOf(next, value);
  let out = join(lines);
  let lead: string | undefined;
  if (kind === 'stage') ({ text: out, lead } = markStage(out, line.at));
  if (kind === 'task') out = unmarkStage(out, line.at);
  return { text: out, line: { ...next, lead } };
}

/** The line an Enter on a written line makes: the next task after this task's details, the next 하위 할 일 or 메모, a stage's first task. */
export function enterLine(text: string, line: PlanLine): PlanLine {
  if (line.kind === 'sub' || line.kind === 'memo') return newLine(line.at + 1, line.kind);
  if (line.kind === 'stage') return newLine(line.at + 1, 'task');
  return newLine(line.inText ? afterTask(text, line.at) : line.at, 'task');
}
/** "+ 단계" on a written task: a stage line after that task's details. */
export function stageAfter(text: string, line: PlanLine): PlanLine {
  return newLine(line.inText && line.kind === 'task' ? afterTask(text, line.at) : line.at + 1, 'stage');
}

/**
 * Sets the line's date word (언제). A 순서만 plan becomes a 정해진 날 plan first, as the 할 일 고치기 sheet does, and the
 * line moves with the lines that the 기준 line adds or takes. The words of a written line come back from the text
 * (a leading date word typed in the words is the one replaced).
 */
export function setLineToken(text: string, line: PlanLine, value: string, token: string | null, kind: PlanKind, last = false):
  { text: string; line: PlanLine; value: string } {
  let out = text;
  let at = line.at;
  if (token && kind === 'none') {
    const before = splitLines(out).length;
    out = setKind(out, 'date');
    at += splitLines(out).length - before;
  }
  const moved = { ...line, at };
  if (!moved.inText) return { text: out, line: { ...moved, token, last }, value };
  out = moved.kind === 'stage' ? setPhaseToken(out, at, token, last) : setTaskToken(out, at, token);
  const back = lineAt(out, at);
  return back ? { text: out, line: { ...back.line, lead: moved.lead === '● ' && back.line.lead === '' ? moved.lead : back.line.lead }, value: back.value }
    : { text: out, line: moved, value };
}
/** Sets or clears the repeat of a task line (a "반복:" detail line, as the 반복 sheet writes it). */
export function setLineRepeat(text: string, line: PlanLine, repeat: string | null): { text: string; line: PlanLine } {
  if (!line.inText || line.kind !== 'task') return { text, line: { ...line, repeat } };
  let out = text;
  const task = findTask(parsePlan(out), line.at);
  // A repeat word at the start of the line ("매일 물 마시기") gives way to the "반복:" line, as in the 반복 sheet.
  if (task?.timingSource === 'line' && task.timing && (task.timing.kind === 'repeat' || task.timing.kind === 'weekly-count')) out = setTaskToken(out, line.at, null);
  out = setField(out, line.at, 'repeat', repeat);
  const back = lineAt(out, line.at);
  return { text: out, line: back ? { ...back.line, lead: line.lead } : line };
}
/** The short value under 반복 on the board: "매일", "매주 월", "주 3회" or 안 함. */
export function repeatShort(value: string | null | undefined): string {
  const v = value?.split('·')[0].trim();
  return v || '안 함';
}
const WD = ['월', '화', '수', '목', '금', '토', '일'];
/** The board's quick repeats, for a plan of about `weeks` weeks; 매주 takes the plan's day (else today's) weekday. */
export function quickRepeat(choice: 'daily' | 'weekly', weeks: number, day: string): string {
  const d = new Date(day + 'T00:00:00Z').getUTCDay();
  return choice === 'daily' ? '매일 · ' + weeks + '주' : '매주 ' + WD[(d + 6) % 7] + ' · ' + weeks + '주';
}
