'use client';
/**
 * 계획 만들기 v7.5: one plan on screen, as an example (예시 보기: cover, title, chips, the plan's date, "보는 모양" with
 * FlowMe에서 first, 고치기 at the top right) or being written (계획 고치기 / 직접 만들기: title card, the plan's date or 날짜
 * 방식, the plan written line by line, each written line opening its own sheet, autosave). Every change is a line edit of
 * the plan text (plan-doc), so nothing else moves. 줄 쓰기 v2.1 (11/24): the 할 일 list of one's own plan is ./PlanLines —
 * 단계 줄, 할 일, 하위 할 일, 메모, with the shared board above the keyboard. The preview (every shape but the editable 할 일
 * list) is one component shared with the public Flow page: ./preview/PlanPreview.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { MONTHS, calendarToken, chipDate, parseCalendarToken, phaseChips, sameToken, taskChips } from '../../../../lib/flow/task-unit/authoring/plan-chips';
import { dateWords, isIsoDate, shortDate } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import {
  addTask, deletePhaseLine, deleteTask, moveTask, normalizeText, pastedTaskNames, setKind,
  setPhaseName, setPhaseOptional, setPhaseToken, setTaskName, setTaskOptional, setTaskToken, setTitle, splitLines, type PlanKind,
} from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { afterTask, stageEnd } from '../../../../lib/flow/task-unit/authoring/plan-line';
import { buildPlanView, type PlanView, type ViewPhase, type ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import {
  buildPreviewModel, calendarCountLine, parseTimeRange, planChips, rangeText, repeatLine, shownDetails, taskGoalLabel,
} from '../../../../lib/flow/task-unit/authoring/preview/model';
import { pastSteps, planToFlowDraft, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import {
  NO_CHOICES, applyPutChoices, monthPicks, needsPutSheet, phaseSpanToken, putBad, putChanged, putPreview, putSummary, setPhaseSpan,
  type PutChoices,
} from '../../../../lib/flow/task-unit/authoring/put-choices';
import { goalText } from '../../../../lib/flow/task-unit/authoring/goal';
import { composingKey } from './ime';
import { PlanLines, type PlanLinesControl } from './PlanLines';
import { PutChoiceRows } from './PutChoiceRows';
import {
  CategoryCover, PlanPreview, isOutsideShape, loadExampleShape, runOutsideAction, saveExampleShape, shapeDef, type ShapeId,
} from './preview/PlanPreview';
import { DetailSheet, MenuSheet, RepeatSheet, Sheet } from './Sheets';
import s from './authoring.module.css';

export type WorkingPlan = { text: string; anchorDate: string | null; on: string[]; picks: Record<string, string> };
export type SaveState = 'new' | 'saved' | 'failed';
type ToastFn = (t: { message: string; undo?: () => void } | null) => void;

type Props = {
  mode: 'example' | 'edit';
  plan: WorkingPlan;
  today: string;
  example?: CatalogItem;
  saveState?: SaveState;
  onChange: (next: WorkingPlan) => void;
  onBack: () => void;
  toast: ToastFn;
  onEditExample?: () => void;
  onText?: (paste: boolean) => void;
  onCopy: () => void;
  onRemove?: () => void;
  /** request: what goes in; source: the plan text, date and choices it was made from (kept for 공개 later, plan-source.ts). */
  onInsert: (request: PlanImport, source: WorkingPlan) => void;
  /** A put is in progress (the button waits). */
  inserting?: boolean;
  /** This plan went in: the bottom bar says so and offers 되돌리기 instead of the button. */
  done?: DoneInfo | null;
};

/**
 * 할 일 넣은 뒤 (Flow 흐름 v1 2번, 사용자 답 3): '할 일 N개 넣었어요' with 되돌리기 as a text button on the same line, the folder
 * and its first day, then [폴더 보기] (main) and [공개 초안으로]. 계획 글 복사 stays in ⋯.
 */
export type DoneInfo = {
  count: number;
  undo: () => void;
  folderTitle?: string | null;
  /** "1/18 일요일" */
  start?: string | null;
  openFolder?: (() => void) | null;
  /** Opens the folder's Flow draft (공개용 초안); null when it cannot be made now. */
  toDraft?: (() => void) | null;
  /** Invited makers with link publishing: opens FlowSendSheet ('링크 보내기') for the created folder. */
  sendLink?: (() => void) | null;
};

type SheetState =
  | { type: 'task' | 'repeat' | 'detail' | 'taskMenu'; line: number }
  | { type: 'phase'; line: number }
  | { type: 'meta'; focus: 'title' | 'kind' }
  | { type: 'topMenu' }
  | { type: 'pasteAsk'; text: string }
  | { type: 'put' }
  | null;

const KIND_CHIPS: { kind: PlanKind; label: string; sub: string }[] = [
  { kind: 'none', label: '순서만', sub: '날짜 없이 차례대로' },
  { kind: 'date', label: '정해진 날', sub: '시험일·출발일에 맞춰' },
  { kind: 'repeat', label: '반복', sub: '매주·매일 몇 주 동안' },
  { kind: 'calendar', label: '매년', sub: '해마다 그 달에' },
];
const KIND_WORD: Record<PlanKind, string> = { none: '순서만', date: '정해진 날', repeat: '반복', calendar: '매년' };

