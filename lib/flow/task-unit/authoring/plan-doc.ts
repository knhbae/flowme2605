/**
 * 계획 만들기 v6.2: the plan's text is the source of truth. The finished view is a parse of it, and every edit made
 * there is a line edit on that text, so untouched lines stay byte-for-byte as written (완성 화면 ↔ 글 무손실 왕복).
 * Pure functions, no I/O.
 */
import {
  parseFieldLine,
  parseFlowText,
  parseTiming,
  type FlowFieldKey,
  type FlowLineLayer,
  type FlowPhase,
  type FlowTask,
  type FlowTextDoc,
} from './flow-text';

export type PlanKind = 'none' | 'date' | 'repeat' | 'calendar';

export const TASK_INDENT = '  ';
export const NOTE_INDENT = '    ';

/** Field names written for each detail key (the "이름" of "이름: 값"). */
export const FIELD_NAMES: Record<FlowFieldKey, string> = {
  time: '시각', due: '마감', repeat: '반복', alarm: '알림', place: '장소', note: '메모', color: '색', priority: '중요도',
  tz: '시간대', cost: '비용', prep: '준비물', duration: '걸리는 시간', check: '확인 목록', goal: '목표',
};

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export function splitLines(text: string): string[] {
  return text === '' ? [''] : text.split('\n');
}

/** Parses plan text. A blank first line is the (still empty) plan name, so a phase written below it stays a phase. */
export function parsePlan(text: string): FlowTextDoc {
  const lines = splitLines(text);
  const layers: (FlowLineLayer | undefined)[] = [];
  if (lines[0].trim() === '') layers[0] = 'title';
  return parseFlowText(text, layers.length ? { layers } : undefined);
}

export function hasAnchorLine(doc: FlowTextDoc): boolean {
  return doc.lines.some((line) => line.layer === 'anchor');
}

/** Which kind of plan the text describes; text without a 기준 line is a date plan only when it has date words. */
export function planKindOf(doc: FlowTextDoc): PlanKind {
  if (!hasAnchorLine(doc)) {
    return doc.phases.some((p) => p.timing) || doc.tasks.some((t) => t.timing && t.timingSource !== 'named-cadence') ? 'date' : 'none';
  }
  if (doc.anchor.kind === 'none') return 'none';
  if (doc.anchor.kind === 'calendar') return 'calendar';
  return /시작/.test(doc.anchor.label) ? 'repeat' : 'date';
}

function join(lines: readonly string[]): string {
  return lines.join('\n');
}

function titleLineIndex(doc: FlowTextDoc): number {
  const line = doc.lines.find((l) => l.layer === 'title');
  return line ? line.lineIndex : -1;
}

export function setTitle(text: string, title: string): string {
  const doc = parsePlan(text);
  const lines = splitLines(text);
  const at = titleLineIndex(doc);
  const clean = title.replace(/\s*\n\s*/g, ' ');
  if (text === '') return clean;
  if (at >= 0) lines[at] = clean;
  else lines.unshift(clean);
  return join(lines);
}

export function anchorLineFor(kind: PlanKind, label = ''): string {
  if (kind === 'none') return '기준 없음';
  if (kind === 'calendar') return '매년 달력';
  if (kind === 'repeat') return '기준 날: ' + (label.trim() || '시작하는 날');
  return label.trim() ? '기준 날: ' + label.trim() : '기준 날';
}

/** Sets the 기준 line (inserting it under the name when the text has none). */
export function setKind(text: string, kind: PlanKind, label = ''): string {
  const doc = parsePlan(text);
  const lines = splitLines(text);
  const line = anchorLineFor(kind, label);
  const anchor = doc.lines.find((l) => l.layer === 'anchor');
  if (anchor) {
    lines[anchor.lineIndex] = line;
    return join(lines);
  }
  const at = titleLineIndex(doc);
  lines.splice(at + 1, 0, line);
  return join(lines);
}

// --- Line parts -------------------------------------------------------------------------------------------------

