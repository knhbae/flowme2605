'use client';
/**
 * 계획 만들기 v7.5 preview, the drawing half (the computing half is lib/flow/task-unit/authoring/preview/model.ts and
 * export.ts). One component for every "보는 모양" so the authoring screen and, later, the public Flow page show the same
 * thing: the shape chip and its menu, "FlowMe에서" (a small phone with the day screen, the folder and the morning notice),
 * the outside shapes (캘린더 · 표 · 메모 · 노션) and the "다른 곳에 쓰기" action that goes with them. The editable
 * "할 일" list belongs to the screen that hosts this and comes in as `todo`.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildCsv, buildIcs, buildMemoText, buildNotionMarkdown } from '../../../../../lib/flow/task-unit/authoring/preview/export';
import {
  daySnapshot, folderProgress, morningNotice, sampleDays, type PreviewModel,
} from '../../../../../lib/flow/task-unit/authoring/preview/model';
import { longDate } from '../../../../../lib/flow/task-unit/authoring/plan-dates';
import { CalendarShape, MemoShape, NotionShape, TableShape } from './ExternalShapes';
import f from './flowme.module.css';

export type ShapeId = 'flowme' | 'todo' | 'calendar' | 'table' | 'memo' | 'notion';

type ShapeDef = { id: ShapeId; label: string; chip: string; sub: string; aux: string; auxAria: string };

export const SHAPES: readonly ShapeDef[] = [
  { id: 'flowme', label: 'FlowMe에서', chip: 'FlowMe에서', sub: '오늘 화면 · 폴더 · 아침 알림', aux: '', auxAria: '' },
  { id: 'todo', label: '할 일', chip: '할 일 모양', sub: '단계별 할 일 목록', aux: '', auxAria: '' },
  { id: 'calendar', label: '캘린더', chip: '캘린더 모양', sub: '구글 · 삼성 캘린더', aux: '캘린더 파일 받기', auxAria: '다른 곳에 쓰기: 캘린더 파일 받기 (.ics)' },
  { id: 'table', label: '표', chip: '표 모양', sub: '엑셀 · 구글 시트', aux: '표 파일 받기', auxAria: '다른 곳에 쓰기: 표 파일 받기 (.csv)' },
  { id: 'memo', label: '메모', chip: '메모 모양', sub: '메모장 · 카톡', aux: '글 복사', auxAria: '다른 곳에 쓰기: 메모 글 복사' },
  { id: 'notion', label: '노션', chip: '노션 모양', sub: '노션 페이지', aux: '노션용 복사', auxAria: '다른 곳에 쓰기: 노션용 마크다운 복사' },
];

export const shapeDef = (id: ShapeId) => SHAPES.find((x) => x.id === id) ?? SHAPES[0];
export const isOutsideShape = (id: ShapeId) => id !== 'flowme' && id !== 'todo';

const EXAMPLE_SHAPE_KEY = 'flowme-plan-shape/example';

/** The shape an example opens with: the last one picked on an example, "FlowMe에서" the first time. */
export function loadExampleShape(): ShapeId {
  try {
    const v = window.localStorage.getItem(EXAMPLE_SHAPE_KEY) as ShapeId | null;
    if (v && SHAPES.some((x) => x.id === v)) return v;
  } catch { /* storage off */ }
  return 'flowme';
}

export function saveExampleShape(id: ShapeId) {
  try { window.localStorage.setItem(EXAMPLE_SHAPE_KEY, id); } catch { /* storage off */ }
}

export function ShapeIcon({ id, size = 18 }: { id: ShapeId; size?: number }) {
  const body = id === 'flowme' ? <><rect x="5" y="2.2" width="10" height="15.6" rx="2.2" /><path d="M8.5 15h3M7.8 8.8l1.6 1.6 3-3.2" /></>
    : id === 'calendar' ? <><rect x="2.5" y="4" width="15" height="13.5" rx="2.5" /><path d="M2.5 8.5h15M6.5 2.5v3M13.5 2.5v3" /></>
    : id === 'table' ? <><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M2.5 8h15M2.5 12.2h15M7.5 8v8.5" /></>
    : id === 'memo' ? <><rect x="3.5" y="2.5" width="13" height="15" rx="2" /><path d="M6.5 7h7M6.5 10.2h7M6.5 13.4h4.5" /></>
    : id === 'notion' ? <><rect x="3" y="2.5" width="14" height="15" rx="2" /><path d="M6.5 6.5h7M6.5 10h2M10.5 10h3M6.5 13.2h2M10.5 13.2h3" /></>
    : <><circle cx="10" cy="10" r="7.2" /><path d="M6.8 10.2l2.1 2.1 4.4-4.6" /></>;
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
}

