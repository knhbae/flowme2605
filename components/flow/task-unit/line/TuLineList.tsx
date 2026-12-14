'use client';
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask,TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { fitText } from './auto-height';
import { newTaskPlace } from '../../../../lib/flow/task-unit/actions/placement';
import { belowPlan, createdTaskIds, deleteOp, markCreatedDone, markPastWriteLine, insertionKeys, backPlan, protectedBelow, splitPlan, splitSiblingPlace } from './split-merge';
import { TuLine, type LineActions, type StartKind } from './TuLine';
import { blankNeedsNewId } from './blank-line';
import { holdLines, takePaste } from './use-line-keys';
import { confirmedAbove, type TodayLineOrder } from '../today/today-line-order';
import { revealLine } from '../today/reveal';
import { snack } from '../today/preview-context';

export type LineGroup = Pick<TuPlace, 'do_date' | 'do_time' | 'folder_id' | 'parent_id'> & {do_unit?:TuUnit};
/** 줄 쓰기 v2.1: `kind` — the line after a memo line starts as a memo line too. */
type Draft = {id: string; after: string; place: TuPlace; kind?: StartKind; inserted?: string[]};
export type MixedListItem =
  | { kind: 'task'; id: string }
  | { kind: 'standalone'; id: string; node: ReactNode }
  | { kind: 'repeat'; key: string; node: ReactNode };
export type TuLineListProps = {
  store: TuStore; ids: readonly string[]; place: LineGroup; showBlank?: boolean; focusBlank?: boolean;
  onMenu?: (id: string) => void; onEditing?: (id: string | null) => void; renderAfter?: (id: string) => ReactNode;
  memoTaskId?: string | null; onMemoClose?: (id: string) => void; beforeBlank?: ReactNode;
  /** today-v4: the write line comes before `beforeBlank` (the folder groups), where its task shows once saved. */
  blankFirst?: boolean;
  /** V12-7: a past day's list: a task written here is created as done on this day (unticking sends it to 밀린 일). */
  createDone?: string;
  /** 폰 달력 (12/2): the write line's words with its date. */
  blankPlaceholder?: string;
  /** 머리 3단계 v2: the folder name shown beside each row's time where the list has no folder head (다가오는 일). */
  lineTag?: ReactNode;
  /** today-v4 inline mode: tasks and repeats interleaved inside one stable list so moving a row never remounts siblings. */
  mixedItems?: readonly MixedListItem[];
  /** Children rendered between this task and the next root break visual adjacency. */
  childrenMap?: ReadonlyMap<string, readonly string[]>;
  /** Today renders slices. Writes, including the ones made while that layout is held, use all siblings. */
  todayOrder?: TodayLineOrder;
  /** 폴더 화면 '아래에 할 일 추가' (12/7): a line not saved yet (listed in `ids`) and its place, order key included. */
  seed?: {id: string; place: TuPlace};
  /** The same place's tasks right after this list, not shown in it: a line made by Enter keeps its order key before them. */
  before?: readonly string[];
  /** 폴더 화면 (12/8, QA r2 P2-1): the tasks an Enter or a paste made here besides the line itself (they join the row's 묶음). */
  onCreated?: (ids: readonly string[]) => void;
  /**
   * 폴더 화면 (12/8, QA r2 P2-3): an Enter whose new line found no room before a row of `before` passed it and is saved after it
   * (`after`). The parent shows this list there from now on — the lines made (`ids`), the unsaved one (`seed`), the rows still
   * after it (`before`) — so the place shown while writing is the place saved. Without it the line stays where it was.
   */
  onPassed?: (moved: { after: string; ids: string[]; seed: { id: string; place: TuPlace } | null; before: string[] }) => void;
  /**
   * G (12/8, the folder page's top line): one line at a time. After an Enter (or a paste) what was written leaves this list for
   * its group and the parent gives the list a fresh line (`made`: the tasks written); the parent focuses it.
   */
  restart?: (made: readonly string[]) => void;
};
function rowPlace(row: TuTask): TuPlace {
  return {parent_id:row.parent_id,folder_id:row.folder_id,do_date:row.do_date,do_unit:row.do_unit,
    do_time:row.do_time,due_date:row.due_date,sort_key:row.sort_key};
}

