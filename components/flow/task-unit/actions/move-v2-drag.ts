// 옮기기 v2 (preview accounts): how a lifted line looks while it moves — the short buzz, the ghost that follows the finger
// ("⋮⋮ 장보기 · 끄는 중" / "3개 옮기는 중"), the list scrolling at its edges — plus the drop words. Loaded with the preview
// parts (v4-parts), never on the first load; gestures.ts runs without it until then.
// 오늘 화면 정리 2 — D5 (mockup today2-v3 s5): the phone list's way to the timetable. A lifted line (a repeat row too) that
// rests 0.5 s on the bottom band '여기 잠깐 두면 시간표로' or on [시간표] switches the view; over the timetable the 30-minute
// cell under the finger says '13:00에 놓기 · 이번 회차만', its top and bottom edges scroll it, and letting go commits the
// timetable's drop (timetable-actions ttDrop) with a 되돌리기 notice. The decisions are lib/.../actions/drag-timetable.ts.
import {
  cellMinute, DWELL_MS, dwellStep, gridDropKind, gridDropLabel, readDragId, TT_SWITCH_EVENT, type Dwell, type DwellZone, type GridDrop,
} from '../../../../lib/flow/task-unit/actions/drag-timetable';
import { dropLabel } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { LIFT_VIBRATE_MS, PRESS_SLOP_PX } from '../../../../lib/flow/task-unit/actions/move-v2';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { edgeScrollStep, hm, TT_SLOT_PX, TT_START_HOUR } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { DragView } from './gestures';
import { snack } from '../today/preview-context';
import { ttDrop } from '../today/timetable-actions';
// 묶음 5: the menu's '다른 할 일 아래로' sheet and '폴더 바꾸기' 찾기 창 ride in this kit, so TaskActions (first load) reaches
// them through the shared preview chunk without a v4-parts entry of their own.
import { UnderSheet } from './UnderSheet';
import { MoveConfirmSheet } from './MoveConfirmSheet';
import { chosenDatePreview, chosenFolderPreview } from './under-pick';
import { FolderConvertSheet } from './FolderConvertSheet';
import { EventDeleteSheet } from './EventDeleteSheet';
import { folderConvertPreview } from '../../../../lib/flow/task-unit/actions/folder-preview';
import { FolderFind } from '../line/FolderPicker';

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The ghost's words while it rests on the band or on [시간표] (mockup s5b). */
const DWELL_TAG = '놓으면 시간표로';
/** The phone timetable on screen (MobileTimetable marks its grid), with its scrolling body. */
function gridAt(x: number, y: number): { grid: HTMLElement; body: HTMLElement; box: DOMRect } | null {
  const grid = document.querySelector<HTMLElement>('[data-v4-tt-grid]'), body = grid?.closest<HTMLElement>('[data-v4-tt-body]');
  if (!grid || !body) return null;
  const box = body.getBoundingClientRect();
  if (!box.height || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  return { grid, body, box };
}
const minuteAt = (grid: HTMLElement, y: number) =>
  cellMinute(y, grid.getBoundingClientRect().top, Number(grid.dataset.v4TtStart) || TT_START_HOUR, TT_SLOT_PX);

/** The view for one list (scope); count: how many lines the drag takes. */
export function dragView(scope: HTMLElement, store: TuStore, count: (id: string) => number): DragView {
  let ghost: HTMLElement | null = null, tag: HTMLElement | null = null, baseTag = '', scroller: HTMLElement | null = null, frame = 0, again = () => {};
  let x = 0, y = 0;
  let dwell: Dwell = null, dwellEl: HTMLElement | null = null, dwellTimer: ReturnType<typeof setTimeout> | undefined;
  let cell: HTMLElement | null = null, onGrid = false;
  // After the switch the finger may rest at the timetable's bottom edge (where the band was): its edge scroll waits for a move.
  let armed = true, armX = 0, armY = 0;
  const kindOf = (id: string): GridDrop => {
    const s = readDragId(id);
    if (s.kind === 'repeat') return 'occurrence';
    const t = store.getTask(s.id);
    return t ? gridDropKind({ parent: !!t.parent_id, unit: t.do_unit, ongoing: isOpenOngoing(t), done: t.status === 'done', deleted: !!t.deleted_at }) : 'refuse';
  };
  const titleOf = (id: string) => {
    const s = readDragId(id);
    if (s.kind === 'task') return store.getTask(s.id)?.title.trim() || '제목 없음';
    const occ = store.getOccurrences().find(o => o.repeat_id === s.repeatId && o.day === s.day && !o.deleted_at);
    return (occ?.title_snapshot ?? store.getRepeats().find(r => r.id === s.repeatId)?.title ?? '').trim() || '제목 없음';
  };
  const setTag = (text: string) => { if (tag && tag.textContent !== text) tag.textContent = text; };
  const clearCell = () => { if (cell) delete cell.dataset.v4TtDrop; cell = null; };
  const clearDwell = () => { clearTimeout(dwellTimer); dwellTimer = undefined; if (dwellEl) delete dwellEl.dataset.tuDwellOn; dwellEl = null; dwell = null; };
  // The switch fires once per stay: the zone keeps its (fired) clock until the finger leaves it.
  const fire = () => {
    clearTimeout(dwellTimer); dwellTimer = undefined;
    if (dwellEl) delete dwellEl.dataset.tuDwellOn;
    armed = false; armX = x; armY = y;
    window.dispatchEvent(new CustomEvent(TT_SWITCH_EVENT));
    // The timetable draws in the next frames; then the finger's place is checked again.
    requestAnimationFrame(() => requestAnimationFrame(() => again()));
  };
  const rest = (zone: DwellZone | null, el: HTMLElement | null) => {
    if (!zone) { clearDwell(); return; }
    const step = dwellStep(dwell, zone, Date.now());
    if (step.dwell !== dwell && step.dwell && !step.dwell.fired) {
      // A new zone: its clock starts; the band fills while the finger rests (CSS), and the switch comes at 0.5 s.
      if (dwellEl && dwellEl !== el) delete dwellEl.dataset.tuDwellOn;
      dwellEl = el; if (el) el.dataset.tuDwellOn = '';
      clearTimeout(dwellTimer);
      const since = step.dwell.since;
      dwellTimer = setTimeout(() => {
        const next = dwellStep(dwell, dwell?.zone ?? null, Math.max(Date.now(), since + DWELL_MS));
        dwell = next.dwell;
        if (next.fire) fire();
      }, DWELL_MS);
    }
    dwell = step.dwell;
    if (step.fire) fire();
  };
  // Near the list's top or bottom edge the list scrolls while the finger rests there (mockup ①: another day below); over
  // the timetable, its own body scrolls at its edges (mockup s5c '끝에 대면 아래로 넘어가요').
  const edge = () => {
    frame = 0;
    if (dwell) return;
    if (onGrid) {
      const g = gridAt(x, y);
      if (!g || !armed) return;
      const step = edgeScrollStep(y, g.box.top, g.box.bottom);
      if (!step) return;
      const before = g.body.scrollTop; g.body.scrollTop += step;
      if (g.body.scrollTop !== before) { again(); frame = requestAnimationFrame(edge); }
      return;
    }
    if (!scroller) return;
    const whole = scroller === document.scrollingElement || scroller === document.documentElement;
    const r = whole ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect(), band = 56;
    const step = y < r.top + band ? -Math.ceil((r.top + band - y) / 5) : y > r.bottom - band ? Math.ceil((y - r.bottom + band) / 5) : 0;
    if (!step) return;
    const before = scroller.scrollTop; scroller.scrollTop += step;
    if (scroller.scrollTop !== before) { again(); frame = requestAnimationFrame(edge); }
  };
  return {
    lift(source, id, atY, body, rehit) {
      again = rehit; y = atY; armed = true; onGrid = false;
      if (body) {
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration on this device */ }
        const active = document.activeElement; if (active instanceof HTMLElement && source.contains(active)) active.blur();
        window.getSelection()?.removeAllRanges();
      }
      scroller = scrollerOf(source);
      const box = source.getBoundingClientRect(), n = count(id), repeat = readDragId(id).kind === 'repeat';
      ghost = document.createElement('div'); ghost.dataset.tuGhost = '';
      const name = document.createElement('span'); name.textContent = '⋮⋮ ' + titleOf(id);
      tag = document.createElement('small'); baseTag = repeat ? '↻ 이번 회차' : n > 1 ? n + '개 옮기는 중' : '끄는 중'; tag.textContent = baseTag;
      ghost.append(name, tag);
      Object.assign(ghost.style, { left: box.left + 12 + 'px', width: Math.max(160, box.width - 24) + 'px', top: atY - 22 + 'px' });
      scope.append(ghost);
    },
    move(nx, ny) {
      x = nx; y = ny;
      if (!armed && Math.hypot(nx - armX, ny - armY) >= PRESS_SLOP_PX) armed = true;
      if (ghost) {
        // Over a timetable cell the ghost rides above the finger, so the cell's '13:00에 놓기' shows under it.
        ghost.style.top = ny - (onGrid ? 64 : 22) + 'px';
        // Over the PC time grid, its own preview shows the block; the ghost steps aside.
        ghost.style.visibility = document.elementFromPoint(nx, ny)?.closest('[data-v4-time-panel]') ? 'hidden' : '';
      }
      if (!frame) frame = requestAnimationFrame(edge);
    },
    over(nx, ny, id) {
      x = nx; y = ny;
      // The bottom band and [시간표] take the point first (they sit over the list).
      const el = document.elementFromPoint(nx, ny)?.closest<HTMLElement>('[data-tu-dwell]') ?? null;
      const zone = el?.dataset.tuDwell === 'band' || el?.dataset.tuDwell === 'seg' ? el.dataset.tuDwell as DwellZone : null;
      rest(zone, el);
      if (zone) { onGrid = false; clearCell(); setTag(DWELL_TAG); return true; }
      const g = gridAt(nx, ny);
      if (!g) { onGrid = false; clearCell(); setTag(baseTag); return false; }
      onGrid = true;
      const minute = minuteAt(g.grid, ny), kind = kindOf(id);
      const slot = g.grid.querySelector<HTMLElement>('[data-v4-tt-slot="' + hm(minute) + '"]');
      if (slot !== cell) { clearCell(); cell = slot; }
      const words = kind === 'refuse' ? '' : gridDropLabel(hm(minute), kind);
      if (cell && words) cell.dataset.v4TtDrop = words;
      setTag(words || baseTag);
      if (!frame) frame = requestAnimationFrame(edge);
      return true;
    },
    drop(nx, ny, id) {
      const g = gridAt(nx, ny), day = g?.grid.closest<HTMLElement>('[data-v4-timetable]')?.dataset.v4Timetable;
      if (!g || !day || store.readOnly) return false;
      const res = ttDrop(store, id, day, minuteAt(g.grid, ny), localToday());
      if (!res.ok) { if (res.message) snack({ text: res.message }); return true; }
      void store.commitOps(res.ops).then(
        () => snack({ text: res.text, ...(res.sub ? { sub: res.sub } : {}), undo: res.undo ? { firstOpId: res.ops[0].opId } : undefined }),
        () => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }));
      return true;
    },
    stop() {
      ghost?.remove(); ghost = null; tag = null; cancelAnimationFrame(frame); frame = 0; scroller = null; again = () => {};
      clearCell(); clearDwell(); onGrid = false; armed = true;
    },
  };
}

/** What the list's gestures get once the preview parts are loaded. */
export const moveV2Kit = {
  dragView,
  label: (target: Destination, store: TuStore) => dropLabel(target, store, localToday()),
  UnderSheet,
  FolderFind,
  // 묶음 3 Codex r1 FIX 3: the [고르기] bar's 날짜 · 폴더 show what changes first.
  MoveConfirmSheet,
  chosenDatePreview,
  chosenFolderPreview,
  // 12/4 rule A (mockup s7): 폴더로 만들기 asks first.
  FolderConvertSheet,
  folderConvertPreview,
  // 일정 줄 2a (Codex FIX 10): 지우기 asks what to do with the 일정 under the task.
  EventDeleteSheet,
};
export type MoveV2Kit = typeof moveV2Kit;