const TASK_LINE_RE = /^(\s*)((?:[☐☑□■]|\[[ xX]\])\s*|(?:[-*•]|\d{1,3}[.)])[ \t]+)?(\[선택\]\s*)?(.*)$/;

export type TaskLineParts = { indent: string; marker: string; optional: boolean; body: string };

export function taskLineParts(raw: string): TaskLineParts {
  const m = TASK_LINE_RE.exec(raw)!;
  return { indent: m[1], marker: m[2] ?? '', optional: !!m[3], body: m[4] };
}

function buildTaskLine(parts: TaskLineParts): string {
  return parts.indent + parts.marker + (parts.optional ? '[선택] ' : '') + parts.body;
}

/**
 * What the task's name field shows: the line without a leading date word (that word lives in the date column and the
 * date chips). A date word in the middle of the sentence ("시험 전날 암기 복습") stays in the name.
 */
export function taskEditParts(task: FlowTask): { token: string | null; rest: string } {
  const t = task.timing;
  if (t && task.timingSource !== 'repeat-field' && t.start === 0) {
    const rest = task.text.slice(t.end).replace(/^[\s·ㆍ:：,]+/, '');
    return { token: task.text.slice(0, t.end), rest };
  }
  return { token: null, rest: task.text };
}

export function taskBlockEnd(task: FlowTask): number {
  return task.notes.reduce((end, note) => Math.max(end, note.lineIndex), task.lineIndex);
}

export function phaseBlockEnd(phase: FlowPhase): number {
  let end = phase.notes.reduce((e, n) => Math.max(e, n.lineIndex), phase.lineIndex);
  for (const task of phase.tasks) end = Math.max(end, taskBlockEnd(task));
  return end;
}

export function findTask(doc: FlowTextDoc, lineIndex: number): FlowTask | undefined {
  return doc.tasks.find((t) => t.lineIndex === lineIndex);
}

export function findPhase(doc: FlowTextDoc, lineIndex: number): FlowPhase | undefined {
  return doc.phases.find((p) => p.lineIndex === lineIndex);
}

/** Rewrites a task's name, keeping its indentation, list marker, [선택] and leading date word. */
export function setTaskName(text: string, lineIndex: number, name: string): string {
  const doc = parsePlan(text);
  const task = findTask(doc, lineIndex);
  if (!task) return text;
  const lines = splitLines(text);
  const parts = taskLineParts(lines[lineIndex]);
  const { token } = taskEditParts(task);
  const clean = name.replace(/\s*\n\s*/g, ' ').trim();
  parts.body = token ? (clean ? token + ' ' + clean : token) : clean;
  lines[lineIndex] = buildTaskLine(parts);
  return join(lines);
}

/**
 * Sets (or clears) a task's date word. A leading word is replaced; when the date word sits mid-sentence, the new one goes
 * in front so the sentence keeps its own words (v6: "시험 전날 암기 복습" → "12월 16일 시험 전날 암기 복습").
 */
export function setTaskToken(text: string, lineIndex: number, token: string | null): string {
  const doc = parsePlan(text);
  const task = findTask(doc, lineIndex);
  if (!task) return text;
  const lines = splitLines(text);
  const parts = taskLineParts(lines[lineIndex]);
  const { token: old, rest } = taskEditParts(task);
  const base = old ? rest : task.text;
  parts.body = token ? (base ? token.trim() + ' ' + base : token.trim()) : base;
  lines[lineIndex] = buildTaskLine(parts);
  return join(lines);
}

export function setTaskOptional(text: string, lineIndex: number, optional: boolean): string {
  const lines = splitLines(text);
  if (lineIndex < 0 || lineIndex >= lines.length) return text;
  const parts = taskLineParts(lines[lineIndex]);
  parts.optional = optional;
  lines[lineIndex] = buildTaskLine(parts);
  return join(lines);
}

/** Removes a task line with its detail lines. */
export function deleteTask(text: string, lineIndex: number): string {
  const doc = parsePlan(text);
  const task = findTask(doc, lineIndex);
  if (!task) return text;
  const lines = splitLines(text);
  lines.splice(task.lineIndex, taskBlockEnd(task) - task.lineIndex + 1);
  return join(lines);
}

