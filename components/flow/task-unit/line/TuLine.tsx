'use client';
import { memo, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { localToday, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { newFolderId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { compareOrder, keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuJournalEntry, TuPlace, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { fitText, observeText } from './auto-height';
import { DateSheet, dayLabel,whenLabel } from './DateSheet';
import { FolderSheet, normalizedFolder } from './FolderSheet';
import { LineBoard, type BoardItem } from './LineBoard';
import { BOARD_LABEL, boardKeys, dateChoiceOn, dateChoices, dateValue, emptyEnter, folderChoices, linePlaceholder, OUT_NOTICE,
  REPEAT_CHOICES, type DateChoice, type LineSlot } from '../../../../lib/flow/task-unit/compute/line-input';
import { detachTask, nestTask, nestedPlace, promotedPlace, taskToMemo } from '../../../../lib/flow/task-unit/actions/commands';
import { MemoBox } from './MemoBox';
import { PropertyBar,type PropertySheet } from './PropertyBar';
import {useFlows} from '../flows/FlowContext';
import { useLineKeys } from './use-line-keys';
import { snack, usePreview } from '../today/preview-context';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { flushSync } from 'react-dom';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import { RuleEditor } from '../repeat/RuleEditor';
import styles from './TuLine.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { revealLine } from '../today/reveal';
import { rowStatus } from '../../../../lib/flow/task-unit/compute/task-detail';

/** The line whose edit ended last, and when (today-v4: a … menu opened from a line being written). */
export const lastEditEnd = { id: '', at: 0 };
/**
 * today-v4: focus follows a line to its new place after a move — its instance at that place first, any instance
 * otherwise, tried until it renders (about 1.5 s). `text`, when given, is put in the field first so typing continues
 * from what was committed even if the saved title has not reached the store yet.
 */
export function followLine(id: string, unit: string, date: string | null, text?: string) {
  const sel = 'textarea[data-tu-title="' + CSS.escape(id) + '"]';
  const at = '[data-tu-place][data-tu-unit="' + unit + '"][data-tu-date="' + (date ?? '') + '"] ' + sel;
  const until = performance.now() + 1500;
  const take = (t: HTMLTextAreaElement) => { if (document.activeElement === t) return; if (text !== undefined && t.value !== text) { t.value = text; fitText(t); }
    t.focus({preventScroll: true}); t.setSelectionRange(t.value.length, t.value.length); revealLine(t); };
  const step = () => {
    const a = document.activeElement;
    if (a && a !== document.body && !(a instanceof HTMLTextAreaElement && a.dataset.tuTitle === id) && a.tagName !== 'BUTTON') return;
    const target = [...document.querySelectorAll<HTMLTextAreaElement>(at)].find(e => e.getClientRects().length)
      ?? [...document.querySelectorAll<HTMLTextAreaElement>(sel)].find(e => e.getClientRects().length);
    if (target && (target.closest('[data-tu-place]') as HTMLElement | null)?.dataset.tuDate === (date ?? '')) { take(target); return; }
    if (performance.now() < until) requestAnimationFrame(step);
    else if (target) take(target);
  };
  step();
}
/** 줄 쓰기 v2.1: a new line made by Enter on a memo line is a memo line of the same task. */
export type StartKind = { k: 'memo'; parent: string };
/**
 * 줄 쓰기 v2.1: what the line being written is. The buttons change it in place (the field stays, so the keyboard and a
 * Korean composition stay); its task follows when the line is left (Enter, 완료, another line): a sub-task joins the
 * task above, a memo line's text joins that task's memo.
 */
type Kind = { k: 'task' } | { k: 'sub'; parent: string } | { k: 'memo'; parent: string };
type Panel = 'folder' | 'folder-sheet' | 'date' | 'date-sheet' | 'repeat' | null;
export type LineActions = {
  place(id: string): TuPlace;
  editing(id: string, active: boolean): void;
  split(id: string, field: HTMLTextAreaElement, parts: string[], caret: number, place: TuPlace, entry?: TuJournalEntry, nextKind?: StartKind): void;
  back(id: string, field: HTMLTextAreaElement, entry?: TuJournalEntry): void;
  finish(id: string, field: HTMLTextAreaElement, entry?: TuJournalEntry): void;
  menu(id: string): void;
  closeMemo(id: string): void;
};
export const TuLine = memo(function TuLine({id, store, actions, openMemo = false, above = null, startKind, nested = false}: {
  id: string; store: TuStore; actions: LineActions; openMemo?: boolean;
  /** 줄 쓰기 v2.1: the task right above in the same list, how a new line starts, and whether the list is a sub-task list. */
  above?: string | null; startKind?: StartKind; nested?: boolean;
}) {
  const subscribe = useCallback((notify: () => void) => store.subscribeTask(id, notify), [store, id]);
  const getSnapshot = useCallback(() => store.getTask(id), [store, id]);
  const flows=useFlows();
  const preview = usePreview();
  const row = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const initialTitle = useRef(row?.title ?? '');
  const field = useRef<HTMLTextAreaElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  const finishingForRepeat=useRef(false);
  const origin = useRef<TuPlace | null>(null);
  const override = useRef<TuPlace | null>(null);
  const pendingFolder = useRef<Extract<TuOp, {kind:'folder.put'}> | null>(null);
  const leavingTitle = useRef<{before: string; typed: string} | null>(null);
  const [showBar, setShowBar] = useState(false);
  const [requestedSheet,setRequestedSheet]=useState<{sheet:PropertySheet|null;key:number}>({sheet:null,key:0});
  const [memoFocus, setMemoFocus] = useState(false);
  const [hints,setHints]=useState<{sheet:PropertySheet;label:string}[]>([]);
  const [titleLimited, setTitleLimited] = useState(false);
  const [repeatDraft,setRepeatDraft]=useState<TuRepeatDraft|null>(null);
  const [repeatError,setRepeatError]=useState('');
  const place = () => override.current ?? actions.place(id);
  const restoreFocus = () => { if (field.current !== document.activeElement) field.current?.focus({preventScroll: true}); };
  // ---- 줄 쓰기 v2.1 (preview accounts): the line's kind, the board's panel, and "left the folder" ----
  const kindRef = useRef<Kind | null>(null);
  const [, setKindShown] = useState<Kind | null>(null);
  const kindOff = useRef(false);
  const [left, setLeft] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  /** The line's kind: as chosen on the board, else from where it is (a sub-task's line, a memo line made by Enter). */
  function currentKind(): Kind {
    if (kindRef.current) return kindRef.current;
    const base = place();
    if (base.parent_id) return { k: 'sub', parent: base.parent_id };
    if (startKind) return { k: 'memo', parent: startKind.parent };
    return { k: 'task' };
  }
  /** The task → 하위로 and 메모 attach to: the task above (its own parent when it is a sub-task). */
  function aboveTarget(): string | null {
    const row = above ? store.getTask(above) : undefined;
    if (!row || row.deleted_at || row.id === id) return null;
    return row.parent_id ?? row.id;
  }
  /** Where the line sits now; `full` also checks for sub-tasks of its own (only the board needs it). */
  function slotNow(full = false): LineSlot {
    const k = currentKind(), p = place();
    const folder = k.k === 'task' && p.folder_id ? store.getFolders().find(f => f.id === p.folder_id && !f.deleted_at)?.title
      ?? pendingFolder.current?.row.title ?? null : null;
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
    keys.refreshPlace();
    restoreFocus();
  }
  function ensureFolder() {
    if (!pendingFolder.current) return;
    const op = pendingFolder.current;
    pendingFolder.current = null;
    void store.putFolder(op.id, op.row.title, op.row.sort_key);
  }
  const keys = useLineKeys({id, store, field, place,
    split: (parts, caret, entry) => {
      if (!field.current) return;
      // 줄 쓰기 v2.1: Enter keeps the kind — 다음 하위 할 일 (its place says so), 메모 다음 줄 (said here).
      const k = preview ? currentKind() : null;
      actions.split(id, field.current, parts, caret, place(), entry, k?.k === 'memo' ? { k: 'memo', parent: k.parent } : undefined);
    },
    back: entry => { if (field.current) { kindOff.current = true; actions.back(id, field.current, entry); } },
    finish: entry => { if (field.current) actions.finish(id, field.current, entry); },
    limit: () => setTitleLimited(true),
    // 줄 쓰기 v2.1: Enter on the empty line steps out one level (하위·메모 → 할 일 → out of the folder) before writing ends.
    outward: () => {
      if (!preview || store.readOnly) return false;
      const step = emptyEnter(slotNow());
      if (step === 'finish') return false;
      if (step === 'to-task') setKind({ k: 'task' });
      else {
        const next = { ...place(), folder_id: null };
        override.current = next; setLeft(true);
        if (row?.folder_id) void store.setFolder(id, null);
        keys.refreshPlace();
      }
      snack({ text: OUT_NOTICE[step] });
      return true;
    },
  });

  useLayoutEffect(() => { if (field.current) return observeText(field.current); }, []);
  useLayoutEffect(() => () => {
    if (editing.current) {
      editing.current = false;
      keys.end();
      actions.editing(id, false);
    }
  }, [actions, id, keys]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || editing.current || el === document.activeElement) return;
    const next = row?.title ?? '';
    const leaving = leavingTitle.current;
    // endEdit completes the local transaction asynchronously. Keep the typed text while it settles.
    if (leaving && leaving.before === next && leaving.typed === el.value) return;
    leavingTitle.current = null;
    if (el.value !== next) { el.value = next; fitText(el); }
  }, [row?.title, showBar]);
  function begin() {
    if (store.readOnly) return;
    if (!editing.current) {
      editing.current = true;
      origin.current = actions.place(id);
      keys.begin();
      actions.editing(id, true);
    }
    setShowBar(true);
  }
  function end() {
    if (!editing.current) return;
    lastEditEnd.id = id; lastEditEnd.at = Date.now();
    const el = field.current;
    // 줄 쓰기 v2.1: leaving a memo line puts its text into the memo of the task above, with the typed input (so no task
    // is made for it, and one already saved goes).
    const kind = preview && !kindOff.current && !store.readOnly ? kindRef.current ?? (startKind ? { k: 'memo' as const, parent: startKind.parent } : null) : null;
    let memoDone = false;
    if (kind?.k === 'memo' && el) {
      keys.commitComposition(el);
      try {
        const ops = taskToMemo(store, store.getTask(id), kind.parent, el.value);
        if (ops.length) { void store.commitOps(ops, keys.currentInput()).catch(() => {}); memoDone = true; }
      } catch (error) { snack({ text: error instanceof Error ? error.message : '메모로 바꾸지 못했습니다.' }); }
      if (memoDone) { el.value = ''; fitText(el); }
    }
    const before = store.getTask(id)?.title ?? '';
    leavingTitle.current = !memoDone && el && el.value !== before ? {before, typed:el.value} : null;
    editing.current = false;
    keys.end();
    actions.editing(id, false);
    // A sub-task line joins the task above; a sub-task turned back into a task leaves it (after its text is saved).
    if (kind && kind.k !== 'memo') {
      const saved = store.getTask(id);
      try {
        const ops = !saved || saved.deleted_at ? [] : kind.k === 'sub' ? nestTask(store, saved, kind.parent, localToday())
          : saved.parent_id ? detachTask(store, saved, localToday()) : [];
        if (ops.length) void store.commitOps(ops).catch(() => {});
      } catch (error) { snack({ text: error instanceof Error ? error.message : '줄을 옮기지 못했습니다.' }); }
    }
    kindRef.current = null; kindOff.current = false; setKindShown(null); setLeft(false); setPanel(null);
    override.current = null;
    pendingFolder.current = null;
    setHints([]); setTitleLimited(false); setShowBar(false); setRepeatError('');
    setRequestedSheet({sheet:null,key:0});
  }
  /**
   * today-v4 (QA2 principle B): a move never happens under a live line. First the line is committed: the composition
   * ends, the field's final text is saved to this same id and the edit closes. Then the move is applied, and focus
   * follows the line to its new place (caret at the end).
   */
  function commitThenMove(next: TuPlace, newFolder?: Extract<TuOp, {kind:'folder.put'}>) {
    const el = field.current;
    if (!el || store.readOnly) return;
    keys.commitComposition(el); // the composed text is now the line's recorded input
    const text = el.value;
    el.blur();
    if (editing.current) end();
    const task = store.getTask(id);
    if (!task) { // nothing was typed yet: just open the write line at the chosen place
      override.current = next; restoreFocus(); begin(); return;
    }
    // end() saved the final text to this id (endEdit); the move below is queued after it.
    if(next.folder_id===task.folder_id&&next.do_date!==task.do_date&&flows?.move(task,{do_unit:next.do_unit,do_date:next.do_date,do_time:next.do_time??null}))return;
    flushSync(() => {
      if (newFolder) void store.commitOps([newFolder, {kind: 'task.set', id, opId: newOpId(), at: Date.now(), group: 'folder', value: {folder_id: next.folder_id}, base: store.getTask(id)?.seq ?? task.seq}]);
      else if (task.folder_id !== next.folder_id) void store.setFolder(id, next.folder_id);
      if (task.do_date !== next.do_date || task.do_unit !== next.do_unit || task.do_time !== next.do_time)
        void store.moveTask(id, {do_date: next.do_date, do_unit: next.do_unit, do_time: next.do_unit === 'day' ? next.do_time ?? null : null}, next.sort_key, localToday());
      if (task.due_date !== next.due_date) void store.commitOps([{kind: 'task.set', group: 'due', id, opId: newOpId(), at: Date.now(), base: store.getTask(id)?.seq ?? task.seq, value: {due_date: next.due_date ?? null}}]);
    });
    // Focus follows the line, with the committed text in the field (the saved title may not have reached the store).
    followLine(id, next.do_unit ?? 'day', next.do_date ?? null, text);
  }
  function changePlace(next: TuPlace, newFolder?: Extract<TuOp, {kind:'folder.put'}>) {
    if (store.readOnly) return;
    if (preview) { commitThenMove(next, newFolder); return; }
    const original = origin.current ?? place();
    const prior = place();
    const task = store.getTask(id);
    if(task&&next.folder_id===task.folder_id&&next.do_date!==prior.do_date&&flows?.move(task,{do_unit:next.do_unit,do_date:next.do_date,do_time:next.do_time??null}))return;
    override.current = next;
    if (newFolder) pendingFolder.current = newFolder;
    else if (prior.folder_id !== next.folder_id) pendingFolder.current = null;
    if (task) {
      if (newFolder) {
        void store.commitOps([newFolder, {kind: 'task.set', id, opId: newOpId(), at: Date.now(), group: 'folder',
          value: {folder_id: next.folder_id}, base: task.seq}]);
        pendingFolder.current = null;
      } else if (prior.folder_id !== next.folder_id) void store.setFolder(id, next.folder_id);
      if (prior.do_date!==next.do_date || prior.do_unit!==next.do_unit || prior.do_time!==next.do_time)
        void store.moveTask(id,{do_date:next.do_date,do_unit:next.do_unit,do_time:next.do_unit==='day'?next.do_time??null:null},next.sort_key,localToday());
      if(prior.due_date!==next.due_date)void store.commitOps([{kind:'task.set',group:'due',id,opId:newOpId(),at:Date.now(),
        base:task.seq,value:{due_date:next.due_date??null}}]);
    } else if (field.current?.value) ensureFolder();
    keys.refreshPlace();
    const labels:{sheet:PropertySheet;label:string}[]=[];
    if (original.do_date!==next.do_date || original.do_unit!==next.do_unit || original.do_time!==next.do_time)
      labels.push({sheet:'day',label:whenLabel({...next,do_time:next.do_time??null})});
    if(original.due_date!==next.due_date)labels.push({sheet:'due',label:next.due_date?'마감 '+dayLabel(next.due_date):'마감일 없음'});
    if (original.folder_id !== next.folder_id) labels.push({sheet:'folder',label:newFolder?.row.title ?? pendingFolder.current?.row.title ??
      store.getFolders().find(folder => folder.id === next.folder_id)?.title ?? '폴더 없음'});
    setHints(labels);
    restoreFocus();
  }
  function openProperty(sheet:PropertySheet){
    restoreFocus();begin();setRequestedSheet(prior=>({sheet,key:prior.key+1}));
  }
  function createFolder(title: string) {
    const folders = store.getFolders();
    const existing = folders.find(folder => !folder.deleted_at && normalizedFolder(folder.title) === normalizedFolder(title));
    if (existing) { changePlace({...place(), folder_id: existing.id}); return; }
    const folderId = newFolderId();
    const last = folders.reduce<string | null>((k, f) => k === null || k < f.sort_key ? f.sort_key : k, null);
    const sort_key = keyBetween(last, null, store.deviceId.slice(-2)) ?? (last || 'U');
    changePlace({...place(), folder_id: folderId}, {kind: 'folder.put', id: folderId, row: {title, sort_key}, opId: newOpId(), at: Date.now()});
  }
  function openRuleEditor(button: HTMLButtonElement) {
    keys.afterComposition(()=>{
      try{setRepeatDraft(draftFromLine(store,id,field.current?.value??'',place()));setRepeatError('');}
      catch(e){setRepeatError(e instanceof Error?e.message:'반복을 열 수 없습니다.');}
    },()=>{
      finishingForRepeat.current=true;
      try{button.focus({preventScroll:true});}finally{finishingForRepeat.current=false;}
    });
  }
  // ---- 줄 쓰기 v2.1: the board's actions ----
  function moveTo(when: TuWhen, fromSub: boolean) {
    setPanel(null);
    // A sub-task given another day leaves its parent as a task on that day (11/17: sub-tasks share the parent's day).
    if (fromSub) { setKind({ k: 'task' }); snack({ text: '다른 날이라 할 일로 뺐어요' }); }
    changePlace({ ...place(), ...when });
  }
  function pickDate(choice: DateChoice) {
    const k = currentKind(), p = place();
    if (choice.key === 'same') { setPanel(null); restoreFocus(); return; }
    if (choice.key === 'pick' || !choice.when) { setPanel(panel === 'date-sheet' ? 'date' : 'date-sheet'); return; }
    const maxDay = row && flows?.limit(row);
    if (maxDay && choice.when.do_date > maxDay) { setPanel('date-sheet'); return; }
    moveTo({ do_unit: choice.when.do_unit, do_date: choice.when.do_date, do_time: choice.when.do_unit === 'day' ? p.do_time ?? null : null }, k.k === 'sub');
  }
  function pickFolder(folderId: string | null) { setPanel(null); setLeft(false); changePlace({ ...place(), folder_id: folderId }); }
  function pickRepeat(key: (typeof REPEAT_CHOICES)[number]['key'], button: HTMLButtonElement) {
    if (key === 'none') { setPanel(null); restoreFocus(); return; }
    if (key === 'pick') { setPanel(null); openRuleEditor(button); return; }
    const el = field.current;
    if (!el) return;
    keys.commitComposition(el);
    const text = el.value;
    let draft: TuRepeatDraft;
    try { draft = draftFromLine(store, id, text, place()); } catch (e) { setRepeatError(e instanceof Error ? e.message : '반복을 만들 수 없습니다.'); return; }
    const day = weekday(draft.start_date);
    const rule = key === 'daily' ? { freq: 'daily' as const } : { freq: 'weekly' as const, weekdays: [day] };
    setPanel(null);
    const made = Promise.resolve(createFromLine(store, id, { ...draft, rule }, keys.currentInput()));
    el.blur();
    leavingTitle.current = null; el.value = ''; fitText(el);
    void made.then(() => snack({ text: '“' + text.trim() + '” ' + (key === 'daily' ? '매일' : '매주 ' + '월화수목금토일'[day - 1] + '요일') + ' 반복으로 만들었어요' }),
      e => setRepeatError(e instanceof Error ? e.message : '반복을 만들지 못했습니다.'));
  }
  function lineBoard() {
    const k = currentKind(), p = place(), today = localToday(), slot = slotNow(true);
    const back = (title: string): BoardItem => ({ key: 'back', label: '← ' + title, back: true, onClick: () => { setPanel(null); restoreFocus(); } });
    let items: BoardItem[], label = '이 줄에서 할 수 있는 것', sheet: React.ReactNode = null;
    if (panel === 'date' || panel === 'date-sheet') {
      const sub = k.k === 'sub', maxDay = row ? flows?.limit(row) : undefined;
      items = [...dateChoices(today, sub).map((c): BoardItem => ({ key: 'date-' + c.key, label: c.label,
        pressed: c.key === 'pick' ? undefined : sub ? c.key === 'same' : dateChoiceOn(c, p),
        expanded: c.key === 'pick' ? panel === 'date-sheet' : undefined, onClick: () => pickDate(c) })), back('날짜')];
      label = '날짜 고르기';
      if (panel === 'date-sheet') sheet = <>
        <DateSheet value={sub ? null : p.do_date} when={sub ? undefined : { do_unit: p.do_unit, do_date: p.do_date, do_time: p.do_time ?? null }}
          maxDay={maxDay} onAnchor={row?.folder_id && flows ? () => flows.openRun(row.folder_id!, 'anchor') : undefined} chooseWhen={w => moveTo(w, sub)} />
        {!sub && <DateSheet due value={p.due_date ?? null} choose={due => { setPanel(null); changePlace({ ...place(), due_date: due }); }} />}</>;
    } else if (panel === 'folder' || panel === 'folder-sheet') {
      const folders = store.getFolders().filter(f => !f.deleted_at).sort(compareOrder);
      const { shown, more } = folderChoices(folders, p.folder_id);
      items = [{ key: 'folder-none', label: '폴더 없음', pressed: !p.folder_id, onClick: () => pickFolder(null) },
        ...shown.map((f): BoardItem => ({ key: 'folder-' + f.id, label: f.title, pressed: p.folder_id === f.id, onClick: () => pickFolder(f.id) })),
        { key: 'folder-more', label: more ? '다른 폴더' : '+ 새 폴더', expanded: panel === 'folder-sheet', onClick: () => setPanel(panel === 'folder-sheet' ? 'folder' : 'folder-sheet') },
        back('폴더')];
      label = '폴더 고르기';
      if (panel === 'folder-sheet') sheet = <FolderSheet value={p.folder_id} folders={store.getFolders()} choose={pickFolder}
        create={title => { setPanel(null); createFolder(title); }} />;
    } else if (panel === 'repeat') {
      items = [...REPEAT_CHOICES.map((c): BoardItem => ({ key: 'repeat-' + c.key, label: c.label, pressed: c.key === 'none' ? true : undefined,
        onClick: button => pickRepeat(c.key, button) })), back('반복')];
      label = '반복 고르기';
    } else items = boardKeys(slot).map((key): BoardItem => {
      const name = BOARD_LABEL[key];
      switch (key) {
        case 'sub': return { key, label: name, onClick: () => { const t = aboveTarget(); if (t) setKind({ k: 'sub', parent: t }); } };
        case 'up': case 'task': return { key, label: name, onClick: () => setKind({ k: 'task' }) };
        case 'memo': return { key, label: name, onClick: () => { const t = k.k === 'sub' ? k.parent : aboveTarget(); if (t) setKind({ k: 'memo', parent: t }); } };
        case 'folder': return { key, label: name, value: slot.folder ?? '없음', onClick: () => setPanel('folder') };
        case 'date': return { key, label: name, value: k.k === 'sub' ? '위 할 일과 같이' : dateValue(p, today), onClick: () => setPanel('date') };
        default: return { key, label: name, value: '안 함', onClick: () => setPanel('repeat') };
      }
    });
    return <LineBoard items={items} label={label} sheet={sheet} done={() => field.current?.blur()} />;
  }
  const props=place();
  // 줄 쓰기 v2.1: the line's kind shows in place (a pending sub-task or memo line sits indented in this list).
  const lineKind = preview ? currentKind() : null;
  const indent = !!lineKind && lineKind.k !== 'task' && !nested;
  const placeholder = preview ? linePlaceholder(slotNow()) : row ? undefined : '할 일 쓰기';
  // The values chosen for a line not written yet (they show here when large text hides them on the board).
  const chosen = preview && showBar && override.current && lineKind?.k === 'task' ? (() => {
    const base = actions.place(id), p = props, out: string[] = [];
    if (p.do_date !== base.do_date || p.do_unit !== base.do_unit) out.push(dateValue(p, localToday()));
    if (p.folder_id && p.folder_id !== base.folder_id) out.push(store.getFolders().find(f => f.id === p.folder_id)?.title ?? pendingFolder.current?.row.title ?? '');
    return out.filter(Boolean);
  })() : [];
  const timeButton=!hints.some(h=>h.sheet==='day') && !props.parent_id && props.do_time ? <button type="button" onMouseDown={e=>e.preventDefault()}
    onClick={()=>openProperty('day')}>{props.do_time.slice(0,5)}</button> : null;
  const status=preview && row ? rowStatus({status:row.status,percent:row.percent,due_date:props.due_date??null}) : null;
  // V12-3: a line dated before today (the past view): an open one shows 밀림; its date is not changed here (no chips).
  const pastLine=preview && props.do_unit==='day' && !!props.do_date && props.do_date<localToday();
  return <div ref={shell} className={styles.line} data-tu-line={id} data-tu-line-kind={lineKind?.k} data-tu-line-indent={indent ? '' : undefined} onBlur={event => {
    if (editing.current && !finishingForRepeat.current && !(event.relatedTarget instanceof Node && shell.current?.contains(event.relatedTarget))) end();
  }}>
    <div className={styles.main + (preview ? ' ' + v4.main5 : '') + (row?.status === 'done' ? ' ' + styles.complete : row?.status==='skipped'?' '+styles.skipped:'')}>
      <button type="button" aria-label={row?.status === 'done' ? '끝냄 취소' : '끝냄'} aria-pressed={row?.status === 'done'}
        className={styles.mark} disabled={!row || store.readOnly} onClick={() => { end(); if (!row) return; const done = row.status !== 'done', title = row.title;
          // today-v4 D: "“X”를 끝냈어요 · 되돌리기" for 5 s (undoing it offers 다시 끝내기).
          void store.setDone(id, done, localToday()).then(() => { if (preview && title.trim()) snack({ text: doneText(title, done), undo: 'last', redoDone: done ? id : undefined }); }); }}>
        <span aria-hidden="true">{row?.status === 'done' ? '✓' : ''}</span>
      </button>
      {/* today-v4 (V11-1): the time is written before the title, not as a status. */}
      {preview && <span className={v4.tmcol}>{timeButton}</span>}
      <textarea ref={field} data-tu-title={id} data-tu-blank={!row} defaultValue={initialTitle.current} rows={1}
        className={styles.title} aria-label={row ? '할 일 제목' : '새 할 일'} placeholder={placeholder}
        readOnly={store.readOnly} onFocus={begin} onClick={begin}
        onInput={event => {
          const el = event.currentTarget;
          if (!editing.current && document.activeElement !== el) {
            el.value = store.getTask(id)?.title ?? ''; fitText(el); return;
          }
          if (el.value) ensureFolder();
          keys.input(el, (event.nativeEvent as InputEvent).isComposing);
        }}
        onKeyDown={keys.key} onPaste={event => { if (event.clipboardData.getData('text/plain')) ensureFolder(); keys.paste(event); }}
        onCompositionStart={keys.compositionStart} onCompositionEnd={event => keys.compositionEnd(event.currentTarget)} />
      <span className={styles.tag}>{hints.map(({sheet,label})=><button key={sheet} type="button" onMouseDown={e=>e.preventDefault()}
          onClick={()=>openProperty(sheet)}>→ {label}</button>)}
        {row?.status==='skipped' && '안 함'}
        {preview ? <>
          {chosen.map(text => <span key={text} className={v4.dueTxt} data-tu-line-chosen="">{text}</span>)}
          {/* One status only: progress (gauge and %) when there is any, otherwise the due date as plain text. */}
          {pastLine && row?.status==='open' ? <span className={v4.late} data-v4-late="">밀림</span> : <>
          {status?.kind==='progress' && <><span className={v4.gauge} aria-hidden="true" style={{'--p': status.percent + '%'} as React.CSSProperties}><i/></span>{status.percent}%</>}
          {status?.kind==='due' && <span className={v4.dueTxt}>{status.label}</span>}</>}
        </> : <>
        {row?.status==='open' && row.percent>0 && row.percent+'%'}
        {timeButton}
        {showBar && !hints.some(h=>h.sheet==='due') && props.due_date && <button type="button" onMouseDown={e=>e.preventDefault()}
          onClick={()=>openProperty('due')}>마감 {dayLabel(props.due_date)}</button>}</>}
      </span>
      <button type="button" className={styles.menu} data-tu-handle="" aria-label="할 일 메뉴" disabled={!row || store.readOnly}
        onClick={() => { end(); actions.menu(id); }}>…</button>
    </div>
    {row && <button type="button" className={styles.selectLine} data-tu-select-line="" aria-label={row.title+' 선택'} aria-pressed="false">✓</button>}
    {titleLimited && <p className={styles.limit} role="status">할 일 제목은 2,000자까지 씁니다.</p>}
    {repeatError && <p role="status">{repeatError}</p>}
    {(row?.memo != null || openMemo || memoFocus) && <div>
      <MemoBox id={id} store={store} memo={row?.memo ?? null} open={openMemo}
        place={place} onEditing={active => {
          if (active) { end(); setMemoFocus(true); }
          actions.editing(id, active);
        }}
        close={() => { setMemoFocus(false); actions.closeMemo(id); }} />
    </div>}
    {/* 줄 쓰기 v2.1 (preview accounts): the board above the keyboard, sub-task lines included. */}
    {preview && showBar && !pastLine && lineBoard()}
    {!preview && showBar && !props.parent_id && !pastLine && <PropertyBar maxDay={row&&flows?.limit(row)} onAnchor={row?.folder_id&&flows?()=>flows.openRun(row.folder_id!,'anchor'):undefined} key={requestedSheet.key} initialSheet={requestedSheet.sheet}
      when={{...props,do_time:props.do_time??null}} due={props.due_date??null} folderId={props.folder_id} folders={store.getFolders()}
      onDay={when=>changePlace({...place(),...when})} onDue={due_date=>changePlace({...place(),due_date})}
      onRepeat={openRuleEditor}
      onFolder={folder => changePlace({...place(), folder_id: folder})} createFolder={title => {
        createFolder(title);
      }} close={() => { restoreFocus(); setShowBar(false); }} done={() => field.current?.blur()} />}
    {repeatDraft && <RuleEditor draft={repeatDraft} minDay={localToday()} close={()=>setRepeatDraft(null)}
      save={draft=>createFromLine(store,id,draft,keys.currentInput())}/>}
  </div>;
});
