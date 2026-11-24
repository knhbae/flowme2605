'use client';
/**
 * 계획 만들기 v7.5: one plan on screen, as an example (예시 보기: cover, title, chips, the plan's date, "보는 모양" with
 * FlowMe에서 first, 고치기 at the top right) or being written (계획 고치기 / 직접 만들기: title card, the plan's date or 날짜
 * 방식, phases as folded 72px cards opened one at a time, each task edited in its own sheet, autosave). Every change is a
 * line edit of the plan text (plan-doc), so nothing else moves. The preview (every shape but the editable 할 일 list) is
 * one component shared with the public Flow page later: ./preview/PlanPreview.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { MONTHS, calendarToken, chipDate, parseCalendarToken, phaseChips, sameToken, taskChips } from '../../../../lib/flow/task-unit/authoring/plan-chips';
import { dateWords, isIsoDate, shortDate, shortDateWeekday } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import {
  addPhase, addTask, deletePhaseLine, deleteTask, looksStructured, moveTask, normalizeText, pastedTaskNames, setKind,
  setPhaseName, setPhaseOptional, setPhaseToken, setTaskName, setTaskOptional, setTaskToken, setTitle, splitLines, type PlanKind,
} from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { buildPlanView, type PlanView, type ViewPhase, type ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import {
  buildPreviewModel, calendarCountLine, parseTimeRange, planChips, rangeText, repeatLine,
} from '../../../../lib/flow/task-unit/authoring/preview/model';
import { movedRepeat, pastStepLimit, pastSteps, planToFlowDraft, type MovedRepeat, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import {
  NO_CHOICES, applyPutChoices, dayText, isRepeatPlan, monthPicks, needsPutSheet, phaseSpanToken, putPreview, setPhaseSpan, toggleDay,
  exampleWeekdays, weeklyPicks, type PastMode, type PutChoices, type WeekMode,
} from '../../../../lib/flow/task-unit/authoring/put-choices';
import type { PastChoice } from '../../../../lib/flow/task-unit/flow/types';
import { composingKey } from './ime';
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
  onInsert: (request: PlanImport) => void;
  /** A put is in progress (the button waits). */
  inserting?: boolean;
  /** This plan went in: the bottom bar says so and offers 되돌리기 instead of the button. */
  done?: { count: number; undo: () => void } | null;
};