function siblings(doc: FlowTextDoc, task: FlowTask): FlowTask[] {
  if (task.phaseId === null) return doc.unphasedTasks;
  return doc.phases.find((p) => p.id === task.phaseId)?.tasks ?? [];
}

/** Moves a task (with its details) above or below its neighbour in the same phase. */
export function moveTask(text: string, lineIndex: number, direction: -1 | 1): string {
  const doc = parsePlan(text);
  const task = findTask(doc, lineIndex);
  if (!task) return text;
  const list = siblings(doc, task);
  const at = list.indexOf(task);
  const other = list[at + direction];
  if (!other) return text;
  const [first, second] = direction < 0 ? [other, task] : [task, other];
  const lines = splitLines(text);
  const a = lines.slice(first.lineIndex, taskBlockEnd(first) + 1);
  const between = lines.slice(taskBlockEnd(first) + 1, second.lineIndex);
  const b = lines.slice(second.lineIndex, taskBlockEnd(second) + 1);
  lines.splice(first.lineIndex, taskBlockEnd(second) - first.lineIndex + 1, ...b, ...between, ...a);
  return join(lines);
}

/** Where the body (phases and tasks) starts: after the name, the 기준 line and blank lines under them. */
export function headerEnd(doc: FlowTextDoc, lines: readonly string[]): number {
  let end = -1;
  for (const line of doc.lines) {
    if (line.layer === 'title' || line.layer === 'anchor') end = Math.max(end, line.lineIndex);
  }
  return Math.min(end + 1, lines.length);
}

/**
 * Adds a task. With `phaseLine` it goes at the end of that phase; with `afterLine` right after that task's block;
 * otherwise at the end of the tasks that have no phase (before the first phase).
 */
export function addTask(text: string, name: string, where: { phaseLine?: number; afterLine?: number } = {}): { text: string; lineIndex: number } {
  const doc = parsePlan(text);
  const lines = splitLines(text);
  const line = TASK_INDENT + name.replace(/\s*\n\s*/g, ' ').trim();
  let at: number;
  const after = where.afterLine !== undefined ? findTask(doc, where.afterLine) : undefined;
  const phase = where.phaseLine !== undefined ? findPhase(doc, where.phaseLine) : undefined;
  if (after) at = taskBlockEnd(after) + 1;
  else if (phase) at = phaseBlockEnd(phase) + 1;
  else if (doc.unphasedTasks.length) at = taskBlockEnd(doc.unphasedTasks[doc.unphasedTasks.length - 1]) + 1;
  else if (doc.phases.length) {
    at = doc.phases[0].lineIndex;
    while (at > 0 && lines[at - 1].trim() === '' && at - 1 >= headerEnd(doc, lines)) at--;
  } else {
    at = lines.length;
    while (at > headerEnd(doc, lines) && lines[at - 1].trim() === '') at--;
    if (at === headerEnd(doc, lines) && at > 0 && lines[at - 1].trim() !== '') {
      lines.splice(at, 0, '');
      at++;
    }
  }
  lines.splice(at, 0, line);
  return { text: join(lines), lineIndex: at };
}

/**
 * Adds a phase. The first phase of a plan whose tasks have no phase yet takes those tasks ("단계로 나누기");
 * later phases go at the end.
 */
export function addPhase(text: string, name: string): { text: string; lineIndex: number } {
  const doc = parsePlan(text);
  const lines = splitLines(text);
  const line = name.replace(/\s*\n\s*/g, ' ').trim();
  if (!doc.phases.length && doc.unphasedTasks.length) {
    const at = doc.unphasedTasks[0].lineIndex;
    lines.splice(at, 0, line);
    return { text: join(lines), lineIndex: at };
  }
  let at = lines.length;
  while (at > 0 && lines[at - 1].trim() === '') at--;
  const insert = at > 0 ? ['', line] : [line];
  lines.splice(at, lines.length - at, ...insert);
  return { text: join(lines), lineIndex: at + insert.length - 1 };
}

