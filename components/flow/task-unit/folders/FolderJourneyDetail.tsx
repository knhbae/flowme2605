'use client';
// 폴더를 연 화면 v1 (묶음 3 r2, FOLDER-SCREEN-v1, 12/2): opened folder screen for preview accounts.
// Top-to-bottom order is fixed: name · badges (반복 N · Flow · 기준일 · 밀린 일) · 최근 7일 dots -> (기한 지남) 정리 줄 ->
// Flow 단계 상자 (가져온 Flow) / 반복 규칙 상자 (반복 폴더) -> 하는 중 -> 다음 할 일 (10개 넘으면 날짜 묶음, 답 11) ->
// 지금까지 한 것. 'Flow로 만들기' lives only in the ⋯ folder menu (답 10). 고르기: ⋯ '고르기' or a long press on a row,
// a PC's Shift · Ctrl click (rows carry data-tu-line, so the shared 고르기 막대 works on them, 답 12).
// Loaded lazily inside the v4-parts chunk.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSheet } from '../today/sheet-focus';
import { flushSync } from 'react-dom';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, daysBetween, isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { liveParentAndRoot } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { buildFolderCard } from '../../../../lib/flow/task-unit/compute/folder-journey';
import {
  flowSinceSaved,
  folderHistory,
  folderNextItems,
  historyDoneTarget,
  type HistoryDoneItem,
  type HistoryDoneTarget,
  type OpenNextItem,
} from '../../../../lib/flow/task-unit/compute/folder-journey-open';
import {
  flowStepBox,
  folderAnchor,
  folderRhythm,
  NEXT_GROUPS_OPEN,
  nextView,
  repeatBoxRows,
  WEEK_PREVIEW,
  type NextGroupKey,
} from '../../../../lib/flow/task-unit/compute/folder-screen';
import { readOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { FOLDER_HISTORY_ENTRY_LIMIT } from '../../../../lib/flow/task-unit/compute/progress-notes';
import { doneText, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { FlowImport, OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { useOptionalTaskActions } from '../actions/TaskActions';
import type { FlowAccess } from '../flows/FlowContext';
import { pickDraft } from '../flows/FlowManager';
import { openRepeatDetail, snack, type RepeatDetailTarget } from '../today/preview-context';
import { parentDoneSnack } from '../actions/parent-done-snack';
import {
  FolderJourneyFlowSheet,
  FolderJourneyReuseSheet,
  SecondLineView,
  StatusTagView,
  useStoreTick,
} from './FolderJourneyParts';
import { FolderMonthCalendar } from './FolderMonthCalendar';
import { REWARD_V1 } from '../reward-flag';
import { FolderFootprintBox } from '../reward/FolderFootprint';
import s from './FolderJourney.module.css';
import v4 from '../today/TuTodayV4.module.css';

/** 고르기 (답 12): a finger held still this long on a row starts choosing with that row chosen. */
export const ROW_HOLD_MS = 500;

export function FolderJourneyDetail({
  folder,
  store,
  tasks,
  today,
  flows,
  run,
  owned,
  sourceLink,
  authorDeleted,
  openFolder,
  openFullList,
  flowSheetOpen,
  setFlowSheetOpen,
  initialOpenDoneDays,
  onOpenTask,
  onOpenRepeat,
  wide = false,
  calendar = true,
  reuseSheetOpen,
  setReuseSheetOpen,
}: {
  folder: TuFolder;
  store: TuStore;
  tasks: readonly TuTask[];
  today: string;
  flows: FlowAccess | null;
  run?: FlowImport;
  owned?: OwnedFlow;
  sourceLink: string | null;
  authorDeleted: boolean;
  openFolder: (id: string) => void;
  openFullList: () => void;
  flowSheetOpen: boolean;
  setFlowSheetOpen: (open: boolean) => void;
  initialOpenDoneDays?: readonly string[];
  onOpenTask?: (id: string) => void;
  onOpenRepeat?: (target: RepeatDetailTarget) => void;
  /** PC: the folder's own month calendar sits on the right. */
  wide?: boolean;
  /** Codex 합친 후보 r2 FIX 3: false while the outer right column (자세히) is open, so one calendar or column shows, never two. */
  calendar?: boolean;
  /** '이 Flow로 새 폴더 만들기' opens from the ⋯ folder menu (FoldersView); without these the screen keeps its own state. */
  reuseSheetOpen?: boolean;
  setReuseSheetOpen?: (open: boolean) => void;
}) {
  const taskActions = useOptionalTaskActions();
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const recordNotes = useSyncExternalStore(store.subscribe, store.getRecordNotes, store.getRecordNotes);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const storeTick = useStoreTick(store);

  const folderTasks = useMemo(
    () => tasks.filter(t => !t.parent_id && t.folder_id === folder.id),
    [tasks, folder.id],
  );
  // Rule A (12/4): folder month calendar includes live subtasks belonging to this folder's roots.
  const folderCalendarTasks = useMemo(() => {
    const byId = new Map(tasks.map(t => [t.id, t]));
    return tasks.filter(t => {
      if (t.deleted_at) return false;
      if (!t.parent_id) return t.folder_id === folder.id;
      const anc = liveParentAndRoot(byId, t);
      return !!anc && (anc.root.folder_id ?? t.folder_id) === folder.id;
    });
  }, [tasks, folder.id]);
  const folderRepeats = useMemo(
    () => repeats.filter(r => !r.deleted_at && r.folder_id === folder.id),
    [repeats, folder.id],
  );
  const repeatIds = useMemo(() => new Set(folderRepeats.map(r => r.id)), [folderRepeats]);
  const folderOccs = useMemo(
    () => occurrences.filter(o => !o.deleted_at && repeatIds.has(o.repeat_id)),
    [occurrences, repeatIds],
  );
  const dayRecords = useMemo(
    () => folderTasks.flatMap(t => store.getDayRecords(t.id)),
    // Re-read when store notifies (day records can change without the task row changing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folderTasks, store, storeTick],
  );

  const card = useMemo(() => {
    const importAnchors = run ? new Map<string, string | null>([[folder.id, run.anchor]]) : undefined;
    const importedFolderIds = run ? new Set([folder.id]) : undefined;
    return buildFolderCard(folder, folderTasks, folderRepeats, folderOccs, dayRecords, today, {
      importAnchors,
      importedFolderIds,
      notes: store.getRecordNotes(),
    });
  }, [folder, folderTasks, folderRepeats, folderOccs, dayRecords, today, run, store]);

  // 하는 중 rows sit in their own section, so 다음 할 일 leaves them out.
  const ongoing = useMemo(
    () => folderTasks.filter(t => !t.deleted_at && t.status === 'open' && !!readOngoing(t.ext)),
    [folderTasks],
  );
  const nextAll = useMemo(() => {
    const skip = new Set(ongoing.map(t => t.id));
    return folderNextItems(folder.id, tasks, repeats, occurrences, today, Number.MAX_SAFE_INTEGER).items
      .filter(item => !(item.kind === 'task' && skip.has(item.id)));
  }, [folder.id, tasks, repeats, occurrences, today, ongoing]);
  const view = useMemo(() => nextView(nextAll, today), [nextAll, today]);
  const rhythm = useMemo(
    () => folderRhythm({ tasks: folderTasks, occurrences: folderOccs, dayRecords, today }),
    [folderTasks, folderOccs, dayRecords, today],
  );
  const repeatRows = useMemo(() => repeatBoxRows(folderRepeats, folderOccs, today), [folderRepeats, folderOccs, today]);
  const anchor = useMemo(() => folderAnchor(folder, run), [folder, run]);
  const stepBox = useMemo(() => (run ? flowStepBox(run, tasks, repeats) : null), [run, tasks, repeats]);
  const empty = !folderTasks.some(t => !t.deleted_at) && folderRepeats.length === 0;

  const history = useMemo(
    () => folderHistory({ folderId: folder.id, tasks, repeats, occurrences, dayRecords, recordNotes, today }),
    [folder.id, tasks, repeats, occurrences, dayRecords, recordNotes, today],
  );

  const flowInfo = useMemo(
    () => owned?.draft ? flowSinceSaved({ folderId: folder.id, savedAt: owned.draft.savedAt, tasks, repeats, occurrences }) : null,
    [folder.id, owned?.draft, tasks, repeats, occurrences],
  );

  // Interactive states
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const addInput = useRef<HTMLInputElement>(null);
  const addComposing = useRef(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const [nextEndDate, setNextEndDate] = useState(() => addDays(today, 7));
  const [finishOpen, setFinishOpen] = useState(false);
  const postponeBox = useRef<HTMLElement>(null), finishBox = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard.
  useSheet(postponeBox, postponeOpen);
  useSheet(finishBox, finishOpen);
  const [ownReuseOpen, setOwnReuseOpen] = useState(false);
  const reuseOpen = reuseSheetOpen ?? ownReuseOpen;
  const setReuseOpen = setReuseSheetOpen ?? setOwnReuseOpen;
  const [openGroups, setOpenGroups] = useState<ReadonlySet<NextGroupKey>>(() => new Set(NEXT_GROUPS_OPEN));
  const [weekAll, setWeekAll] = useState(false);
  const [openDoneDays, setOpenDoneDays] = useState<ReadonlySet<string>>(() => new Set(initialOpenDoneDays ?? []));
  const [openProgressCards, setOpenProgressCards] = useState<ReadonlySet<string>>(() => new Set());
  const [openChangeDays, setOpenChangeDays] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);

  const openRootTasks = useMemo(
    () => folderTasks.filter(t => !t.deleted_at && t.status === 'open'),
    [folderTasks],
  );

  async function completeNext(item: OpenNextItem) {
    if (store.readOnly) return;
    if (item.kind === 'task') {
      await store.setDone(item.id, true, today);
      snack(parentDoneSnack(store, item.id, item.title, true, { text: doneText(item.title, true), undo: 'last', redoDone: item.id, finish: { taskId: item.id, day: today } }));
    } else if (item.date) {
      const rep = folderRepeats.find(r => r.id === item.id);
      if (!rep) return;
      const existing = folderOccs.find(o => o.repeat_id === item.id && o.day === item.date);
      const op: TuOp = {
        kind: 'occ.put',
        id: item.id,
        opId: newOpId(),
        at: Date.now(),
        day: item.date,
        base: existing?.seq ?? 0,
        value: { status: 'done', percent: 100, done_on: today, title_snapshot: rep.title },
      };
      await store.commitOps([op]);
      snack({ text: doneText(item.title, true), undo: { firstOpId: op.opId }, finish: { quiet: true } });
    }
  }

  async function submitQuickAdd(e: React.FormEvent) {
    e.preventDefault();
    if (addComposing.current) return;
    const title = (addInput.current?.value ?? newTitle).trim();
    if (!title || store.readOnly || busy) return;
    setBusy(true);
    try {
      const sameDay = folderTasks.filter(t => !t.deleted_at && t.do_unit === 'day' && t.do_date === today);
      const lastKey = sameDay.reduce<string | null>((max, r) => (max === null || r.sort_key > max ? r.sort_key : max), null);
      const sort_key = keyBetween(lastKey, null, store.deviceId.slice(-2)) ?? 'K';
      await store.putTask(newTaskId(), {
        title,
        folder_id: folder.id,
        parent_id: null,
        do_unit: 'day',
        do_date: today,
        do_time: null,
        due_date: null,
        sort_key,
      });
      setNewTitle('');
      setAdding(false);
    } finally {
      setBusy(false);
    }
  }

  async function savePostpone() {
    if (!isTuDate(nextEndDate) || store.readOnly || busy) return;
    if (nextEndDate === folder.end_date) {
      setPostponeOpen(false);
      return;
    }
    setBusy(true);
    try {
      const op: TuOp = {
        kind: 'folder.set',
        id: folder.id,
        opId: newOpId(),
        at: Date.now(),
        base: folder.seq,
        value: { end_date: nextEndDate },
      };
      await store.commitOps([op]);
      setPostponeOpen(false);
      snack({
        text: `끝나는 날을 ${slashDay(nextEndDate)}로 미뤘어요`,
        undo: { firstOpId: op.opId },
      });
    } finally {
      setBusy(false);
    }
  }

  async function finishHere(mode: 'done' | 'skip') {
    if (store.readOnly || busy) return;
    setBusy(true);
    try {
      if (openRootTasks.length === 0) {
        const op: TuOp = {
          kind: 'folder.set',
          id: folder.id,
          opId: newOpId(),
          at: Date.now(),
          base: folder.seq,
          value: { end_date: null },
        };
        await store.commitOps([op]);
        setFinishOpen(false);
        snack({ text: '기한을 정리했어요', undo: { firstOpId: op.opId } });
        return;
      }
      const at = Date.now();
      const ops: TuOp[] = openRootTasks.map(t => ({
        kind: 'task.set',
        group: 'done',
        id: t.id,
        opId: newOpId(),
        base: t.seq,
        at,
        value: mode === 'done'
          ? { status: 'done', percent: 100, done_on: today }
          : { status: 'skipped', percent: 0, done_on: null },
      }));
      await store.commitOps(checkCommand(ops));
      setFinishOpen(false);
      snack({
        text: mode === 'done' ? '남은 일을 모두 끝냄으로 정리했어요' : '남은 일을 빼고 정리했어요',
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusy(false);
    }
  }

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>, key: string) => {
    setter(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  function openHistoryTarget(target: HistoryDoneTarget) {
    if (target.kind === 'repeat') {
      (onOpenRepeat ?? openRepeatDetail)({ repeatId: target.repeatId, day: target.day });
      return;
    }
    (onOpenTask ?? taskActions?.openDetail)?.(target.id);
  }

  function openHistoryItem(item: HistoryDoneItem) {
    const target = historyDoneTarget(item);
    if (!target) return;
    openHistoryTarget(target);
  }

  const memo = typeof folder.ext.memo === 'string' ? folder.ext.memo : '';
  const overdueDays = card.overdue && card.endDate ? Math.max(1, Math.round(daysBetween(card.endDate, today))) : 0;
  const selecting = !!taskActions?.selecting;
  const chosen = taskActions?.selected;

  // 고르기 (답 12): a finger held still on a row starts choosing with that row chosen; the release that follows is swallowed
  // so it does not toggle the row back off. A mouse uses Shift · Ctrl clicks (TaskActions) instead.
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const stopHold = () => { if (hold.current) clearTimeout(hold.current.timer); hold.current = null; };
  useEffect(() => stopHold, []);
  function swallowRelease() {
    const eat = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
    const off = () => { window.removeEventListener('click', eat, true); window.removeEventListener('contextmenu', eat, true); };
    window.addEventListener('click', eat, true);
    window.addEventListener('contextmenu', eat, true);
    const up = () => { window.removeEventListener('pointerup', up, true); setTimeout(off, 350); };
    window.addEventListener('pointerup', up, true);
    setTimeout(() => { window.removeEventListener('pointerup', up, true); off(); }, 5000);
  }
  function pressRow(e: React.PointerEvent<HTMLElement>) {
    stopHold();
    if (e.pointerType === 'mouse' || store.readOnly || !taskActions || selecting) return;
    const el = e.currentTarget;
    hold.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        hold.current = null;
        if (!el.isConnected) return;
        flushSync(() => taskActions.beginSelect());
        el.click();
        swallowRelease();
      }, ROW_HOLD_MS),
    };
  }
  const rowMove = (e: React.PointerEvent<HTMLElement>) => {
    if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 10) stopHold();
  };

  function openItem(item: { id: string; kind: 'task' | 'repeat'; date: string | null }) {
    if (selecting) return;
    if (item.kind === 'repeat') (onOpenRepeat ?? openRepeatDetail)({ repeatId: item.id, day: item.date ?? today });
    else (onOpenTask ?? taskActions?.openDetail)?.(item.id);
  }
  function startAdd() {
    if (store.readOnly) return;
    flushSync(() => setAdding(true));
    addInput.current?.focus();
  }

  function row(item: OpenNextItem) {
    const isTask = item.kind === 'task';
    const on = isTask && !!chosen?.has(item.id);
    return (
      <div
        key={item.kind + ':' + item.id}
        className={s.step + (selecting && isTask ? ' ' + s.stepSel : '') + (on ? ' ' + s.stepOn : '')}
        data-journey-next-item={item.id}
        data-tu-line={isTask ? item.id : undefined}
        data-tu-no-gesture=""
        onPointerDown={isTask ? pressRow : undefined}
        onPointerMove={isTask ? rowMove : undefined}
        onPointerUp={stopHold}
        onPointerCancel={stopHold}
      >
        {selecting && isTask ? (
          <span className={s.sq} aria-hidden="true"><i className={on ? s.sqOn : undefined} /></span>
        ) : (
          <button
            type="button"
            className={s.stepCheck}
            aria-label={item.title + ' 끝냄'}
            disabled={store.readOnly || selecting}
            onClick={() => void completeNext(item)}
          >
            <i aria-hidden="true" />
          </button>
        )}
        <button type="button" className={s.stepTitle} aria-pressed={selecting && isTask ? on : undefined} onClick={() => openItem(item)}>
          {item.title}
        </button>
        {item.whenLabel && (
          <small className={item.late ? s.stepLate : undefined}>{item.late ? '밀림 · ' + item.whenLabel : item.whenLabel}</small>
        )}
      </div>
    );
  }
  const ongoingItem = (t: TuTask): OpenNextItem => {
    const o = readOngoing(t.ext);
    const days = o ? Math.max(1, Math.round(daysBetween(o.started_on, today)) + 1) : 0;
    return {
      id: t.id, kind: 'task', title: t.title, date: t.do_date, unit: t.do_unit, late: false,
      whenLabel: o?.mode === 'paused' ? '잠시 멈춤' : days ? days + '일째' : null,
    };
  };

  const groups = view.kind === 'groups' ? view.groups : [];
  const allOpen = groups.length > 0 && groups.every(g => openGroups.has(g.key)) && weekAll;
  const paused = !!(run?.pausedAt || folder.ext.flow_paused_at);

  const main = (
    <>
      {/* 1. 이름 · 뱃지 · 최근 7일 */}
      <header className={s.fh}>
        <h2 className={s.fhTitle}>
          <span>{folder.pinned ? '📌 ' : ''}{folder.title}</span>
        </h2>
        {memo && <p className={s.fhMemo}>{memo}</p>}
        <div className={s.badges} data-journey-badges="">
          {repeatRows.length > 0 && <span className={s.badge}>반복 {repeatRows.length}</span>}
          {run && <span className={s.badge}>Flow</span>}
          {run && anchor.date && <span className={s.badge}>{(anchor.name ?? '기준일') + ' ' + slashDay(anchor.date) + ' 기준'}</span>}
          {!run && card.statusTag && card.statusTag.kind !== 'repeat' && <StatusTagView tag={card.statusTag} />}
          {card.warnTag && <span className={s.warnt}>{card.warnTag}</span>}
          {authorDeleted && <span className={s.badge}>작성자가 지운 Flow</span>}
        </div>
        {!empty && (
          <div className={s.rh} data-journey-rhythm="">
            <span className={s.d7} aria-hidden="true">
              {rhythm.dots.map(dot => (
                <i key={dot.date} className={(dot.on ? s.f : '') + (dot.today ? ' ' + s.t : '')} data-done={dot.on ? '1' : undefined} />
              ))}
            </span>
            <span>{rhythm.text}</span>
          </div>
        )}
        {REWARD_V1 && (
          <FolderFootprintBox folder={folder} tasks={tasks} repeats={repeats} occurrences={occurrences} today={today} />
        )}

        {/* 2. (기한 지남) 정리 줄 */}
        {card.overdue && card.endDate && (
          <div className={s.alert} data-journey-overdue-bar="">
            <p>기한이 {overdueDays}일 지났어요. 남은 일 {openRootTasks.length}개</p>
            <div className={s.acts2}>
              <button
                type="button"
                disabled={store.readOnly}
                data-journey-postpone=""
                onClick={() => {
                  if (run && flows) flows.openRun(folder.id, 'anchor');
                  else { setNextEndDate(addDays(today, 7)); setPostponeOpen(true); }
                }}
              >
                기한 미루기
              </button>
              <button
                type="button"
                disabled={store.readOnly}
                data-journey-finish=""
                onClick={() => setFinishOpen(true)}
              >
                여기서 끝내기
              </button>
            </div>
          </div>
        )}
      </header>

      {/* 3. Flow 단계 상자 (가져온 Flow): 지금 단계 · 기준일 바꾸기 · 원래 Flow 보기 (답 10) */}
      {run && flows && stepBox && (
        <div className={s.box} data-journey-flow-box="">
          <button type="button" className={s.bl} data-journey-flow-step="" onClick={openFullList}>
            <span className={s.blIco} aria-hidden="true">F</span>
            <span className={s.tx}>
              {stepBox.current ? `지금 ${stepBox.current.index}단계 · ${stepBox.current.title}` : '모든 단계를 끝냈어요'}
              <small>
                {stepBox.next
                  ? `다음 단계 '${stepBox.next.title}'${stepBox.next.date ? ' ' + slashDay(stepBox.next.date) : ''} · ${stepBox.total}단계 중`
                  : `${stepBox.total}단계`}
              </small>
            </span>
            <span className={s.go} aria-hidden="true">›</span>
          </button>
          <div className={s.bl}>
            <span className={s.blIco} aria-hidden="true">◷</span>
            <span className={s.tx}>
              {(anchor.name ?? '기준일') + ' ' + (anchor.date ? slashDay(anchor.date) : '없음')}{paused ? ' · 잠시 멈춤' : ''}
              <small>바꾸면 남은 단계 날짜가 같이 옮겨져요</small>
            </span>
            <button
              type="button"
              className={s.act}
              disabled={store.readOnly}
              data-journey-anchor=""
              onClick={() => flows.openRun(folder.id, 'anchor')}
            >
              바꾸기
            </button>
          </div>
          {!authorDeleted && (sourceLink ? (
            <a className={s.bl} href={sourceLink} target="_blank" rel="noreferrer" data-journey-origin="">
              <span className={s.blIco} aria-hidden="true">↗</span>
              <span className={s.tx}>원래 Flow 보기<small>{run.flow.source.label || run.flow.title}</small></span>
              <span className={s.go} aria-hidden="true">›</span>
            </a>
          ) : (
            <button type="button" className={s.bl} data-journey-origin="" onClick={() => flows.openRun(folder.id, 'copy')}>
              <span className={s.blIco} aria-hidden="true">↗</span>
              <span className={s.tx}>원래 Flow 보기<small>{run.flow.source.label || run.flow.title}</small></span>
              <span className={s.go} aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      )}

      {/* 3'. 반복 규칙 상자 (반복 폴더) */}
      {repeatRows.length > 0 && (
        <div className={s.box} data-journey-repeat-box="">
          {repeatRows.map(r => (
            <button
              type="button"
              key={r.id}
              className={s.bl}
              data-journey-repeat-rule={r.id}
              onClick={() => (onOpenRepeat ?? openRepeatDetail)({ repeatId: r.id, day: r.day ?? today })}
            >
              <span className={s.blIco} aria-hidden="true">↻</span>
              <span className={s.tx}>{r.rule} {r.title}<small>{r.text}</small></span>
              <span className={s.go} aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      )}

      {/* 4. 하는 중 */}
      {ongoing.length > 0 && (
        <>
          <div className={s.sec}>하는 중 {ongoing.length}</div>
          {ongoing.map(t => row(ongoingItem(t)))}
        </>
      )}

      {/* 5. 다음 할 일 (10개 넘으면 날짜 묶음 + 모두 펼치기 / 모두 접기) */}
      <div className={s.sec}>
        <span>다음 할 일{nextAll.length ? ' ' + nextAll.length : ''}</span>
        {view.kind === 'groups' && (
          <button
            type="button"
            className={s.secBtn}
            data-journey-groups-all=""
            onClick={() => {
              if (allOpen) { setOpenGroups(new Set()); setWeekAll(false); }
              else { setOpenGroups(new Set(groups.map(g => g.key))); setWeekAll(true); }
            }}
          >
            {allOpen ? '모두 접기' : '모두 펼치기'}
          </button>
        )}
      </div>
      {empty ? (
        <div className={s.emptyBox} data-journey-empty="">
          <b>아직 할 일이 없어요</b>
          아래 줄을 눌러 첫 할 일을 써 보세요.
        </div>
      ) : nextAll.length === 0 ? (
        <p className={s.stepEmpty}>남은 할 일이 없어요.</p>
      ) : view.kind === 'flat' ? (
        <>
          {view.items.map(row)}
          {view.more > 0 && (
            <button type="button" className={s.morer} data-journey-remaining="" onClick={openFullList}>
              남은 일 {view.more}개 ›
            </button>
          )}
        </>
      ) : (
        <>
          {groups.map(g => {
            const open = openGroups.has(g.key);
            const shown = g.key === 'week' && !weekAll ? g.items.slice(0, WEEK_PREVIEW) : g.items;
            return (
              <div key={g.key} data-journey-group={g.key}>
                <button
                  type="button"
                  className={s.dgrp}
                  aria-expanded={open}
                  onClick={() => setOpenGroups(prev => {
                    const next = new Set(prev);
                    if (!next.delete(g.key)) next.add(g.key);
                    return next;
                  })}
                >
                  <span>{g.label} <em>{g.items.length}</em></span>
                  <span aria-hidden="true">{open ? '▴' : '›'}</span>
                </button>
                {open && shown.map(row)}
                {open && g.key === 'week' && !weekAll && g.items.length > WEEK_PREVIEW && (
                  <button type="button" className={s.morer} data-journey-week-more="" onClick={() => setWeekAll(true)}>
                    이번 주 {g.items.length - WEEK_PREVIEW}개 더 ›
                  </button>
                )}
              </div>
            );
          })}
          <button type="button" className={s.morer} data-journey-remaining="" onClick={openFullList}>날짜별로 보기 ›</button>
        </>
      )}

      {adding ? (
        <form className={s.quickAdd} onSubmit={e => void submitQuickAdd(e)}>
          <input
            ref={addInput}
            type="text"
            placeholder="오늘 할 일 쓰기"
            value={newTitle}
            onCompositionStart={() => { addComposing.current = true; }}
            onCompositionEnd={e => { addComposing.current = false; setNewTitle(e.currentTarget.value); }}
            onChange={e => setNewTitle(e.target.value)}
            autoFocus
            onKeyDown={e => {
              if (isImeComposing(e, addComposing.current)) {
                if (e.key === 'Enter' || e.code === 'Enter') e.preventDefault();
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                addComposing.current = false;
                setAdding(false);
              }
            }}
          />
          <button type="submit" disabled={!newTitle.trim() || busy}>추가</button>
          <button type="button" className={s.cancel} onClick={() => { addComposing.current = false; setAdding(false); }}>취소</button>
        </form>
      ) : (
        <button type="button" className={s.wl} disabled={store.readOnly} data-journey-quick-add="" onClick={startAdd}>
          <i aria-hidden="true" />{empty ? '첫 할 일 쓰기' : '할 일 쓰기'}
        </button>
      )}


      {/* 6. 지금까지 한 것 */}
      {!empty && <div className={s.sec}>지금까지 한 것</div>}
      {empty ? null : history.length === 0 ? (
        <p className={s.histEmpty}>아직 끝낸 기록이 없어요.</p>
      ) : (
        <div className={s.tl} data-journey-history="">
          {history.map(entry => {
            if (entry.kind === 'progress') {
              const expanded = openProgressCards.has(entry.id);
              const shown = expanded ? entry.entries : entry.entries.slice(0, FOLDER_HISTORY_ENTRY_LIMIT);
              const hiddenCount = Math.max(0, entry.entries.length - FOLDER_HISTORY_ENTRY_LIMIT);
              return (
                <div
                  key={'prog:' + entry.id}
                  className={s.pcard}
                  data-journey-progress={entry.id}
                  data-journey-progress-kind={entry.itemKind}
                >
                  <button
                    type="button"
                    className={s.pcardHead}
                    data-journey-progress-open={entry.id}
                    onClick={() => openHistoryTarget(entry.target)}
                  >
                    <b>{entry.title}</b>
                    <em>{entry.dateLabel}</em>
                    <span className={s.evItemChev} aria-hidden="true">›</span>
                  </button>
                  <div className={s.pcardMeta}>
                    <span>{entry.statusLabel}</span>
                    <small>{entry.countLabel}</small>
                  </div>
                  <div className={s.pcardList}>
                    {shown.map(row => (
                      <div key={row.day} className={s.pcardRow} data-journey-progress-day={row.day}>
                        <span className={s.pcardDay}>{row.dayLabel}</span>
                        <span className={s.pcardVal + (row.part ? ' ' + s.pcardValPart : '')}>{row.valueLabel}</span>
                        {row.note && <span className={s.pcardNote}>{row.note}</span>}
                      </div>
                    ))}
                  </div>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      className={s.pcardMore}
                      data-journey-progress-more={entry.id}
                      aria-expanded={expanded}
                      onClick={() => toggleSet(setOpenProgressCards, entry.id)}
                    >
                      {expanded ? '접기 ▴' : `이전 ${hiddenCount}건 더 보기 ▾`}
                    </button>
                  )}
                </div>
              );
            }
            if (entry.kind === 'done') {
              const expanded = openDoneDays.has(entry.date);
              if (entry.items.length === 1) {
                const only = entry.items[0];
                return (
                  <div key={'done:' + entry.date} className={s.ev} data-m="✓" data-journey-history-done={entry.date}>
                    <em>{entry.dateLabel}</em>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <button
                        type="button"
                        className={s.evBody + ' ' + s.evBodyTap}
                        data-journey-history-item={only.id}
                        data-journey-history-kind={only.kind}
                        onClick={() => openHistoryItem(only)}
                      >
                        <b>{entry.leadTitle}</b>
                        <span className={s.evItemChev} aria-hidden="true">›</span>
                      </button>
                    </div>
                  </div>
                );
              }
              return (
                <div key={'done:' + entry.date} className={s.ev} data-m="✓" data-journey-history-done={entry.date}>
                  <em>{entry.dateLabel}</em>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <button
                      type="button"
                      className={s.evBody + ' ' + s.evBodyTap}
                      aria-expanded={expanded}
                      onClick={() => toggleSet(setOpenDoneDays, entry.date)}
                    >
                      <span><b>{entry.leadTitle}</b>{` 외 ${entry.extraCount}개`}</span>
                      <span className={s.evItemChev} aria-hidden="true">{expanded ? '▴' : '▾'}</span>
                    </button>
                    {expanded && (
                      <ul className={s.evMore}>
                        {entry.items.map(it => (
                          <li key={it.id}>
                            <button
                              type="button"
                              className={s.evItem}
                              data-journey-history-item={it.id}
                              data-journey-history-kind={it.kind}
                              onClick={() => openHistoryItem(it)}
                            >
                              <span>{it.title}</span>
                              <span className={s.evItemChev} aria-hidden="true">›</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            }
            const expanded = openChangeDays.has(entry.date);
            return (
              <div key={'chg:' + entry.date} data-journey-history-changes={entry.date}>
                <button
                  type="button"
                  className={s.grp}
                  aria-expanded={expanded}
                  onClick={() => toggleSet(setOpenChangeDays, entry.date)}
                >
                  <span>{entry.summaryText}</span>
                  <span aria-hidden="true">{expanded ? '▴' : '›'}</span>
                </button>
                {expanded && (
                  <ul className={s.grpItems}>
                    {entry.items.map((it, idx) => (
                      <li key={it.id + ':' + idx}>
                        {it.kind === 'added' ? '더함' : it.kind === 'moved' ? '미룸' : '뺌'} · {it.title}
                        {it.kind === 'moved' && it.movedTo ? ` → ${slashDay(it.movedTo)}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

    </>
  );

  return (
    <div className={s.openWrap + (wide ? ' ' + s.openWide : '')} data-journey-open={folder.id} data-journey-selecting={selecting || undefined}>
      {wide && calendar ? (
        <div className={s.openGrid}>
          <div className={s.openMain}>{main}</div>
          <aside className={s.openCal} aria-label={folder.title + ' 달력'}>
            <FolderMonthCalendar tasks={folderCalendarTasks} today={today} color={folder.color} openTask={id => (onOpenTask ?? taskActions?.openDetail)?.(id)} />
          </aside>
        </div>
      ) : main}

      {/* 폰: + 할 일은 떠 있는 버튼 */}
      {!wide && !store.readOnly && !selecting && (
        <button type="button" className={v4.fab5} data-journey-fab="" aria-label={folder.title + '에 할 일 쓰기'} onClick={startAdd}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}

      {/* 기한 미루기 dialog */}
      {postponeOpen && (
        <div className={s.flowOverlay} onClick={() => { if (!busy) setPostponeOpen(false); }}>
          <section
            ref={postponeBox}
            className={s.flowModal}
            role="dialog"
            aria-modal="true"
            aria-label="기한 미루기"
            onClick={e => e.stopPropagation()}
          >
            <div className={s.dialogBody}>
              <h3>기한 미루기</h3>
              <p>새 끝나는 날을 고르세요.</p>
              <label className={s.dialogField}>
                끝나는 날
                <input type="date" value={nextEndDate} onChange={e => setNextEndDate(e.target.value)} />
              </label>
              <div className={s.dialogBtns}>
                <button type="button" className={s.pri} disabled={!isTuDate(nextEndDate) || busy} onClick={() => void savePostpone()}>
                  바꾸기
                </button>
                <button type="button" disabled={busy} onClick={() => setPostponeOpen(false)}>취소</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 여기서 끝내기 dialog */}
      {finishOpen && (
        <div className={s.flowOverlay} onClick={() => { if (!busy) setFinishOpen(false); }}>
          <section
            ref={finishBox}
            className={s.flowModal}
            role="dialog"
            aria-modal="true"
            aria-label="여기서 끝내기"
            onClick={e => e.stopPropagation()}
          >
            <div className={s.dialogBody}>
              <h3>여기서 끝내기</h3>
              {openRootTasks.length > 0 ? (
                <>
                  <p>남은 일 {openRootTasks.length}개가 있어요. 어떻게 마무리할까요?</p>
                  <div className={s.dialogBtns}>
                    <button type="button" className={s.pri} disabled={busy} onClick={() => void finishHere('done')}>
                      남은 일 모두 끝냄으로 처리
                    </button>
                    <button type="button" disabled={busy} onClick={() => void finishHere('skip')}>
                      남은 일 빼고 끝내기
                    </button>
                    <button type="button" disabled={busy} onClick={() => setFinishOpen(false)}>취소</button>
                  </div>
                </>
              ) : (
                <>
                  <p>남은 일이 없어요. 지난 기한을 정리할까요?</p>
                  <div className={s.dialogBtns}>
                    <button type="button" className={s.pri} disabled={busy} onClick={() => void finishHere('skip')}>
                      정리하기
                    </button>
                    <button type="button" disabled={busy} onClick={() => setFinishOpen(false)}>취소</button>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Flow 고치기 / Flow로 만들기 sheet */}
      {flows && flowSheetOpen && (
        <FolderJourneyFlowSheet
          folder={folder}
          owned={owned}
          store={store}
          flows={flows}
          tasks={tasks}
          repeats={repeats}
          occurrences={occurrences}
          today={today}
          openFolder={openFolder}
          close={() => setFlowSheetOpen(false)}
        />
      )}

      {/* 이 Flow로 새 폴더 만들기 sheet */}
      {flows && reuseOpen && owned?.draft && (
        <FolderJourneyReuseSheet
          draft={pickDraft(owned.draft)}
          store={store}
          flows={flows}
          today={today}
          openFolder={openFolder}
          close={() => setReuseOpen(false)}
        />
      )}
    </div>
  );
}