/** The live tasks of `ids`, in order (the folder page's rows after its line). */
function liveRows(store: TuStore, ids: readonly string[] | undefined): TuTask[] {
  return (ids ?? []).map(id => store.getTask(id)).filter((row): row is TuTask => !!row && !row.deleted_at);
}

/** Folder-page rows outside the editor are fixed (onPassed moves the editor).
 * Today keeps the editor in place: repair tight keys locally instead of passing the next line. */
function insertionBounds(state: { props: TuLineListProps; visible: readonly string[]; drawnAbove: ReadonlyMap<string, string> },
  id: string, next: TuPlace, projectOn?: string | null) {
  const { props, visible, drawnAbove } = state;
  if (props.todayOrder) {
    return { following: props.todayOrder.following(id, next, drawnAbove), fixed: undefined };
  }
  const fixed = props.before && liveRows(props.store, props.before);
  const following = liveRows(props.store, visible.slice(visible.indexOf(id) + 1)).filter(row => {
    if (row.parent_id !== next.parent_id) return false;
    if (next.parent_id) return true;
    const other = projectOn ? splitSiblingPlace(rowPlace(row), projectOn) : row;
    return other.folder_id === next.folder_id && other.do_unit === next.do_unit && other.do_date === next.do_date;
  });
  if (fixed) following.push(...fixed);
  return { following, fixed };
}

// Rendered lists that can open an unsaved line under one of their tasks ("아래에 할 일 추가" in the today-v4 menu).
export type BelowTarget = { el: () => HTMLElement | null; insert: (id: string) => boolean };
const belowTargets = new Set<BelowTarget>();
// The list whose line opened the … menu: a task shown twice (today and 이번 주 마감) gets its new line where it was acted on.
let menuSource: BelowTarget | null = null;
/** A screen whose rows are not write lines (the folder page, 12/7) opens its own line there; returns the undo. */
export function addBelowTarget(target: BelowTarget): () => void {
  belowTargets.add(target);
  return () => { belowTargets.delete(target); if (menuSource === target) menuSource = null; };
}
/** Opens and focuses a new line under task `id`, in the list the menu was opened from when it still shows it. */
export function insertLineBelow(id: string): boolean {
  const source = menuSource;
  if (source && belowTargets.has(source)) { const el = source.el(); if (el && el.getClientRects().length && source.insert(id)) return true; }
  for (const target of belowTargets) {
    const el = target.el();
    if (el && el.getClientRects().length && target.insert(id)) return true;
  }
  return false;
}