export type PhaseLineParts = { prefix: string; variant: string; name: string; token: string | null; tokenFirst: boolean };

/** Splits a phase line into its marks, [선택…] marker, name and the date word that "·" separates from it. */
export function phaseLineParts(phase: FlowPhase): PhaseLineParts {
  const raw = phase.raw;
  const prefixLen = raw.length - raw.trimStart().length;
  const trimmed = raw.trimStart();
  const mark = /^(?:●\s*|#{1,6}[ \t]+)/.exec(trimmed);
  const prefix = raw.slice(0, prefixLen) + (mark ? mark[0] : '');
  const content = phase.text;
  const variant = /^\[선택(?:\s*[:：][^\]]*)?\]\s*/.exec(content);
  const variantText = variant && phase.variant ? variant[0] : '';
  const t = phase.timing;
  if (t && phase.title !== content.slice(variantText.length).trim()) {
    const token = content.slice(t.start, t.end);
    const tokenFirst = content.slice(variantText.length, t.start).trim() === '';
    return { prefix, variant: variantText, name: phase.title, token, tokenFirst };
  }
  return { prefix, variant: variantText, name: content.slice(variantText.length).trim(), token: null, tokenFirst: true };
}

function buildPhaseLine(p: PhaseLineParts): string {
  const name = p.name.trim();
  let body: string;
  if (p.token && name) body = p.tokenFirst ? p.token + ' · ' + name : name + ' · ' + p.token;
  else body = p.token ?? name;
  return p.prefix + p.variant + body;
}

export function setPhaseName(text: string, lineIndex: number, name: string): string {
  const doc = parsePlan(text);
  const phase = findPhase(doc, lineIndex);
  if (!phase) return text;
  const lines = splitLines(text);
  const parts = phaseLineParts(phase);
  parts.name = name.replace(/\s*\n\s*/g, ' ').trim();
  lines[lineIndex] = buildPhaseLine(parts);
  return join(lines);
}

/**
 * Sets a phase's date word. `last` puts it after the name ("운영체제 · 12월 14일", a phase's own date); otherwise in
 * front ("2주 전 · 비자와 예약"). A name that already holds the date word (no "·") gets the new word added separately.
 */
export function setPhaseToken(text: string, lineIndex: number, token: string | null, last = false): string {
  const doc = parsePlan(text);
  const phase = findPhase(doc, lineIndex);
  if (!phase) return text;
  const lines = splitLines(text);
  const parts = phaseLineParts(phase);
  if (!parts.token && phase.timing && token) {
    // "출발 2주 전" keeps its own words; a new date word then replaces the recognized one inside the name.
    const t = phase.timing;
    const v = parts.variant.length;
    const name = (phase.text.slice(v, t.start) + phase.text.slice(t.end)).replace(/\s{2,}/g, ' ').trim();
    parts.name = name;
  } else if (!parts.token && phase.timing && !token) {
    lines[lineIndex] = parts.prefix + parts.variant + phase.text.slice(parts.variant.length).trim();
    return join(lines);
  }
  parts.token = token ? token.trim() : null;
  parts.tokenFirst = !last;
  lines[lineIndex] = buildPhaseLine(parts);
  return join(lines);
}

/** Marks a phase "[선택]" (left out until turned on) or takes the mark off. A pick-one "[선택: 묶음]" mark is kept. */
export function setPhaseOptional(text: string, lineIndex: number, optional: boolean): string {
  const doc = parsePlan(text);
  const phase = findPhase(doc, lineIndex);
  if (!phase || phase.variant?.kind === 'choice') return text;
  const lines = splitLines(text);
  const parts = phaseLineParts(phase);
  parts.variant = optional ? '[선택] ' : '';
  lines[lineIndex] = buildPhaseLine(parts);
  return join(lines);
}

/** Removes a phase line; its tasks join the phase above (or become phase-less). */
export function deletePhaseLine(text: string, lineIndex: number): string {
  const lines = splitLines(text);
  if (lineIndex < 0 || lineIndex >= lines.length) return text;
  lines.splice(lineIndex, 1);
  if (lineIndex > 0 && lineIndex < lines.length && lines[lineIndex - 1].trim() === '' && lines[lineIndex].trim() === '') {
    lines.splice(lineIndex, 1);
  }
  return join(lines);
}

