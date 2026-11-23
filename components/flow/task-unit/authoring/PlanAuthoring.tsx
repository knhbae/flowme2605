'use client';
/**
 * 계획 만들기 v6.2 (preview accounts only). A full screen over the app with three places: the start screen (직접 만들기,
 * 예시 찾기, 대표 예시, 분야별 예시, 쓰던 계획), an example, and the plan being written (finished view ↔ 글로 쓰기).
 * The plan text is the source of truth; drafts autosave on this device apart from the account's tasks and folders.
 * "내 달력에 넣기" shows what it will make and writes nothing until the flow-import server changes land (see to-import.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CATEGORIES, featured, indexCatalog, loadCatalog, searchCatalog, type CatalogItem } from '../../../../lib/flow/task-unit/authoring/catalog';
import { draftBox, isBlankPlanText, newDraftId, type PlanDraft } from '../../../../lib/flow/task-unit/authoring/drafts';
import { anchorLineFor } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { longDate, shortDate, shortDateWeekday } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import type { ImportEntry, ImportPlan } from '../../../../lib/flow/task-unit/authoring/to-import';
import { useCompositionGuard } from './ime';
import { PlanScreen, type SaveState, type WorkingPlan } from './PlanScreen';
import { TextScreen } from './TextScreen';
import s from './authoring.module.css';

type Screen = { kind: 'start' } | { kind: 'example'; id: string } | { kind: 'edit' } | { kind: 'text'; paste: boolean };
type Toast = { message: string; undo?: () => void; action?: { label: string; run: () => void } };

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function timeAgo(at: number, now: number): string {
  const min = Math.round((now - at) / 60000);
  if (min < 1) return '방금';
  if (min < 60) return min + '분 전';
  const hours = Math.round(min / 60);
  if (hours < 24) return hours + '시간 전';
  return Math.round(hours / 24) + '일 전';
}

export default function PlanAuthoring({ deviceId, today, onClose }: { deviceId: string; today: string; onClose: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  useCompositionGuard(rootRef);
  const box = useMemo(() => draftBox(safeStorage(), deviceId), [deviceId]);
  const [stack, setStack] = useState<Screen[]>([{ kind: 'start' }]);
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [examples, setExamples] = useState<Record<string, WorkingPlan>>({});
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('new');
  const [toast, setToast] = useState<Toast | null>(null);
  const [result, setResult] = useState<{ plan: ImportPlan; text: string } | null>(null);
  const [drafts, setDrafts] = useState<PlanDraft[]>(() => box.list());
  const screen = stack[stack.length - 1];

  // Browser back walks the screens; the overlay owns one history entry per screen.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // A second mount (development re-run) reuses the entry instead of stacking another one.
    if ((window.history.state as { flowmePlan?: number } | null)?.flowmePlan) window.history.replaceState({ ...window.history.state, flowmePlan: 1 }, '');
    else window.history.pushState({ ...(window.history.state ?? {}), flowmePlan: 1 }, '');
    const pop = (event: PopStateEvent) => {
      const depth = (event.state as { flowmePlan?: number } | null)?.flowmePlan;
      if (!depth) closeRef.current();
      else setStack((prev) => (depth < prev.length ? prev.slice(0, depth) : prev));
      setToast(null);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const push = useCallback((next: Screen) => {
    const out = [...stackRef.current, next];
    stackRef.current = out;
    window.history.pushState({ ...(window.history.state ?? {}), flowmePlan: out.length }, '');
    setStack(out);
    setToast(null);
  }, []);
  const back = useCallback(() => window.history.back(), []);

  useEffect(() => {
    let alive = true;
    loadCatalog().then((items) => { if (alive) setCatalog(items); }, () => { if (alive) setCatalogFailed(true); });
    return () => { alive = false; };
  }, []);

  // Autosave: shortly after each change, and at once when the page is hidden or the screen closes.
  const pending = useRef<PlanDraft | null>(null);
  const flush = useCallback(() => {
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    if (isBlankPlanText(d.text)) return;
    const ok = box.save(d);
    setSaveState(ok ? 'saved' : 'failed');
    if (ok) setDrafts(box.list());
  }, [box]);
  useEffect(() => {
    if (!draft) return;
    pending.current = draft;
    const timer = setTimeout(flush, 250);
    return () => clearTimeout(timer);
  }, [draft, flush]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hide); flush(); };
  }, [flush]);

  const updateDraft = useCallback((next: WorkingPlan) => {
    setDraft((d) => (d ? { ...d, ...next, updatedAt: Date.now() } : d));
  }, []);

  const startNew = () => {
    flush();
    const now = Date.now();
    setDraft({ id: newDraftId(), text: '\n' + anchorLineFor('none'), anchorDate: null, on: [], picks: {}, from: null, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
  };
  const openDraft = (id: string) => {
    flush();
    const d = box.get(id);
    if (!d) { setDrafts(box.list()); return; }
    setDraft(d);
    setSaveState('saved');
    push({ kind: 'edit' });
  };
  const openExample = (id: string) => {
    const item = catalog?.find((x) => x.id === id);
    if (!item) return;
    setExamples((prev) => (prev[id] ? prev : { ...prev, [id]: { text: item.text, anchorDate: null, on: [], picks: {} } }));
    push({ kind: 'example', id });
  };
  const editExample = (id: string) => {
    const work = examples[id];
    if (!work) return;
    flush();
    const now = Date.now();
    setDraft({ id: newDraftId(), ...work, on: [...work.on], picks: { ...work.picks }, from: id, createdAt: now, updatedAt: now });
    setSaveState('new');
    push({ kind: 'edit' });
  };
  const removeDraft = () => {
    if (!draft) return;
    const gone = draft;
    pending.current = null;
    box.remove(gone.id);
    setDrafts(box.list());
    back();
    setToast({ message: '쓰던 계획을 지웠어요.', undo: () => { box.save(gone); setDrafts(box.list()); setToast(null); } });
  };
  const copy = async (text: string) => {
    const ok = await copyText(text);
    setToast({ message: ok ? '계획 글을 복사했어요.' : '복사하지 못했어요. 글로 쓰기에서 직접 골라 복사해 주세요.' });
  };
  const showToast = useCallback((t: Toast | null) => setToast(t), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  let content: ReactNode;
  if (screen.kind === 'start') {
    content = <StartScreen catalog={catalog} failed={catalogFailed} drafts={drafts} now={Date.now()} onClose={back}
      onNew={startNew} onExample={openExample} onDraft={openDraft} />;
  } else if (screen.kind === 'example') {
    const item = catalog?.find((x) => x.id === screen.id);
    const work = examples[screen.id];
    content = item && work ? <PlanScreen key={'ex-' + screen.id} mode="example" example={item} plan={work} today={today}
      onChange={(next) => setExamples((prev) => ({ ...prev, [screen.id]: next }))} onBack={back} toast={showToast}
      onEditExample={() => editExample(screen.id)} onCopy={() => copy(work.text)}
      onInsert={(plan) => setResult({ plan, text: work.text })} /> : null;
  } else if (screen.kind === 'edit' && draft) {
    content = <PlanScreen key={'ed-' + draft.id} mode="edit" plan={draft} today={today} saveState={saveState} onChange={updateDraft}
      onBack={back} toast={showToast} onText={(paste) => push({ kind: 'text', paste })} onCopy={() => copy(draft.text)}
      onRemove={removeDraft} onInsert={(plan) => { flush(); setResult({ plan, text: draft.text }); }} />;
  } else if (screen.kind === 'text' && draft) {
    content = <TextScreen key={'tx-' + draft.id} text={draft.text} paste={screen.paste} saveState={saveState}
      onChange={(text) => updateDraft({ text, anchorDate: draft.anchorDate, on: draft.on, picks: draft.picks })} onDone={back} />;
  } else {
    content = null;
  }

  return createPortal(<div ref={rootRef} className={s.root} role="dialog" aria-modal="true" aria-label="계획 만들기" data-plan-authoring="">
    {content}
    {result && <ResultSheet plan={result.plan} onCopy={() => copy(result.text)} onClose={() => setResult(null)} />}
    {toast && <div className={s.toast} role="status" aria-live="polite"><span>{toast.message}</span>
      {toast.undo && <button type="button" onClick={toast.undo}>되돌리기</button>}
      {toast.action && <button type="button" onClick={toast.action.run}>{toast.action.label}</button>}</div>}
  </div>, document.body);
}

function StartScreen({ catalog, failed, drafts, now, onClose, onNew, onExample, onDraft }: {
  catalog: CatalogItem[] | null; failed: boolean; drafts: PlanDraft[]; now: number;
  onClose: () => void; onNew: () => void; onExample: (id: string) => void; onDraft: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [limit, setLimit] = useState(24);
  const [allDrafts, setAllDrafts] = useState(false);
  const index = useMemo(() => (catalog ? indexCatalog(catalog) : null), [catalog]);
  const q = query.trim();
  const showAll = browsing || !!q || !!cat;
  const items = useMemo(() => {
    if (!index || !catalog) return [];
    if (q) return searchCatalog(index, q, cat);
    if (!showAll) return featured(catalog);
    return cat ? catalog.filter((x) => x.cat === cat) : catalog;
  }, [index, catalog, q, cat, showAll]);
  const shown = showAll && !q ? items.slice(0, limit) : items;
  const titleOf = (d: PlanDraft) => d.text.split('\n')[0].replace(/^#\s+/, '').trim() || '제목 없는 계획';
  const draftRows = allDrafts ? drafts : drafts.slice(0, 3);
  return <>
    <header className={s.top}>
      <button type="button" className={s.back} aria-label="닫기" onClick={onClose}>✕</button>
      <h1>계획 만들기</h1>
    </header>
    <main className={s.main} data-plan-start="">
      <div className={s.wrap}>
        <button type="button" className={s.primary} onClick={onNew} data-plan-new="">＋ 직접 만들기</button>
        <div className={s.search}>
          <label className={s.sr} htmlFor="plan-search">예시 찾기</label>
          <input id="plan-search" type="search" value={query} placeholder="예시 찾기" autoComplete="off" enterKeyHint="search"
            onChange={(e) => { setQuery(e.target.value); setLimit(24); }} />
          {q && <button type="button" className={s.clear} aria-label="찾는 말 지우기" onClick={() => setQuery('')}>✕</button>}
        </div>
        {drafts.length > 0 && !q && <section className={s.drafts} aria-label="쓰던 계획">
          <h2 className={s.sectionTitle}>쓰던 계획</h2>
          {draftRows.map((d) => <button type="button" key={d.id} className={s.draft} onClick={() => onDraft(d.id)} data-plan-draft={d.id}>
            <span>{titleOf(d)}</span><small>{timeAgo(d.updatedAt, now)}</small><span className={s.chev} aria-hidden="true">›</span></button>)}
          {drafts.length > 3 && !allDrafts && <button type="button" className={s.link} onClick={() => setAllDrafts(true)}>쓰던 계획 {drafts.length}개 모두 보기</button>}
        </section>}
        {showAll && <div className={s.chips} role="group" aria-label="분야">
          <button type="button" className={s.chip} aria-pressed={!cat} onClick={() => { setCat(null); setLimit(24); }}>전체</button>
          {CATEGORIES.map((c) => <button type="button" key={c} className={s.chip} aria-pressed={cat === c} onClick={() => { setCat(c); setLimit(24); }}>{c}</button>)}
        </div>}
        <h2 className={s.sectionTitle}>{q ? '찾은 예시 ' + items.length + '개' : showAll ? (cat ?? '전체') + ' 예시 ' + items.length + '개' : '이렇게 시작해 보세요'}</h2>
        {!catalog && <p className={s.empty}>{failed ? '예시를 불러오지 못했어요. 직접 만들기는 쓸 수 있어요.' : '예시를 불러오는 중이에요.'}</p>}
        {catalog && !items.length && <p className={s.empty}>‘{q}’에 맞는 예시가 없어요.
          {cat && <button type="button" className={s.link} onClick={() => setCat(null)}>전체 예시에서 찾기</button>}</p>}
        <div className={s.cards}>
          {shown.map((x) => <button type="button" key={x.id} className={s.card} onClick={() => onExample(x.id)} data-plan-example={x.id}>
            <span>{showAll && <span className={s.cardCat}>{x.cat}</span>}<span className={s.cardTitle}>{x.title}</span><span className={s.cardDesc}>{x.desc}</span></span>
            <span className={s.chev} aria-hidden="true">›</span></button>)}
        </div>
        {catalog && !showAll && <button type="button" className={s.more} onClick={() => setBrowsing(true)}>분야별로 예시 더 찾기</button>}
        {showAll && !q && items.length > shown.length && <button type="button" className={s.more} onClick={() => setLimit((n) => n + 24)}>
          예시 더 보기 ({shown.length}/{items.length})</button>}
      </div>
    </main>
  </>;
}

function entryWhen(e: ImportEntry): string {
  if (!e.date) return '날짜 없음';
  if (e.unit === 'month') return Number(e.date.slice(5, 7)) + '월 중';
  if (e.unit === 'week') return shortDate(e.date) + ' 주';
  return shortDateWeekday(e.date);
}

function ResultSheet({ plan, onCopy, onClose }: { plan: ImportPlan; onCopy: () => void; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const rows = plan.entries.slice(0, 40);
  return <div className={s.scrim} onClick={onClose}>
    <section ref={ref} tabIndex={-1} className={s.sheet} role="dialog" aria-modal="true" aria-label="내 달력에 넣기" onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} data-plan-result="">
      <div className={s.sheetHead}><h2>내 달력에 넣기</h2><button type="button" className={s.topBtn} onClick={onClose}>닫기</button></div>
      <p className={s.warnNote}>아직 가져오기 연결 전이라 실제로 넣지는 않았어요. 연결되면 이 버튼이 아래 내용을 바로 넣어요.</p>
      <p className={s.sub}>폴더 <b>{plan.folderName}</b> 하나에 할 일 {plan.entries.length}개{plan.calendarCount !== plan.entries.length ? ' (달력 ' + plan.calendarCount + '개)' : ''}가 들어가요.
        {plan.anchor ? ' ' + plan.anchor.label + ': ' + longDate(plan.anchor.date) : ''}</p>
      <ul className={s.list}>{rows.map((e, i) => <li key={i}><span>{entryWhen(e)}</span><span>{e.title}{e.repeat ? <small className={s.detail}> · 반복 {e.repeat}</small> : null}{e.past ? <small className={s.detail}> · 지난 날짜(넣을 때 고르기)</small> : null}{e.phase ? <small className={s.detail}> · {e.phase}</small> : null}</span></li>)}</ul>
      {plan.entries.length > rows.length && <p className={s.hint}>…그리고 {plan.entries.length - rows.length}개 더</p>}
      <div className={s.row}><button type="button" className={s.tool} onClick={onCopy}>계획 글 복사</button></div>
    </section>
  </div>;
}