export function TuLineList(props: TuLineListProps) {
  const {store, ids, showBlank = false, focusBlank = false} = props;
  const [tail, setTail] = useState(newTaskId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const active = useRef<string | null>(null);
  const belowTarget = useRef<BelowTarget | null>(null);
  // 줄 쓰기 v2.1: a sub-task line being written in this (top-level) list keeps the place it was opened at; its sub-task
  // order key would otherwise move it among the tasks while it is written.
  const heldDraft = draft && !props.place.parent_id && draft.place.parent_id && active.current === draft.id ? draft.id : null;
  const visible = ids.filter(id => !(showBlank && active.current === tail && id === tail) && id !== heldDraft);
  if (draft && !visible.includes(draft.id)) {
    // 줄 쓰기 v2.1: the line it follows may have just become a sub-task or a memo of the task above (and left this
    // list); the new line then stays right after that task.
    let index = visible.indexOf(draft.after);
    if (index < 0) { const anchor = draft.kind?.parent ?? draft.place.parent_id; if (anchor) index = visible.indexOf(anchor); }
    const inserted = draft.inserted?.filter(key => !visible.includes(key)) ?? [];
    visible.splice(index < 0 ? visible.length : index + 1, 0, ...inserted, draft.id);
  }
  if (showBlank && !visible.includes(tail)) visible.push(tail);
  const drawnAbove = new Map<string, string>();
  const current = useRef({props, visible, tail, draft, drawnAbove});
  current.current = {props, visible, tail, draft, drawnAbove};

  const actions = useMemo<LineActions>(() => {
    const suffix = store.deviceId.slice(-2);
    const selector = (id: string) => 'textarea[data-tu-title="' + CSS.escape(id) + '"]';
    function focus(id: string, caret: number, local = false) {
      const query = selector(id);
      const root = container.current;
      const el = root?.querySelector<HTMLTextAreaElement>(query) ?? (local
        ? root?.closest('[data-v4-timed]')?.previousElementSibling?.querySelector<HTMLTextAreaElement>(query)
        : document.querySelector<HTMLTextAreaElement>(query));
      if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(caret, caret); revealLine(el); }
    }
    function above(id: string, where: TuPlace) {
      const state = current.current;
      if (!store.getTask(id) && id !== state.tail && id !== state.draft?.id && id !== state.props.seed?.id) return null;
      return confirmedAbove(store, id, where, state.drawnAbove.get(id));
    }
    function place(id: string): TuPlace {
      const row = store.getTask(id);
      if (row) return rowPlace(row);
      const state = current.current;
      if (state.draft?.id === id) return state.draft.place;
      if (state.props.seed?.id === id) return state.props.seed.place;
      const group = state.props.place;
      const last = state.props.ids.at(-1);
      const before = state.props.todayOrder ? state.props.todayOrder.siblings(group).at(-1) : last && store.getTask(last);
      return newTaskPlace({...group, do_unit: group.do_unit??(group.do_date?'day':'none'),
        sort_key: insertionKeys(1, before ? before.sort_key : null, [], suffix).keys[0]});
    }
    /** The local save of `ops` (none when there were no ops). */
    function commit(ops: readonly TuOp[], id: string, entry?: TuJournalEntry): Promise<void> | undefined {
      if (ops.length) {
        // The store packs up to 500 operations per command inside a single local transaction.
        const doneOn = current.current.props.createDone, made = doneOn ? createdTaskIds(ops) : [];
        const done = store.commitOps(ops, entry ? {id, entry} : undefined);
        if (doneOn && made.length) void done.then(() => markCreatedDone(store, made, doneOn), () => {});
        return done;
      } else if (entry) {
        const text = store.getTask(id)?.title ?? '';
        if (entry.text !== text) store.noteInput(id, {...entry, text, caret: Math.min(text.length, entry.caret)});
      }
      return undefined;
    }
    /** Saves what the input journal holds now (the text of a line whose save failed). */
    function saveHeld() {
      const flush = (store as Partial<{ flush(): Promise<void> }>).flush;
      void flush?.call(store).catch(() => { snack({ text: '저장하지 못했어요', action: { label: '다시', run: saveHeld } }); });
    }
    // 12/8 Codex QA P0-3: lines typed or pasted at once whose save is on its way (no other split of that line meanwhile).
    const saving = new Set<string>();
    function discard(id: string, returnTo?: string) {
      // A held layout does not yet contain the earlier Enters. Keep their last editor
      // mounted as the new tip of the draft until it loses focus.
      setDraft(value => {
        if (value?.id !== id) return value;
        if (!returnTo || value.inserted?.at(-1) !== returnTo) return null;
        const row = store.getTask(returnTo);
        return row ? { id: returnTo, after: value.after, place: rowPlace(row), inserted: value.inserted.slice(0, -1) } : null;
      });
      if (id === current.current.tail) setTail(newTaskId());
    }
    function isProtected(id: string, row: TuTask | undefined) {
      return protectedBelow(store, id, row);
    }
    function finish(id: string, el: HTMLTextAreaElement, entry?: TuJournalEntry) {
      const row = store.getTask(id);
      if (row && !isProtected(id, row)) commit([deleteOp(row)], id, entry);
      else if (entry && !row) commit([], id, entry);
      el.blur();
      discard(id);
    }
    /**
     * 12/8 Codex QA P0-3. An Enter moves on at once: the next keys go to the next line. Lines typed or pasted at once
     * (`lines`) leave the line, and the paste's notice says they went in, only once they are saved; until then the line keeps
     * its first line and the focus. A failed save says '저장하지 못했어요 · 다시' and keeps what was written: lines are back in
     * their line while it is written (held: leaving it saves each as a task) and in the input journal either way; an Enter's
     * text stays in the input journal ([다시] saves it).
     */
    function splitLine(id: string, el: HTMLTextAreaElement, parts: string[], caret: number, where: TuPlace, entry: TuJournalEntry | undefined,
      nextKind: StartKind | undefined, lines: boolean, notice: ((ops: readonly TuOp[]) => void) | null) {
      // More lines while the line's last ones are being saved stay in it as lines (saved when it is left); an Enter in that
      // moment is not taken (nothing written is lost: the field keeps it).
      if (saving.has(id)) { if (lines) holdLines(id); return; }
      const state = current.current;
      const group=state.props.place;
      const visibleDay=(!group.do_unit || group.do_unit==='day')?group.do_date:null;
      const nextPlace=splitSiblingPlace(where,visibleDay,group.do_time);
      const { following, fixed } = insertionBounds(state, id, nextPlace, visibleDay);
      const row = store.getTask(id);
      let result: ReturnType<typeof splitPlan>;
      try {
        result = splitPlan(id, row, parts, where, following, suffix, entry?.base ?? row?.seq ?? 0,nextPlace, !!fixed);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        if (lines) holdLines(id);
        snack({ text: error.message });
        return;
      }
      const made = createdTaskIds(result.ops).filter(other => other !== id), restart = state.props.restart;
      // QA r2 P2-3: the rows of `before` the new keys passed (no room before them); the list moves after the last one.
      const fixedRows = fixed ?? [], over = fixed ? result.passed - (following.length - fixedRows.length) : 0;
      const passed = !restart && over > 0 && state.props.onPassed ? fixedRows[over - 1] : null;
      // The lines after the first go on (restart, the folder page's line passed, the next line or the day's draft).
      const goOn = () => {
        if (restart) { restart([...(row || result.ops.some(op => op.kind === 'task.put' && op.id === id) ? [id] : []), ...made]); return; }
        if (passed) {
          state.props.onPassed!({ after: passed.id, ids: [...made, ...(result.blank ? [result.blank.id] : [])],
            seed: result.blank ? { id: result.blank.id, place: result.blank.place } : null, before: fixedRows.slice(over).map(other => other.id) });
          return;
        }
        if (state.props.todayOrder && result.focusId !== id) {
          // Enter must mount its target here before focus(), even when the saved tail would be folded.
          // Keep earlier lines of a paste or a run of Enters in their original slot until editing ends.
          const prior = state.draft?.id === id ? state.draft : null;
          const inserted = [...(prior?.inserted ?? []), ...(state.props.ids.includes(id) ? [] : [id]),
            ...made.filter(key => key !== result.focusId)];
          const put = result.ops.find(op => op.id === result.focusId && op.kind === 'task.put');
          const target = result.blank ?? { id: result.focusId, place: put?.kind === 'task.put' ? { ...nextPlace, sort_key: put.row.sort_key } : nextPlace };
          if (id === state.tail) setTail(result.blank?.id ?? newTaskId());
          setDraft({ ...target, after: prior?.after ?? id, inserted, kind: result.blank ? nextKind : undefined });
        } else if (result.blank) {
          if (!following.length && state.props.showBlank) setTail(result.blank.id);
          setDraft(nextKind ? {...result.blank, kind: nextKind} : result.blank);
        } else if (result.focusId !== id && !nextPlace.parent_id && (nextPlace.do_date !== group.do_date ||
          nextPlace.folder_id !== group.folder_id)) {
          // A split can finish while the destination day is outside the rendered date window.
          setDraft({id:result.focusId, after:id, place:nextPlace});
        }
      };
      el.value = parts[0]; fitText(el);
      if (!lines || !result.ops.length) {
        const saved = flushSync(() => { const local = commit(result.ops, id, entry); goOn(); return local; });
        saved?.catch(() => snack({ text: '저장하지 못했어요', action: { label: '다시', run: saveHeld } }));
        if (made.length) state.props.onCreated?.(made);
        notice?.(result.ops);
        if (restart) return;
        focus(result.focusId, caret);
        return;
      }
      saving.add(id);
      commit(result.ops, id, entry)!.then(() => {
        saving.delete(id);
        if (made.length) state.props.onCreated?.(made);
        notice?.(result.ops);
        // Moved on meanwhile (another line, the list gone): the lines are in; the focus stays where it is now.
        if (!el.isConnected || document.activeElement !== el) return;
        flushSync(goOn);
        if (!restart) focus(result.focusId, caret);
      }, () => {
        saving.delete(id);
        const here = el.isConnected && document.activeElement === el;
        // What the first line holds now (typed on while it was saving) and the lines after it.
        const text = [here ? el.value : parts[0], ...parts.slice(1)].join('\n');
        const kept: TuJournalEntry = { text, caret: text.length, base: entry?.base ?? row?.seq ?? 0, at: Date.now(), place: entry?.place ?? where };
        // Written now: held in the line, saved when it is left (endEdit). Left already: saved from the input journal soon.
        store.noteInput(id, kept, here);
        if (here) { el.value = text; fitText(el); el.setSelectionRange(text.length, text.length); holdLines(id); }
        snack({ text: '저장하지 못했어요', action: { label: '다시', run: () => {
          // The line still written with these lines: they go in again as they were (its notice too). Otherwise the input
          // journal saves them (the line was left: its edit's end already began that save).
          if (!el.isConnected || document.activeElement !== el || !el.value.includes('\n')) { saveHeld(); return; }
          const again: TuJournalEntry = { ...kept, text: el.value, caret: el.value.length, at: Date.now() };
          store.noteInput(id, again, true);
          splitLine(id, el, el.value.split('\n'), el.value.length - el.value.lastIndexOf('\n') - 1, where, again, nextKind, true, notice);
        } } });
      });
    }
    return {
      place, finish, above,
      editing(id, editing) {
        if (editing) { active.current = id; current.current.props.onEditing?.(id); }
        else if (active.current === id) {
          active.current = null; current.current.props.onEditing?.(null);
          setDraft(previous => previous?.id === id ? null : previous);
        }
      },
      split(id, el, parts, caret, where, entry, nextKind, lines) {
        // 붙여 넣기 규칙 (12/8): a paste's notice (… N개를 넣었어요 · 되돌리기) gets what this split saved.
        splitLine(id, el, parts, caret, where, entry, nextKind, !!lines, takePaste(id));
      },
      back(id, el, entry) {
        const state = current.current;
        const row = store.getTask(id);
        if (row?.title && !el.value && entry?.text !== '') return;
        const emptyDraft = !row && !el.value;
        // Moving focus from an empty draft transfers no data. Never use that exception for a saved line.
        const previousId = emptyDraft ? state.drawnAbove.get(id) : above(id, entry?.place ?? place(id));
        const previous = previousId ? store.getTask(previousId) : undefined;
        if (!previous || previous.deleted_at) { if (emptyDraft) finish(id, el, entry); return; }
        const result = backPlan(previous, row, el.value, isProtected(id, row));
        if (result.discard) {
          flushSync(() => { commit(result.ops, id, entry); discard(id, previous.id); });
        }
        focus(previous.id, result.join, true);
      },
      menu(id) { menuSource = belowTarget.current; current.current.props.onMenu?.(id); },
      closeMemo(id) { current.current.props.onMemoClose?.(id); },
    };
  }, [store]);

  // V12-7: on a past day's list the write line's task (saved through the input journal) is marked done on that day as
  // soon as it exists. Lines created by Enter go through commit() above. A failed step leaves it open in 밀린 일.
  const markedDone = useRef(new Set<string>());
  useLayoutEffect(() => { void markPastWriteLine(store, tail, props.createDone, markedDone.current); });
  useLayoutEffect(() => {
    if (showBlank && blankNeedsNewId(tail, ids, active.current, !!store.getTask(tail))) setTail(newTaskId());
  });
  useLayoutEffect(() => {
    const target: BelowTarget = { el: () => container.current, insert(id: string) {
      const state = current.current, row = store.getTask(id);
      if (!row || row.deleted_at || store.readOnly || !state.visible.includes(id)) return false;
      const group = state.props.place;
      const visibleDay = (!group.do_unit || group.do_unit === 'day') ? group.do_date : null;
      const nextPlace = splitSiblingPlace(rowPlace(row), visibleDay, group.do_time);
      const { following, fixed } = insertionBounds(state, id, nextPlace);
      let plan: ReturnType<typeof belowPlan>;
      try {
        plan = belowPlan(row, following, store.deviceId.slice(-2), visibleDay, !!container.current?.closest('[data-v4-due]'), group.do_time, !!fixed);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        snack({ text: error.message });
        return false;
      }
      flushSync(() => { if (plan.ops.length) void store.commitOps(plan.ops); setDraft(plan.draft); });
      const field = container.current?.querySelector<HTMLTextAreaElement>('textarea[data-tu-title="' + CSS.escape(plan.draft.id) + '"]');
      if (!field) return false;
      field.focus({ preventScroll: true }); field.setSelectionRange(0, 0); revealLine(field);
      return true;
    } };
    belowTarget.current = target;
    return addBelowTarget(target);
  }, [store]);
  useLayoutEffect(() => {
    if (!focusBlank) return;
    const blank = container.current?.querySelector<HTMLTextAreaElement>('textarea[data-tu-blank="true"]');
    if (blank) { blank.focus({ preventScroll: true }); revealLine(blank); }
  }, [focusBlank]);
  useLayoutEffect(() => () => {
    if (active.current) store.endEdit(active.current);
    // 폰 달력 리뷰 FIX 1: the list may go in the same render its write line was saved (a press on another day blurs the line
    // and changes the day at once), before the effect above ran; the line written on a past day is still done on that day.
    const last = current.current;
    void markPastWriteLine(store, last.tail, last.props.createDone, markedDone.current);
  }, [store]);

  // Record neighbours in emission order, including temporary lines and non-task barriers.
  let preceding: string | undefined = props.todayOrder?.timedAbove.get(visible[0]);
  function renderTaskRow(id: string) {
    if (preceding) drawnAbove.set(id, preceding);
    preceding = props.childrenMap?.has(id) ? undefined : id;
    return <Fragment key={id}>
      <TuLine id={id} store={store} actions={actions} openMemo={props.memoTaskId === id} todayOrder={props.todayOrder}
        startKind={draft?.id === id ? draft.kind : undefined} nested={!!props.place.parent_id} blankPlaceholder={props.blankPlaceholder} tag={props.lineTag}
        listUnit={props.place.do_unit} listDay={props.place.do_date} />
      {props.renderAfter?.(id)}
    </Fragment>;
  }
  if (props.mixedItems) {
    const indexOf = new Map<string, number>(visible.map((id, i) => [id, i]));
    const emitted = new Set<string>();
    const mixedLines: ReactNode[] = [];
    const pushTask = (id: string) => {
      const idx = indexOf.get(id);
      if (idx === undefined || emitted.has(id)) return;
      emitted.add(id);
      mixedLines.push(renderTaskRow(id));
    };
    for (const item of props.mixedItems) {
      if (item.kind !== 'task') {
        preceding = undefined;
        mixedLines.push(<Fragment key={item.kind === 'repeat' ? item.key : item.id}>{item.node}</Fragment>);
      } else {
        pushTask(item.id);
        const idx = indexOf.get(item.id);
        if (draft?.after === item.id && draft.inserted) {
          draft.inserted.forEach(pushTask);
          pushTask(draft.id);
        } else if (idx !== undefined && draft && visible[idx + 1] === draft.id) pushTask(draft.id);
      }
    }
    for (const id of visible) pushTask(id);
    return <div ref={container}>{mixedLines}</div>;
  }
  const lines = visible.map(renderTaskRow);
  if (props.beforeBlank) {
    const blankIndex = showBlank ? visible.indexOf(tail) : -1;
    if (blankIndex >= 0 && !props.blankFirst) drawnAbove.delete(tail);
    lines.splice(blankIndex < 0 ? lines.length : blankIndex + (props.blankFirst ? 1 : 0), 0, <Fragment key="folder-groups">{props.beforeBlank}</Fragment>);
  }
  return <div ref={container}>{lines}</div>;
}
