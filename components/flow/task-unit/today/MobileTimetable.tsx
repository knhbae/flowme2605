'use client';
// 모바일 시간표 (11/30 사용자 승인, style-mockup/mobile-timetable-v1.html v8; today-v5 r2 item 5, 12/1): the phone 오늘 tab's
// [시간표] view — one day on a 30-minute grid from 06:00, the row '시간 없음 N · 이번 주 안에 N ›' (its candidates open the shared
// 할 일 메뉴 with '오늘 빈 시간에 놓기' on top), an empty slot's sheet (+ 새 할 일 쓰기 · 시간 없는 할 일), blocks of folder bar ·
// title · time (no circle; a done one dimmed with ✓), a block's sheet (끝내기 or 기록하기 first · 시작·길이 ±30분 · 시간 해제 ·
// 목록에서 보기) and the 0.45 s long press that lifts a block to move it. Preview accounts on a phone only, loaded with the
// preview parts (v4-parts); every change is a PC time grid command.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { LIFT_VIBRATE_MS, LONG_PRESS_MS } from '../../../../lib/flow/task-unit/actions/move-v2';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import {
  blockKeyOpens, canLiftBlock, defaultWriteFolder, dragStartMinutes, edgeScrollStep, gridHeight, gridStartHour, hm,
  layoutTimetable, minuteY, nextFreeSlot, nextLength, pressMove, shiftedStart, timetableDay, ttDayLabel,
  TT_ADJUST_MIN, TT_NO_FOLDER, TT_SLOT_PX, TT_SUPPRESS_CLICK_MS, undoneWriteText, writeMemoFor, type TtTimed, type TtUnplaced,
} from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import type { DailyTarget } from '../../../../lib/flow/task-unit/compute/search';
import { blockDurationMinutes, DAY_MINUTES, type DurationInfo } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay, repeatOnDList } from '../../../../lib/flow/task-unit/compute/today-d4';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { activeSeriesFor } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { folderColors } from '../folders/FolderIcon';
// 폴더 고르기 v1 (12/1): the write sheet's chips are the shared 칩 줄 (기본값 → 최근 3 → 폴더 없음 → 찾기…), the default as
// confirmed 11/30 (폴더 없음; the folder written within 10 minutes).
import { chipsFor, FolderChipRow, FolderFind } from '../line/FolderPicker';
import { withPicked } from '../../../../lib/flow/task-unit/compute/folder-picker';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { setMenuTop } from './LineMenu';
import { openRepeatDetail, snack } from './preview-context';
import { RecordSheetFor } from './record/RecordSlots';
import { useBottomBarSpace } from './bottom-space';
import { placeMenuTop } from './TimetablePlaceRow';
import { adrSummary, ongoingCandidates, periodCandidates } from './timetable-v5';
import { keyboardInset } from './reveal';
import { TT_FOLDER_GONE, ttClearTime, ttFinish, ttLength, ttSetTime, ttUncheck, ttWrite, type TtResult, type TtSubject } from './timetable-actions';
import { revealDoneRow } from './done-reveal';
import { SheetSection } from './SheetShell';
import s from './MobileTimetable.module.css';

export type TtSheet = { kind: 'pick'; at: number | null } | { kind: 'write'; at: number; back: boolean } | { kind: 'block'; key: string };
export type MobileTimetableProps = {
  store: TuStore;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  paused: ReadonlySet<string>;
  today: string;
  day: string;
  setDay: (day: string) => void;
  /** The segment row's left slot: the day nav (‹ 11.30 (월) ›) goes there; without it, on top of the strip. */
  head?: HTMLElement | null;
  /** 목록에서 보기: the list comes back and the line is shown there. */
  showLine: (target: DailyTarget) => void;
  /** Test hooks. */
  nowMinutes?: number;
  initialSheet?: TtSheet | null;
};

/** 목록에서 보기 for a done block opens today's '끝낸 일' fold (done-reveal.ts; the PC done menu uses it too). */
export { revealDoneRow };