/** Removes a phase with all of its tasks. */
export function deletePhase(text: string, lineIndex: number): string {
  const doc = parsePlan(text);
  const phase = findPhase(doc, lineIndex);
  if (!phase) return text;
  const lines = splitLines(text);
  let start = phase.lineIndex;
  if (start > 0 && lines[start - 1].trim() === '') start--;
  lines.splice(start, phaseBlockEnd(phase) - start + 1);
  return join(lines);
}

// --- Details ("세부 정보") ----------------------------------------------------------------------------------------

/** Sets one detail ("장소: …"), replacing a line of the same kind, or removes it with `value === null`. */
export function setField(text: string, taskLine: number, key: FlowFieldKey, value: string | null): string {
  const doc = parsePlan(text);
  const task = findTask(doc, taskLine);
  if (!task) return text;
  const lines = splitLines(text);
  const existing = task.notes.find((n) => n.field?.key === key);
  const clean = value === null ? null : value.replace(/\s*\n\s*/g, ' ').trim();
  if (existing) {
    if (!clean) lines.splice(existing.lineIndex, 1);
    else {
      const indent = lines[existing.lineIndex].slice(0, lines[existing.lineIndex].length - lines[existing.lineIndex].trimStart().length);
      lines[existing.lineIndex] = indent + existing.field!.name + ': ' + clean;
    }
    return join(lines);
  }
  if (!clean) return text;
  lines.splice(taskBlockEnd(task) + 1, 0, NOTE_INDENT + FIELD_NAMES[key] + ': ' + clean);
  return join(lines);
}

/** Adds a detail line under a task ("주의: …", "- 확인할 것", or free text kept as a memo line). */
export function addNoteLine(text: string, taskLine: number, line: string): string {
  const doc = parsePlan(text);
  const task = findTask(doc, taskLine);
  if (!task) return text;
  const clean = line.replace(/\s*\n\s*/g, ' ').trim();
  if (!clean) return text;
  const lines = splitLines(text);
  lines.splice(taskBlockEnd(task) + 1, 0, NOTE_INDENT + clean);
  return join(lines);
}

export function setNoteLine(text: string, noteLine: number, line: string | null): string {
  const lines = splitLines(text);
  if (noteLine < 0 || noteLine >= lines.length) return text;
  if (line === null || !line.trim()) {
    lines.splice(noteLine, 1);
    return join(lines);
  }
  const raw = lines[noteLine];
  lines[noteLine] = raw.slice(0, raw.length - raw.trimStart().length) + line.replace(/\s*\n\s*/g, ' ').trim();
  return join(lines);
}

/** True when a pasted block has structure worth keeping (headings, indents or list marks) rather than plain lines. */
export function looksStructured(pasted: string): boolean {
  const lines = normalizeText(pasted).split('\n').filter((l) => l.trim());
  if (lines.length < 2) return false;
  return lines.some((l) => /^#{1,6}\s/.test(l.trim()) || /^\s+\S/.test(l)) ||
    lines.some((l) => parseFieldLine(l.trim()) !== null);
}

/** Plain pasted lines (one task per line) with list marks removed. */
export function pastedTaskNames(pasted: string): string[] {
  return normalizeText(pasted).split('\n')
    .map((l) => l.trim().replace(/^(?:[☐☑□■]|\[[ xX]\])\s*|^(?:[-*•]|\d{1,3}[.)])[ \t]+/, '').trim())
    .filter(Boolean);
}

/** Does this short text read as a date word on its own (for date chips' "selected" state)? */
export function tokenKind(token: string, kind: PlanKind): string | null {
  const anchorKind = kind === 'calendar' ? 'calendar' : kind === 'none' ? 'none' : 'date';
  const t = parseTiming(token, 'task', { anchorKind });
  return t && t.start === 0 && t.end === token.length ? t.kind : null;
}
