'use client';
// 줄 쓰기 v2.1 (11/24, approved 09:17), preview accounts only: the write line's kind, hint, board and the commands that
// follow when the line is left. TuLine loads this lazily, so other accounts do not download it (first load as before).
// The field stays the same element throughout (Samsung keyboard: Korean composition and the keyboard stay); only the
// line's kind and look change. Mockup planning/20261117-talk/style-mockup/line-input-v2.html; brief LINE-INPUT-v2-NOTES §8.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { dueAllowed, isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import { I3_WEEK_PICK } from '../v14-flag';
import { localToday, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { BOARD_LABEL, boardKeys, dateChoiceOn, dateChoices, dateValue, emptyEnter, keyHints, lineHint, lineShortcut, OUT_NOTICE,
  REPEAT_CHOICES, type DateChoice, type LineSlot, type ShortcutKey } from '../../../../lib/flow/task-unit/compute/line-input';
import { detachTask } from '../../../../lib/flow/task-unit/actions/commands';
import { memoAppend, memoFits, nestTask, nestedPlace, promotedPlace, strayMemoTask, subLineDateOps, subLineNotice, subTimeDay, taskToMemo,
  type SubLineWhen } from '../../../../lib/flow/task-unit/actions/line-kind';
import { ownDated } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { snack } from '../today/preview-context';
import { useTaskActions } from '../actions/TaskActions';
import { fitText } from './auto-height';
import { DateSheet } from './DateSheet';
import { LineBoard, type BoardItem } from './LineBoard';
import { isMac, usePhysicalKeyboard } from './keyboard-kind';
import { lineReturn, pendingFolder } from './line-return';
import { TimePanel } from './TimePanel';
import { blockDurationMinutes, readTaskDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
// 폴더 고르기 v1 (12/1): the 폴더 panel is the shared 칩 줄, [찾기…] the 찾기 창 (FolderPicker; this part is lazy already).
import { chipsFor, FolderChipRow, FolderDestination, FolderFind } from './FolderPicker';
import { FOLDER_NONE, withPicked } from '../../../../lib/flow/task-unit/compute/folder-picker';
import { suggestTasks, type TaskSuggestion } from '../../../../lib/flow/task-unit/compute/suggest';
// 줄 쓰기 v2.1 (11/24 feedback): ↑·↓ across lines load with this part (preview accounts only).
import './line-arrows';
// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): list pastes on preview lines.
import { pasteAsks, type PasteList } from '../../../../lib/flow/task-unit/actions/paste-lines';
import { onListPaste, type ListPaste } from './use-line-keys';
import { pasteNotice, pasteWords } from './paste-notice';
import { listWords, nestedSubEnds } from './write-rules';
import { chunk, ChunkPart } from '../chunk-part';
// G-02 (12/8 fix 1): the question for more than 10 lines is not in the first screen's code. fix2 (Codex closure P1): it is
// asked for when a write line opens, and when it still cannot come the line says so with [다시] (chunk-part's one rule).
const pasteAsk = chunk(() => import('./PasteAsk'));
// 부탁 링크 주 입구 (ASK-LINK v1.1 2절 1, Codex 2차 FIX 3): an ask pasted into an empty line offers the ask draft; same rule.
const askOffer = chunk(() => import('../ask/AskPasteOffer'));
import { useFlows } from '../flows/FlowContext';
import { followLine, type LineActions, type StartKind } from './TuLine';

type Kind = { k: 'task' } | { k: 'sub'; parent: string } | { k: 'memo'; parent: string };
type Panel = 'folder' | 'folder-sheet' | 'date' | 'date-sheet' | 'time' | 'repeat' | null;
/** 시간 sets the time through a move, which ends the edit; the line opens its 시간 panel again when it is written next. */
const reopen: { id: string; panel: Panel; at: number } = { id: '', panel: null, at: 0 };
/** What TuLine asks of this part while the line is written. */
export type V21Handle = {
  /** The kind of the line an Enter makes (a memo line makes a memo line; a sub-task line's place says so itself). */
  nextKind(): StartKind | undefined;
  /** Enter on the empty line: steps out one level; true when it did. */
  outward(): boolean;
  /** The line is merged into the one above (Backspace): nothing follows. */
  off(): void;
  /** Before the edit closes: a memo line's text goes into the task above's memo; true when the field was taken. */
  beforeEnd(): boolean;
  /** After the edit closed: a sub-task line joins its parent, a sub-task turned back into a task leaves it. */
  afterEnd(): void;
  /** Enter in the middle of a memo line, or pasted lines: the lines before join the memo, the rest stays; true when handled. */
  memoSplit(parts: string[]): boolean;
  /** Before an edit is taken: a memo line whose text no longer fits the memo above becomes an ordinary task line. */
  fitMemo(text: string): void;
  /** The time before the title was tapped: the 날짜 panel opens. */
  openDate(): void;
  /**
   * A physical keyboard on the line (11/24 19:3x feedback): Tab → 하위로, Shift+Tab ← 위로, Ctrl/⌘+M 메모 ↔ 할 일,
   * Esc 완료 (a panel closes first), Ctrl/⌘+. onto the board. Tab never leaves the line. True when handled.
   */
  shortcut(event: ShortcutKey): boolean;
};
type Keys = { refreshPlace(): void; commitComposition(el: HTMLTextAreaElement): void; input(el: HTMLTextAreaElement, composing: boolean): void;
  currentInput(): { id: string; entry: import('../../../../lib/flow/task-unit/model/store-port').TuJournalEntry } | undefined };
// Codex P2 (24e review): a memo line's kind and parent are kept on this device too, so a line that closes without its
// edit ending (the page goes away) still goes into the memo when the app opens next. The text itself is in the journal.
const MEMO_LINE = 'flowme-line-memo/1:';
/** Codex P1 (r3·r4): the memo above cannot take this line, so it is written as an ordinary task line. */
const MEMO_FULL = '메모가 가득 찼어요. 할 일로 씁니다.';
function noteMemoLine(id: string, parent: string | null) {
  try { if (parent) localStorage.setItem(MEMO_LINE + id, JSON.stringify({ parent, at: Date.now() })); else localStorage.removeItem(MEMO_LINE + id); } catch { /* no storage */ }
}
const sweptStores = new WeakSet<object>();
/** Memo lines left as tasks by a page that closed while they were written: they join their task's memo now. */
function settleMemoLines(store: TuStore, editingId: () => string | null, only?: string) {
  let keys: string[] = [];
  try { keys = Object.keys(localStorage).filter(k => k.startsWith(MEMO_LINE) && (!only || k === MEMO_LINE + only)); } catch { return; }
  for (const key of keys) {
    const lineId = key.slice(MEMO_LINE.length);
    let note: { parent?: string; at?: number } = {};
    try { note = JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { /* broken note */ }
    const row = store.getTask(lineId), old = Date.now() - (note.at ?? 0) > 864e5;
    if (lineId === editingId()) continue;
    if (!note.parent || !row || row.deleted_at) { if (old || row?.deleted_at || !note.parent) noteMemoLine(lineId, null); continue; }
    try { const ops = taskToMemo(store, row, note.parent, row.title); if (ops.length) void store.commitOps(ops).catch(() => {}); }
    catch { /* too long or gone: it stays a task */ }
    noteMemoLine(lineId, null);
  }
}
const activeLineId = () => (document.activeElement as HTMLElement | null)?.closest?.('[data-tu-line]')?.getAttribute('data-tu-line') ?? null;
/**
 * Codex P2 (24e): a memo line that goes away while it is written without its edit ending (another view in the same
 * tab: no blur reaches it) finishes the way a reload does, once its typed text is saved.
 */
function settleLater(store: TuStore, id: string) {
  const run = () => settleMemoLines(store, activeLineId, id);
  const settle = (store as Partial<{ flush(): Promise<void> }>).flush;
  void Promise.race([settle ? settle.call(store).catch(() => {}) : undefined, new Promise(done => setTimeout(done, 2000))]).then(run, run);
}
export type V21Context = {
  id: string; store: TuStore; row: TuTask | undefined; actions: LineActions; keys: Keys;
  field: RefObject<HTMLTextAreaElement | null>; shell: RefObject<HTMLDivElement | null>; chosenHost: RefObject<HTMLSpanElement | null>;
  override: MutableRefObject<TuPlace | null>; pendingFolderTitle: () => string | null;
  above: string | null; startKind?: StartKind; nested: boolean; board: boolean; writingNew: boolean; isEditing: () => boolean;
  place: () => TuPlace; restoreFocus: () => void; changePlace: (next: TuPlace) => void; createFolder: (title: string) => void;
  openRuleEditor: (button: HTMLButtonElement) => void; setRepeatError: (text: string) => void;
  maxDay: string | null | undefined; onAnchor: (() => void) | undefined; clearLeaving: () => void;
  /** 폰 달력 (12/2, Codex r2): a day's write line says its date ('12월 5일에 할 일 쓰기') where it would say 할 일 쓰기. */
  blankPlaceholder?: string;
};

export function LineV21({ handle, ctx }: { handle: MutableRefObject<V21Handle | null>; ctx: V21Context }) {
  const { id, store, row, actions, keys, field, override } = ctx;
  const kindRef = useRef<Kind | null>(null), kindOff = useRef(false);
  const [, setKindShown] = useState<Kind | null>(null);
  const [left, setLeft] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  /** The 폴더 panel's chips, made when it opens: [이 줄의 폴더 ✓] [최근 3] [폴더 없음] (they do not move while pressed). */
  const folderRow = useRef<(string | null)[] | null>(null);
  if (panel !== 'folder' && panel !== 'folder-sheet') folderRow.current = null;
  // Preview lines are always inside TuToday's TaskActionsProvider (더 보기 opens 자세히 through it).
  const taskActions = useTaskActions();
  // A physical keyboard: the board is one row under the line with its keys shown (not pinned over the list).
  const physical = usePhysicalKeyboard(ctx.board);
  // 원하는 줄에 쓰기 [새 폴더] (11/24): the no-folder line opened for a new folder writes into it; the folder made for it
  // goes again when this line ends with nothing written (the orchestrator's choice on Gemini's 21:2x check).
  const madeFolder = useRef<{ id: string; opId: string } | null>(null);
  useEffect(() => {
    if (!ctx.board || !pendingFolder.id || Date.now() - pendingFolder.at > 3000 || store.getTask(id)) return;
    const folder = pendingFolder.id, created = pendingFolder.created, opId = pendingFolder.opId;
    pendingFolder.id = '';
    ctx.changePlace({ ...ctx.place(), folder_id: folder });
    madeFolder.current = created ? { id: folder, opId } : null;
  }, [ctx.board, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 자동 완성 (11/24): what is typed in the line, for up to three earlier titles above the board.
  const [query, setQuery] = useState('');
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const take = () => setQuery(el.value);
    el.addEventListener('input', take); el.addEventListener('compositionend', take);
    return () => { el.removeEventListener('input', take); el.removeEventListener('compositionend', take); };
  }, [field]);
  // The chips show only while the list keeps three lines or more above the board and the keyboard (a phone's on-screen
  // keyboard leaves little room); under the line (a physical keyboard) there is always room.
  const [roomy, setRoomy] = useState(true);
  useEffect(() => {
    if (!ctx.board || physical) { setRoomy(true); return; }
    const viewport = window.visualViewport;
    const check = () => {
      const top = Math.max(0, (field.current?.closest('[data-tu-scroll]') as HTMLElement | null)?.getBoundingClientRect().top ?? 0);
      const cells = ctx.shell.current?.querySelector('[data-tu-line-board] [data-board-key]')?.parentElement?.getBoundingClientRect().height ?? 120;
      setRoomy((viewport?.height ?? window.innerHeight) - top - cells - 48 >= 3 * 44);
    };
    check(); viewport?.addEventListener('resize', check);
    return () => viewport?.removeEventListener('resize', check);
  }, [ctx.board, physical, field, ctx.shell]);
  useEffect(() => {
    if (!ctx.board || reopen.id !== id || Date.now() - reopen.at > 3000) return;
    reopen.id = ''; setPanel(reopen.panel);
  }, [ctx.board, id]);
  /** The line's kind: as chosen on the board, else from where it is (a sub-task's line, a memo line made by Enter). */
  function currentKind(): Kind {
    if (kindRef.current) return kindRef.current;
    const base = ctx.place();
    if (base.parent_id) return { k: 'sub', parent: base.parent_id };
    if (ctx.startKind) return { k: 'memo', parent: ctx.startKind.parent };
    return { k: 'task' };
  }
  /** The task → 하위로 and 메모 attach to: the task above (its own parent when it is a sub-task). */
  function aboveTarget(): string | null {
    const above = ctx.above ? store.getTask(ctx.above) : undefined;
    if (!above || above.deleted_at || above.id === id) return null;
    return above.parent_id ?? above.id;
  }
  function slotNow(full = false): LineSlot {
    const k = currentKind(), p = ctx.place();
    const folder = k.k === 'task' && p.folder_id ? store.getFolders().find(f => f.id === p.folder_id && !f.deleted_at)?.title ?? ctx.pendingFolderTitle() : null;
    return { kind: k.k, above: !!aboveTarget(), folder, leftFolder: left && !p.folder_id,
      hasChildren: full && !!row && store.getTasks().some(t => t.parent_id === id && !t.deleted_at) };
  }
  /** Changes what the line is, in place. A line with nothing saved yet is written straight into its new place. */
  function setKind(next: Kind) {
    const data = actions.place(id), now = override.current;
    if (next.k === 'sub') override.current = nestedPlace(store, next.parent) ?? now;
    else if (now && !now.parent_id) override.current = now;
    else override.current = data.parent_id ? promotedPlace(store, data.parent_id) : null;
    kindRef.current = next; kindOff.current = false; setKindShown(next); setPanel(null);
    noteMemoLine(id, next.k === 'memo' ? next.parent : null);
    keys.refreshPlace();
    ctx.restoreFocus();
  }
  function reset() { kindRef.current = null; kindOff.current = false; setKindShown(null); setLeft(false); setPanel(null); setQuery(''); }
  /** A suggestion picked: its title fills the line; a task line goes to that task's folder as well. */
  function pickSuggestion(s: TaskSuggestion) {
    const el = field.current;
    if (!el || store.readOnly) return;
    keys.commitComposition(el);
    el.value = s.title; fitText(el); el.setSelectionRange(s.title.length, s.title.length);
    keys.input(el, false);
    setQuery('');
    const at = ctx.place();
    if (currentKind().k === 'task' && s.folderId && s.folderId !== at.folder_id && store.getFolders().some(f => f.id === s.folderId && !f.deleted_at))
      ctx.changePlace({ ...at, folder_id: s.folderId });
    else ctx.restoreFocus();
  }
  /** 메모 ↔ 할 일 (Ctrl/⌘+M): a memo line goes back to a task line; otherwise it becomes a memo line where 메모 is offered. */
  function toggleMemo() {
    const k = currentKind();
    if (k.k === 'memo') { setKind({ k: 'task' }); return; }
    if (!boardKeys(slotNow(true)).includes('memo')) return;
    const t = k.k === 'sub' ? k.parent : aboveTarget();
    if (!t) return;
    if (!memoFits(store, t, field.current?.value ?? '', row && !row.deleted_at ? row.memo : null)) { snack({ text: '메모가 가득 찼어요' }); return; }
    setKind({ k: 'memo', parent: t });
  }
  /** Ctrl/⌘+. : onto the board's first button (←→↑↓ move, Enter picks, Esc comes back). */
  function focusBoard() {
    ctx.shell.current?.querySelector<HTMLButtonElement>('[data-tu-line-board] button[data-board-key]:not(:disabled)')?.focus();
  }
  /**
   * 더 보기: the line's text is saved first (the edit ends, as when the line is left), then 자세히 opens for its task; when
   * 자세히 closes, the caret comes back to this line (line-return).
   */
  function more() {
    const el = field.current;
    if (!el) return;
    keys.commitComposition(el);
    if (!store.getTask(id) && !el.value.trim()) { snack({ text: '먼저 할 일을 써 주세요' }); ctx.restoreFocus(); return; }
    lineReturn.id = id;
    el.blur();
    let tries = 0;
    const open = () => { if (store.getTask(id)) taskActions.openDetail(id); else if (++tries < 40) requestAnimationFrame(open); else lineReturn.id = ''; };
    open();
  }
  /** The line's saved task, if any. */
  const savedRow = () => { const t = row && !row.deleted_at ? store.getTask(id) : undefined; return t && !t.deleted_at ? t : undefined; };
  /**
   * 시간: the line goes to that time on its day (today when it has no day); null takes the time away. G3 (12/8 d5): a 하위
   * line keeps its task and its place under it — the day it shows on gets that time as its own (the own-date move, 되돌리기).
   */
  function pickTime(time: string | null) {
    const kind = currentKind();
    if (kind.k === 'sub') { setPanel(null); subDate({ do_unit: 'day', do_date: subTimeDay(store, savedRow(), kind.parent, localToday(), time), do_time: time }); return; }
    const at = ctx.place(), day = at.do_unit === 'day' && at.do_date ? at.do_date : localToday();
    if (I3_WEEK_PICK && isBaseDay(savedRow())) { moveTo({ do_unit: 'day', do_date: day, do_time: time }); return; }
    if (store.getTask(id)) { reopen.id = id; reopen.panel = 'time'; reopen.at = Date.now(); }
    ctx.changePlace({ ...at, do_unit: 'day', do_date: day, do_time: time });
  }
  useEffect(() => {
    if (sweptStores.has(store)) return;
    sweptStores.add(store);
    settleMemoLines(store, activeLineId);
    const later = setTimeout(() => settleMemoLines(store, activeLineId), 4000); // the journal may still be replaying
    return () => clearTimeout(later);
  }, [store]);
  // Codex P2 (24e): the line goes away still marked as a memo line (오늘 → 캘린더 in the same tab: no blur, no end):
  // it joins the memo once its typed text is saved, as after a reload, instead of staying a task until the next reload.
  useLayoutEffect(() => () => {
    let marked = false;
    try { marked = !store.readOnly && localStorage.getItem(MEMO_LINE + id) !== null; } catch { /* no storage */ }
    if (marked) settleLater(store, id);
  }, [store, id]);
  const pendingKind = (): Kind | null => store.readOnly || kindOff.current ? null : kindRef.current ?? (ctx.startKind ? { k: 'memo', parent: ctx.startKind.parent } : null);
  // 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): several lines pasted here are one task each (a memo line pastes as before); up to
  // 10 go in at once with '… N개를 넣었어요 · 되돌리기', more wait for '할 일 N개를 넣을까요?'.
  const [ask, setAsk] = useState<{ list: PasteList; put: Parameters<ListPaste>[1]; done: ReturnType<typeof pasteNotice> } | null>(null);
  const [offer, setOffer] = useState<{ text: string } | null>(null);
  const flows = useFlows();
  const takeList = useRef<ListPaste>(() => false);
  takeList.current = (list, put) => {
    const kind = currentKind();
    if (kind.k === 'memo') return false;
    // 부탁 링크 (Codex 3차 FIX): one line that reads like an ask goes into the line first, always; on an empty top-level line
    // where links can be made a small strip ("부탁 글 같아요 · [부탁 초안으로]") shows under it without taking the focus.
    if (list.ask) {
      if (kind.k !== 'task' || !flows?.links || field.current?.value) return false;
      if (put(list.line)) setOffer({ text: list.line });
      return true;
    }
    if (list.items.length < 2) { if (list.items.length) put(list.items[0]); return true; }
    const done = pasteNotice(store, id, pasteWords(kind.k === 'sub', slotNow().folder));
    if (pasteAsks(list)) setAsk({ list, put, done });
    else put(list.items.join('\n'), done);
    return true;
  };
  useEffect(() => (store.readOnly ? undefined : onListPaste(id, (list, put) => takeList.current(list, put))), [store, id]);
  // fix2: the question's part comes while the line opens, before a paste can need it (offline later: it is already here).
  useEffect(() => { if (!store.readOnly) pasteAsk.preload(); }, [store]);
  useEffect(() => { if (!store.readOnly && flows?.links) askOffer.preload(); }, [store, flows?.links]);
  /** The answer: the line takes focus again (its edit begins anew) and the lines go where the paste was. */
  function answer(text: string, notice: boolean) {
    const now = ask, el = field.current;
    setAsk(null);
    if (!now || !el) return;
    el.focus({ preventScroll: true });
    if (!now.put(text, notice ? now.done : undefined)) snack({ text: '줄이 그사이 바뀌어서 넣지 않았어요. 다시 붙여 넣어 주세요.' });
  }
  // A question that cannot load keeps the paste (nothing goes in, the line keeps its text) and says so in the line's place.
  const asking = ask ? <ChunkPart chunk={pasteAsk} render={({ PasteAsk }) => <PasteAsk list={ask.list} close={() => setAsk(null)}
    many={() => answer(ask.list.items.join('\n'), true)} one={() => answer(ask.list.line, false)} />} />
    : offer && flows ? <ChunkPart chunk={askOffer} render={({ AskPasteStrip, openAskPasteSheet }) => <AskPasteStrip text={offer.text}
      today={localToday()} close={() => setOffer(null)} open={() => {
        // The line ends first (its words are saved as this line's task), then the ② screen turns that task into the ask.
        const text = offer.text;
        setOffer(null);
        field.current?.blur();
        openAskPasteSheet({ text, store, flows, today: localToday(), intoTask: id });
      }} />} /> : null;

  handle.current = {
    nextKind() { const k = currentKind(); return k.k === 'memo' ? { k: 'memo', parent: k.parent } : undefined; },
    outward() {
      if (store.readOnly) return false;
      // 다음 묶음 A② (12/8): in a 하위 할 일 list (under its task, 자세히) Enter on the empty line ends the writing; the folder
      // page's own top line (G) stays in its folder.
      if (nestedSubEnds({ nested: ctx.nested, chosen: !!kindRef.current, parent: ctx.place().parent_id })
        || field.current?.closest('[data-v14-folder-write]')) return false;
      const step = emptyEnter(slotNow());
      if (step === 'finish') return false;
      if (step === 'to-task') setKind({ k: 'task' });
      else {
        override.current = { ...ctx.place(), folder_id: null }; setLeft(true);
        if (row?.folder_id) void store.setFolder(id, null);
        keys.refreshPlace();
      }
      snack({ text: OUT_NOTICE[step] });
      return true;
    },
    off() { kindOff.current = true; noteMemoLine(id, null); },
    openDate() { setPanel('date'); },
    shortcut(event) {
      if (store.readOnly) return false;
      const action = lineShortcut(event, { kind: currentKind().k, canSub: boardKeys(slotNow(true)).includes('sub'), panelOpen: !!panel });
      if (action === 'sub') { const t = aboveTarget(); if (t) setKind({ k: 'sub', parent: t }); }
      else if (action === 'up') setKind({ k: 'task' });
      else if (action === 'memo') toggleMemo();
      else if (action === 'board') focusBoard();
      else if (action === 'close-panel') setPanel(null);
      else if (action === 'done') field.current?.blur();
      return action !== null;
    },
    memoSplit(parts) {
      const kind = currentKind(), el = field.current;
      if (kind.k !== 'memo' || !el || parts.length < 2) return false;
      // Codex P2: the lines before the caret join the memo; the rest stays in this same line (no task for it).
      const rest = parts[parts.length - 1];
      try {
        const ops = memoAppend(store, kind.parent, parts.slice(0, -1).join('\n'));
        if (ops.length) void store.commitOps(ops).catch(() => {});
        el.value = rest;
      } catch (error) {
        // Nothing is joined or cut (Codex P1 r3): the lines are split as on a task line.
        snack({ text: error instanceof Error ? error.message : '메모에 넣지 못했습니다.' });
        return false;
      }
      el.setSelectionRange(0, 0); fitText(el);
      queueMicrotask(() => { if (field.current === el) keys.input(el, false); });
      return true;
    },
    fitMemo(text) {
      const kind = currentKind();
      if (kind.k !== 'memo' || store.readOnly) return;
      const saved = store.getTask(id);
      if (memoFits(store, kind.parent, text, saved && !saved.deleted_at ? saved.memo : null)) return;
      // Codex P1 (r3·r4): it no longer fits the memo above. Before the edit is taken (no journal write here), the line
      // becomes an ordinary task line, so the split, paste and save that follow are the task line's own.
      kindRef.current = { k: 'task' }; kindOff.current = false; setKindShown(kindRef.current); setPanel(null);
      noteMemoLine(id, null);
      snack({ text: MEMO_FULL });
    },
    beforeEnd() {
      const kind = pendingKind(), el = field.current;
      if (kind?.k !== 'memo' || !el) return false;
      keys.commitComposition(el);
      const text = el.value, saved = store.getTask(id);
      let ops: TuOp[] = [];
      try { ops = taskToMemo(store, saved, kind.parent, text); }
      catch (error) { snack({ text: error instanceof Error ? error.message : '메모로 바꾸지 못했습니다.' }); noteMemoLine(id, null); return false; }
      if (!ops.length) return false;
      noteMemoLine(id, null);
      let input = keys.currentInput();
      // Codex P2: a saved task's last title edit is kept as its own change first, so undoing the memo brings it back
      // with that title.
      if (saved && !saved.deleted_at && input && saved.title !== text) {
        void store.commitOps([{ kind: 'task.set', group: 'title', id, opId: newOpId(), at: Date.now(), base: input.entry.base, value: { title: text } }], input).catch(() => {});
        input = undefined;
      }
      // The typed input goes with the memo (a save still waiting is cancelled). A first save already running when the
      // line was left cannot be taken back: once saves settle, a task it left for this line goes as well.
      const settle = (store as Partial<{ flush(): Promise<void> }>).flush;
      const sweep = () => {
        // Only that save's task: this line's id, the memo text as its title, and the line not being written again.
        // A task already saved went with the memo itself (its delete is in ops), so there is nothing to sweep, and a
        // memo turned back with Ctrl+Z before the saves settled keeps the task it brought back (Codex P1 24e).
        if (ctx.isEditing() || (saved && !saved.deleted_at)) return;
        const stray = strayMemoTask(store, id, text, kind.parent);
        if (stray.length) void store.commitOps(stray).catch(() => {});
      };
      void store.commitOps(ops, input)
        .then(() => Promise.race([settle ? settle.call(store).catch(() => {}) : undefined, new Promise(done => setTimeout(done, 2000))]))
        .then(sweep, sweep);
      el.value = ''; fitText(el); ctx.clearLeaving();
      return true;
    },
    afterEnd() {
      setOffer(null);
      const kind = pendingKind(), made = madeFolder.current;
      madeFolder.current = null;
      // The folder made for this line goes again when no task is in it as the line ends (even when the line left it and
      // something was written outside): taken back by its own undo when it can be (Gemini review P2-7).
      // A folder whose creation the server turned down is not taken back: there is nothing there to delete (Codex r2).
      if (made && !(made.opId && store.isRejected?.([made.opId])) && !store.getTasks().some(task => !task.deleted_at && task.folder_id === made.id)) {
        const target = { firstOpId: made.opId };
        void (made.opId && store.canUndoCommand(target) ? store.undo(target) : store.deleteFolder(made.id, false)).catch(() => {});
      }
      reset(); noteMemoLine(id, null);
      if (!kind || kind.k === 'memo') return;
      const saved = store.getTask(id);
      try {
        const ops = !saved || saved.deleted_at ? [] : kind.k === 'sub' ? nestTask(store, saved, kind.parent, localToday())
          : saved.parent_id ? detachTask(store, saved, localToday()) : [];
        if (ops.length) void store.commitOps(ops).catch(() => {});
      } catch (error) { snack({ text: error instanceof Error ? error.message : '줄을 옮기지 못했습니다.' }); }
    },
  };
  useLayoutEffect(() => () => { if (handle.current) handle.current = null; }, [handle]);
  // A physical keyboard's shortcuts on this line (11/24 19:3x): the field's own listener, so the screens every account loads
  // carry nothing for them. Left alone during a Korean composition.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    let composing = false;
    const start = () => { composing = true; }, stop = () => { composing = false; };
    const key = (e: KeyboardEvent) => { if (!composing && !e.isComposing && e.keyCode !== 229 && handle.current?.shortcut(e)) e.preventDefault(); };
    el.addEventListener('compositionstart', start); el.addEventListener('compositionend', stop); el.addEventListener('keydown', key);
    return () => { el.removeEventListener('compositionstart', start); el.removeEventListener('compositionend', stop); el.removeEventListener('keydown', key); };
  }, [field, handle]);

  // The hint, the line's look and the values chosen for a line not written yet (they show at its end when large text
  // hides them on the board). TuLine leaves these to this part for preview accounts.
  const k = currentKind(), p = ctx.place();
  const placeholder = lineHint(slotNow(), ctx.blankPlaceholder, !row);
  // 다음 묶음 A③·G③ (12/8): 자세히's empty 하위 line and an empty folder's top line say their list's words.
  const home = actions.place(id);
  const hint = listWords({ words: ctx.blankPlaceholder, rowless: !row, chosen: !!kindRef.current, left, kind: k.k, nested: ctx.nested,
    atHome: p.folder_id === home.folder_id && p.parent_id === home.parent_id, entry: !!field.current?.closest('[data-v14-folder-write]') }) ?? placeholder;
  const indent = k.k !== 'task' && !ctx.nested;
  const chosen: string[] = [];
  if (ctx.board && override.current && k.k === 'task') {
    const base = actions.place(id);
    if (p.do_date !== base.do_date || p.do_unit !== base.do_unit) chosen.push(dateValue(p, localToday()));
    if (p.folder_id && p.folder_id !== base.folder_id) chosen.push(store.getFolders().find(f => f.id === p.folder_id)?.title ?? ctx.pendingFolderTitle() ?? '');
  }
  const chosenKey = chosen.filter(Boolean).join('\u0000');
  const suggestions = useMemo<TaskSuggestion[]>(() => {
    const typed = query.trim();
    if (!ctx.board || panel || k.k === 'memo' || !typed) return [];
    const past = store.getTasks().filter(task => !task.deleted_at && task.id !== id && task.title.trim())
      .map(task => ({ title: task.title, folderId: task.parent_id ? null : task.folder_id, doneOrSeenAt: task.done_on ?? task.do_date ?? task.updated_at.slice(0, 10) }));
    return suggestTasks(typed, past, { today: localToday(), folderId: p.folder_id ?? null, limit: 3 }).filter(s => s.title.trim() !== typed).slice(0, 2);
  }, [query, ctx.board, panel, k.k, store, id, p.folder_id]);
  useLayoutEffect(() => {
    if (k.k === 'memo' && ctx.isEditing() && !kindOff.current) noteMemoLine(id, k.parent);
    const el = field.current, shell = ctx.shell.current, host = ctx.chosenHost.current;
    if (el && el.placeholder !== hint) el.placeholder = hint;
    if (shell) {
      shell.dataset.tuLineKind = k.k;
      if (indent) shell.dataset.tuLineIndent = ''; else delete shell.dataset.tuLineIndent;
    }
    if (host) host.replaceChildren(...(chosenKey ? chosenKey.split('\u0000') : []).map(text => {
      const span = document.createElement('span'); span.dataset.tuLineChosen = ''; span.textContent = text; return span; }));
  });
  // The paste question stays while the line's edit ends (its button takes focus).
  if (!ctx.board) return asking;

  // ---- the board ----
  function moveTo(when: TuWhen) {
    setPanel(null);
    if (I3_WEEK_PICK && isBaseDay(savedRow())) { taskActions.changeBaseWhen(id, when); return; }
    ctx.changePlace({ ...ctx.place(), ...when });
  }
  /** G3: 날짜 정하기 on a 하위 line — a day alone keeps its time (a task's rule); a changed time in the sheet goes with it. */
  function subPick(w: TuWhen, timeChanged: boolean) {
    setPanel(null);
    subDate(timeChanged ? w : { do_unit: w.do_unit, do_date: w.do_date });
  }
  /**
   * 12/4 rule A: a 하위 line given another day stays under its task with that day as its own (the drag's own-date move),
   * "견적 받기를 12/5 토요일로 옮겼어요" with 되돌리기; null ('위 할 일과 같이') takes the own date away. The edit closes first
   * (the text is saved and a line just made 하위 joins its task); then the move is one command. 따로 떼어 내기 stays in ⋯.
   * G3: a time given with the day (시간, 시간 빼기, the sheet's time) is saved with it; without one its time stays.
   */
  function subDate(when: SubLineWhen | null) {
    const el = field.current, kind = currentKind();
    if (!el || kind.k !== 'sub' || store.readOnly) return;
    keys.commitComposition(el);
    const text = el.value;
    if (!store.getTask(id) && !text.trim()) { snack({ text: '먼저 할 일을 써 주세요' }); ctx.restoreFocus(); return; }
    // The tap may have been on the board (시간's 정하기, the sheet's 확인 or day): blur what holds the focus in the line, so
    // the line's onBlur ends the edit as the field's own blur does (the board would stay open once that button is gone).
    const at = document.activeElement;
    (at instanceof HTMLElement && at !== el && ctx.shell.current?.contains(at) ? at : el).blur();
    let tries = 0;
    const apply = () => {
      const now = store.getTask(id);
      if (!now || now.deleted_at || now.parent_id !== kind.parent) { if (++tries < 40) requestAnimationFrame(apply); return; }
      let ops: TuOp[];
      try { ops = subLineDateOps(store, now, when, localToday()); }
      catch (error) { snack({ text: error instanceof Error ? error.message : '날짜를 바꾸지 못했어요.' }); return; }
      if (!ops.length) return;
      void store.commitOps(ops).then(() => snack({ text: subLineNotice(text.trim() || now.title, now, when, localToday()), undo: { firstOpId: ops[0].opId } }),
        () => snack({ text: '저장하지 못했어요. 다시 해 주세요.' }));
    };
    apply();
  }
  function pickDate(choice: DateChoice) {
    const kind = currentKind(), at = ctx.place();
    if (choice.key === 'same') {
      setPanel(null);
      // 12/4 rule A: a 하위 line with a date of its own follows its task again.
      if (kind.k === 'sub' && ownRow) { subDate(null); return; }
      ctx.restoreFocus(); return;
    }
    if (choice.key === 'time') { setPanel(panel === 'time' ? 'date' : 'time'); return; }
    if (choice.key === 'pick' || !choice.when) { setPanel(panel === 'date-sheet' ? 'date' : 'date-sheet'); return; }
    if (ctx.maxDay && choice.when.do_date > ctx.maxDay) { setPanel('date-sheet'); return; }
    // A 하위 line: the day alone — its own time stays on a day, as a task's does (G3).
    if (kind.k === 'sub') { setPanel(null); subDate({ do_unit: choice.when.do_unit, do_date: choice.when.do_date }); return; }
    moveTo({ do_unit: choice.when.do_unit, do_date: choice.when.do_date, do_time: choice.when.do_unit === 'day' ? at.do_time ?? null : null });
  }
  function pickFolder(folderId: string | null) { setPanel(null); setLeft(false); ctx.changePlace({ ...ctx.place(), folder_id: folderId }); }
  function pickRepeat(key: (typeof REPEAT_CHOICES)[number]['key'], button: HTMLButtonElement) {
    if (key === 'none') { setPanel(null); ctx.restoreFocus(); return; }
    if (key === 'pick') { setPanel(null); ctx.openRuleEditor(button); return; }
    const el = field.current;
    if (!el) return;
    keys.commitComposition(el);
    const text = el.value;
    let draft: TuRepeatDraft;
    try { draft = draftFromLine(store, id, text, ctx.place()); } catch (e) { ctx.setRepeatError(e instanceof Error ? e.message : '반복을 만들 수 없습니다.'); return; }
    const day = weekday(draft.start_date);
    const rule = key === 'daily' ? { freq: 'daily' as const } : { freq: 'weekly' as const, weekdays: [day] };
    setPanel(null);
    const made = Promise.resolve(createFromLine(store, id, { ...draft, rule }, keys.currentInput()));
    el.blur();
    ctx.clearLeaving(); el.value = ''; fitText(el);
    // 저장 믿음 (12/1, Codex FIX): the notice waits for the server on the rows the new repeat's command touched.
    void made.then(() => { const track = store.commandIds?.('last'); snack({ text: '“' + text.trim() + '” ' + (key === 'daily' ? '매일' : '매주 ' + '월화수목금토일'[day - 1] + '요일') + ' 반복으로 만들었어요', ...(track ? { track } : {}) }); },
      e => ctx.setRepeatError(e instanceof Error ? e.message : '반복을 만들지 못했습니다.'));
  }
  const today = localToday(), slot = slotNow(true);
  // 12/4 rule A: a saved 하위 line with a date of its own shows that date (else '위 할 일과 같이').
  const saved = row && !row.deleted_at ? store.getTask(id) : undefined;
  const dayOnly = I3_WEEK_PICK && isBaseDay(saved);
  const ownRow = k.k === 'sub' && saved && !saved.deleted_at && saved.parent_id === k.parent && ownDated(saved) ? saved : null;
  const back = (title: string): BoardItem => ({ key: 'back', label: '← ' + title, back: true, onClick: () => { setPanel(null); ctx.restoreFocus(); } });
  let items: BoardItem[], label = '이 줄에서 할 수 있는 것', sheet: React.ReactNode = null, folderBand: React.ReactNode = null;
  if (panel === 'date' || panel === 'date-sheet' || panel === 'time') {
    const sub = k.k === 'sub';
    items = [...dateChoices(today, sub, !dayOnly && dueAllowed(saved)).filter(c => !dayOnly || c.key !== 'next-week').map((c): BoardItem => ({ key: 'date-' + c.key, label: c.label,
      value: c.key === 'time' ? p.do_time?.slice(0, 5) ?? '없음' : undefined,
      pressed: c.key === 'pick' || c.key === 'time' ? undefined : sub ? (ownRow ? c.key !== 'same' && dateChoiceOn(c, ownRow) : c.key === 'same') : dateChoiceOn(c, p),
      expanded: c.key === 'pick' ? panel === 'date-sheet' : c.key === 'time' ? panel === 'time' : undefined, onClick: () => pickDate(c) })), back('날짜')];
    if (panel === 'time') {
      const saved = savedRow(), now = new Date();
      // 오늘 화면 정리 2 — D5: the timetable's free times of the day pickTime puts the line on (its own day, else today; a 하위
      // line's own day, else the day it shows on under its task — G3).
      const timeDay = k.k === 'sub' ? subTimeDay(store, savedRow(), k.parent, today) : p.do_unit === 'day' && p.do_date ? p.do_date : today;
      sheet = <TimePanel value={p.do_unit === 'day' ? p.do_time ?? null : null} onToday={timeDay === today}
        nowMinutes={now.getHours() * 60 + now.getMinutes()} choose={pickTime}
        free={{ store, day: timeDay, today, minutes: blockDurationMinutes(readTaskDuration(saved?.own_values ?? null)), selfKey: saved ? id : null }} />;
    }
    label = '날짜 고르기';
    // G3 (E113): a 하위 line's sheet starts from its own day and time, so its time field is that time and is saved.
    if (panel === 'date-sheet') sheet = <>
      <DateSheet commitTimeOnly dayOnly={dayOnly} value={sub ? ownRow?.do_date ?? null : p.do_date}
        when={sub ? ownRow ? { do_unit: ownRow.do_unit, do_date: ownRow.do_date, do_time: ownRow.do_time } : undefined : { do_unit: p.do_unit, do_date: p.do_date, do_time: p.do_time ?? null }}
        maxDay={ctx.maxDay} onAnchor={ctx.onAnchor} chooseWhen={(w, timeChanged) => sub ? subPick(w, timeChanged) : moveTo(w)} />
      {/* 저장 규칙이 거절하는 선택지는 내놓지 않는다: 일정·기준 날에는 마감이 없다 (event-read dueAllowed). */}
      {!dayOnly && dueAllowed(saved) && <DateSheet due value={p.due_date ?? null} choose={due => { setPanel(null); ctx.changePlace({ ...ctx.place(), due_date: due }); }} />}</>;
  } else if (panel === 'folder' || panel === 'folder-sheet') {
    const folders = store.getFolders(), current = p.folder_id ?? null;
    const order = folderRow.current ??= chipsFor(folders, store.getTasks(), current);
    const live = order.filter(fid => fid === null || folders.some(f => f.id === fid && !f.deleted_at));
    const toggleFind = () => setPanel(panel === 'folder-sheet' ? 'folder' : 'folder-sheet');
    if (physical && panel === 'folder-sheet') items = [...live.map((fid): BoardItem => ({ key: 'folder-' + (fid ?? 'none'), label: fid ? folders.find(f => f.id === fid)?.title ?? '' : FOLDER_NONE,
        pressed: current === fid, onClick: () => pickFolder(fid) })),
      { key: 'folder-find', label: '찾기…', expanded: panel === 'folder-sheet', onClick: toggleFind }, back('폴더')];
    else {
      // 자세히·옮기기 v1 (9): tapping the destination opens the shared 칩 줄 in the
      // 자동 완성 row's place (the band keeps its height, so the list above does not move); one tap picks, 찾기… opens the
      // 찾기 창. The same chips as the timetable's write sheet and 자세히 (FolderChipRow).
      folderBand = <FolderChipRow folders={folders} order={live} value={current} band keepFocus label="폴더 고르기"
        choose={pickFolder} find={toggleFind} />;
      items = [back('폴더')];
    }
    label = '폴더 고르기';
    if (panel === 'folder-sheet') {
      // 찾기 창: one field finds a folder (초성 too, 최근 first) or names a new one; Esc goes back to the line, text kept.
      sheet = <FolderFind mode="inline" folders={folders} tasks={store.getTasks()} value={current} title="어느 폴더에 쓸까요" store={store}
        autoFocus={physical || undefined} close={() => { setPanel(null); ctx.restoreFocus(); }}
        // 되돌리기 of a folder made here: a line still written in it goes back to where it was first. next14d 5: the press
        // took focus off the line (the phone keyboard went with it); once the undo has landed, the line takes it back.
        undoMade={made => {
          if (ctx.isEditing() && ctx.place().folder_id === made) { ctx.changePlace({ ...ctx.place(), folder_id: current }); return; }
          const at = ctx.place();
          return () => followLine(id, at.do_unit ?? 'day', at.do_date ?? null);
        }}
        pick={fid => { folderRow.current = withPicked(order, fid); pickFolder(fid); }} />;
    }
  } else if (panel === 'repeat') {
    items = [...REPEAT_CHOICES.map((c): BoardItem => ({ key: 'repeat-' + c.key, label: c.label, pressed: c.key === 'none' ? true : undefined,
      onClick: button => pickRepeat(c.key, button) })), back('반복')];
    label = '반복 고르기';
  } else items = boardKeys(slot, ctx.writingNew).map((key): BoardItem => {
    const name = BOARD_LABEL[key];
    switch (key) {
      case 'sub': return { key, label: name, onClick: () => { const t = aboveTarget(); if (t) setKind({ k: 'sub', parent: t }); } };
      case 'up': case 'task': return { key, label: name, onClick: () => setKind({ k: 'task' }) };
      case 'memo': {
        // Codex P1 (r3·r4): a memo above with no room for this line takes no memo line (메모 가득 찼어요).
        const t = k.k === 'sub' ? k.parent : aboveTarget(), full = !!t && !memoFits(store, t, field.current?.value ?? '', row && !row.deleted_at ? row.memo : null);
        return { key, label: name, disabled: full, value: full ? '가득 찼어요' : undefined,
          onClick: () => { if (t && !full) setKind({ k: 'memo', parent: t }); } };
      }
      case 'folder': return { key, label: <FolderDestination folders={store.getFolders()} id={p.folder_id ?? null} title={slot.folder} />,
        ariaLabel: (slot.folder ?? FOLDER_NONE) + ', 폴더 고르기',
        // Ctrl+. then Enter keeps the keyboard's focused search. A tap leaves the caret in the line.
        onClick: button => setPanel(physical && document.activeElement === button ? 'folder-sheet' : 'folder') };
      case 'date': return { key, label: name, value: k.k === 'sub' ? (ownRow ? dateValue(ownRow, today) : '위 할 일과 같이') : dateValue(p, today), onClick: () => setPanel('date') };
      case 'more': return { key, label: name, onClick: more };
      default: return { key, label: name, value: '안 함', onClick: () => setPanel('repeat') };
    }
  });
  const hints = physical ? keyHints(isMac()) : null;
  if (hints) items = items.map(item => hints[item.key as keyof typeof hints] ? { ...item, hint: hints[item.key as keyof typeof hints] } : item);
  const folderTitle = (folderId: string | null) => folderId ? store.getFolders().find(f => f.id === folderId && !f.deleted_at)?.title ?? null : null;
  // 총괄 11/25: up to two chips; above the phone keyboard their row stays (empty or not) so the buttons never move.
  const chipButtons = suggestions.length && roomy && !panel ? suggestions.map(s => <button type="button" key={s.title} data-line-suggest="" onClick={() => pickSuggestion(s)}>
    {s.title}{s.folderId && s.folderId !== p.folder_id && folderTitle(s.folderId) ? <small>{folderTitle(s.folderId)}</small> : null}</button>) : null;
  const chips = folderBand ?? (physical ? chipButtons : panel ? null : <>{chipButtons}</>);
  return <>{asking}<LineBoard items={items} label={label} sheet={sheet} done={() => field.current?.blur()} inline={physical} doneHint={hints?.done}
    onEscape={() => ctx.restoreFocus()} chips={chips} /></>;
}