type SheetState =
  | { type: 'task' | 'repeat' | 'detail' | 'taskMenu'; line: number }
  | { type: 'addTask'; phase: number }
  | { type: 'phase'; line: number }
  | { type: 'addPhase' }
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
function LiveInput({ value, onCommit, onEnter, className, id, placeholder, label, autoFocus, big }: {
  value: string; onCommit: (v: string) => void; onEnter?: () => void; className?: string; id?: string; placeholder?: string;
  label: string; autoFocus?: boolean; big?: boolean;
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
    aria-label={label} autoComplete="off" autoFocus={autoFocus} enterKeyHint="done"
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
  const timeValue = t.details.find((d) => d.key === 'time')?.value;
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
  for (const d of t.details) {
    if (d.kind !== 'field' || !d.key || d.key === 'repeat' || d.key === 'time') continue;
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
  const [addToken, setAddToken] = useState<string | null>(null);
  const [phaseDate, setPhaseDate] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const sheetAddRef = useRef<HTMLInputElement>(null);
  const phaseNameRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => { if (fresh && (view.taskCount > 0 || view.phases.length > 0)) setFresh(false); }, [fresh, view.taskCount, view.phases.length]);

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

  /** Adds one task: to a phase (the add sheet) or, with no named phases, to the plan's list (the inline field). */
  const addOne = (el: HTMLInputElement | null, phaseIdx: number | null) => {
    const name = el?.value.trim();
    if (!el || !name) return;
    let text = plan.text;
    if (addToken && view.kind === 'none') text = setKind(text, 'date');
    const phases = phaseIdx !== null ? viewOf(text).phases : [];
    const where = phaseIdx !== null && phases[phaseIdx] ? { phaseLine: phases[phaseIdx].lineIndex } : {};
    apply(addTask(text, addToken ? addToken + ' ' + name : name, where).text);
    el.value = '';
    setAddToken(null);
    el.focus();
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
  const onPasteInto = (phaseIdx: number | null) => (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted.trim().includes('\n')) return;
    e.preventDefault();
    if (looksStructured(pasted) && phaseIdx === null) setSheet({ type: 'pasteAsk', text: pasted });
    else addMany(pastedTaskNames(pasted), phaseIdx);
  };
  const addPhaseNow = () => {
    const name = phaseNameRef.current?.value.trim();
    if (!name) return;
    const r = addPhase(plan.text, name);
    let text = r.text;
    if (phaseDate && (view.kind === 'date' || view.kind === 'none')) {
      const next = withDateKind(text, r.lineIndex);
      text = setPhaseToken(next.text, next.line, dateWords(phaseDate, view.anchorDate), true);
    }
    apply(text);
    const index = viewOf(text).phases.length - 1;
    setPhaseDate(null);
    // v7.4: the new phase opens with its 할 일 추가 sheet, and the list stays in the 할 일 shape.
    setOpenPhase(index);
    setShapeState('todo');
    setSheet({ type: 'addTask', phase: index });
  };

  // "할 일 N개 넣기": the plan as shown becomes the import draft (to-flow-draft.ts); PlanAuthoring puts it via FlowAccess.putPlan.
  const request = useMemo(() => planToFlowDraft(view), [view]);
  // v7.8 넣기 전 확인: asks only when there is something to choose (an example's 주 N회 tasks or "N개월 전" phases, or steps
  // already over — the only thing it asks for one's own plan, whose 반복 and 단계 sheets set the rest). Otherwise it goes in.
  const [choices, setChoices] = useState<PutChoices>(NO_CHOICES);
  const insert = () => {
    const ask = edit ? pastSteps(request, today).length > 0 : needsPutSheet(plan, today);
    if (ask) { p.toast(null); setChoices(NO_CHOICES); setSheet({ type: 'put' }); }
    else p.onInsert(request);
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
    const title = t.title || t.name || '할 일 적기';
    const open = !edit && openTasks.has(t.lineIndex);
    const canExpand = !edit && (details.length > 0 || title.length > 34);
    const inner = <>
      {line.text && <span className={s.taskDate} data-tone={line.tone}>{line.text}</span>}
      <span className={s.taskTitleRow}>{view.kind === 'none' && !edit ? <span className={s.num}>{i + 1}.</span> : <span className={s.checkDot} aria-hidden="true" />}
        <span className={s.taskTitle}>{title}</span></span>
      {edit && details.length > 0 && <span className={s.moreHint}>세부 정보 {details.length}개</span>}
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

  const inlineAdd = (label: string) => <div className={s.addBox} data-plan-add="">
    <label className={s.fieldLabel} htmlFor="plan-add">{label}</label>
    <div className={s.addRow}>
      <input ref={addRef} id="plan-add" type="text" placeholder={view.kind === 'calendar' ? '예: 자동차 점검' : view.taskCount ? '다음 할 일' : '할 일 적기'}
        autoComplete="off" enterKeyHint="enter"
        onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); addOne(addRef.current, null); } }}
        onPaste={onPasteInto(null)} />
      <button type="button" className={s.addBtn} onClick={() => addOne(addRef.current, null)} data-plan-add-button="">추가</button>
    </div>
  </div>;

  const splitButton = (label: string) => <button type="button" className={s.splitBtn} onClick={() => { setPhaseDate(null); setSheet({ type: 'addPhase' }); }} data-plan-split="">{label}</button>;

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
        {(edit || ph.optional) && <div className={s.phaseBar}>
          {ph.optional ? <OptToggle on={ph.included} label={ph.title} text="선택 포함" onToggle={() => toggle(ph.optionKey)} /> : <span />}
          {edit && <button type="button" className={s.link} onClick={() => setSheet({ type: 'phase', line: ph.lineIndex })} data-plan-phase-edit="">단계 고치기</button>}
        </div>}
        {!ph.included ? <p className={s.hint}>선택 일정 {ph.tasks.length}개 · 필요할 때 위 ‘선택 포함’을 켜서 넣어요.</p>
          : ph.tasks.length ? ph.tasks.map(taskRow) : <p className={s.hint}>아직 할 일이 없어요.</p>}
        {edit && ph.included && <button type="button" className={s.addTaskBtn} onClick={() => { setAddToken(null); setSheet({ type: 'addTask', phase: idx }); }} data-plan-add-task="">+ 할 일 추가</button>}
      </div>}
    </div>;
  };

  const todo = <div data-plan-body="">
    {(!hasNamedPhases || view.loose.length > 0) && view.loose.length > 0 && <div className={s.looseList}>{view.loose.map(taskRow)}</div>}
    {hasNamedPhases && <div className={s.phases}>{view.phases.filter((ph) => !(ph.choice && !ph.included)).map((ph) => phaseCard(ph, view.phases.indexOf(ph)))}</div>}
    {edit && !hasNamedPhases && inlineAdd('할 일')}
    {edit && splitButton(hasNamedPhases ? '+ 단계 추가' : '+ 단계로 나누기')}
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
          <LiveInput value={t.name} label="할 일 이름" autoFocus onCommit={(v) => apply(setTaskName(plan.text, t.lineIndex, v))} onEnter={() => setSheet(null)} /></label>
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
      </div>
    </Sheet>;
  }

  function addTaskSheet(idx: number) {
    const ph = view.phases[idx];
    if (!ph) return null;
    return <Sheet title={(ph.title || '이 단계') + '에 할 일 추가'} onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-add-sheet="">
        <div className={s.addRow}>
          <input ref={sheetAddRef} type="text" aria-label="할 일" placeholder={ph.tasks.length ? '다음 할 일' : '예: 강의노트 정리'} autoComplete="off" autoFocus enterKeyHint="enter"
            onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); addOne(sheetAddRef.current, idx); } }}
            onPaste={onPasteInto(idx)} />
          <button type="button" className={s.addBtn} onClick={() => addOne(sheetAddRef.current, idx)} data-plan-add-button="">추가</button>
        </div>
        {view.kind !== 'calendar' && view.kind !== 'repeat' && <div className={s.row} role="group" aria-label="날짜 (고르지 않아도 돼요)">
          {taskChips(view.kind).map((chip) => {
            const d = view.kind === 'none' ? null : chipDate(chip, ph.ownDate ?? view.anchorDate);
            return <button type="button" key={chip} className={s.dateChip} aria-pressed={addToken === chip}
              onClick={() => setAddToken(addToken === chip ? null : chip)}>{chip}{d && <small>{shortDate(d)}</small>}</button>;
          })}
        </div>}
        {view.kind === 'calendar' && <div className={s.row}>
          <select aria-label="월" value={parseCalendarToken(addToken)?.month ?? ''} onChange={(e) => setAddToken(e.target.value ? calendarToken(Number(e.target.value), parseCalendarToken(addToken)?.day ?? 0) : null)}>
            <option value="">월 고르기</option>{MONTHS.map((m) => <option key={m} value={m}>{m}월</option>)}</select>
          <select aria-label="일" value={parseCalendarToken(addToken)?.day ?? 0} disabled={!addToken}
            onChange={(e) => { const c = parseCalendarToken(addToken); if (c) setAddToken(calendarToken(c.month, Number(e.target.value))); }}>
            <option value={0}>그 달 전체</option>{Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}일</option>)}</select>
        </div>}
        {ph.tasks.length > 0 && <p className={s.hint}>이 단계 할 일 {ph.tasks.length}개 · 다 넣었으면 닫기를 눌러 주세요.</p>}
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
          <LiveInput value={ph.name} label="단계 이름" autoFocus onCommit={(v) => apply(setPhaseName(plan.text, ph.lineIndex, v))} onEnter={() => setSheet(null)} /></label>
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
      </div>
    </Sheet>;
  }

  function addPhaseSheet() {
    return <Sheet title={hasNamedPhases ? '단계 추가' : '단계로 나누기'} onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-phase-form="">
        <label className={s.fieldLabel} htmlFor="plan-phase-name">단계 이름
          <input ref={phaseNameRef} id="plan-phase-name" type="text" autoComplete="off" autoFocus placeholder="예: 운영체제, 1주차"
            onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); addPhaseNow(); } }} /></label>
        {(view.kind === 'date' || view.kind === 'none') && <label className={s.fieldLabel}>{view.phaseDateLabel} (고르지 않아도 돼요)
          <input type="date" value={phaseDate ?? ''} onChange={(e) => setPhaseDate(isIsoDate(e.target.value) ? e.target.value : null)} /></label>}
        {!hasNamedPhases && view.taskCount > 0 && <p className={s.hint}>지금까지 적은 할 일은 이 단계에 들어가요.</p>}
        <div className={s.row}><button type="button" className={s.addBtn} onClick={addPhaseNow}>단계 추가</button></div>
      </div>
    </Sheet>;
  }

  function metaSheet(focus: 'title' | 'kind') {
    return <Sheet title="계획 정보" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-meta="">
        <label className={s.fieldLabel} htmlFor="plan-title-sheet">계획 이름
          <LiveInput id="plan-title-sheet" big value={view.title} label="계획 이름" placeholder="예: 기말고사 준비" autoFocus={focus === 'title'}
            onCommit={(v) => apply(setTitle(plan.text, v))} onEnter={() => setSheet(null)} /></label>
        <div className={s.fieldLabel} role="group" aria-label="날짜 방식">날짜 방식
          <div className={s.kindList}>{KIND_CHIPS.map((k) => <button type="button" key={k.kind} className={s.kindItem} aria-pressed={view.kind === k.kind}
            onClick={() => {
              if (view.kind === k.kind) return;
              apply(setKind(plan.text, k.kind, k.kind === 'date' && view.doc.anchor.kind === 'date' && !/시작/.test(view.doc.anchor.label) ? view.doc.anchor.label : ''));
              setShapeState('todo');
            }}><span className={s.kindMain}>{k.label}</span><span className={s.kindSub}>{k.sub}</span></button>)}</div>
        </div>
      </div>
    </Sheet>;
  }

  // A past repeat put on a day keeps its rule and length from there; the row says where it really starts and ends.
  const movedLine = (m: MovedRepeat, day: string) => {
    const at = (d: string) => shortDateWeekday(d) + (m.period ? ' 주' : '');
    const from = (!m.period && m.first !== day ? '다음 회차 ' : '') + at(m.first);
    return m.count === 1 ? from + ' 한 번' : from + '부터 ' + at(m.last) + '까지 · ' + m.count + '번';
  };
  // v7.8 넣기 전 확인 (예시에서 넣기; 공개 Flow 가져오기도 같은 put-choices를 쓴다). The rows only change a copy of the plan
  // text and date when "할 일 N개 넣기" is pressed (applyPutChoices); closing the sheet changes nothing.
  const weekRowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  function putSheet() {
    const pv = putPreview(plan, choices, today);
    const set = (next: Partial<PutChoices>) => setChoices({ ...choices, ...next });
    const rows: ReactNode[] = [];

    // 반복: 주 N회 tasks (an example only; one's own plan sets this in the 반복 sheet).
    const weekly = edit ? [] : weeklyPicks(view);
    if (weekly.length) {
      const now = weekly.map((w) => {
        const c = choices.week[w.task.lineIndex];
        return { w, mode: c?.mode ?? w.mode, days: c ? [...c.days] : w.days };
      });
      const modes = new Set(now.map((x) => x.mode));
      const mode: WeekMode | 'mixed' = modes.size === 1 ? [...modes][0] : 'mixed';
      const counts = [...new Set(now.map((x) => x.w.count))];
      const label = counts.length === 1 ? '주 ' + counts[0] + '회 할 일' + (now.length > 1 ? ' ' + now.length + '개' : '') : '주마다 하는 할 일 ' + now.length + '개';
      const words = (x: (typeof now)[number]) => x.w.task.title + ' ' + x.w.task.name + ' ' + view.title;
      const daysFor = (x: (typeof now)[number], all: typeof now) => {
        if (x.days.length) return x.days;
        const mate = all.find((y) => y !== x && y.w.count === x.w.count && y.mode === 'days' && y.days.length);
        return mate ? mate.days : exampleWeekdays(x.w.count, words(x));
      };
      const setModes = (pick: (x: (typeof now)[number]) => WeekMode) => {
        const week: Record<number, { mode: WeekMode; days: readonly number[] }> = { ...choices.week };
        const next = now.map((x) => ({ ...x, mode: pick(x) }));
        for (const x of next) week[x.w.task.lineIndex] = { mode: x.mode, days: x.mode === 'days' ? daysFor(x, next.filter((y) => y.mode === 'days')) : x.days };
        set({ week });
      };
      const pressDay = (count: number, day: number) => {
        const group = now.filter((x) => x.w.count === count && x.mode === 'days');
        if (!group.length) return;
        const days = toggleDay(group[0].days, day, count);
        const week = { ...choices.week };
        for (const x of group) week[x.w.task.lineIndex] = { mode: 'days', days };
        set({ week });
      };
      const after = weeklyPicks(pv.view);
      const entries = after.reduce((n, w) => {
        const it = pv.model.items.find((i) => i.lineIndex === w.task.lineIndex);
        return n + (it ? it.dates.length : 0);
      }, 0);
      const weeks = after.reduce((n, w) => n + w.weeks, 0);
      const why = mode === 'any'
        ? weeks + '주 동안 주마다 한 건씩 들어가서 달력에 ' + entries + '번이에요. ' + (counts.length === 1 ? '그 주 안에 ' + counts[0] + '번 하면 돼요.' : '그 주 안에 정한 횟수만큼 하면 돼요.')
        : mode === 'days' ? '고른 요일마다 따로 들어가서 달력에 ' + entries + '번이에요' + (counts.length === 1 ? ' (주 ' + counts[0] + '번 × ' + weeks + '주).' : '.')
        : '할 일마다 다르게 골랐어요. 달력에 ' + entries + '번 들어가요.';
      rows.push(<div key="wk" className={s.putRow} data-plan-put-week={mode}>
        <p className={s.putHead}><span>{label}</span><span className={s.putVal}>달력에 {entries}번</span></p>
        <div className={s.pick2} role="group" aria-label={label + ' 넣는 방식'}>
          <button type="button" aria-pressed={mode === 'any'} onClick={() => setModes(() => 'any')}>주 안에 아무 때나</button>
          <button type="button" aria-pressed={mode === 'days'} onClick={() => setModes(() => 'days')}>요일 정하기</button>
        </div>
        {counts.map((count) => {
          const first = now.find((x) => x.w.count === count && x.mode === 'days');
          if (!first) return null;
          return <div key={count} ref={(el) => { weekRowRefs.current[count] = el; }}>
            {counts.length > 1 && <p className={s.groupLabel}>주 {count}회 요일</p>}
            <div className={s.weekdays} role="group" aria-label={'주 ' + count + '회 요일 ' + count + '개 고르기'}>{[1, 2, 3, 4, 5, 6, 7].map((d) =>
              <button type="button" key={d} aria-pressed={first.days.includes(d)} onClick={() => pressDay(count, d)}>{dayText([d])}</button>)}</div>
          </div>;
        })}
        <p className={s.pickNote} data-plan-put-why="">{why}</p>
        {now.length > 1 && <details className={s.putEach} data-plan-put-each="week">
          <summary>할 일마다 고르기</summary>
          {now.map((x) => <div key={x.w.task.lineIndex} className={s.putEachLine}>
            <span className={s.putEachName}>{x.w.task.title || x.w.task.name}<small>주 {x.w.count}회 · {x.w.weeks}주</small></span>
            <div className={s.pick2 + ' ' + s.pick2sm} role="group" aria-label={(x.w.task.title || x.w.task.name) + ' 넣는 방식'}>
              <button type="button" aria-pressed={x.mode === 'any'} onClick={() => setModes((y) => (y === x ? 'any' : y.mode))}>아무 때나</button>
              <button type="button" aria-pressed={x.mode === 'days'} onClick={() => {
                setModes((y) => (y === x ? 'days' : y.mode));
                // The weekday row sits above, once per count (v7.8); bring it into view so the choice is not missed.
                requestAnimationFrame(() => weekRowRefs.current[x.w.count]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
              }}>요일</button>
            </div>
          </div>)}
        </details>}
      </div>);
    }

    // 단계 기간: "N개월 전" phases (an example only).
    const months = edit ? [] : monthPicks(view);
    if (months.length) {
      const spans = months.map((m) => choices.span[m.phase.lineIndex] ?? m.weeks);
      const same = spans.every((v) => v === spans[0]);
      const one = months.length === 1;
      const tokName = (m: (typeof months)[number]) => phaseSpanToken(m.phase.token ?? '', 0) || '그 단계';
      // The same phases in the same order once the choices are written (the date word, and so the phase's key, changes).
      const after = monthPicks(pv.view);
      const rangeOf = (m: (typeof months)[number]) => {
        const r = after[months.indexOf(m)]?.phase.range;
        return r ? rangeText(r.start, r.end, view.kind) : '';
      };
      const label = one ? '‘' + tokName(months[0]) + '’ 단계 기간' : '‘몇 개월 전’ 단계 ' + months.length + '개 기간';
      const setSpan = (lines: number[], weeks: number) => {
        const span = { ...choices.span };
        for (const l of lines) span[l] = weeks;
        set({ span });
      };
      rows.push(<div key="span" className={s.putRow} data-plan-put-span={same ? spans[0] : 'mixed'}>
        <p className={s.putHead}><label htmlFor="plan-put-span">{label}</label>
          <span className={s.putVal}>{one ? rangeOf(months[0]) : same ? (spans[0] ? '그날부터 ' + spans[0] + '주' : '그 달 안에') : '단계마다 다름'}</span></p>
        <select id="plan-put-span" value={same ? String(spans[0]) : ''} onChange={(e) => { if (e.target.value !== '') setSpan(months.map((m) => m.phase.lineIndex), Number(e.target.value)); }}>
          {!same && <option value="" disabled>단계마다 다르게 골랐어요</option>}
          <option value="0">그 달 안에{one ? ' (' + rangeText(months[0].month.start, months[0].month.end, view.kind) + ')' : ' (모두)'}</option>
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{one ? shortDate(months[0].day) : '그날'}부터 {n}주</option>)}
        </select>
        {!one && <details className={s.putEach} data-plan-put-each="span">
          <summary>단계마다 고르기</summary>
          {months.map((m, i) => <div key={m.phase.lineIndex} className={s.putEachLine}>
            <label className={s.putEachName} htmlFor={'plan-put-span-' + m.phase.lineIndex}>{tokName(m)}<small>{rangeOf(m)}</small></label>
            <select id={'plan-put-span-' + m.phase.lineIndex} value={spans[i]} onChange={(e) => setSpan([m.phase.lineIndex], Number(e.target.value))}>
              <option value={0}>그 달 안에 ({rangeText(m.month.start, m.month.end, view.kind)})</option>
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{shortDate(m.day)}부터 {n}주</option>)}
            </select>
          </div>)}
        </details>}
      </div>);
    }

    // 이미 지난 할 일.
    const pn = pv.pastBefore.length;
    let bad = false;
    if (pn) {
      const rep = isRepeatPlan(view);
      const mode = pv.pastMode;
      const limit = pastStepLimit(pv.request);
      const derived = (id: string): PastChoice => mode === 'each' ? choices.pastEach[id] ?? { action: 'today' }
        : mode === 'done' ? { action: 'done' } : mode === 'skip' ? { action: 'omit' } : { action: 'today' };
      const setEach = (id: string, c: PastChoice) => set({ past: 'each', pastEach: { ...Object.fromEntries(pv.pastBefore.map((st) => [st.id, derived(st.id)])), [id]: c } });
      bad = mode === 'each' && pv.pastBefore.some((st) => { const c = derived(st.id); return c.action === 'date' && (!c.day || c.day < today || (limit !== null && c.day > limit)); });
      const options: [PastMode, string][] = [
        ...(rep ? [['restart', '계획 시작을 이번 주로 (순서 유지)'] as [PastMode, string]] : []),
        ['today', '지난 할 일은 오늘로'], ['done', '지난 할 일은 했어요로'], ['skip', '지난 할 일은 빼고 넣기'],
      ];
      const note = mode === 'restart'
        ? '넣으면 시작하는 날이 ' + shortDate(pv.anchorAfter ?? today) + '(이번 주 월요일)로 바뀌어요. 지금은 ' + shortDate(pv.anchorBefore ?? today) + '이고, 닫으면 그대로예요. 단계 순서와 간격은 그대로예요.'
        : mode === 'today' ? pn + '개가 오늘 할 일로 들어가요.' + (rep ? ' 1~2주차와 3~4주차처럼 나뉜 반복은 같은 주에 겹쳐요.' : '')
        : mode === 'done' ? pn + '개는 했어요 표시로 들어가요.'
        : mode === 'skip' ? pn + '개는 빼고 넣어요.'
        : '할 일마다 다르게 골랐어요.';
      rows.push(<div key="past" className={s.putRow} data-plan-past={mode}>
        <p className={s.putHead}><label htmlFor="plan-put-past">이미 지난 할 일 {pn}개</label><span className={s.putVal}>{rep ? '반복 계획' : '기준 날 계획'}</span></p>
        <select id="plan-put-past" value={mode === 'each' ? '' : mode} onChange={(e) => { if (e.target.value) set({ past: e.target.value as PastMode, pastEach: {} }); }}>
          {mode === 'each' && <option value="" disabled>할 일마다 다르게 골랐어요</option>}
          {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        <p className={s.pickNote} data-plan-past-note="">{note}</p>
        <details className={s.putEach} data-plan-put-each="past" open={mode === 'each' || undefined}>
          <summary>할 일마다 고르기</summary>
          {pv.pastBefore.map((st) => {
            const c = derived(st.id);
            const day = c.action === 'today' ? today : c.action === 'date' && c.day && isIsoDate(c.day) ? c.day : null;
            const moved = st.repeat && day && mode !== 'restart' ? movedRepeat(pv.request, st.id, day) : null;
            return <div key={st.id} className={s.pastRow}>
              <span className={s.pastTitle}>{st.title}<small>{rangeText(st.date, st.date, view.kind)}</small>
                {moved && <small data-plan-past-moved="">{movedLine(moved, day!)}</small>}</span>
              <select aria-label={st.title + ' 지난 일 처리'} value={c.action} onChange={(e) => {
                const action = e.target.value as PastChoice['action'];
                setEach(st.id, action === 'date' ? { action, day: today } : { action });
              }}><option value="today">오늘로</option><option value="date" disabled={limit !== null && limit < today}>날짜 고르기</option>
                <option value="done">했어요</option><option value="omit">빼기</option></select>
              {c.action === 'date' && <input type="date" aria-label={st.title + ' 둘 날짜'} value={c.day ?? ''} min={today} max={limit ?? undefined}
                onChange={(e) => setEach(st.id, { action: 'date', day: e.target.value })} />}
            </div>;
          })}
          {bad && <p className={s.hint} role="status">고른 날짜를 다시 봐 주세요. 오늘부터{limit ? ' ' + rangeText(limit, limit, view.kind) + '까지' : ''} 고를 수 있어요.</p>}
        </details>
      </div>);
    }

    const changed = choices.past !== null || applyPutChoices(plan, { ...choices, past: 'today' }, today).text !== plan.text;
    const go = () => {
      // The plan's date (계획 시작을 이번 주로) and the copy with the choices become this plan's only now, as it goes in.
      const applied = applyPutChoices(plan, choices, today);
      const request = pv.request;
      setSheet(null);
      if (applied.text !== plan.text || applied.anchorDate !== plan.anchorDate) {
        p.onChange({ ...plan, text: applied.text, anchorDate: applied.anchorDate, on: [...applied.on], picks: { ...applied.picks } });
      }
      p.onInsert(request);
    };
    return <Sheet title="넣기 전 확인" onClose={() => setSheet(null)}>
      <div className={s.sheetBody} data-plan-put="">
        <div>
          <p className={s.putSum} data-plan-put-sum={pv.tasks + '/' + pv.calendar}>할 일 {pv.tasks}개 · 달력에 {pv.calendar}번</p>
          {!edit && <p className={s.pickNote}>{changed ? '바꾼 대로 들어가요. 만든 사람의 계획은 그대로예요.' : '만든 사람이 정한 대로 들어가요. 바꾸면 내 FlowMe에만 적용돼요.'}</p>}
        </div>
        {rows}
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
              onCommit={(v) => apply(setTitle(plan.text, v))} onEnter={() => addRef.current?.focus()} /></label>
          <div className={s.pasteBar}><span>적어 둔 글이 있나요?</span>
            <button type="button" className={s.link} onClick={() => p.onText?.(true)} data-plan-paste="">붙여 넣기</button></div>
        </div> : <div className={s.editHead}>
          <button type="button" className={s.titleBtn} onClick={() => setSheet({ type: 'meta', focus: 'title' })} aria-label="계획 이름 고치기" data-plan-title="">
            <span className={s.titleText}>{view.title || '제목 없는 계획'}</span><span className={s.titleCue}>고치기</span></button>
          {chipRow}
        </div>}

        {dateRow}
        {choiceRows}

        {fresh ? <div className={s.freshBody}>
          {view.loose.length > 0 && <div className={s.looseList}>{view.loose.map(taskRow)}</div>}
          {inlineAdd('할 일')}
          {splitButton('+ 단계로 나누기')}
        </div> : <PlanPreview model={model} shape={shape} onShape={setShape} todo={todo}
          hint={edit && shape !== 'todo' ? '할 일 모양으로 바꾸면 고칠 수 있어요.' : null} />}

        {!edit && p.example?.check && <p className={s.note}>몇몇 내용은 아직 확인하는 중이에요. 기관·회사 안내를 한 번 더 봐 주세요.</p>}
      </div>
    </main>
    <div className={s.bottom}><div className={s.bottomIn}>
      {p.done ? <div className={s.donePill} role="status" data-plan-done={p.done.count}>
        <span>할 일 {p.done.count}개 넣었어요 · <button type="button" className={s.doneUndo} onClick={p.done.undo}>되돌리기</button></span>
        <button type="button" className={s.doneCopy} onClick={p.onCopy}>계획 글 복사</button>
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
    {sheet?.type === 'addTask' && addTaskSheet(sheet.phase)}
    {sheet?.type === 'phase' && (() => { const ph = view.phases.find((x) => x.lineIndex === sheet.line); return ph ? phaseSheet(ph) : null; })()}
    {sheet?.type === 'addPhase' && addPhaseSheet()}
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
