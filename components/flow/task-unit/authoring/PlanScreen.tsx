'use client';
/**
 * The finished view of a plan, used for an example (예시 보기: date field, ⋯ 지우기 with undo, 선택 toggles, 내 달력에 N개
 * 넣기) and for writing one (직접 만들기 / 고쳐서 쓰기: name, tasks in order, date chips, phases and phase dates, one repeat
 * sheet, details, autosave). Every change is a line edit of the plan text (plan-doc), so nothing else moves.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { MONTHS, calendarToken, chipDate, parseCalendarToken, phaseChips, sameToken, taskChips } from '../../../../lib/flow/task-unit/authoring/plan-chips';
import { dateWords, isIsoDate, isWholeMonth, longDate, shortDate, shortDateWeekday, weekdayName } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import {
  addPhase, addTask, deletePhaseLine, deleteTask, looksStructured, moveTask, normalizeText, pastedTaskNames, setKind,
  setPhaseName, setPhaseOptional, setPhaseToken, setTaskName, setTaskOptional, setTaskToken, setTitle, splitLines, type PlanKind,
} from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { buildPlanView, type PlanView, type PlanWhen, type ViewPhase, type ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import { planToFlowDraft, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import { composingKey } from './ime';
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
};

type Editing = { type: 'task' | 'phase'; line: number } | null;
type SheetState =
  | { type: 'repeat' | 'detail' | 'taskMenu'; line: number }
  | { type: 'topMenu' }
  | { type: 'pasteAsk'; text: string }
  | null;

const KIND_CHIPS: { kind: PlanKind; label: string }[] = [
  { kind: 'none', label: '순서만' }, { kind: 'date', label: '정해진 날' }, { kind: 'repeat', label: '반복' }, { kind: 'calendar', label: '매년' },
];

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

function whenText(w: PlanWhen): { main: string; sub: string | null; none?: boolean } {
  switch (w.kind) {
    case 'day': return { main: shortDateWeekday(w.date), sub: w.relative };
    case 'range':
      return isWholeMonth(w.start, w.end) ? { main: Number(w.start.slice(5, 7)) + '월 중', sub: null }
        : w.start === w.end ? { main: shortDateWeekday(w.start), sub: null } : { main: shortDate(w.start) + '~' + shortDate(w.end), sub: '이 사이에' };
    case 'repeat': return { main: w.dates.length + '회', sub: shortDate(w.start) + '~' + shortDate(w.end) };
    case 'weekly': return { main: '주 ' + w.count + '회', sub: w.weeks + '주 동안' };
    case 'none': return { main: '날짜 없음', sub: null, none: true };
    default: return { main: '', sub: null };
  }
}

function repeatLine(t: ViewTask): string | null {
  const w = t.when;
  const time = t.details.find((d) => d.key === 'time')?.value;
  let head: string | null = null;
  if (w.kind === 'weekly') {
    head = '주 ' + w.count + '회' + (w.weekdays?.length ? ' · ' + w.weekdays.map(weekdayName).join('·') : '') + ' · ' + w.weeks + '주';
  } else if (w.kind === 'repeat') {
    head = (w.pattern || '반복') + ' · ' + Math.max(1, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 86_400_000 / 7)) + '주';
  }
  return head ? head + (time ? ' · ' + time : '') : null;
}

function TaskDetails({ t }: { t: ViewTask }) {
  const rep = repeatLine(t);
  const first: string[] = [];
  const rest: string[] = [];
  for (const d of t.details) {
    if (d.kind !== 'field' || !d.key) continue;
    if (d.key === 'repeat') continue;
    if (d.key === 'time') { if (!rep) first.push(d.value); continue; }
    if (d.key === 'place') first.push(d.value);
    else if (d.key === 'alarm') first.push('알림 ' + d.value);
    else if (d.key === 'due') first.push('마감 ' + d.value);
    else rest.push(d.label + ' ' + d.value);
  }
  const memos = t.details.filter((d) => d.kind === 'memo');
  const cautions = t.details.filter((d) => d.kind === 'caution');
  const checks = t.details.filter((d) => d.kind === 'check');
  return <>
    {rep && <span className={s.detail}>{rep}</span>}
    {first.length > 0 && <span className={s.detail}>{first.join(' · ')}</span>}
    {rest.map((line, i) => <span key={'r' + i} className={s.detail}>{line}</span>)}
    {memos.map((d) => <span key={d.lineIndex} className={s.detail}>{d.value}</span>)}
    {cautions.map((d) => <span key={d.lineIndex} className={s.detailWarn}>주의: {d.value}</span>)}
    {checks.map((d) => <span key={d.lineIndex} className={s.detail}>☐ {d.value}</span>)}
  </>;
}

function OptToggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return <button type="button" className={s.toggle} aria-pressed={on} aria-label={label + (on ? ' 넣기 켜짐' : ' 넣기 꺼짐')} onClick={onToggle}>
    <i aria-hidden="true" />선택</button>;
}

export function PlanScreen(p: Props) {
  const { mode, plan, today } = p;
  const edit = mode === 'edit';
  const view = useMemo(() => buildPlanView(plan.text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks }), [plan, today]);
  const [editing, setEditing] = useState<Editing>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [addToken, setAddToken] = useState<string | null>(null);
  const [phaseForm, setPhaseForm] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const addRef = useRef<HTMLInputElement>(null);
  const phaseNameRef = useRef<HTMLInputElement>(null);
  const [phaseDate, setPhaseDate] = useState<string | null>(null);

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
  const allTasks = [...view.loose, ...view.phases.flatMap((ph) => ph.tasks)];
  const taskAt = (line: number) => allTasks.find((t) => t.lineIndex === line);
  const phaseOf = (t: ViewTask) => view.phases.find((ph) => ph.tasks.includes(t)) ?? null;
  const anchorFor = (t: ViewTask) => phaseOf(t)?.ownDate ?? view.anchorDate;
  const targetPhase = view.phases.length ? view.phases[target !== null && target < view.phases.length ? target : view.phases.length - 1] : null;

  /** Applies an edit that may first need the plan to become a 정해진 날 plan (a date chip in a 순서만 plan). */
  const withDateKind = (text: string, line: number): { text: string; line: number } => {
    if (view.kind !== 'none') return { text, line };
    const before = splitLines(text).length;
    const next = setKind(text, 'date');
    return { text: next, line: line + splitLines(next).length - before };
  };

  const add = () => {
    const el = addRef.current;
    const name = el?.value.trim();
    if (!el || !name) return;
    let text = plan.text;
    if (addToken && view.kind === 'none') text = setKind(text, 'date');
    const phaseIdx = targetPhase ? view.phases.indexOf(targetPhase) : -1;
    const phases = phaseIdx >= 0 ? buildPlanView(text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks }).phases : [];
    const where = phaseIdx >= 0 && phases[phaseIdx] ? { phaseLine: phases[phaseIdx].lineIndex } : {};
    apply(addTask(text, addToken ? addToken + ' ' + name : name, where).text);
    el.value = '';
    setAddToken(null);
    el.focus();
  };
  const addMany = (names: string[]) => {
    let text = plan.text;
    for (const name of names) {
      const phases = buildPlanView(text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks }).phases;
      const ph = targetPhase ? phases[view.phases.indexOf(targetPhase)] : undefined;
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
    const count = buildPlanView(text, { today, anchorDate: plan.anchorDate, on: plan.on, picks: plan.picks }).phases.length;
    setTarget(count - 1);
    setPhaseForm(false);
    setPhaseDate(null);
    addRef.current?.focus();
  };

  // "내 달력에 넣기": the plan as shown becomes the import draft (to-flow-draft.ts); PlanAuthoring puts it via FlowAccess.putPlan.
  const insert = () => p.onInsert(planToFlowDraft(view));
  const n = view.entryCount;
  const kindLabel = view.kind === 'repeat' ? '시작하는 날' : view.anchorLabel;
  const dated = view.kind === 'date' || view.kind === 'repeat';

  // Tapping outside an open editor closes it (what was typed is already saved).
  const onMainDown = (e: ReactPointerEvent) => {
    if (!editing) return;
    const el = e.target as Element;
    if (el.closest('[data-edit-card]') || el.closest('[data-edit-open]')) return;
    setEditing(null);
  };

  const taskRow = (t: ViewTask, i: number) => {
    const w = whenText(t.when);
    const open = edit && editing?.type === 'task' && editing.line === t.lineIndex;
    return <div key={t.lineIndex} className={s.task} data-order={view.kind === 'none'} data-off={!t.included} data-plan-task={t.lineIndex}>
      {view.kind === 'none' ? <span className={s.num}>{i + 1}.</span>
        : <span className={s.when} data-none={!!w.none}>{w.main}{w.sub && <small>{w.sub}</small>}</span>}
      <div className={s.taskMain}>
        {edit ? <button type="button" className={s.taskMain} data-edit-open="" aria-expanded={open}
          onClick={() => { setEditing(open ? null : { type: 'task', line: t.lineIndex }); setDateOpen(false); }}>
          <span className={s.taskTitle}>{t.title || t.name || '(이름 없음)'}</span><TaskDetails t={t} /></button>
          : <><span className={s.taskTitle}>{t.title || t.name}</span><TaskDetails t={t} /></>}
        {t.optional && <span><OptToggle on={t.included} label={t.title} onToggle={() => toggle(t.optionKey)} /></span>}
      </div>
      <button type="button" className={s.rowMore} aria-label={(t.title || t.name) + ' 메뉴'} data-edit-open=""
        onClick={() => setSheet({ type: 'taskMenu', line: t.lineIndex })}>⋯</button>
      {open && renderTaskEditor(t)}
    </div>;
  };

  function renderTaskEditor(t: ViewTask) {
    const anchor = anchorFor(t);
    const cal = parseCalendarToken(t.token);
    const setToken = (token: string | null) => {
      const next = token ? withDateKind(plan.text, t.lineIndex) : { text: plan.text, line: t.lineIndex };
      apply(setTaskToken(next.text, next.line, token));
      setEditing({ type: 'task', line: next.line });
    };
    return <div className={s.editCard} data-edit-card="" data-plan-task-editor="">
      <LiveInput value={t.name} label="할 일 이름" autoFocus onCommit={(v) => apply(setTaskName(plan.text, t.lineIndex, v))} onEnter={() => setEditing(null)} />
      <div className={s.row}>
        <button type="button" className={s.tool} aria-expanded={dateOpen} onClick={() => setDateOpen(!dateOpen)}>날짜{t.token ? ' · ' + t.token : ''}</button>
        {view.kind !== 'none' && view.kind !== 'calendar' && <button type="button" className={s.tool} onClick={() => setSheet({ type: 'repeat', line: t.lineIndex })}>반복</button>}
        <button type="button" className={s.tool} onClick={() => setSheet({ type: 'detail', line: t.lineIndex })}>세부 정보</button>
        <button type="button" className={s.tool + ' ' + s.danger} onClick={() => {
          setEditing(null);
          applyWithUndo(deleteTask(plan.text, t.lineIndex), '할 일을 지웠어요.');
        }}>지우기</button>
      </div>
      {dateOpen && (view.kind === 'calendar'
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
            <label className={s.field}><span className={s.sr}>날짜 고르기</span>
              <DateInput label="날짜 고르기" value={t.when.kind === 'day' ? t.when.date : null}
                onCommit={(v) => setToken(dateWords(v, anchor ?? view.anchorDate))} /></label>
            {t.token && <button type="button" className={s.link} onClick={() => setToken(null)}>날짜 빼기</button>}
          </div>)}
    </div>;
  }

  function renderPhaseEditor(ph: ViewPhase) {
    const idx = view.phases.indexOf(ph);
    const chips = phaseChips(view.kind);
    const setTok = (token: string | null, last = false) => {
      const next = token ? withDateKind(plan.text, ph.lineIndex) : { text: plan.text, line: ph.lineIndex };
      apply(setPhaseToken(next.text, next.line, token, last));
      setEditing({ type: 'phase', line: next.line });
    };
    return <div className={s.editCard} data-edit-card="" data-plan-phase-editor="">
      <LiveInput value={ph.name} label="단계 이름" autoFocus onCommit={(v) => apply(setPhaseName(plan.text, ph.lineIndex, v))} onEnter={() => setEditing(null)} />
      {(view.kind === 'date' || view.kind === 'none') && <label className={s.field}>{view.phaseDateLabel} (고르지 않아도 돼요)
        <div className={s.dateField}><DateInput label={view.phaseDateLabel} value={ph.ownDate}
          onCommit={(v) => setTok(dateWords(v, view.anchorDate), true)} />
          {ph.ownDate && <button type="button" className={s.link} onClick={() => setTok(null)}>날짜 빼기</button>}</div></label>}
      {view.kind === 'calendar'
        ? <div className={s.row}><select aria-label="단계의 달" value={parseCalendarToken(ph.token)?.month ?? ''}
            onChange={(e) => setTok(e.target.value ? Number(e.target.value) + '월' : null)}>
            <option value="">달 고르기</option>{MONTHS.map((m) => <option key={m} value={m}>{m}월</option>)}</select></div>
        : !ph.ownDate && <div className={s.row}>{chips.map((chip) => <button type="button" key={chip} className={s.dateChip}
            aria-pressed={sameToken(ph.token, chip)} onClick={() => setTok(sameToken(ph.token, chip) ? null : chip)}>{chip}</button>)}</div>}
      <div className={s.row}>
        <button type="button" className={s.tool} onClick={() => { setTarget(idx); setEditing(null); addRef.current?.focus(); }}>여기에 할 일 더하기</button>
        {!ph.choice && <button type="button" className={s.tool} aria-pressed={ph.optional}
          onClick={() => apply(setPhaseOptional(plan.text, ph.lineIndex, !ph.optional))}>{ph.optional ? '선택 풀기' : '선택으로 두기'}</button>}
        <button type="button" className={s.tool + ' ' + s.danger} onClick={() => {
          setEditing(null);
          applyWithUndo(deletePhaseLine(plan.text, ph.lineIndex), '단계를 지웠어요. 할 일은 남겼어요.');
        }}>단계 지우기</button>
      </div>
    </div>;
  }

  const phasePill = (ph: ViewPhase): string | null => {
    if (ph.ownDate) return shortDateWeekday(ph.ownDate);
    if (!ph.range) return null;
    if (isWholeMonth(ph.range.start, ph.range.end)) return Number(ph.range.start.slice(5, 7)) + '월';
    return ph.range.start === ph.range.end ? shortDateWeekday(ph.range.start) : shortDate(ph.range.start) + '~' + shortDate(ph.range.end);
  };

  const groupsShown = new Set<string>();
  const sheetTask = sheet && 'line' in sheet ? taskAt(sheet.line) : undefined;

  return <>
    <header className={s.top}>
      <button type="button" className={s.back} aria-label="뒤로" onClick={p.onBack}>‹</button>
      <h1>{edit ? '계획 만들기' : '예시'}</h1>
      {edit && p.saveState !== 'new' && <span className={s.badge} data-state={p.saveState} role="status" data-plan-save="">{p.saveState === 'failed' ? '저장 못 함' : '저장됨'}</span>}
      {edit && <button type="button" className={s.topBtn} onClick={() => p.onText?.(false)} data-plan-text-mode="">글로 쓰기</button>}
      <button type="button" className={s.back} aria-label="더 보기" onClick={() => setSheet({ type: 'topMenu' })}>⋯</button>
    </header>
    <main className={s.main} onPointerDown={onMainDown} data-plan-screen={mode}>
      <div className={s.wrap}>
        {edit ? <>
          <label className={s.field} htmlFor="plan-title">계획 이름
            <LiveInput id="plan-title" big value={view.title} label="계획 이름" placeholder="예: 기말고사 준비"
              onCommit={(v) => apply(setTitle(plan.text, v))} onEnter={() => addRef.current?.focus()} /></label>
          {view.taskCount === 0 && view.phases.length === 0 && <div className={s.pasteBar}>노션·메모장에 적어 둔 글이 있나요?
            <button type="button" className={s.link} onClick={() => p.onText?.(true)} data-plan-paste="">적어 둔 글 붙여 넣기</button></div>}
          <div className={s.kinds} role="group" aria-label="어떤 계획인가요">
            {KIND_CHIPS.map((k) => <button type="button" key={k.kind} className={s.chip} aria-pressed={view.kind === k.kind}
              onClick={() => { if (view.kind !== k.kind) apply(setKind(plan.text, k.kind, k.kind === 'date' && view.doc.anchor.kind === 'date' && !/시작/.test(view.doc.anchor.label) ? view.doc.anchor.label : '')); }}>
              {k.label}</button>)}
          </div>
        </> : <>
          <div className={s.titleRow}>
            <h2 className={s.planTitle}>{view.title}</h2>
            <button type="button" className={s.ghost} onClick={p.onEditExample} data-plan-edit-example="">고쳐서 쓰기</button>
          </div>
          {p.example?.desc && <p className={s.sub}>{p.example.desc}</p>}
          {p.example?.check && <p className={s.note}>몇몇 내용은 아직 확인하는 중이에요. 기관·회사 안내를 한 번 더 봐 주세요.</p>}
        </>}

        {dated && view.anchorDate && <label className={s.field}>{kindLabel}{edit ? '' : josaEul(kindLabel) + ' 바꿔 보세요'}
          <div className={s.dateField}><DateInput label={kindLabel} value={view.anchorDate} onCommit={(v) => p.onChange({ ...plan, anchorDate: v })} />
            <span className={s.sub}>{longDate(view.anchorDate)}</span></div></label>}
        {view.kind === 'calendar' && <p className={s.sub}>매년 그 달이 오면 할 일이 들어가요. 올해 지난 달은 내년으로 잡아요.</p>}
        {view.mixedPhaseDates && <p className={s.note}>단계 날짜가 먼저예요. {kindLabel}는 단계 날짜가 없는 할 일에만 쓰여요.</p>}

        <div className={s.body} data-plan-body="">
          {view.loose.length > 0 && <div className={s.phase}>{view.loose.map(taskRow)}</div>}
          {view.phases.map((ph) => {
            const group = ph.choice ? view.choiceGroups.find((g) => g.group === ph.choice) : undefined;
            const showGroup = group && !groupsShown.has(group.group);
            if (group) groupsShown.add(group.group);
            const open = edit && editing?.type === 'phase' && editing.line === ph.lineIndex;
            const pill = view.kind === 'none' ? null : phasePill(ph);
            return <section key={ph.lineIndex} className={s.phase} data-off={!ph.included} data-plan-phase={ph.lineIndex}>
              {showGroup && group && <div className={s.row} role="group" aria-label={group.group + ' 고르기'}>
                <span className={s.groupLabel}>{group.group} 고르기</span>
                {group.options.map((o) => <button type="button" key={o.optionKey} className={s.chip} aria-pressed={group.picked === o.optionKey}
                  onClick={() => p.onChange({ ...plan, picks: { ...plan.picks, [group.group]: o.optionKey } })}>{o.title}</button>)}
              </div>}
              <div className={s.phaseHead}>
                {edit ? <button type="button" className={s.phaseName} data-edit-open="" aria-expanded={open}
                  onClick={() => setEditing(open ? null : { type: 'phase', line: ph.lineIndex })}>{ph.title || '(이름 없는 단계)'}</button>
                  : <h3 className={s.phaseName}>{ph.title}</h3>}
                {pill && <span className={s.pill}>{pill}</span>}
                {ph.optional && <OptToggle on={ph.included} label={ph.title} onToggle={() => toggle(ph.optionKey)} />}
              </div>
              {open && renderPhaseEditor(ph)}
              {ph.tasks.map(taskRow)}
              {!ph.tasks.length && <p className={s.hint}>아직 할 일이 없어요.</p>}
            </section>;
          })}
          {view.taskCount === 0 && !view.phases.length && !edit && <p className={s.empty}>할 일이 없어요.</p>}
        </div>
        {view.kind !== 'none' && view.undatedCount > 0 && <p className={s.hint}>날짜 없는 할 일 {view.undatedCount}개는 폴더에만 들어가고 달력에는 넣지 않아요.</p>}

        {edit && <section className={s.editCard} data-plan-add="">
          <label className={s.field} htmlFor="plan-add">{targetPhase ? (targetPhase.title || '이 단계') + '에 할 일 적기' : '할 일 적기'}</label>
          <div className={s.addRow}>
            <input ref={addRef} id="plan-add" type="text" placeholder={view.taskCount ? '다음 할 일' : '예: 강의노트 정리'} autoComplete="off" enterKeyHint="enter"
              onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); add(); } }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (!pasted.trim().includes('\n')) return;
                e.preventDefault();
                if (looksStructured(pasted)) setSheet({ type: 'pasteAsk', text: pasted });
                else addMany(pastedTaskNames(pasted));
              }} />
            <button type="button" className={s.addBtn} onClick={add} data-plan-add-button="">추가</button>
          </div>
          {view.kind !== 'calendar' && view.kind !== 'repeat' && <div className={s.row} role="group" aria-label="날짜 (고르지 않아도 돼요)">
            {taskChips(view.kind).map((chip) => {
              const d = view.kind === 'none' ? null : chipDate(chip, targetPhase?.ownDate ?? view.anchorDate);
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
        </section>}

        {edit && (phaseForm ? <section className={s.editCard} data-edit-card="" data-plan-phase-form="">
          <label className={s.field} htmlFor="plan-phase-name">{view.phases.length ? '새 단계' : '단계로 나누기'}
            <input ref={phaseNameRef} id="plan-phase-name" type="text" autoComplete="off" autoFocus placeholder="예: 운영체제, 1주차"
              onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); addPhaseNow(); } }} /></label>
          {(view.kind === 'date' || view.kind === 'none') && <label className={s.field}>{view.phaseDateLabel} (고르지 않아도 돼요)
            <input type="date" value={phaseDate ?? ''} onChange={(e) => setPhaseDate(isIsoDate(e.target.value) ? e.target.value : null)} /></label>}
          {!view.phases.length && view.taskCount > 0 && <p className={s.hint}>지금까지 적은 할 일은 이 단계에 들어가요.</p>}
          <div className={s.row}><button type="button" className={s.addBtn} onClick={addPhaseNow}>단계 추가</button>
            <button type="button" className={s.tool} onClick={() => { setPhaseForm(false); setPhaseDate(null); }}>그만두기</button></div>
        </section> : <button type="button" className={s.split} onClick={() => setPhaseForm(true)} data-plan-split="">
          {view.phases.length ? '＋ 단계 더하기' : '＋ 단계로 나누기'}</button>)}
      </div>
    </main>
    <div className={s.bottom}><div className={s.bottomIn}>
      <button type="button" className={s.primary} disabled={!view.includedCount || p.inserting} onClick={insert} data-plan-insert={n}>
        {p.inserting ? '넣는 중…' : n > 0 ? '내 달력에 ' + n + '개 넣기' : '내 달력에 넣기'}</button>
    </div></div>

    {sheet?.type === 'topMenu' && <MenuSheet title="더 보기" onClose={() => setSheet(null)} items={[
      { label: '계획 글 복사', run: p.onCopy },
      ...(edit && p.onRemove ? [{ label: '이 계획 지우기', run: p.onRemove, danger: true }] : []),
    ]} />}
    {sheet?.type === 'taskMenu' && sheetTask && <MenuSheet title={sheetTask.title || sheetTask.name} onClose={() => setSheet(null)} items={[
      ...(edit ? [
        { label: '위로 옮기기', run: () => { setEditing(null); apply(moveTask(plan.text, sheetTask.lineIndex, -1)); } },
        { label: '아래로 옮기기', run: () => { setEditing(null); apply(moveTask(plan.text, sheetTask.lineIndex, 1)); } },
        { label: sheetTask.optional ? '선택 풀기' : '선택으로 두기 (넣을 때 고르기)', run: () => apply(setTaskOptional(plan.text, sheetTask.lineIndex, !sheetTask.optional)) },
      ] : []),
      { label: '지우기', danger: true, run: () => { setEditing(null); applyWithUndo(deleteTask(plan.text, sheetTask.lineIndex), '할 일을 지웠어요.'); } },
    ]} />}
    {sheet?.type === 'repeat' && sheetTask && <RepeatSheet task={sheetTask} view={view} text={plan.text}
      onApply={(text) => { apply(text); setSheet(null); }} onClose={() => setSheet(null)} />}
    {sheet?.type === 'detail' && sheetTask && <DetailSheet task={sheetTask} text={plan.text}
      onApply={(text) => apply(text)} onClose={() => setSheet(null)} />}
    {sheet?.type === 'pasteAsk' && <Sheet title="단계까지 그대로 넣을까요?" onClose={() => setSheet(null)}>
      <p className={s.sub}>붙여 넣은 글에 단계(## 제목이나 들여쓴 줄)가 있어요.</p>
      <div className={s.row}>
        <button type="button" className={s.addBtn} onClick={() => { pasteBlock(sheet.text); setSheet(null); }}>단계까지 그대로 넣기</button>
        <button type="button" className={s.tool} onClick={() => { addMany(pastedTaskNames(sheet.text)); setSheet(null); }}>할 일로만 넣기</button>
      </div>
    </Sheet>}
  </>;
}

/** "시작하는 날을" / "시험일을" / "출발일을" — 을/를 by the last syllable. */
function josaEul(word: string): string {
  const last = word.charCodeAt(word.length - 1) - 0xac00;
  return last >= 0 && last < 11172 && last % 28 !== 0 ? '을' : '를';
}

export type { PlanView };
