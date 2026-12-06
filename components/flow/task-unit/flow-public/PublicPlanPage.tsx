'use client';
/**
 * 공개 Flow 페이지 v4.2 (A 세로 타임라인; 사용자 승인 11/24 09:17). One plan text plus the page's own words (PublicInfo):
 * - first screen: title, small picture, one-liner, "기간 · 할 일 수 · 해 본 사람", who wrote it + "확인 필요" (→ 출처와
 *   주의), the steps as a vertical timeline that opens in place, [선택] steps in their own group, one button below;
 * - date screen: the plan's date, the same preview as 계획 만들기 (PlanPreview, 개발-C's engine, unchanged), 단계와 할
 *   일, 출처와 주의, "내 FlowMe에 할 일 N개 넣기";
 * - sheets: 출처와 주의, 로그인, 넣기 확인 (folder name, date, [선택] switches; the v7.8 넣기 전 확인 lines go in the
 *   data-put-choices slot once 개발-C's v7.8 is merged), 캘린더 파일, 넣은 뒤.
 * Before the visitor puts in a date the timeline speaks in relative words; once they do (date screen, 넣기 확인 or
 * ?anchor=) it shows real days, D-, 오늘, 지금 · 지남. Putting in hands `onPut` the plan's import request (PUT CONNECTION).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AlphaAuthConfig } from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import { calendarCountLine, shownDetails } from '../../../../lib/flow/task-unit/authoring/preview/model';
import { planToFlowDraft, type PlanImport } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import type { ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import {
  firstTask, introButton, isOn, phaseRows, publicPlan, publicTimeline, summaryLine, toggle,
  type PhaseRow, type PublicInfo, type Selection, type TimelineRow,
} from '../../../../lib/flow/task-unit/flow/public-plan';
import { PUBLIC_RESUME_KEY, keepResume, parseResume } from '../../../../lib/flow/task-unit/flow/public-put';
import { PlanPreview, SHAPES, isOutsideShape, runOutsideAction, shapeDef, type ShapeId } from '../authoring/preview/PlanPreview';
import { planAnchorName } from '../../../../lib/flow/task-unit/flow/anchor-fixed';
import { useFlowAccess } from './Access';
import { anchorQuestion } from './anchor-name';
import { PublicCover } from './PublicCover';
import s from './public-plan.module.css';
import { useSheet } from '../today/sheet-focus';

/** What 넣기 hands over: the import request of the plan as shown, and the choices that made it. */
export type PublicPut = { id: string; request: PlanImport; anchorDate: string | null; selection: Selection };
type Sheet = 'source' | 'login' | 'confirm' | 'ics' | 'done';
type Props = {
  text: string;
  info: PublicInfo;
  config: AlphaAuthConfig | null;
  /** The server's date (Asia/Seoul); the browser's own date replaces it after the first paint. */
  today: string;
  /** ?anchor=YYYY-MM-DD: the page opens with that date put in. */
  initialAnchor: string | null;
  /** PUT CONNECTION: 'put' when the plan went in, 'handoff' when it was only kept for the app to put in (dev route). */
  onPut: (put: PublicPut) => Promise<'put' | 'handoff'>;
};

const SHAPE_KEY = 'flowme-public-shape/v1';
const PUBLIC_SHAPES = SHAPES.filter((x) => x.id !== 'todo');
function loadShape(): ShapeId {
  try {
    const v = window.localStorage.getItem(SHAPE_KEY) as ShapeId | null;
    if (v && PUBLIC_SHAPES.some((x) => x.id === v)) return v;
  } catch { /* storage off */ }
  return 'flowme';
}
function browserToday(): string {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return <button type="button" className={s.sw} role="switch" aria-checked={on} aria-label={label} onClick={onToggle}><i /></button>;
}