/** A small menu under its button; closes on a pick, on Escape and on a tap outside. */
function Menu({ label, items, onClose, anchorRef }: {
  label: string;
  items: { key: string; on: boolean; main: string; sub?: string; icon?: ReactNode; pick: () => void }[];
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); anchorRef.current?.focus(); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    ref.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key); };
  }, [onClose, anchorRef]);
  return <div ref={ref} className={f.menu} role="menu" aria-label={label}>
    <div className={f.menuHead}>{label}</div>
    {items.map((it) => <button type="button" key={it.key} role="menuitemradio" aria-checked={it.on} className={f.menuItem}
      onClick={() => { it.pick(); onClose(); }}>
      {it.icon && <span className={f.menuIcon}>{it.icon}</span>}
      <span className={f.menuText}><span className={f.menuMain}>{it.main}</span>{it.sub && <span className={f.menuSub}>{it.sub}</span>}</span>
      {it.on && <span className={f.menuCheck} aria-hidden="true">✓</span>}
    </button>)}
  </div>;
}

export function ShapePicker({ value, onPick, shapes = SHAPES }: { value: ShapeId; onPick: (id: ShapeId) => void; shapes?: readonly ShapeDef[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const def = shapeDef(value);
  return <div className={f.pickWrap}>
    <button ref={btn} type="button" className={f.shapeChip} aria-haspopup="menu" aria-expanded={open} aria-label={'보는 모양: ' + def.chip}
      onClick={() => setOpen(!open)} data-plan-shape={value}>
      <ShapeIcon id={value} size={16} /><span>{def.chip}</span><span className={f.chev} aria-hidden="true">▾</span>
    </button>
    {open && <Menu label="보는 모양" anchorRef={btn} onClose={() => setOpen(false)}
      items={shapes.map((x) => ({ key: x.id, on: x.id === value, main: x.label, sub: x.sub, icon: <ShapeIcon id={x.id} size={18} />, pick: () => onPick(x.id) }))} />}
  </div>;
}

// --- "FlowMe에서" ----------------------------------------------------------------------------------------------------

const SLIDES = [
  { title: '하루 화면', cap: '내 하루에 이 Flow가 섞여 들어오는 모습' },
  { title: '폴더 진행', cap: '중간쯤 진행했을 때 폴더 안에서 보는 모습' },
  { title: '아침 알림', cap: '그 날 아침 8시에 받는 요약 알림 모양' },
] as const;

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const dayOfWeek = (date: string) => WEEKDAY[new Date(date + 'T12:00:00Z').getUTCDay()];
const md = (date: string) => Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));

function FolderIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.4 1.5h4.6A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5V4.5Z" /></svg>;
}
function RepeatIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12.2 4.5H5.5a3 3 0 0 0-3 3v.5M10.5 2.8l1.8 1.7-1.8 1.7M3.8 11.5h6.7a3 3 0 0 0 3-3V8M5.5 13.2l-1.8-1.7 1.8-1.7" /></svg>;
}
function CheckIcon() {
  return <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.8 7.3l2.8 2.8 5.6-6" /></svg>;
}

function Row({ title, meta, done }: { title: string; meta?: string; done?: boolean }) {
  return <div className={f.row} data-done={!!done}>
    <span className={f.chk} data-done={!!done}>{done && <CheckIcon />}</span>
    <span className={f.rowTitle}>{title}</span>
    {meta && <span className={f.rowMeta}>{meta}</span>}
  </div>;
}

// 기록 종류 v3: a task with a goal shows the today screen's count, from zero ("0/8잔"); recorded numbers are never previewed.
function goalChip(it: { goalText: string | null }): string {
  return it.goalText ? '0/' + it.goalText : '';
}

function startOf(label: string | undefined): string {
  return label ? label.split('~')[0] : '';
}

