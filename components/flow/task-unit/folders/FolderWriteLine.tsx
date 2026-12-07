'use client';
// 폴더에서 할 일 추가 G (다음 묶음 ①, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html G①~④; first user: "폴더에서 뭔가
// 할일을 추가하는 경험이 쉽지 않네?"): the folder page's own write line at the top of its list, '이사 준비에 할 일 쓰기' (an
// empty folder: '독서에 첫 할 일을 써 보세요', focused on a PC, with the paste hint). It is today's write line (TuLineList, its board's
// chips 폴더 · 이사 준비 / 날짜 없음 / 시각) with the open folder and no date. Enter (or a paste) puts what was written first in
// its group and the line is empty again for the next one; the phone's + (TuToday writeNew) and PC + 할 일 open this line.
import { useEffect, useLayoutEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { TuLineList } from '../line/TuLineList';
import { PHONE_QUERY } from '../phone';
import { revealLine } from '../today/reveal';
import { folderWritePlan } from './folder-write';
import w from './FolderWrite.module.css';

/** The top line's task (`id`, not saved until typed) and the task written just before it this time (`after`). */
export type FolderWrite = { folder: string; id: string; after: string | null };
export const freshWrite = (folder: string, after: string | null = null): FolderWrite => ({ folder, id: newTaskId(), after });

// A press or focus in a sheet opened from the line (붙여 넣기 question, the line's ⋯ menu) is not leaving it.
const inSheet = (node: EventTarget | null) => node instanceof Element && !!node.closest('[role="dialog"], [data-v4-scrim]');

type Media = { matchMedia?: (query: string) => { matches: boolean } };
/**
 * 다음 묶음 통합 (12/8): an empty folder's first line takes focus by itself on a PC only. On a phone (the phone width) or a
 * touch screen (a coarse main pointer, as a tablet) the on-screen keyboard would jump up the moment the folder opens.
 */
export function focusFirstLineOnOpen(win: Media | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (typeof win?.matchMedia !== 'function') return false;
  try { return !win.matchMedia(PHONE_QUERY).matches && !win.matchMedia('(pointer: coarse)').matches; } catch { return false; }
}

/**
 * 12/8 Codex QA P2-2: where the focus may leave for the empty folder's first line — nothing focused (the page), or the button
 * or link that opened the folder (the left list on a PC), but never a field being written or anything in a sheet.
 */
export function takesOpenFocus(active: Element | null, body: Element | null): boolean {
  if (!active || active === body || active.tagName === 'HTML') return true;
  if (active.closest('[role="dialog"], [data-v4-scrim]')) return false;
  return active.matches('button, a[href], [role="button"], [role="link"], [role="tab"], [role="treeitem"], [role="option"]');
}

export function FolderWriteLine({ store, folder, rows, empty, write, setWrite, onMenu }: {
  store: TuStore; folder: TuFolder;
  /** The folder's live top-level tasks. */
  rows: readonly TuTask[];
  /** No task or repeat in the folder yet (G③). */
  empty: boolean;
  write: FolderWrite; setWrite: Dispatch<SetStateAction<FolderWrite>>;
  onMenu?: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const editing = useRef(false), leaving = useRef(false), focusNext = useRef(false);
  const now = useRef(write);
  now.current = write;
  const suffix = store.deviceId.slice(-2);
  const plan = useMemo(() => {
    try { return folderWritePlan(rows, folder.id, write.id, write.after, suffix); } catch { return null; }
  }, [rows, folder.id, write.id, write.after, suffix]);
  const row = store.getTask(write.id);
  const live = row && !row.deleted_at ? row : undefined;

  // The written task goes to its group (and the line is empty again) when the writing is left: focus elsewhere, or the
  // next press outside the line. Picking a date or folder on the board ends the edit inside the line and keeps it.
  const leave = useRef(() => {});
  leave.current = () => {
    const at = now.current;
    if (store.getTask(at.id)) setWrite(freshWrite(at.folder));
  };
  useEffect(() => {
    const outside = (event: Event) => {
      const el = box.current;
      if (!el || (event.target instanceof Node && el.contains(event.target)) || inSheet(event.target)) return;
      if (editing.current) { leaving.current = true; return; }
      leave.current();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside, true); };
  }, []);
  // A line emptied and removed (its task deleted) starts over with a new task.
  useEffect(() => { if (row?.deleted_at && !editing.current) setWrite(freshWrite(folder.id)); });
  function onEditing(id: string | null) {
    if (id) { editing.current = true; leaving.current = false; return; }
    editing.current = false;
    setTimeout(() => {
      const active = document.activeElement;
      if (editing.current || (active && box.current?.contains(active)) || inSheet(active)) return;
      if (leaving.current || (active && active !== document.body)) { leaving.current = false; leave.current(); }
    }, 0);
  }
  // After an Enter or a paste the next line is right after what was just written (in the order written) and focused.
  function restart(made: readonly string[]) {
    focusNext.current = true;
    setWrite(freshWrite(folder.id, made.at(-1) ?? now.current.after));
  }
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    const field = box.current?.querySelector<HTMLTextAreaElement>('textarea[data-tu-title="' + CSS.escape(write.id) + '"]');
    if (field) { field.focus({ preventScroll: true }); revealLine(field); }
  }, [write.id]);
  // G③ an empty folder opens with its first line ready — on a PC only, each time a folder opens here, when the focus is on
  // the page or on the button that opened it (12/8 QA P2-2: the left list's button kept it, so the first keys went nowhere).
  useLayoutEffect(() => {
    if (!empty || store.readOnly || !focusFirstLineOnOpen()) return;
    if (!takesOpenFocus(document.activeElement, document.body)) return;
    box.current?.querySelector<HTMLTextAreaElement>('textarea[data-tu-title]')?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.id]);

  const words = folder.title + (empty ? '에 첫 할 일을 써 보세요' : '에 할 일 쓰기');
  return (
    <div ref={box} className={w.write} data-v14-folder-write="" data-tu-place="" data-tu-unit={live?.do_unit ?? 'none'}
      data-tu-date={live?.do_date ?? ''} data-tu-folder-id={live ? live.folder_id ?? '' : folder.id} data-tu-parent-id="">
      <TuLineList store={store} ids={[write.id]} place={{ folder_id: folder.id, do_unit: 'none', do_date: null, do_time: null, parent_id: null }}
        seed={plan?.seed} before={plan?.before} blankPlaceholder={words} restart={restart} onEditing={onEditing} onMenu={onMenu} />
      {empty && <p className={w.hint} data-v14-folder-write-hint="">여러 줄을 붙여 넣으면 줄마다 할 일 하나가 생겨요.</p>}
    </div>
  );
}