export function TaskDetails({ task }: { task: ViewTask }) {
  // 주 안에 아무 때나 has no day, so no 시각 or 알림: the same model value as 계획 만들기 and what goes in (Codex 24e P2).
  const details = shownDetails(task);
  const warn = details.filter((d) => d.kind === 'caution');
  const fields = details.filter((d) => (d.kind === 'field' && d.key !== 'repeat') || d.kind === 'memo');
  const checks = details.filter((d) => d.kind === 'check');
  return <>
    {warn.map((d) => <div key={d.lineIndex} className={s.field} data-warn=""><span className={s.fLbl}>주의</span><span className={s.fVal}>{d.value}</span></div>)}
    {fields.map((d) => <div key={d.lineIndex} className={s.field}><span className={s.fLbl}>{d.kind === 'memo' ? '메모' : d.label}</span><span className={s.fVal}>{d.value}</span></div>)}
    {checks.length > 0 && <ul className={s.checks}>{checks.map((d, i) => <li key={d.lineIndex + ':' + i}>{d.value}</li>)}</ul>}
  </>;
}

export function PublicPlanPage({ text, info, config, today: serverToday, initialAnchor, onPut }: Props) {
  const { owner } = useFlowAccess(config);
  const [today, setToday] = useState(serverToday);
  const [anchorDate, setAnchorDate] = useState<string | null>(initialAnchor);
  const [dated, setDated] = useState(initialAnchor !== null);
  const [selection, setSelection] = useState<Selection>({ on: [], picks: {} });
  const [screen, setScreen] = useState<'intro' | 'date'>('intro');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [openPhase, setOpenPhase] = useState<string | null>(null);
  const [openTask, setOpenTask] = useState<number | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [shape, setShape] = useState<ShapeId>('flowme');
  const [folderName, setFolderName] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [put, setPut] = useState<{ count: number; folder: string; first: string; kind: 'put' | 'handoff' } | null>(null);
  const [putting, setPutting] = useState(false);
  const sheetTitle = useRef<HTMLHeadingElement>(null), sheetBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setShape(loadShape());
    const refresh = () => { if (document.visibilityState === 'visible') setToday(browserToday()); };
    refresh();
    window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  // The phone's back step leaves the date screen for the first screen, not the page.
  useEffect(() => {
    const pop = () => { setScreen('intro'); setSheet(null); };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  useEffect(() => { if (sheet) sheetTitle.current?.focus({ preventScroll: true }); }, [sheet]);
  // 부품 규칙 시트 (today/sheet-focus): the title above has focus; Tab stays inside and the sheet sits on the keyboard.
  useSheet(sheetBox, sheet);
  useEffect(() => {
    if (!sheet) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheet(null); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [sheet]);
  // Signing in (in the other tab) while 로그인 is open goes on to 넣기 확인.
  useEffect(() => { if (owner && sheet === 'login') setSheet('confirm'); }, [owner, sheet]);
  // Back on this page after signing in (총괄 11/24): the choices made before 넣기 come back and 넣기 확인 opens again.
  const [resuming, setResuming] = useState(false);
  useEffect(() => {
    let kept = null;
    try { kept = parseResume(window.localStorage.getItem(PUBLIC_RESUME_KEY), info.id, Date.now()); } catch { /* storage off */ }
    if (!kept) return;
    setAnchorDate(kept.anchorDate); setDated(kept.dated); setSelection({ on: kept.on, picks: kept.picks }); setFolderName(kept.folderName);
    setScreen('date'); setResuming(true);
    try { window.history.pushState({ ...(window.history.state ?? {}), flowmePublic: 'date' }, ''); } catch { /* no history */ }
  }, [info.id]);
  useEffect(() => {
    if (!resuming || !owner) return;
    setResuming(false); setSheet('confirm');
    try { window.localStorage.removeItem(PUBLIC_RESUME_KEY); } catch { /* storage off */ }
  }, [resuming, owner]);
  const openPut = () => {
    if (owner) { setSheet('confirm'); return; }
    try { keepResume(window.localStorage, { id: info.id, anchorDate, dated, on: [...selection.on], picks: { ...selection.picks }, folderName: folderName.trim() || view.title }); }
    catch { /* storage off: the login sheet still works in this tab */ }
    setSheet('login');
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const plan = useMemo(() => publicPlan(text, { today, anchorDate, on: selection.on, picks: selection.picks }), [text, today, anchorDate, selection]);
  const { view, model } = plan;
  const timeline = useMemo(() => publicTimeline(plan, dated, today), [plan, dated, today]);
  const introRows = useMemo(() => phaseRows(plan, timeline.dated, info.anchorShort), [plan, timeline.dated, info.anchorShort]);
  const datedRows = useMemo(() => phaseRows(plan, true, info.anchorShort), [plan, info.anchorShort]);
  const first = firstTask(model);
  const n = model.taskCount;
  const hasDate = (view.kind === 'date' || view.kind === 'repeat') && !!view.anchorDate;

  const setDate = (v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    setAnchorDate(v);
    setDated(true);
  };
  const toDate = () => {
    setScreen('date'); setOpenPhase(null); setOpenTask(null);
    // 매년 has no date to put in: seeing it in the calendar is what turns its first screen to the coming months.
    if (view.kind === 'calendar') setDated(true);
    try { window.history.pushState({ ...(window.history.state ?? {}), flowmePublic: 'date' }, ''); } catch { /* no history */ }
    window.scrollTo(0, 0);
  };
  const toIntro = () => {
    if ((window.history.state as { flowmePublic?: string } | null)?.flowmePublic === 'date') window.history.back();
    else setScreen('intro');
    window.scrollTo(0, 0);
  };
  const copyLink = async () => {
    setMenu(false);
    try { await navigator.clipboard.writeText(window.location.href); setToast('링크를 복사했어요.'); }
    catch { setToast('링크를 복사하지 못했어요. 주소 창에서 복사해 주세요.'); }
  };
  const doPut = async () => {
    if (putting || !n) return;
    const request = planToFlowDraft(view);
    const folder = folderName.trim() || view.title;
    setPutting(true);
    try {
      try { window.localStorage.removeItem(PUBLIC_RESUME_KEY); } catch { /* storage off */ }
      const kind = await onPut({ id: info.id, request: { ...request, folderName: folder }, anchorDate: view.anchorDate, selection });
      setPut({ count: n, folder, first: first ? first.when : '', kind });
      setSheet('done');
    } catch {
      setToast('넣지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally {
      setPutting(false);
    }
  };

  const sourceBody = <div className={s.src}>
    {info.source.warn && <p className={s.warnbox}>{info.source.warn}</p>}
    {info.source.where && <p>{info.source.where}</p>}
    {info.source.cited && <p data-public-cited="">출처: {info.source.cited.url
      ? <a href={info.source.cited.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{info.source.cited.label} ↗</a> : info.source.cited.label}</p>}
    {info.source.left && <p>{info.source.left}</p>}
    {info.source.checked && <p>{info.source.checked}</p>}
  </div>;

  // --- phases and tasks (the timeline's opened row, and 단계와 할 일 on the date screen) ----------------------------
  const phaseKey = (row: { phaseIndex: number | null }) => row.phaseIndex === null ? 'loose' : 'p' + row.phaseIndex;
  const phaseBody = (row: PhaseRow) => <div className={s.phBody}>
    {row.optional && row.phase && <div className={s.optRow}><span>이 단계도 넣기</span>
      <Switch on={isOn(selection, row.phase.optionKey)} label={row.name + ' 단계도 넣기'} onToggle={() => setSelection(toggle(selection, row.phase!.optionKey))} /></div>}
    {row.tasks.map(({ task, label, item }) => {
      const open = openTask === task.lineIndex;
      const on = (!row.optional || isOn(selection, row.phase!.optionKey)) && (!task.optional || isOn(selection, task.optionKey));
      const warn = task.details.some((d) => d.kind === 'caution');
      return <div key={task.lineIndex} className={s.task} data-off={on ? undefined : ''}>
        <button type="button" className={s.taskHd} aria-expanded={open} onClick={() => setOpenTask(open ? null : task.lineIndex)} data-public-task="">
          <span className={s.tkTxt}>{label && <span className={s.tkDate}>{label}</span>}<span className={s.tkTitle}>{item?.title ?? task.title}</span></span>
          {warn && <span className={s.tkWarn}>주의</span>}<span className={s.chev} aria-hidden="true" /></button>
        {open && <div className={s.taskBody}>
          {task.optional && <div className={s.optRow}><span>이 할 일도 넣기</span>
            <Switch on={isOn(selection, task.optionKey)} label={(item?.title ?? task.title) + ' 넣기'} onToggle={() => setSelection(toggle(selection, task.optionKey))} /></div>}
          <TaskDetails task={task} /></div>}
      </div>;
    })}
  </div>;

  const rowTag = (r: TimelineRow, inOptional: boolean): ReactNode => {
    if (inOptional) return null;
    if (r.state === 'now') return <span className={s.tag} data-kind="now">지금</span>;
    if (r.state === 'past') return <span className={s.tag} data-kind="past">지남</span>;
    return null;
  };
  const timelineRow = (r: TimelineRow, inOptional: boolean) => {
    const key = phaseKey(r), open = openPhase === key, tag = rowTag(r, inOptional);
    const body = introRows.find((x) => phaseKey(x) === key);
    return <li key={key} className={s.row} data-state={r.state} data-optional={r.optional ? '' : undefined} data-public-row={r.state}>
      <button type="button" className={s.tlBtn} aria-expanded={open} onClick={() => { setOpenPhase(open ? null : key); setOpenTask(null); }}>
        <span className={s.node} aria-hidden={r.num === null ? undefined : 'true'}>{r.num ?? '+'}</span>
        <span className={s.tlTxt}>
          {(r.when || r.rel || tag) && <span className={s.when}>{r.when && <b>{r.when}</b>}{r.rel && <span>{r.rel}</span>}{tag}</span>}
          <span className={s.name}>{r.name}</span>
          {!inOptional && r.state === 'past' && <span className={s.pastNote} data-public-past-note="">이미 지난 날이라 가져오면 오늘로 와요</span>}</span>
        <span className={s.chev} aria-hidden="true" /></button>
      {open && body && <div className={s.open}>{phaseBody(body)}</div>}
    </li>;
  };
  const mark = (textValue: string, end = false) => <li className={s.mark} data-end={end ? '' : undefined} data-public-mark={textValue}>
    <span className={s.dot} aria-hidden="true"><i /></span><span>{textValue}</span></li>;

  const timelineList = <>
    <ol className={s.tl} aria-label="단계 순서" data-public-timeline={timeline.dated ? 'dated' : 'relative'}>
      {timeline.todayFirst && mark('오늘')}
      {timeline.start && mark(timeline.start)}
      {timeline.rows.map((r, i) => <FragmentRow key={phaseKey(r)} before={i === timeline.todayAt ? mark('오늘') : null}>{timelineRow(r, false)}</FragmentRow>)}
      {timeline.todayAt >= timeline.rows.length && mark('오늘')}
      {timeline.end && mark(timeline.end, true)}
    </ol>
    {timeline.optional.length > 0 && <div className={s.optGroup}><p className={s.optHead}>선택 단계</p>
      <ol className={s.tl} aria-label="선택 단계">{timeline.optional.map((r) => timelineRow(r, true))}</ol></div>}
  </>;

  // Flow 흐름 v1 (12/1, 4번): '내 날짜 넣어 보기' right under the title, asked by the anchor's own name (아기 생일, 입학식 날);
  // a date put in here changes the steps' days at once and is what 내 폴더로 가져오기 starts from (사용자 답 2).
  const anchorName = view.kind === 'repeat' ? planAnchorName(text) ?? '시작하는 날' : view.kind === 'date' ? planAnchorName(text) ?? view.anchorLabel : '';
  const tryBox = anchorName ? <section className={s.tryBox} aria-label="내 날짜 넣어 보기" data-public-try="">
    <p className={s.tryLab}>내 날짜 넣어 보기</p>
    <div className={s.tryRow}><label htmlFor="public-try-date">{anchorQuestion(anchorName)}</label>
      <input className={s.dateIn} id="public-try-date" type="date" value={dated ? view.anchorDate ?? '' : ''} onChange={(e) => setDate(e.target.value)} /></div>
    <p className={s.tryHint}>{dated ? '날짜를 바꾸면 아래 단계 날짜가 바로 바뀌어요.' : '날짜를 넣으면 단계마다 내 날짜가 보여요.'}</p>
  </section> : null;

  // --- screens ------------------------------------------------------------------------------------------------------
  const intro = <>
    <header className={s.top}><span className={s.wordmark}>FlowMe</span><span className={s.spacer} />
      <button type="button" className={s.iconBtn} aria-label="더 보기: 링크 복사, 신고하기" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
      {menu && <div className={s.menu} role="menu">
        <button type="button" role="menuitem" onClick={() => { void copyLink(); }}>링크 복사</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(false); setToast('신고 접수는 아직 준비 중이에요.'); }}>신고하기</button></div>}
    </header>
    <main className={s.main}><div className={s.hero}>
      <div className={s.heroRow}><div className={s.heroTxt}>
        <h1 className={s.title}>{view.title}</h1>
        {info.line && <p className={s.line}>{info.line}</p>}
        <p className={s.sub} data-public-summary="">{summaryLine(plan, info.tried)}</p></div>
        {info.cover && <div className={s.thumb}><PublicCover kind={info.cover.kind} label={info.cover.label} /></div>}</div>
      <p className={s.trust}><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l5.5 2v4c0 3.4-2.3 5.9-5.5 7-3.2-1.1-5.5-3.6-5.5-7v-4z" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M5.5 8l1.8 1.8 3.2-3.4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
        <span>{info.trust}</span>
        {info.check && <><span aria-hidden="true">·</span>
          <button type="button" className={s.checkBtn} aria-haspopup="dialog" onClick={() => setSheet('source')} data-public-check="">{info.check}</button></>}</p>
      {tryBox}
      {timelineList}
    </div></main>
    <div className={s.bottom}>
      <button type="button" className={s.primary} disabled={!n} onClick={openPut} data-public-take="">내 폴더로 가져오기</button>
      <button type="button" className={s.smallLink} onClick={toDate} data-public-next=""><u>{introButton(view, timeline.dated)}</u></button></div>
  </>;

  const outside = isOutsideShape(shape) && n > 0 ? shapeDef(shape) : null;
  const countLine = calendarCountLine(model);
  const dateRow = view.kind === 'none' ? <div className={s.dateRow}><b>날짜 없이 순서대로</b></div>
    : view.kind === 'calendar' ? <div className={s.dateRow}><b>매년 같은 달</b></div>
    : <div className={s.dateRow}><label htmlFor="public-anchor">{view.kind === 'repeat' ? '시작하는 날' : view.anchorLabel}</label>
        <input className={s.dateIn} id="public-anchor" type="date" value={view.anchorDate ?? ''} aria-describedby="public-first" onChange={(e) => setDate(e.target.value)} /></div>;
  const firstLine = <p className={s.firstLine} id="public-first">{first ? <>첫 할 일 <b>{first.when}</b> · {first.title}</> : '이 날짜로는 남은 할 일이 없어요.'}</p>;
  const dateScreen = <>
    <header className={s.top} data-back=""><button type="button" className={s.iconBtn} aria-label="처음 화면으로" onClick={toIntro}>‹</button>
      <span className={s.topTitle}>{view.title}</span></header>
    <main className={s.main}>
      <div className={s.dateChunk}>{dateRow}{firstLine}</div>
      <PlanPreview model={model} shape={shape} shapes={PUBLIC_SHAPES}
        onShape={(id) => { setShape(id); try { window.localStorage.setItem(SHAPE_KEY, id); } catch { /* storage off */ } }} />
      <section className={s.secGap}><h2 className={s.secH}>단계와 할 일</h2>
        {datedRows.map((row) => {
          const key = phaseKey(row), open = openPhase === key, off = row.optional && row.phase && !isOn(selection, row.phase.optionKey);
          return <div key={key} className={s.ph} data-off={off ? '' : undefined}>
            <button type="button" className={s.phHd} aria-expanded={open} onClick={() => { setOpenPhase(open ? null : key); setOpenTask(null); }}>
              <span className={s.phTxt}><span className={s.phName}>{row.name}{row.optional && <span className={s.phTag}>선택</span>}{row.past && <span className={s.phTag}>지난 단계</span>}</span>
                <span className={s.phSub}>{row.sub}</span></span><span className={s.chev} aria-hidden="true" /></button>
            {open && phaseBody(row)}</div>;
        })}</section>
      <div className={s.more}><button type="button" className={s.foldRow} aria-expanded={sourceOpen} onClick={() => setSourceOpen(!sourceOpen)}>
        <span className={s.phTxt}><span className={s.phName}>출처와 주의</span>
          <span className={s.phSub}>{info.source.checked ? info.source.checked.replace(/^확인 날짜 \d{4}-0?(\d+)-0?(\d+)$/, '$1/$2 확인') + ' · 주의 · 확인할 곳' : '주의할 점'}</span></span>
        <span className={s.chev} aria-hidden="true" /></button>
        {sourceOpen && <div className={s.foldBody}>{sourceBody}</div>}</div>
    </main>
    <div className={s.bottom}>
      <button type="button" className={s.primary} disabled={!n} onClick={openPut} data-public-put-open="">내 FlowMe에 할 일 {n}개 넣기</button>
      {countLine && <p className={s.bottomSub}>{countLine}</p>}
      {outside && <button type="button" className={s.extLink} aria-label={outside.auxAria} data-public-outside={outside.id}
        onClick={() => { if (outside.id === 'calendar') setSheet('ics'); else void runOutsideAction(outside.id, model).then((m) => { if (m) setToast(m); }); }}>
        <span>다른 곳에 쓰기:</span><span className={s.extAct}>{outside.aux}</span></button>}
    </div>
  </>;

  // --- sheets -------------------------------------------------------------------------------------------------------
  const sheetFrame = (title: string, body: ReactNode) => <>
    <div className={s.scrim} onClick={() => setSheet(null)} />
    <div className={s.sheet}><div ref={sheetBox} className={s.sheetIn} role="dialog" aria-modal="true" aria-labelledby="public-sheet-title" data-public-sheet={sheet ?? ''}>
      <div className={s.sheetTop}><h3 id="public-sheet-title" ref={sheetTitle} tabIndex={-1}>{title}</h3>
        <button type="button" className={s.sheetX} onClick={() => setSheet(null)}>닫기</button></div>
      {body}</div></div>
  </>;
  const optionalSwitches = <>
    {plan.view.phases.map((p) => p.optional
      ? <div key={p.optionKey} className={s.shRow}><span className={s.srTxt}><span>선택 단계도 넣기</span><span className={s.srSub}>{p.name || p.title} · 할 일 {p.tasks.length}개</span></span>
          <Switch on={isOn(selection, p.optionKey)} label={(p.name || p.title) + ' 넣기'} onToggle={() => setSelection(toggle(selection, p.optionKey))} /></div>
      : p.tasks.filter((t) => t.optional).map((t) => <div key={t.optionKey} className={s.shRow}><span className={s.srTxt}><span>선택 할 일도 넣기</span><span className={s.srSub}>{t.title}</span></span>
          <Switch on={isOn(selection, t.optionKey)} label={t.title + ' 넣기'} onToggle={() => setSelection(toggle(selection, t.optionKey))} /></div>))}
  </>;
  let sheetNode: ReactNode = null;
  if (sheet === 'source') sheetNode = sheetFrame('출처와 주의', sourceBody);
  else if (sheet === 'login') sheetNode = sheetFrame('로그인하고 넣어요', <>
    <p className={s.shP}>구글 계정으로 바로 시작해요. 넣은 할 일은 나만 볼 수 있어요.</p>
    <div className={s.shActions}>
      <a className={s.gBtn} href="/alpha/login" target="_blank" rel="noopener noreferrer">구글로 계속하기 (새 탭)</a>
      <button type="button" className={s.smallLink} onClick={() => setSheet('ics')}>로그인 없이&nbsp;<u>캘린더 파일 받기</u></button></div></>);
  else if (sheet === 'confirm') sheetNode = sheetFrame('내 FlowMe에 넣기', <>
    <div className={s.shField}><label htmlFor="public-folder">폴더 이름</label>
      <input className={s.shIn} id="public-folder" value={folderName || view.title} onChange={(e) => setFolderName(e.target.value)} /></div>
    {hasDate && <div className={s.shRow} data-wrap=""><label className={s.srTxt} htmlFor="public-sheet-date">
        <span>{view.kind === 'repeat' ? '시작하는 날' : view.anchorLabel}</span>
        <span className={s.srSub}>{first ? <>첫 할 일 <b>{first.when}</b> · {first.title}</> : '이 날짜로는 남은 할 일이 없어요.'}</span></label>
      <input className={s.dateIn} id="public-sheet-date" type="date" value={view.anchorDate ?? ''} onChange={(e) => setDate(e.target.value)} /></div>}
    {/* 넣기 전 확인 (계획 만들기 v7.8: 반복 · 단계 기간 · 지난 할 일) goes here once v7.8 is merged. */}
    <div data-put-choices="" />
    {optionalSwitches}
    <div className={s.shActions}><button type="button" className={s.primary} disabled={!n || putting} onClick={() => { void doPut(); }} data-public-put="">할 일 {n}개 넣기</button></div>
  </>);
  else if (sheet === 'ics') sheetNode = sheetFrame('캘린더 파일 받기', <>
    <p className={s.shP}>구글·삼성·애플 캘린더에 넣을 수 있는 파일이에요. 로그인은 필요 없어요.</p>
    {!model.calendarCount && <p className={s.shP} data-public-ics-empty="">날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요</p>}
    <div data-put-choices="" />
    <div className={s.shActions}><button type="button" className={s.primary} disabled={!model.calendarCount}
      onClick={() => { void runOutsideAction('calendar', model).then((m) => { setSheet(null); if (m) setToast(m); }); }} data-public-ics="">
      파일 받기 · 일정 {model.calendarCount}개</button></div></>);
  else if (sheet === 'done' && put) sheetNode = put.kind === 'put' ? sheetFrame('넣었어요', <>
    <div className={s.okMark} aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
    <p className={s.doneH}>할 일 {put.count}개 넣었어요</p>
    <p className={s.doneP}>‘{put.folder}’ 폴더에 들어갔어요.{put.first ? ' 첫 할 일은 ' + put.first + '이에요.' : ''}</p>
    <div className={s.shActions}><a className={s.primary} href="/alpha" style={{ textDecoration: 'none', display: 'block' }}>내 오늘 화면 보기</a></div></>)
    // Handed to the app, which puts it in and says how it went; nothing is claimed here.
    : sheetFrame('내 FlowMe로 가요', <>
      <p className={s.doneP} data-public-handoff="">‘{put.folder}’ 폴더로 할 일 {put.count}개를 내 FlowMe에서 넣어요.</p>
      <div className={s.shActions}><a className={s.primary} href="/alpha" style={{ textDecoration: 'none', display: 'block' }}>내 FlowMe 열기</a></div></>);

  return <div className={s.root} data-public-plan={info.id} data-public-step={screen}>
    <div className={s.app}>{screen === 'intro' ? intro : dateScreen}</div>
    {sheetNode}
    {toast && <div className={s.toast} role="status" aria-live="polite">{toast}</div>}
  </div>;
}

function FragmentRow({ before, children }: { before: ReactNode; children: ReactNode }) {
  return <>{before}{children}</>;
}