export function FlowMePreview({ model }: { model: PreviewModel }) {
  const [slide, setSlide] = useState(0);
  const [dayIdx, setDayIdx] = useState(0);
  const [dayMenu, setDayMenu] = useState(false);
  const dayBtn = useRef<HTMLButtonElement>(null);
  const days = useMemo(() => sampleDays(model), [model]);
  const di = Math.min(dayIdx, days.length - 1);
  const day = days[di];
  const snap = useMemo(() => daySnapshot(model, day.date, di), [model, day.date, di]);
  const progress = useMemo(() => folderProgress(model), [model]);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  if (!model.items.length) return <p className={f.empty}>할 일을 넣으면 FlowMe에서 관리하는 모습을 미리 볼 수 있어요.</p>;
  const planTitle = model.title.trim() || '내 계획';
  const go = (n: number) => setSlide(Math.max(0, Math.min(2, n)));

  let card: ReactNode;
  if (slide === 0) {
    card = <div className={f.phone}>
      <div className={f.notch} />
      <div className={f.top}><span className={f.topTitle}>오늘</span><span className={f.topCount}>이 계획 {snap.planCount}개</span></div>
      <div className={f.body}>
        {snap.regular.length > 0 && <div className={f.folder}>
          <div className={f.fhead} data-plan=""><FolderIcon /><span>{planTitle}</span></div>
          {snap.regular.slice(0, 2).map((r) => <Row key={r.item.id} title={r.item.title}
            meta={goalChip(r.item) || startOf(r.item.time?.label) || (r.period ? '이번 주' : '')} />)}
          {snap.regular.length > 2 && <div className={f.more}>외 {snap.regular.length - 2}개</div>}
        </div>}
        <div className={f.folder} data-dim="">
          <div className={f.fhead}><FolderIcon /><span>{snap.dimmed.folder} · 이미 있던 일</span></div>
          <Row title={snap.dimmed.title} />
        </div>
        {snap.repeats.length > 0 ? <div className={f.rep}>
          <div className={f.repLabel}><RepeatIcon /><span>{planTitle} · 오늘 회차만</span></div>
          <Row title={snap.repeats[0].item.title} meta={goalChip(snap.repeats[0].item) || startOf(snap.repeats[0].item.time?.label)} />
          {snap.repeats.length > 1 && <div className={f.more}>외 반복 {snap.repeats.length - 1}개</div>}
        </div> : snap.dimmedRepeat && <div className={f.rep} data-dim="">
          <div className={f.repLabel}><RepeatIcon /><span>{snap.dimmedRepeat.label}</span></div>
          <Row title={snap.dimmedRepeat.title} />
        </div>}
        <div className={f.spacer} />
        <div className={f.tomorrow}><span><strong>내일</strong> · {snap.tomorrowCount}건 ↓</span><span>{md(snap.tomorrow)} {dayOfWeek(snap.tomorrow)}</span></div>
      </div>
    </div>;
  } else if (slide === 1) {
    card = <div className={f.phone}>
      <div className={f.notch} />
      <div className={f.top}><span className={f.topSub}>‹ 폴더</span><span className={f.folderTitle}>{planTitle}</span></div>
      <div className={f.prog}>
        <div className={f.progTop}><span className={f.progLabel}>진행 중</span><span className={f.progCount}>{progress.total}개 중 {progress.done}개</span></div>
        <div className={f.track}><div className={f.fill} style={{ width: progress.percent + '%' }} /></div>
        <div className={f.progSub}>끝낸 것 {progress.done}개 · 남은 것 {progress.left}개</div>
      </div>
      {progress.next && <div className={f.next}>
        <div className={f.nextTop}><span className={f.nextTag}>다음 할 일</span>{progress.next.dateText && <span className={f.nextDate}>{progress.next.dateText}</span>}</div>
        <Row title={progress.next.title} />
      </div>}
      <div className={f.phases}>
        {progress.groups.map((g, i) => <div key={i} className={f.phaseBox}>
          <div className={f.phaseHead}><span className={f.phaseName}>{g.title}</span><span className={f.phaseStat}>{g.stat}</span></div>
          {g.rows.map((r) => <Row key={r.item.id} title={r.item.title} done={r.done} />)}
        </div>)}
        {progress.moreGroups > 0 && <div className={f.more}>외 {progress.moreGroups}개 단계</div>}
      </div>
    </div>;
  } else {
    const notice = morningNotice(snap);
    card = <div className={f.phone} data-lock="">
      <div className={f.notch} />
      <div className={f.lockHead}>
        <span className={f.lockDate}>{Number(snap.date.slice(5, 7))}월 {Number(snap.date.slice(8, 10))}일 {dayOfWeek(snap.date)}요일</span>
        <span className={f.lockTime}>08:00</span>
        <span className={f.lockSub}>아침 요약 알림</span>
      </div>
      <div className={f.notif}>
        <div className={f.notifTop}><span className={f.notifApp}><span className={f.notifIcon}><CheckIcon /></span>FlowMe</span><span className={f.notifAt}>오전 8:00</span></div>
        <div className={f.notifTitle}>{notice.title}</div>
        <div className={f.notifBody}><div className={f.notifLine}>{notice.lines[0]}</div><div className={f.notifLine}>{notice.lines[1]}</div></div>
      </div>
      <div className={f.lockFoot}>매일 아침 8시, 오늘 챙길 일만 조용히 알려 드려요</div>
    </div>;
  }

  return <div className={f.wrap} data-plan-flowme={slide}>
    <div className={f.bar}>
      <span className={f.slideLabel}><span>{SLIDES[slide].title}</span><span className={f.slideIdx}>{slide + 1}/3</span></span>
      {slide !== 1 ? <div className={f.pickWrap}>
        <button ref={dayBtn} type="button" className={f.dayChip} aria-haspopup="menu" aria-expanded={dayMenu} aria-label={'미리 볼 날: ' + day.label}
          onClick={() => setDayMenu(!dayMenu)} data-plan-day={day.date}>
          <span>{day.short} · {md(day.date)}</span><span className={f.chev} aria-hidden="true">▾</span>
        </button>
        {dayMenu && <Menu label="미리 볼 날" anchorRef={dayBtn} onClose={() => setDayMenu(false)}
          items={days.map((d, i) => ({ key: d.key + d.date, on: i === di, main: d.label, sub: longDate(d.date).replace('(', ' (').replace(')', ')'), pick: () => setDayIdx(i) }))} />}
      </div> : <span className={f.slideSub}>중간 진행 모습</span>}
    </div>
    <div className={f.stage} aria-hidden="true"
      onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={(e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) go(slide + (dx < 0 ? 1 : -1));
      }}
      onPointerCancel={() => { swipe.current = null; }}>{card}</div>
    <div className={f.pager} role="group" aria-label="미리 보기 화면 넘기기">
      <button type="button" className={f.nav} aria-label="이전 화면" disabled={slide === 0} onClick={() => go(slide - 1)}>‹</button>
      <div className={f.dots} aria-hidden="true">{SLIDES.map((_, i) => <span key={i} className={f.dot} data-on={i === slide} />)}</div>
      <button type="button" className={f.nav} aria-label="다음 화면" disabled={slide === 2} onClick={() => go(slide + 1)}>›</button>
    </div>
    <div className={f.cap}>{SLIDES[slide].cap}</div>
  </div>;
}