const NO_FOLDER_COLOR = 'var(--fc-slate, #5f6470)';
const nowMinutesOf = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const subjectOf = (e: TtTimed | TtUnplaced): TtSubject => e.kind === 'task'
  ? { kind: 'task', task: e.task, baseSeq: e.task.seq }
  : { kind: 'repeat', repeat: e.repeat, day: e.day, occurrence: e.occurrence, baseSeq: e.occurrence?.seq ?? 0 };

type Press = { key: string; subject: TtSubject; info: DurationInfo; from: number; at: number; x: number; y: number; lastY: number; grab: number; lifted: boolean; timer: ReturnType<typeof setTimeout> };

export function MobileTimetable({ store, tasks, repeats, occurrences, paused, today, day, setDay, head, showLine, nowMinutes: fixedNow, initialSheet = null }: MobileTimetableProps) {
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const actions = useOptionalTaskActions();
  /** 기록하기 on a 하는 중 block: the same record sheet as the 하는 중 row's. */
  const [record, setRecord] = useState<string | null>(null);
  const barSpace = useBottomBarSpace();
  const [nowMin, setNowMin] = useState(() => fixedNow ?? nowMinutesOf());
  const [sheet, setSheet] = useState<TtSheet | null>(initialSheet);
  // The write sheet's kept text and last folder belong to this owner only (an account switch starts empty).
  const wm = writeMemoFor(store.owner);
  const [wFold, setWFold] = useState<string | null>(() => defaultWriteFolder(wm.last, Date.now(), folders));
  /** The chips' order, made when the write sheet opens (they do not move while pressed); the 찾기 창's typed text while open. */
  const [wOrder, setWOrder] = useState<(string | null)[]>(() => chipsFor(folders, store.getTasks(), wFold));
  const [wFind, setWFind] = useState<string | null>(null);
  const [pressKey, setPressKey] = useState<string | null>(null);
  const [lift, setLift] = useState<{ key: string; at: number } | null>(null);
  const [inset, setInset] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null), gridRef = useRef<HTMLDivElement>(null), inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false), suppressUntil = useRef(0), pressRef = useRef<Press | null>(null);

  const model = useMemo(() => timetableDay({ tasks, repeats, occurrences, paused, day, today }), [tasks, repeats, occurrences, paused, day, today]);
  const startHour = gridStartHour(model.timed);
  const placed = useMemo(() => layoutTimetable(model.timed, startHour), [model.timed, startHour]);
  const period = useMemo(() => periodCandidates(tasks, day), [tasks, day]);
  const ongoingWaiting = useMemo(() => ongoingCandidates(tasks, day, today), [tasks, day, today]);
  const adr = adrSummary(day, model.unplaced, period.week, period.month, ongoingWaiting);
  const folderTitle = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f.title.trim() || TT_NO_FOLDER])), [folders]);
  const folderName = (id: string | null) => (id ? folderTitle.get(id) ?? null : null);
  const folderColor = (id: string | null) => {
    const f = id ? folders.find(row => row.id === id && !row.deleted_at) : undefined;
    return f ? (folderColors[f.color ?? 'indigo'] ?? folderColors.indigo)[1] : NO_FOLDER_COLOR;
  };
  const live = useRef({ startHour, day, today, store });
  live.current = { startHour, day, today, store };

  // The now line moves every minute.
  useEffect(() => {
    if (fixedNow !== undefined) return;
    const t = setInterval(() => setNowMin(nowMinutesOf()), 60_000);
    return () => clearInterval(t);
  }, [fixedNow]);

  // A new day opens at the now line (a third down the view) or at its first block / 08:00; open sheets close.
  const shownDay = useRef(day);
  useLayoutEffect(() => {
    if (shownDay.current !== day) { shownDay.current = day; setSheet(null); }
    const body = bodyRef.current;
    if (!body) return;
    const first = day === today ? nowMinutesOf() : Math.min(8 * 60, ...model.timed.map(t => t.startMin));
    body.scrollTop = Math.max(0, minuteY(first, startHour) - (day === today ? body.clientHeight / 3 : TT_SLOT_PX));
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  // 시간표 v5: the 끝낸 일 바 / 되돌리기 notice adds its height under the grid; a view scrolled to the end follows it up.
  const lastSpace = useRef(0);
  useLayoutEffect(() => {
    const body = bodyRef.current, before = lastSpace.current;
    lastSpace.current = barSpace;
    if (!body || barSpace <= before) return;
    if (body.scrollHeight - body.scrollTop - body.clientHeight <= barSpace - before + 4) body.scrollTop += barSpace - before;
  }, [barSpace]);
  // The menu row '오늘 빈 시간에 놓기' belongs to this view; it goes with it.
  useEffect(() => () => setMenuTop(null), []);

  // The write sheet rides on the keyboard (visualViewport; iOS keeps fixed bars under it otherwise).
  useEffect(() => {
    if (sheet?.kind !== 'write' || typeof window === 'undefined') { setInset(0); return; }
    const vv = window.visualViewport;
    const update = () => setInset(keyboardInset(vv, window.innerHeight));
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    return () => { vv?.removeEventListener('resize', update); vv?.removeEventListener('scroll', update); };
  }, [sheet?.kind]);

  async function commit(res: TtResult): Promise<boolean> {
    if (!res.ok) { if (res.message) snack({ text: res.message }); return false; }
    try {
      await store.commitOps(res.ops);
      if (res.text) snack({ text: res.text, undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined, redoDone: res.redoDone, ...(res.finish ? { finish: res.finish } : {}) });
      return true;
    } catch {
      snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' });
      return false;
    }
  }

  // ---- long press: 0.45 s still lifts a block (buzz); it then snaps to 30 minutes and scrolls the body at its edges ----
  const drag = useRef<{ end: (keepLift?: boolean) => void; lifted: (p: Press) => void }>({ end: () => {}, lifted: () => {} });
  useEffect(() => {
    let frame = 0;
    const place = () => {
      const p = pressRef.current, grid = gridRef.current;
      if (!p?.lifted || !grid) return;
      const at = dragStartMinutes(p.lastY, grid.getBoundingClientRect().top, p.grab, p.info, live.current.startHour);
      if (at !== p.at) { p.at = at; setLift({ key: p.key, at }); }
    };
    const loop = () => {
      const p = pressRef.current, body = bodyRef.current;
      if (!p?.lifted || !body) { frame = 0; return; }
      const r = body.getBoundingClientRect(), step = edgeScrollStep(p.lastY, r.top, r.bottom);
      if (step) body.scrollTop += step;
      place();
      frame = requestAnimationFrame(loop);
    };
    const end = (keepLift = false) => {
      const p = pressRef.current;
      if (p) clearTimeout(p.timer);
      pressRef.current = null;
      cancelAnimationFrame(frame); frame = 0;
      setPressKey(null);
      if (!keepLift) setLift(null);
    };
    drag.current = {
      end,
      lifted: p => {
        p.lifted = true;
        setPressKey(null);
        setLift({ key: p.key, at: p.from });
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration here */ }
        window.getSelection()?.removeAllRanges();
        if (!frame) frame = requestAnimationFrame(loop);
      },
    };
    const move = (e: PointerEvent) => {
      const p = pressRef.current;
      if (!p) return;
      const step = pressMove(p.lifted, e.clientX - p.x, e.clientY - p.y);
      if (step === 'cancel') end();
      else if (step === 'drag') { p.lastY = e.clientY; place(); }
    };
    // Once lifted, the finger moves the block, not the page.
    const touchMove = (e: TouchEvent) => { if (pressRef.current?.lifted && e.cancelable) e.preventDefault(); };
    const up = () => {
      const p = pressRef.current;
      if (!p) return;
      if (!p.lifted) { end(); return; }
      suppressUntil.current = Date.now() + TT_SUPPRESS_CLICK_MS;
      if (p.at === p.from) { end(); return; }
      end(true);
      const { store: st, day: d, today: t } = live.current;
      void commit(ttSetTime(st, p.subject, d, p.at, t, 'move')).finally(() => setLift(null));
    };
    const cancel = () => end();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    document.addEventListener('touchmove', touchMove, { passive: false });
    return () => {
      end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('touchmove', touchMove);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function pressBlock(e: ReactPointerEvent<HTMLDivElement>, item: TtTimed) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // v5 r2: no circle on the block any more; the whole block lifts.
    if (!canLiftBlock({ done: item.done, onCheck: false, readOnly: store.readOnly, sheetOpen: !!sheet })) return;
    drag.current.end();
    const rect = e.currentTarget.getBoundingClientRect();
    const p: Press = { key: item.key, subject: subjectOf(item), info: item.durationInfo, from: item.startMin, at: item.startMin,
      x: e.clientX, y: e.clientY, lastY: e.clientY, grab: e.clientY - rect.top + 2, lifted: false,
      timer: setTimeout(() => { if (pressRef.current === p) drag.current.lifted(p); }, LONG_PRESS_MS) };
    pressRef.current = p;
    setPressKey(item.key);
  }

  // ---- sheets ----
  const close = () => setSheet(null);
  const freeSlot = () => nextFreeSlot(model.timed, day === today, nowMin);
  function openPick(at: number | null) {
    if (store.readOnly) return;
    setSheet({ kind: 'pick', at });
  }
  function openWrite(at: number, back: boolean) {
    if (store.readOnly) return;
    // A line written here and undone gives its text back (v8).
    const back2 = wm.draft ? null : undoneWriteText(wm.written, wm.written ? store.getTask(wm.written.id) : undefined, Date.now());
    if (back2 !== null) { wm.draft = back2; wm.written = null; }
    const def = defaultWriteFolder(wm.last, Date.now(), folders);
    flushSync(() => { setWFold(def); setWOrder(chipsFor(folders, store.getTasks(), def)); setWFind(null); setSheet({ kind: 'write', at, back }); });
    // Focus inside the tap: a phone opens its keyboard only then.
    inputRef.current?.focus({ preventScroll: true });
  }
  function keepDraft() { if (inputRef.current) wm.draft = inputRef.current.value; }
  function dismiss() {
    if (sheet?.kind === 'write') {
      keepDraft();
      close();
      if (wm.draft.trim()) snack({ text: '쓰던 글은 남겨 뒀어요' });
      return;
    }
    close();
  }
  async function saveWrite() {
    const el = inputRef.current;
    if (!el || sheet?.kind !== 'write' || store.readOnly) return;
    const text = el.value;
    const res = ttWrite(store, { text, folderId: wFold, folderName: folderName(wFold), day, minute: sheet.at });
    if (!res.ok) {
      if (res.message === TT_FOLDER_GONE) { setWFold(null); el.focus({ preventScroll: true }); }
      if (res.message) snack({ text: res.message }); else el.focus();
      return;
    }
    wm.last = { folderId: wFold, at: Date.now() };
    wm.draft = '';
    wm.written = res.id ? { id: res.id, text: text.trim(), at: Date.now() } : null;
    close();
    if (!await commit(res)) { wm.draft = text; wm.written = null; }
  }
  function place(entry: TtUnplaced, at: number) {
    close();
    void commit(ttSetTime(store, subjectOf(entry), day, at, today, 'place'));
  }
  /**
   * A candidate of '시간 없음 · 이번 주 안에' (decision #5): the same 할 일 메뉴 as everywhere, with '오늘 빈 시간에 놓기: 15:00 ·
   * 16:00 · 고르기' on top. A chip puts it on this day at that time; closing the menu leaves it without a time. Without the
   * menu (outside TaskActions) it goes to the next free slot as before.
   */
  function openPlaceMenu(task: TuTask) {
    if (store.readOnly) return;
    close();
    if (!actions) { void commit(ttSetTime(store, { kind: 'task', task }, day, freeSlot(), today, 'place')); return; }
    setMenuTop(placeMenuTop({ task, store, day, today, nowMin, startHour, timed: model.timed, commit }));
    actions.openMenu(task.id);
  }
  function toggleDone(item: TtTimed) {
    if (store.readOnly) return;
    void commit(item.done ? ttUncheck(store, subjectOf(item), day, today) : ttFinish(store, subjectOf(item), today));
  }
  const isOngoing = (item: TtTimed) => item.kind === 'task' && !item.done && isOpenOngoing(item.task);

  // Esc closes a sheet (keeping what was written), never mid-composition.
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isImeComposing(e, composing.current)) return;
      e.preventDefault();
      dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // A block whose time was cleared elsewhere closes its sheet.
  const shown = sheet?.kind === 'block' && !model.timed.some(t => t.key === sheet.key) ? null : sheet;
  const target = sheet?.kind === 'pick' ? sheet.at : sheet?.kind === 'write' ? sheet.at : null;
  const slots: number[] = [];
  for (let m = startHour * 60; m < DAY_MINUTES; m += 30) slots.push(m);

  const nav = <div className={s.nav} data-v4-tt-nav="">
    <button type="button" aria-label="이전 날" onClick={() => setDay(addDays(day, -1))}>‹</button>
    <b data-v4-tt-day={day}>{ttDayLabel(day)}</b>
    <button type="button" aria-label="다음 날" onClick={() => setDay(addDays(day, 1))}>›</button>
  </div>;

  const blockSheet = () => {
    if (sheet?.kind !== 'block') return null;
    const item = model.timed.find(t => t.key === sheet.key);
    if (!item) return null;
    const dur = blockDurationMinutes(item.durationInfo), end = Math.min(DAY_MINUTES, item.startMin + dur);
    const subject = subjectOf(item), ro = store.readOnly;
    const startTo = (d: number) => shiftedStart(item.startMin, d, item.durationInfo, startHour);
    const lenTo = (d: number) => nextLength(item.durationInfo, d, item.startMin);
    const lineShown = item.kind === 'task' || day < today || repeatOnDList(day, today, 'day');
    const ongoing = isOngoing(item);
    return <>
      <h3>{item.title}{item.kind === 'repeat' ? ' ↻' : ''}</h3>
      <p className={s.sub}>{hm(item.startMin)}–{hm(end)} · {folderName(item.folderId) ?? TT_NO_FOLDER}</p>
      {/* v5 r2: the first row finishes (끝내기), records a 하는 중 task (기록하기, it does not end), or reopens a done one. */}
      <div className={s.acts}>
        {ongoing && item.kind === 'task'
          ? <button type="button" className={s.act + ' ' + s.actFirst} data-v4-tt-act="record" disabled={ro}
              onClick={() => { close(); setRecord(item.task.id); }}>기록하기<small>오늘 한 만큼과 한 줄을 남겨요</small></button>
          : <button type="button" className={s.act + ' ' + s.actFirst} data-v4-tt-act="done" disabled={ro}
              onClick={() => { close(); toggleDone(item); }}>{item.done ? '끝냄 취소' : '끝내기'}</button>}
      </div>
      {!item.done && <div className={s.chips} data-v4-tt-adjust="">
        {([['start', -TT_ADJUST_MIN, '시작 −30분'], ['start', TT_ADJUST_MIN, '시작 +30분'], ['len', -TT_ADJUST_MIN, '길이 −30분'], ['len', TT_ADJUST_MIN, '길이 +30분']] as const).map(([k, d, label]) => {
          const next = k === 'start' ? startTo(d) : lenTo(d);
          return <button key={k + d} type="button" className={s.chip} data-v4-tt-adj={k + ':' + d} disabled={ro || next === null}
            onClick={() => { if (next !== null) void commit(k === 'start' ? ttSetTime(store, subject, day, next, today, 'shift') : ttLength(store, subject, next)); }}>{label}</button>;
        })}
      </div>}
      <div className={s.acts}>
        {!item.done && <button type="button" className={s.act} data-v4-tt-act="unplace" disabled={ro}
          onClick={() => { close(); void commit(ttClearTime(store, subject, day, today)); }}>
          시간 해제<small>{day === today ? '오늘' : '그날'} 목록에는 남아요</small></button>}
        {lineShown ? <button type="button" className={s.act} data-v4-tt-act="line" onClick={() => {
          close();
          showLine(item.kind === 'task'
            ? { kind: 'task', id: item.task.id, day, unit: 'day', folderId: item.folderId }
            : { kind: 'repeat', id: item.repeat.id, day, unit: 'day', folderId: item.folderId });
          if (item.done) revealDoneRow(item.key, day === today);
        }}>목록에서 보기<small>기록·진행률·폴더는 여기서</small></button>
          : item.kind === 'repeat' && <button type="button" className={s.act} data-v4-tt-act="detail" onClick={() => {
            close();
            const series = activeSeriesFor(item.repeat, store.getRepeats(), store.getOccurrences(), day);
            openRepeatDetail({ repeatId: series?.id ?? item.repeat.id, day });
          }}>반복 자세히</button>}
      </div>
    </>;
  };

  const candidate = (task: TuTask, meta: string) => <button key={task.id} type="button" className={s.pick} data-v4-tt-candidate={task.id}
    style={{ '--fc': folderColor(task.folder_id) } as CSSProperties} onClick={() => openPlaceMenu(task)}>
    <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{task.title.trim() || '제목 없음'}</span><span className={s.f}>{meta}</span></button>;
  const pickSheet = (at: number | null) => {
    const list = at === null, dayName = day === today ? '오늘' : monthDay(day);
    return <>
      <h3>{list ? '시간 없는 할 일' : `${hm(at)}에 놓을 할 일`}</h3>
      <p className={s.sub}>{list ? '고르면 할 일 메뉴에서 빈 시간에 놓을 수 있어요' : '고르면 30분으로 들어갑니다'}</p>
      <button type="button" className={s.pick + ' ' + s.pickWrite} data-v4-tt-write={at ?? ''} onClick={() => openWrite(at ?? freeSlot(), true)}>
        <span className={s.dot} aria-hidden="true" />+ 새 할 일 쓰기{at !== null ? ` · ${hm(at)}` : ''}</button>
      {list && model.unplaced.length > 0 && <div className={s.gl} data-v4-tt-group="none">{dayName} · 시간 없음</div>}
      {model.unplaced.map(u => list && u.kind === 'task' ? candidate(u.task, folderName(u.folderId) ?? TT_NO_FOLDER)
        : <button key={u.key} type="button" className={s.pick} data-v4-tt-place={u.key}
          style={{ '--fc': folderColor(u.folderId) } as CSSProperties} onClick={() => place(u, at ?? freeSlot())}>
          <span className={s.dot} aria-hidden="true" /><span className={s.pickTitle}>{u.title}{u.kind === 'repeat' ? ' ↻' : ''}</span>
          <span className={s.f}>{u.kind === 'repeat' ? '반복 · 이번만' : folderName(u.folderId) ?? TT_NO_FOLDER}</span></button>)}
      {list && ongoingWaiting.length > 0 && <><div className={s.gl} data-v4-tt-group="ongoing">하는 중</div>
        {ongoingWaiting.map(t => candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER))}</>}
      {list && period.week.length > 0 && <><div className={s.gl} data-v4-tt-group="week">이번 주 안에</div>
        {period.week.map(t => candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER))}</>}
      {list && period.month.length > 0 && <><div className={s.gl} data-v4-tt-group="month">{Number(day.slice(5, 7))}월 안에</div>
        {period.month.map(t => candidate(t, folderName(t.folder_id) ?? TT_NO_FOLDER))}</>}
      {(list ? !adr.total : !model.unplaced.length) && <div className={s.empty}>{day === today ? '오늘' : '이날'} 할 일이 모두 시간표에 있습니다.</div>}
    </>;
  };

  const writeSheet = (at: number, back: boolean) => <>
    <h3>{back && <button type="button" className={s.back} aria-label="할 일 고르기로 돌아가기"
      onClick={() => { keepDraft(); setSheet({ kind: 'pick', at }); }}>‹</button>}{hm(at)}에 새 할 일</h3>
    <p className={s.sub}>{hm(at)}–{hm(Math.min(DAY_MINUTES, at + 30))} · 30분</p>
    <div className={s.wrow} style={{ '--fc': folderColor(wFold) } as CSSProperties} data-v4-tt-wrow={wFold ?? ''}>
      <input ref={inputRef} className={s.win} data-v4-tt-input="" placeholder="할 일 쓰기" autoComplete="off" enterKeyHint="done"
        aria-label="새 할 일" defaultValue={wm.draft}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
          if (e.key !== 'Enter') return;
          // Enter while a Korean syllable is being composed finishes the syllable, not the line.
          if (isImeComposing(e, composing.current)) return;
          e.preventDefault();
          void saveWrite();
        }} />
      <button type="button" className={s.wgo} data-v4-tt-save="" onClick={() => void saveWrite()}>넣기</button>
    </div>
    {/* A chip keeps the keyboard up and what is written; 찾기… lets the keyboard go (the 찾기 창 opens without it). */}
    <FolderChipRow folders={folders} order={wOrder} value={wFold} keepFocus className={s.ttChips}
      choose={id => { setWFold(id); inputRef.current?.focus({ preventScroll: true }); }} find={seed => setWFind(seed)} />
    {wFind !== null && <FolderFind folders={folders} tasks={store.getTasks()} value={wFold} title="폴더 고르기" store={store} seed={wFind}
      back={() => setWFind(null)} close={() => { setWFind(null); inputRef.current?.focus({ preventScroll: true }); }}
      // 되돌리기 of a folder made here: the sheet goes back to 폴더 없음, the text stays (Codex 12/1 FIX 2).
      undoMade={made => { setWFold(f => (f === made ? null : f)); setWOrder(o => o.filter(id => id !== made)); }}
      pick={id => { setWFind(null); setWFold(id); setWOrder(o => withPicked(o, id)); inputRef.current?.focus({ preventScroll: true }); }} />}
  </>;

  return <div className={s.root} data-v4-timetable={day}>
    {head && typeof document !== 'undefined' ? createPortal(nav, head) : nav}
    {/* v5: '시간 없음 N · 이번 주 안에 N ›' with the first titles in grey (mockup .adr); it opens the candidates. */}
    <button type="button" className={s.adr} data-v4-tt-adr="" onClick={() => openPick(null)}>
      <b>{adr.label}</b><span className={s.adrT}>{adr.titles}</span><span className={s.adrGo} aria-hidden="true">›</span></button>
    <div ref={bodyRef} className={s.body} data-v4-tt-body="" data-v4-tt-space={barSpace || undefined}
      style={barSpace ? { paddingBottom: `calc(80px + ${barSpace}px)` } : undefined}>
      <div ref={gridRef} className={s.grid} style={{ height: gridHeight(startHour) }}>
        {slots.map(m => <Slot key={m} m={m} startHour={startHour} target={m === target}
          onPick={() => { if (Date.now() >= suppressUntil.current) openPick(m); }} />)}
        {Array.from({ length: 24 - startHour }, (_, i) => startHour + i).map(h =>
          <div key={'h' + h} className={s.hour} style={{ top: minuteY(h * 60, startHour) }} aria-hidden="true">{String(h).padStart(2, '0')}</div>)}
        {day === today && nowMin >= startHour * 60 && <div className={s.now} data-v4-tt-now="" style={{ top: minuteY(nowMin, startHour) }} />}
        {placed.map(item => {
          const lifted = lift?.key === item.key ? lift : null;
          const minutes = blockDurationMinutes(item.durationInfo);
          const end = Math.min(DAY_MINUTES, item.startMin + minutes);
          const width = 100 / item.lanes;
          const style = {
            '--fc': folderColor(item.folderId),
            top: lifted ? minuteY(lifted.at, startHour) + 2 : item.top, height: item.height,
            left: `calc(${item.lane * width}% + 4px)`, width: `calc(${width}% - ${item.lanes > 1 ? 6 : 12}px)`,
          } as CSSProperties;
          return <div key={item.key} role="button" tabIndex={0}
            className={[s.block, minutes < 60 && s.short, item.done && s.done, pressKey === item.key && s.pressing, lifted && s.lifted].filter(Boolean).join(' ')}
            style={style} data-v4-tt-block={item.key} data-v4-tt-kind={item.kind} data-time={lifted ? hm(lifted.at) : undefined}
            aria-label={`${item.title} ${hm(item.startMin)}–${hm(end)}${item.done ? ' 끝냄' : ''}`}
            onPointerDown={e => pressBlock(e, item)}
            onContextMenu={e => e.preventDefault()}
            onClick={() => { if (Date.now() >= suppressUntil.current) setSheet({ kind: 'block', key: item.key }); }}
            onKeyDown={e => {
              // Enter / Space on the block itself opens its sheet (끝내기 is its first row); IME keys are not the block's.
              if (!blockKeyOpens({ key: e.key, target: e.target, currentTarget: e.currentTarget, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) return;
              e.preventDefault();
              setSheet({ kind: 'block', key: item.key });
            }}>
            {/* v5 r2: folder bar (--fc) · title · time; no circle. A done block is dimmed, struck through, ✓ at the top right. */}
            {item.done && <span className={s.dck} data-v4-tt-done="" aria-hidden="true">✓</span>}
            <b className={s.t}>{item.title}{item.kind === 'repeat' ? ' ↻' : ''}</b>
            <small className={s.tm}>{hm(item.startMin)}–{hm(end)}{isOngoing(item) ? ' · 하는 중' : ''}</small>
          </div>;
        })}
      </div>
    </div>
    {shown && <>
      <div className={s.scrim} data-v4-tt-scrim="" onClick={dismiss} />
      {/* Parts rules v1.3 (2-1): the shared shell — ✕ at the top right and a swipe down (Esc is handled above). */}
      <SheetSection close={dismiss} escape={false} className={s.sheet} role="dialog" aria-modal="true" data-v4-tt-sheet={shown.kind} data-v4-sheet="tt"
        aria-label={shown.kind === 'block' ? '블록' : shown.kind === 'write' ? '새 할 일' : '할 일 고르기'} style={inset ? { bottom: inset } : undefined}>
        <div className={s.grab} aria-hidden="true" />
        <button type="button" className={s.x} aria-label="닫기" data-v4-sheet-x="" onClick={dismiss}>✕</button>
        {shown.kind === 'pick' ? pickSheet(shown.at) : shown.kind === 'write' ? writeSheet(shown.at, shown.back) : blockSheet()}
      </SheetSection>
    </>}
    {record && <RecordSheetFor store={store} id={record} close={() => setRecord(null)} />}
  </div>;
}

function Slot({ m, startHour, target, onPick }: { m: number; startHour: number; target: boolean; onPick: () => void }) {
  return <button type="button" tabIndex={-1} className={[s.slot, m % 60 ? s.half : '', target ? s.target : ''].filter(Boolean).join(' ')}
    style={{ top: minuteY(m, startHour) }} data-v4-tt-slot={hm(m)} aria-label={`${hm(m)} 빈칸`} onClick={onPick} />;
}