/** A text field that writes through while typing (not mid-syllable) and keeps its own value while focused. */
function LiveInput({ value, onCommit, onEnter, className, id, placeholder, label, big }: {
  value: string; onCommit: (v: string) => void; onEnter?: () => void; className?: string; id?: string; placeholder?: string;
  label: string; big?: boolean;
}) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const committed = useRef(value);
  useEffect(() => {
    if (document.activeElement !== ref.current) { setV(value); committed.current = value; }
  }, [value]);
  const commit = (next: string) => { if (next !== committed.current) { committed.current = next; onCommit(next); } };
  return <input ref={ref} id={id} type="text" className={(className ?? '') + (big ? ' ' + s.big : '')} value={v} placeholder={placeholder}
    aria-label={label} autoComplete="off" enterKeyHint="done"
    onChange={(e) => { setV(e.target.value); if (!composing.current) commit(e.target.value); }}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={(e) => { composing.current = false; commit(e.currentTarget.value); }}
    onBlur={(e) => commit(e.currentTarget.value)}
    onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); commit(e.currentTarget.value); onEnter?.(); } }} />;
}

/**
 * A date field that does not redraw while digits are typed (v6.2 #2): it applies on Enter, on leaving the field, or when
 * a date is picked from the calendar pop-up.
 */
function DateInput({ value, onCommit, id, label }: { value: string | null; onCommit: (v: string) => void; id?: string; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const lastKey = useRef(0);
  const commitRef = useRef(() => {});
  commitRef.current = () => {
    const v = ref.current?.value ?? '';
    if (isIsoDate(v) && Number(v.slice(0, 4)) >= 1900 && Number(v.slice(0, 4)) <= 2200 && v !== value) onCommit(v);
  };
  useEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.value !== (value ?? '')) el.value = value ?? '';
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const change = () => { if (Date.now() - lastKey.current > 800) commitRef.current(); };
    el.addEventListener('change', change);
    return () => el.removeEventListener('change', change);
  }, []);
  return <input ref={ref} id={id} type="date" aria-label={label} defaultValue={value ?? ''}
    onKeyDown={(e) => { lastKey.current = Date.now(); if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); commitRef.current(); } }}
    onBlur={() => commitRef.current()} />;
}

/** The small grey line above a task's title: 12/2(수) · 3일 전 · 19:30, 매주 월·수·금 · 6주, 12/2~12/8, 날짜 없음. */
function dateLineOf(t: ViewTask, kind: PlanKind): { text: string; tone: 'rep' | 'none' | '' } {
  const timeValue = shownDetails(t).find((d) => d.key === 'time')?.value;
  const time = timeValue ? parseTimeRange(timeValue) : null;
  const tm = time?.label ? ' · ' + time.label : '';
  if (kind === 'none') return { text: time?.label ?? '', tone: '' };
  const w = t.when;
  switch (w.kind) {
    case 'weekly': case 'repeat': return { text: repeatLine(w, time, w.kind === 'weekly' ? t.weekdays : null), tone: 'rep' };
    case 'day': return { text: [rangeText(w.date, w.date, kind), w.relative].filter(Boolean).join(' · ') + tm, tone: '' };
    case 'range': return { text: rangeText(w.start, w.end, kind) + tm, tone: '' };
    case 'none': return { text: '날짜 없음', tone: 'none' };
    default: return { text: '', tone: '' };
  }
}

/** The details a task opens to (and what the edit sheet's 세부 정보 counts). The repeat is already in the date line. */
function detailLines(t: ViewTask): { text: string; warn?: boolean }[] {
  const out: { text: string; warn?: boolean }[] = [];
  const first: string[] = [];
  // 주 안에 아무 때나 shows no time or alarm, as the preview and what is stored (Codex 24e P2).
  const details = shownDetails(t);
  for (const d of details) {
    if (d.kind !== 'field' || !d.key || d.key === 'repeat' || d.key === 'time' || d.key === 'goal') continue;
    if (d.key === 'place') first.push(d.value);
    else if (d.key === 'alarm') first.push('알림 ' + d.value);
    else if (d.key === 'due') first.push('마감 ' + d.value);
    else out.push({ text: d.label + ' ' + d.value });
  }
  if (first.length) out.unshift({ text: first.join(' · ') });
  for (const d of t.details) if (d.kind === 'memo') out.push({ text: d.value });
  for (const d of t.details) if (d.kind === 'caution') out.push({ text: '주의: ' + d.value, warn: true });
  for (const d of t.details) if (d.kind === 'check') out.push({ text: '☐ ' + d.value });
  return out;
}

function OptToggle({ on, onToggle, label, text = '선택' }: { on: boolean; onToggle: () => void; label: string; text?: string }) {
  return <button type="button" className={s.toggle} aria-pressed={on} aria-label={label + (on ? ' 넣기 켜짐' : ' 넣기 꺼짐')} onClick={onToggle}>
    <i aria-hidden="true" />{text}</button>;
}