// --- the preview section and its outside action ------------------------------------------------------------------------

export function PlanPreview({ model, shape, onShape, todo, shapes, hint }: {
  model: PreviewModel;
  shape: ShapeId;
  onShape: (id: ShapeId) => void;
  /** The 할 일 shape, drawn by the host (editable on the edit screen). */
  todo?: ReactNode;
  shapes?: readonly ShapeDef[];
  /** A line under the header (the edit screen's "할 일 모양으로 바꾸면 고칠 수 있어요."). */
  hint?: string | null;
}) {
  return <section className={f.section} data-plan-preview={shape} id="plan-preview">
    <div className={f.head}>
      <span className={f.headLabel}>보는 모양</span>
      <ShapePicker value={shape} onPick={onShape} shapes={shapes} />
    </div>
    {hint && <p className={f.hint}>{hint}</p>}
    {shape === 'flowme' ? <FlowMePreview model={model} />
      : shape === 'todo' ? todo
      : shape === 'calendar' ? <CalendarShape model={model} />
      : shape === 'table' ? <TableShape model={model} />
      : shape === 'memo' ? <MemoShape model={model} />
      : <NotionShape model={model} />}
  </section>;
}

async function copyToClipboard(text: string): Promise<boolean> {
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

function download(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch {
    return false;
  }
}

const fileName = (title: string) => (title.trim() || '계획').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60).trim();