export function PlanScreen(p: Props) {
  const { mode, plan, today } = p;
  const edit = mode === 'edit';
  const view = useMemo(() => buildPlanView(plan.text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks }), [plan, today]);
  const model = useMemo(() => buildPreviewModel(view, today), [view, today]);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [openPhase, setOpenPhase] = useState<number | null>(null);
  const [openTasks, setOpenTasks] = useState<ReadonlySet<number>>(new Set());
  const [shape, setShapeState] = useState<ShapeId>(() => (edit ? 'todo' : loadExampleShape()));
  // 직접 만들기 keeps its simple first form until the first task or phase goes in (not while the name is being typed).
  const [fresh, setFresh] = useState(() => edit && view.taskCount === 0 && view.phases.length === 0 && !view.title.trim());
  const mainRef = useRef<HTMLElement>(null);
  const lines = useRef<PlanLinesControl | null>(null);
  // 줄 쓰기: the line being written. The first form waits until it is left, so the field is never remounted mid-word.
  const [writing, setWriting] = useState(false);

  useEffect(() => { if (fresh && !writing && (view.taskCount > 0 || view.phases.length > 0)) setFresh(false); }, [fresh, writing, view.taskCount, view.phases.length]);

  const setShape = (id: ShapeId) => {
    setShapeState(id);
    if (!edit) saveExampleShape(id);
    // Bring the preview's head to the top so the new shape starts in view (v7.5).
    requestAnimationFrame(() => mainRef.current?.querySelector('#plan-preview')?.scrollIntoView({ block: 'start' }));
  };

  const apply = (text: string, extra?: Partial<WorkingPlan>) => p.onChange({ ...plan, ...extra, text });
  const applyWithUndo = (text: string, message: string) => {
    const before = plan;
    apply(text);
    p.toast({ message, undo: () => { p.onChange(before); p.toast(null); } });
  };
  const toggle = (key: string) => {
    const on = plan.on.includes(key) ? plan.on.filter((k) => k !== key) : [...plan.on, key];
    p.onChange({ ...plan, on });
  };
  const viewOf = (text: string) => buildPlanView(text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks });
  const allTasks = [...view.loose, ...view.phases.flatMap((ph) => ph.tasks)];
  const taskAt = (line: number) => allTasks.find((t) => t.lineIndex === line);
  const phaseOf = (t: ViewTask) => view.phases.find((ph) => ph.tasks.includes(t)) ?? null;
  const anchorFor = (t: ViewTask) => phaseOf(t)?.ownDate ?? view.anchorDate;

  /** Applies an edit that may first need the plan to become a 정해진 날 plan (a date chip in a 순서만 plan). */
  const withDateKind = (text: string, line: number): { text: string; line: number } => {
    if (view.kind !== 'none') return { text, line };
    const before = splitLines(text).length;
    const next = setKind(text, 'date');
    return { text: next, line: line + splitLines(next).length - before };
  };

  const addMany = (names: string[], phaseIdx: number | null) => {
    let text = plan.text;
    for (const name of names) {
      const ph = phaseIdx !== null ? viewOf(text).phases[phaseIdx] : undefined;
      text = addTask(text, name, ph ? { phaseLine: ph.lineIndex } : {}).text;
    }
    apply(text);
    p.toast({ message: '할 일 ' + names.length + '개를 넣었어요.' });
  };
  const pasteBlock = (pasted: string) => {
    const block = normalizeText(pasted).replace(/\n+$/, '');
    const trimmed = plan.text.replace(/\n+$/, '');
    apply(trimmed + '\n\n' + block);
    p.toast({ message: '단계까지 그대로 넣었어요.' });
  };
  /** 줄 쓰기 starts a new line there (the list in the 할 일 shape, every sheet closed). */
  const writeAt = (at: number | null) => {
    setSheet(null);
    const go = () => { if (at === null) lines.current?.startEnd(); else lines.current?.start(at); };
    // In the same tap when the list is on screen, so the phone's keyboard comes up with the focus (iOS needs the gesture).
    if (lines.current && shape === 'todo') { go(); return; }
    setShapeState('todo');
    requestAnimationFrame(go);
  };

  // "할 일 N개 넣기": the plan as shown becomes the import draft (to-flow-draft.ts); PlanAuthoring puts it via FlowAccess.putPlan.
  const request = useMemo(() => planToFlowDraft(view), [view]);
  // v7.8 넣기 전 확인: asks only when there is something to choose (an example's 주 N회 tasks or "N개월 전" phases, or steps
  // already over — the only thing it asks for one's own plan, whose 반복 and 단계 sheets set the rest). Otherwise it goes in.
  const [choices, setChoices] = useState<PutChoices>(NO_CHOICES);
  const insert = () => {
    const ask = edit ? pastSteps(request, today).length > 0 : needsPutSheet(plan, today);
    if (ask) { p.toast(null); setChoices(NO_CHOICES); setSheet({ type: 'put' }); }
    else p.onInsert(request, plan);
  };
  const yearlyNote = view.kind === 'calendar' ? request.lossy.find((l) => l.startsWith('매년')) ?? null : null;
  const n = view.includedCount;
  const dateLabel = view.kind === 'repeat' ? '시작하는 날' : view.anchorLabel;
  const chips = planChips(view, model);
  const countLine = calendarCountLine(model);
  const outside = isOutsideShape(shape) && n > 0 ? shapeDef(shape) : null;
  const sheetTask = sheet && 'line' in sheet && sheet.type !== 'phase' ? taskAt(sheet.line) : undefined;
  const hasNamedPhases = view.phases.length > 0;

  // --- pieces -------------------------------------------------------------------------------------------------------

  const chipRow = <div className={s.chips2}>{chips.map((c) => <span key={c.text} className={s.infoChip} data-accent={c.accent}>{c.text}</span>)}</div>;

  const dateRow = (view.kind === 'date' || view.kind === 'repeat') && view.anchorDate
    && !(edit && view.onlyPhaseDates)
    ? <div className={s.dateChunk}>
        <div className={s.dateRow}><label htmlFor="plan-date">{dateLabel}</label>
          <DateInput id="plan-date" label={dateLabel} value={view.anchorDate} onCommit={(v) => p.onChange({ ...plan, anchorDate: v })} /></div>
        {view.mixedPhaseDates && <p className={s.dateNote}>단계 날짜가 우선이며, 전체 날짜는 단계 날짜가 없는 할 일에만 쓰여요.</p>}
      </div>
    : edit && view.kind === 'date' && view.onlyPhaseDates
      ? <div className={s.dateChunk}><p className={s.dateNote}>각 단계의 <strong>{view.phaseDateLabel}</strong> 기준으로 계산돼요.</p></div>
      : edit
        ? <div className={s.dateChunk}><button type="button" className={s.basisRow} onClick={() => setSheet({ type: 'meta', focus: 'kind' })} data-plan-basis="">
            <span className={s.basisLabel}>날짜 방식</span><span className={s.basisValue}>{KIND_WORD[view.kind]} · 바꾸기 ›</span></button></div>
        : null;

  const groupsShown = new Set<string>();
  const choiceRows = view.choiceGroups.map((group) => {
    if (groupsShown.has(group.group)) return null;
    groupsShown.add(group.group);
    return <div key={group.group} className={s.pick} role="group" aria-label={group.group + ' 고르기'}>
      <span className={s.groupLabel}>{group.group} 고르기</span>
      <div className={s.row}>{group.options.map((o) => <button type="button" key={o.optionKey} className={s.chip} aria-pressed={group.picked === o.optionKey}
        onClick={() => p.onChange({ ...plan, picks: { ...plan.picks, [group.group]: o.optionKey } })}>{o.title}</button>)}</div>
    </div>;
  });

  const taskRow = (t: ViewTask, i: number) => {
    const line = dateLineOf(t, view.kind);
    const details = detailLines(t);
    // 기록 종류 v3: the goal beside the name ("하루 8잔"); 순서만 has no repeat to count by, so just the goal.
    const goal = t.goal ? (view.kind === 'none' ? goalText(t.goal) : taskGoalLabel(t)) : null;
    const title = t.title || t.name || '할 일 적기';
    const open = !edit && openTasks.has(t.lineIndex);
    const canExpand = !edit && (details.length > 0 || title.length > 34);
    // 줄 쓰기: 하위 할 일 and 메모 lines show as lines of their own under the task; the hint counts the rest.
    const editCount = details.length - t.details.filter((d) => d.kind === 'check' || d.kind === 'memo').length;
    const inner = <>
      {line.text && <span className={s.taskDate} data-tone={line.tone}>{line.text}</span>}
      <span className={s.taskTitleRow}>{view.kind === 'none' && !edit ? <span className={s.num}>{i + 1}.</span> : <span className={s.checkDot} aria-hidden="true" />}
        <span className={s.taskTitle}>{title}</span>
        {goal && <span className={s.goalChip} data-plan-goal="">{goal}</span>}</span>
      {edit && editCount > 0 && <span className={s.moreHint}>세부 정보 {editCount}개</span>}
      {canExpand && <span className={s.moreHint}>{open ? '접기 ▴' : details.length ? '세부 정보 ' + details.length + '개 ▾' : '전체 보기 ▾'}</span>}
    </>;
    return <div key={t.lineIndex} className={s.task} data-open={open} data-off={!t.included} data-plan-task={t.lineIndex}>
      <div className={s.taskRow}>
        {edit ? <button type="button" className={s.taskBtn} aria-label={'할 일 고치기: ' + title} onClick={() => setSheet({ type: 'task', line: t.lineIndex })}>{inner}</button>
          : canExpand ? <button type="button" className={s.taskBtn} aria-expanded={open} onClick={() => setOpenTasks((prev) => {
              const next = new Set(prev);
              if (next.has(t.lineIndex)) next.delete(t.lineIndex); else next.add(t.lineIndex);
              return next;
            })}>{inner}</button>
          : <div className={s.taskBtn}>{inner}</div>}
        {t.optional && <OptToggle on={t.included} label={title} onToggle={() => toggle(t.optionKey)} />}
        {!edit && <button type="button" className={s.rowMore} aria-label={title + ' 메뉴'} onClick={() => setSheet({ type: 'taskMenu', line: t.lineIndex })}>⋯</button>}
      </div>
      {open && details.length > 0 && <div className={s.details}>{details.map((d, k) => <span key={k} className={d.warn ? s.detailWarn : s.detail}>{d.text}</span>)}</div>}
      {line.tone === 'none' && t.when.kind === 'none' && t.when.hint && <p className={s.taskWarn}>{t.when.hint}</p>}
    </div>;
  };

  /** 줄 쓰기: a stage line of one's own plan (tap → 단계 고치기), numbered among the stages shown. */
  const stageRow = (ph: ViewPhase, n: number) => {
    const range = ph.ownDate ? rangeText(ph.ownDate, ph.ownDate, view.kind) : ph.range && view.kind !== 'none' ? rangeText(ph.range.start, ph.range.end, view.kind) : '';
    const meta: string[] = [];
    if (range && ph.title.trim() !== range) meta.push(range);
    meta.push('할 일 ' + ph.tasks.length + '개');
    const name = ph.title || '(이름 없는 단계)';
    return <div key={'p' + ph.lineIndex} className={s.stageRow} data-off={!ph.included} data-plan-phase={ph.lineIndex}>
      <button type="button" className={s.stageBtn} aria-label={'단계 고치기: ' + name} data-plan-phase-edit=""
        onClick={() => setSheet({ type: 'phase', line: ph.lineIndex })}>
        <span className={s.stageNum} aria-hidden="true">{n}</span>
        <span className={s.phaseMain}><span className={s.phaseName}>{name}</span>
          <span className={s.phaseMeta}>{meta.join(' · ')}{ph.optional && <> · <span className={s.optTag}>{ph.included ? '선택 · 포함' : '선택 · 꺼짐'}</span></>}</span></span>
      </button>
      {ph.optional && <OptToggle on={ph.included} label={ph.title} text="선택 포함" onToggle={() => toggle(ph.optionKey)} />}
    </div>;
  };

  const phaseCard = (ph: ViewPhase, idx: number) => {
    const isOpen = openPhase === idx;
    const range = ph.ownDate ? rangeText(ph.ownDate, ph.ownDate, view.kind) : ph.range && view.kind !== 'none' ? rangeText(ph.range.start, ph.range.end, view.kind) : '';
    const meta: ReactNode[] = [];
    if (range && ph.title.trim() !== range) meta.push(range);
    meta.push('할 일 ' + ph.tasks.length + '개');
    return <div key={ph.lineIndex} className={s.phaseCard} data-open={isOpen} data-off={!ph.included} data-plan-phase={ph.lineIndex}>
      <button type="button" className={s.phaseHdr} aria-expanded={isOpen} onClick={() => setOpenPhase(isOpen ? null : idx)}>
        <span className={s.phaseMain}>
          <span className={s.phaseName}>{ph.title || '(이름 없는 단계)'}</span>
          <span className={s.phaseMeta}>{meta.join(' · ')}{ph.optional && <> · <span className={s.optTag}>{ph.included ? '선택 · 포함' : '선택 · 꺼짐'}</span></>}</span>
        </span>
        <span className={s.phaseChev} aria-hidden="true">›</span>
      </button>
      {isOpen && <div className={s.phaseBody}>
        {ph.optional && <div className={s.phaseBar}>
          <OptToggle on={ph.included} label={ph.title} text="선택 포함" onToggle={() => toggle(ph.optionKey)} />
        </div>}
        {!ph.included ? <p className={s.hint}>선택 일정 {ph.tasks.length}개 · 필요할 때 위 ‘선택 포함’을 켜서 넣어요.</p>
          : ph.tasks.length ? ph.tasks.map(taskRow) : <p className={s.hint}>아직 할 일이 없어요.</p>}
      </div>}
    </div>;
  };

  // One's own plan is written line by line (줄 쓰기 v2.1); an example keeps its folded phase cards.
  const planLines = <PlanLines view={view} text={plan.text} today={today} apply={(text) => apply(text)} toast={(message) => p.toast(message ? { message } : null)}
    taskRow={(t) => taskRow(t, 0)} stageRow={stageRow} openTask={(line) => setSheet({ type: 'task', line })}
    openRepeat={(line) => setSheet({ type: 'repeat', line })} pasteAsk={(text) => setSheet({ type: 'pasteAsk', text })}
    control={lines} onWriting={setWriting} />;
  const todo = <div data-plan-body="">
    {edit ? planLines : <>
      {view.loose.length > 0 && <div className={s.looseList}>{view.loose.map(taskRow)}</div>}
      {hasNamedPhases && <div className={s.phases}>{view.phases.filter((ph) => !(ph.choice && !ph.included)).map((ph) => phaseCard(ph, view.phases.indexOf(ph)))}</div>}
    </>}
    {view.kind !== 'none' && view.undatedCount > 0 && <p className={s.dateNote}>날짜가 없는 할 일 {view.undatedCount}개는 목록에만 남아요.</p>}
    {!edit && view.taskCount === 0 && <p className={s.empty}>할 일이 없어요.</p>}
  </div>;

  // --- sheets ---------------------------------------------------------------------------------------------------------

  function taskSheet(t: ViewTask) {
    const anchor = anchorFor(t);
    const cal = parseCalendarToken(t.token);
    const setToken = (token: string | null) => {
      const next = token ? withDateKind(plan.text, t.lineIndex) : { text: plan.text, line: t.lineIndex };
      apply(setTaskToken(next.text, next.line, token));
      setSheet({ type: 'task', line: next.line });
    };
    const count = detailLines(t).length;
    return <Sheet title="할 일 고치기" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-task-editor="">
        <label className={s.fieldLabel}>할 일
          <LiveInput value={t.name} label="할 일 이름" onCommit={(v) => apply(setTaskName(plan.text, t.lineIndex, v))} onEnter={() => setSheet(null)} /></label>
        <div className={s.fieldLabel} role="group" aria-label="날짜">날짜{t.token ? ' · ' + t.token : ''}
          {view.kind === 'calendar'
            ? <div className={s.row}>
                <select aria-label="월" value={cal?.month ?? ''} onChange={(e) => setToken(e.target.value ? calendarToken(Number(e.target.value), cal?.day ?? 0) : null)}>
                  <option value="">월 고르기</option>{MONTHS.map((m) => <option key={m} value={m}>{m}월</option>)}</select>
                <select aria-label="일" value={cal?.day ?? 0} disabled={!cal} onChange={(e) => cal && setToken(calendarToken(cal.month, Number(e.target.value)))}>
                  <option value={0}>그 달 전체</option>{Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}일</option>)}</select>
              </div>
            : <div className={s.row}>
                {taskChips(view.kind).map((chip) => {
                  const d = chipDate(chip, anchor ?? view.anchorDate);
                  return <button type="button" key={chip} className={s.dateChip} aria-pressed={sameToken(t.token, chip)}
                    onClick={() => setToken(sameToken(t.token, chip) ? null : chip)}>{chip}{d && <small>{shortDate(d)}</small>}</button>;
                })}
                <label className={s.inlineField}><span className={s.sr}>날짜 고르기</span>
                  <DateInput label="날짜 고르기" value={t.when.kind === 'day' ? t.when.date : null}
                    onCommit={(v) => setToken(dateWords(v, anchor ?? view.anchorDate))} /></label>
                {t.token && <button type="button" className={s.link} onClick={() => setToken(null)}>날짜 빼기</button>}
              </div>}
        </div>
        <div className={s.row}>
          {view.kind !== 'none' && view.kind !== 'calendar' && <button type="button" className={s.tool} onClick={() => setSheet({ type: 'repeat', line: t.lineIndex })}>반복</button>}
          <button type="button" className={s.tool} onClick={() => setSheet({ type: 'detail', line: t.lineIndex })}>세부 정보{count ? ' ' + count + '개' : ''}</button>
          <button type="button" className={s.tool} aria-pressed={t.optional} onClick={() => apply(setTaskOptional(plan.text, t.lineIndex, !t.optional))}>
            {t.optional ? '선택 풀기' : '선택으로 두기'}</button>
        </div>
        <div className={s.row}>
          <button type="button" className={s.tool} onClick={() => { const text = moveTask(plan.text, t.lineIndex, -1); apply(text); setSheet(null); }}>위로 옮기기</button>
          <button type="button" className={s.tool} onClick={() => { const text = moveTask(plan.text, t.lineIndex, 1); apply(text); setSheet(null); }}>아래로 옮기기</button>
          <button type="button" className={s.tool + ' ' + s.danger} onClick={() => { setSheet(null); applyWithUndo(deleteTask(plan.text, t.lineIndex), '할 일을 지웠어요.'); }}>지우기</button>
        </div>
        {/* 줄 쓰기: a new line right after this task (and its 하위 할 일 · 메모). */}
        <button type="button" className={s.writeHere} data-plan-write-after="" onClick={() => writeAt(afterTask(plan.text, t.lineIndex))}>+ 아래에 할 일 쓰기</button>
      </div>
    </Sheet>;
  }

  function phaseSheet(ph: ViewPhase) {
    const chipsP = phaseChips(view.kind);
    // v7.8: a "N개월 전" phase may be the whole month (그 달 안에) or that day for 1–4 weeks ("3개월 전부터 2주").
    const span = monthPicks(view, true).find((m) => m.phase.lineIndex === ph.lineIndex) ?? null;
    const setTok = (token: string | null, last = false) => {
      const next = token ? withDateKind(plan.text, ph.lineIndex) : { text: plan.text, line: ph.lineIndex };
      apply(setPhaseToken(next.text, next.line, token, last));
      setSheet({ type: 'phase', line: next.line });
    };
    return <Sheet title="단계 고치기" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-phase-editor="">
        <label className={s.fieldLabel}>단계 이름
          <LiveInput value={ph.name} label="단계 이름" onCommit={(v) => apply(setPhaseName(plan.text, ph.lineIndex, v))} onEnter={() => setSheet(null)} /></label>
        {(view.kind === 'date' || view.kind === 'none') && <label className={s.fieldLabel}>{view.phaseDateLabel} (고르지 않아도 돼요)
          <div className={s.row}><DateInput label={view.phaseDateLabel} value={ph.ownDate} onCommit={(v) => setTok(dateWords(v, view.anchorDate), true)} />
            {ph.ownDate && <button type="button" className={s.link} onClick={() => setTok(null)}>날짜 빼기</button>}</div></label>}
        {view.kind === 'calendar'
          ? <div className={s.row}><select aria-label="단계의 달" value={parseCalendarToken(ph.token)?.month ?? ''}
              onChange={(e) => setTok(e.target.value ? Number(e.target.value) + '월' : null)}>
              <option value="">달 고르기</option>{MONTHS.map((m) => <option key={m} value={m}>{m}월</option>)}</select></div>
          : !ph.ownDate && <div className={s.row}>{chipsP.map((chip) => <button type="button" key={chip} className={s.dateChip}
              aria-pressed={sameToken(ph.token, chip)} onClick={() => setTok(sameToken(ph.token, chip) ? null : chip)}>{chip}</button>)}</div>}
        {span && <div className={s.pickBox} data-plan-phase-span={span.weeks}>
          <p className={s.putHead}><span>이 단계 기간</span>{ph.range && <span className={s.putVal}>{rangeText(ph.range.start, ph.range.end, view.kind)}</span>}</p>
          <div className={s.pick2} role="group" aria-label="이 단계 기간">
            <button type="button" aria-pressed={!span.weeks} onClick={() => { if (span.weeks) apply(setPhaseSpan(plan.text, ph.lineIndex, 0)); }}>그 달 안에</button>
            <button type="button" aria-pressed={span.weeks > 0} onClick={() => { if (!span.weeks) apply(setPhaseSpan(plan.text, ph.lineIndex, 1)); }}>{shortDate(span.day)}부터</button>
          </div>
          {span.weeks > 0 && <label className={s.fieldLabel}>몇 주 동안
            <select value={span.weeks} onChange={(e) => apply(setPhaseSpan(plan.text, ph.lineIndex, Number(e.target.value)))}>
              {[...new Set([1, 2, 3, 4, span.weeks])].sort((a, b) => a - b).map((w) => <option key={w} value={w}>{w}주</option>)}</select></label>}
          <p className={s.pickNote}>{span.weeks
            ? '단계 줄에 "' + phaseSpanToken(ph.token ?? '', span.weeks) + '"로 적혀요.'
            : rangeText(span.month.start, span.month.end, view.kind) + ' 한 달 동안이에요.'} 가져가는 사람이 바꿀 수 있어요.</p>
        </div>}
        <div className={s.row}>
          {!ph.choice && <button type="button" className={s.tool} aria-pressed={ph.optional}
            onClick={() => apply(setPhaseOptional(plan.text, ph.lineIndex, !ph.optional))}>{ph.optional ? '선택 풀기' : '선택으로 두기'}</button>}
          <button type="button" className={s.tool + ' ' + s.danger} onClick={() => {
            setSheet(null);
            setOpenPhase(null);
            applyWithUndo(deletePhaseLine(plan.text, ph.lineIndex), '단계를 지웠어요. 할 일은 남겼어요.');
          }}>단계 지우기</button>
        </div>
        {ph.included && <button type="button" className={s.writeHere} data-plan-write-stage="" onClick={() => writeAt(stageEnd(plan.text, ph.lineIndex))}>+ 이 단계에 할 일 쓰기</button>}
      </div>
    </Sheet>;
  }

  // 부품 규칙 시트 (Codex int-v14 r4): the sheets do not focus their own fields; the bundle starts a PC in the first field
  // (할 일 이름, 단계 이름, 계획 이름), or at 날짜 방식's chosen kind when the sheet was opened from it ([data-sheet-start]).
  function metaSheet(focus: 'title' | 'kind') {
    return <Sheet title="계획 정보" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-meta="">
        <label className={s.fieldLabel} htmlFor="plan-title-sheet">계획 이름
          <LiveInput id="plan-title-sheet" big value={view.title} label="계획 이름" placeholder="예: 기말고사 준비"
            onCommit={(v) => apply(setTitle(plan.text, v))} onEnter={() => setSheet(null)} /></label>
        <div className={s.fieldLabel} role="group" aria-label="날짜 방식">날짜 방식
          <div className={s.kindList}>{KIND_CHIPS.map((k) => <button type="button" key={k.kind} className={s.kindItem} aria-pressed={view.kind === k.kind}
            data-sheet-start={focus === 'kind' && view.kind === k.kind ? '' : undefined}
            onClick={() => {
              if (view.kind === k.kind) return;
              apply(setKind(plan.text, k.kind, k.kind === 'date' && view.doc.anchor.kind === 'date' && !/시작/.test(view.doc.anchor.label) ? view.doc.anchor.label : ''));
              setShapeState('todo');
            }}><span className={s.kindMain}>{k.label}</span><span className={s.kindSub}>{k.sub}</span></button>)}</div>
        </div>
      </div>
    </Sheet>;
  }

  // v7.8 넣기 전 확인: the rows are PutChoiceRows (shared with the public Flow page). They only change a copy of the plan
  // text and date when "할 일 N개 넣기" is pressed (applyPutChoices); closing the sheet changes nothing.
  function putSheet() {
    const pv = putPreview(plan, choices, today);
    const bad = putBad(pv, choices, today);
    const go = () => {
      // The plan's date (계획 시작을 이번 주로) and the copy with the choices become this plan's only once it went in:
      // PlanAuthoring writes them after putPlan succeeds (Codex 24e P2: a refused put changed nothing).
      const applied = applyPutChoices(plan, choices, today);
      setSheet(null);
      p.onInsert(pv.request, { ...plan, text: applied.text, anchorDate: applied.anchorDate, on: [...applied.on], picks: { ...applied.picks } });
    };
    return <Sheet title="넣기 전 확인" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-put="">
        <div>
          <p className={s.putSum} data-plan-put-sum={pv.tasks + '/' + pv.calendar}>{putSummary(pv)}</p>
          {!edit && <p className={s.pickNote}>{putChanged(plan, choices, today) ? '바꾼 대로 들어가요. 만든 사람의 계획은 그대로예요.' : '만든 사람이 정한 대로 들어가요. 바꾸면 내 FlowMe에만 적용돼요.'}</p>}
        </div>
        {/* One's own plan sets 반복 and 단계 in their sheets; here it only meets steps already over. */}
        <PutChoiceRows today={today} choices={choices} onChoices={setChoices} pv={pv} rows={edit ? { week: false, span: false } : undefined} />
        <button type="button" className={s.primary} disabled={bad || pv.tasks === 0} data-plan-past-put="" onClick={go}>
          {pv.tasks > 0 ? '할 일 ' + pv.tasks + '개 넣기' : '넣을 할 일이 없어요'}</button>
      </div>
    </Sheet>;
  }

  // --- screen ---------------------------------------------------------------------------------------------------------

  return <>
    <header className={s.top}>
      <button type="button" className={s.back} aria-label="뒤로" onClick={p.onBack}>←</button>
      <h1>{edit ? (fresh ? '직접 만들기' : '계획 고치기') : '예시 보기'}</h1>
      {edit && p.saveState !== 'new' && <span className={s.badge} data-state={p.saveState} role="status" data-plan-save="">{p.saveState === 'failed' ? '저장 못 함' : '저장됨'}</span>}
      <span className={s.spacer} />
      {edit ? !fresh && <button type="button" className={s.back} aria-label="더 보기" onClick={() => setSheet({ type: 'topMenu' })} data-plan-more="">⋯</button>
        : <button type="button" className={s.topBtn} onClick={p.onEditExample} data-plan-edit-example="">고치기</button>}
    </header>
    <main ref={mainRef} className={s.main} data-plan-screen={mode} data-plan-fresh={fresh || undefined}>
      <div className={s.wrap}>
        {!edit ? <div className={s.hero}>
          <CategoryCover cat={p.example?.cat ?? '일·공부'} compact={shape === 'calendar'} />
          <h2 className={s.heroTitle}>{view.title || '제목 없는 계획'}</h2>
          {chipRow}
        </div> : fresh ? <div className={s.freshHead}>
          <label className={s.fieldLabel} htmlFor="plan-title">계획 이름
            <LiveInput id="plan-title" big value={view.title} label="계획 이름" placeholder="예: 기말고사 준비"
              onCommit={(v) => apply(setTitle(plan.text, v))} onEnter={() => writeAt(null)} /></label>
          <div className={s.pasteBar}><span>적어 둔 글이 있나요?</span>
            <button type="button" className={s.link} onClick={() => p.onText?.(true)} data-plan-paste="">붙여 넣기</button></div>
        </div> : <div className={s.editHead}>
          <button type="button" className={s.titleBtn} onClick={() => setSheet({ type: 'meta', focus: 'title' })} aria-label="계획 이름 고치기" data-plan-title="">
            <span className={s.titleText}>{view.title || '제목 없는 계획'}</span><span className={s.titleCue}>고치기</span></button>
          {chipRow}
        </div>}

        {dateRow}
        {choiceRows}

        {fresh ? <div className={s.freshBody}>{planLines}</div> : <PlanPreview model={model} shape={shape} onShape={setShape} todo={todo}
          hint={edit && shape !== 'todo' ? '할 일 모양으로 바꾸면 고칠 수 있어요.' : null} />}

        {!edit && p.example?.check && <p className={s.note}>몇몇 내용은 아직 확인하는 중이에요. 기관·회사 안내를 한 번 더 봐 주세요.</p>}
      </div>
    </main>
    <div className={s.bottom}><div className={s.bottomIn}>
      {p.done ? <div className={s.doneBox} data-plan-done={p.done.count}>
        <div className={s.doneLine} role="status"><span className={s.doneCheck} aria-hidden="true">✓</span>
          <b>할 일 {p.done.count}개 넣었어요</b>
          <button type="button" className={s.doneUndo} onClick={p.done.undo} data-plan-done-undo="">되돌리기</button></div>
        {(p.done.folderTitle || p.done.start) && <p className={s.doneSub} data-plan-done-where="">
          {[p.done.folderTitle ? '폴더 ‘' + p.done.folderTitle + '’' : null, p.done.start ? p.done.start + '부터 시작해요' : null].filter(Boolean).join(' · ')}</p>}
        {/* 메뉴 3차 O4: [공개 초안으로] is gone (공개가 닫혀 있음); makers with link publishing get [링크 보내기]. */}
        {p.done.sendLink ? <div className={s.two}>
          <button type="button" className={s.secBtn} disabled={!p.done.openFolder} onClick={() => p.done?.openFolder?.()} data-plan-done-folder="">폴더 보기</button>
          <button type="button" className={s.primary} onClick={() => p.done?.sendLink?.()} data-plan-done-link-send="">링크 보내기</button>
        </div> : <button type="button" className={s.primary} disabled={!p.done.openFolder} onClick={() => p.done?.openFolder?.()} data-plan-done-folder="">폴더 보기</button>}
      </div> : <>
      <button type="button" className={s.primary} disabled={!n || p.inserting} onClick={insert} data-plan-insert={n}>
        {p.inserting ? '넣는 중…' : n > 0 ? '할 일 ' + n + '개 넣기' : '할 일 넣기'}</button>
      {countLine && <p className={s.bottomSub} data-plan-count-line="">{countLine}</p>}
      {yearlyNote && <p className={s.bottomSub} data-plan-yearly-note="">{yearlyNote}</p>}
      {outside && <button type="button" className={s.extLink} aria-label={outside.auxAria} data-plan-outside={outside.id}
        onClick={() => { void runOutsideAction(outside.id, model).then((message) => { if (message) p.toast({ message }); }); }}>
        <span>다른 곳에 쓰기:</span><span className={s.extAct}>{outside.aux}</span></button>}
      </>}
    </div></div>

    {sheet?.type === 'topMenu' && <MenuSheet title="더 보기" onClose={() => setSheet(null)} items={[
      ...(p.onText ? [{ label: '글로 쓰기', run: () => p.onText?.(false) }] : []),
      { label: '계획 글 복사', run: p.onCopy },
      ...(p.onRemove ? [{ label: '이 계획 지우기', run: p.onRemove, danger: true }] : []),
    ]} />}
    {sheet?.type === 'taskMenu' && sheetTask && <MenuSheet title={sheetTask.title || sheetTask.name} onClose={() => setSheet(null)} items={[
      { label: '지우기', danger: true, run: () => applyWithUndo(deleteTask(plan.text, sheetTask.lineIndex), '할 일을 지웠어요.') },
    ]} />}
    {sheet?.type === 'task' && sheetTask && taskSheet(sheetTask)}
    {sheet?.type === 'phase' && (() => { const ph = view.phases.find((x) => x.lineIndex === sheet.line); return ph ? phaseSheet(ph) : null; })()}
    {sheet?.type === 'meta' && metaSheet(sheet.focus)}
    {sheet?.type === 'repeat' && sheetTask && <RepeatSheet task={sheetTask} view={view} text={plan.text}
      onApply={(text) => { apply(text); setSheet({ type: 'task', line: sheetTask.lineIndex }); }} onClose={() => setSheet({ type: 'task', line: sheetTask.lineIndex })} />}
    {sheet?.type === 'detail' && sheetTask && <DetailSheet task={sheetTask} text={plan.text}
      onApply={(text) => apply(text)} onClose={() => setSheet({ type: 'task', line: sheetTask.lineIndex })} />}
    {sheet?.type === 'put' && putSheet()}
    {sheet?.type === 'pasteAsk' && <Sheet title="단계까지 그대로 넣을까요?" onClose={() => setSheet(null)}>
      <p className={s.sub}>붙여 넣은 글에 단계(## 제목이나 들여쓴 줄)가 있어요.</p>
      <div className={s.row}>
        <button type="button" className={s.addBtn} onClick={() => { pasteBlock(sheet.text); setSheet(null); }}>단계까지 그대로 넣기</button>
        <button type="button" className={s.tool} onClick={() => { addMany(pastedTaskNames(sheet.text), null); setSheet(null); }}>할 일로만 넣기</button>
      </div>
    </Sheet>}
  </>;
}

export type { PlanView };