/** Runs the "다른 곳에 쓰기" action of an outside shape; resolves to the message to show. */
export async function runOutsideAction(shape: ShapeId, model: PreviewModel): Promise<string> {
  if (shape === 'calendar') {
    const ok = download(fileName(model.title) + '.ics', buildIcs(model, new Date().toISOString()), 'text/calendar;charset=utf-8');
    return ok ? '캘린더 파일을 받았어요. 캘린더 앱에서 열면 일정이 들어가요.' : '파일을 받지 못했어요.';
  }
  if (shape === 'table') {
    const ok = download(fileName(model.title) + '.csv', buildCsv(model), 'text/csv;charset=utf-8');
    return ok ? '표 파일을 받았어요.' : '파일을 받지 못했어요.';
  }
  if (shape === 'memo') return (await copyToClipboard(buildMemoText(model))) ? '메모 글을 복사했어요.' : '복사하지 못했어요.';
  if (shape === 'notion') return (await copyToClipboard(buildNotionMarkdown(model))) ? '노션용 글을 복사했어요. 노션 페이지에 붙여 넣어 주세요.' : '복사하지 못했어요.';
  return '';
}

/** The category cover (style C: a line drawing in the accent color, no words, no faces). */
export function CategoryCover({ cat, compact }: { cat: string; compact?: boolean }) {
  const paths: Record<string, ReactNode> = {
    '가족·육아': <><rect x="14" y="16" width="28" height="28" rx="7" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M21 16v-3a7 7 0 0 1 14 0v3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /><path d="M20 27h16M20 34h10" stroke="var(--a-ink2)" strokeWidth="1.8" strokeLinecap="round" /></>,
    '운동·건강 습관': <><circle cx="38" cy="18" r="7" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M10 38c6-10 12-10 18 0s12 10 18-6" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" strokeLinecap="round" /></>,
    '매년 돌아오는 일': <><rect x="11" y="15" width="34" height="28" rx="6" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M11 23h34M20 11v7M36 11v7" stroke="var(--a-ink2)" strokeWidth="1.8" strokeLinecap="round" /><circle cx="28" cy="33" r="4" stroke="var(--a-acc)" strokeWidth="1.8" fill="var(--a-bg)" /></>,
    '집·생활': <><path d="M12 27L28 14l16 13" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /><rect x="16" y="25" width="24" height="18" rx="3" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M25 43v-9h6v9" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '일·공부': <><rect x="13" y="13" width="24" height="30" rx="4" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M19 22h12M19 29h12M19 36h8" stroke="var(--a-ink2)" strokeWidth="1.8" strokeLinecap="round" /><path d="M36 33l8-8 3 3-8 8-4 1z" stroke="var(--a-ink2)" strokeWidth="1.6" fill="var(--a-bg)" /></>,
    '커리어': <><rect x="11" y="20" width="34" height="22" rx="5" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M22 20v-4a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v4M11 29h34" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '돈': <><rect x="11" y="18" width="34" height="22" rx="5" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><circle cx="35" cy="29" r="3.5" fill="var(--a-bg)" stroke="var(--a-ink2)" strokeWidth="1.8" /><path d="M16 18v-3h22v3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '취미·배움': <><circle cx="28" cy="28" r="15" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><circle cx="23" cy="24" r="2.2" fill="var(--a-ink2)" /><circle cx="32" cy="23" r="2.2" fill="var(--a-ink2)" /><circle cx="24" cy="33" r="2.2" fill="var(--a-ink2)" /><path d="M32 33a3 3 0 1 0 6 0" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '여행·나들이': <><rect x="15" y="18" width="26" height="24" rx="5" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M23 18v-4h10v4M15 26h26" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '반려동물': <><circle cx="28" cy="33" r="8" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><circle cx="18" cy="22" r="3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /><circle cx="25" cy="18" r="3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /><circle cx="33" cy="18" r="3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /><circle cx="39" cy="23" r="3" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '행사': <><rect x="13" y="23" width="30" height="20" rx="4" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M28 23v20M13 30h30M28 23c-4-7-10-5-7 0M28 23c4-7 10-5 7 0" stroke="var(--a-ink2)" strokeWidth="1.8" fill="none" /></>,
    '생활 행정': <><rect x="14" y="12" width="28" height="32" rx="4" fill="var(--a-accbg)" stroke="var(--a-acc)" strokeWidth="1.8" /><path d="M20 21h16M20 28h16M20 35h9" stroke="var(--a-ink2)" strokeWidth="1.8" strokeLinecap="round" /></>,
  };
  const size = compact ? 28 : 44;
  return <span className={f.cover} data-compact={!!compact} aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none">{paths[cat] ?? paths['일·공부']}</svg>
  </span>;
}

