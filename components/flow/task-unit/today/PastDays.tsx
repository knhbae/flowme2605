'use client';
// today2 D6a: '지난 날' screen — [모두 | 끝낸 것만] + [폴더 ▾].
// [모두] keeps every past day's tasks (edit, tick done, add missing), repeat occurrences, day memos and traces.
// [끝낸 것만] shares its calculation with CompletedSheet (compute/past-days.ts) and hides the 밀린 일 row.
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { FinishedItem } from '../../../../lib/flow/task-unit/compute/completed';
import {
  completedHistoryGroups,
  filterPastHistoryByFolder,
  filterPastMemosByFolder,
  filterPastRepeatsByFolder,
  filterPastTasksByFolder,
  foldPausedPastRepeats,
  pageCompletedGroups,
  pastDayCounts,
  pastDaySummary,
  pastFilterFolders,
  showPastOverdueRow,
  type PastDaysMode,
} from '../../../../lib/flow/task-unit/compute/past-days';
import { pastPage } from '../../../../lib/flow/task-unit/compute/today-v4';
import { subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import type { TuDayMemo } from '../../../../lib/flow/task-unit/model/stage3';
import { resolvedDoneNoteLine } from '../../../../lib/flow/task-unit/model/record-extra';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { useWorkspaceTasks } from '../use-workspace-tasks';
import { DayHistory } from '../daily/OverduePanel';
import { TuLineList } from '../line/TuLineList';
import { RepeatOccurrenceRow } from '../repeat/RepeatList';
import { D4Sheet } from './D4Parts';
import { openRepeatDetail, snack } from './preview-context';
import { appendedOn, appendedText } from './record/record-window';
import { RecordSheetFor } from './record/RecordSlots';
import d4 from './TodayD4.module.css';
import v4 from './TuTodayV4.module.css';

type RepeatDays = ReadonlyMap<string, { row: ReturnType<typeof projectRepeats>[number]; late: boolean }[]>;
const WEEKDAY = '월화수목금토일';
type History = ReadonlyMap<string, { title: string; record: TuDayRecord }[]>;

export function PastDays({
  store,
  tasks,
  today,
  overdue,
  openOverdue,
  history,
  memos,
  repeatDays,
  focus,
  initialMode = 'all',
  initialFolderId = null,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  repeatDays?: RepeatDays;
  /** Wide screens (V12-D2): a past day picked on the calendar; the view opens there (or at the nearest earlier day). */
  focus?: { date: string; n: number } | null;
  today: string;
  overdue: number;
  openOverdue: () => void;
  history: History;
  memos: ReadonlyMap<string | null, readonly TuDayMemo[]>;
  percentOn: (id: string, day: string) => number | null;
  initialMode?: PastDaysMode;
  initialFolderId?: string | null;
}) {
  const [mode, setMode] = useState<PastDaysMode>(initialMode);
  const [folderId, setFolderId] = useState<string | null>(initialFolderId);
  const [pages, setPages] = useState(1);
  const [donePages, setDonePages] = useState(1);
  const [folderOpen, setFolderOpen] = useState(false);
  const [doneMenu, setDoneMenu] = useState<FinishedItem | null>(null);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [reopenError, setReopenError] = useState(false);
  const [openPauses, setOpenPauses] = useState<ReadonlySet<string>>(() => new Set());
  // 다음 묶음 F②: a done task's line opens its record window ('끝낸 날 한 줄'); a 하위 opens the task above's window.
  const [retro, setRetro] = useState<string | null>(null);

  const actions = useOptionalTaskActions();
  const workspaceTasks = useWorkspaceTasks(store);
  const completedTasks = workspaceTasks.length ? workspaceTasks : tasks;
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);

  const allCompletedGroups = useMemo(
    () => completedHistoryGroups({ tasks: completedTasks, repeats, occurrences, period: 'all', folderId: null, today }),
    [completedTasks, repeats, occurrences, today],
  );
  const selectableFolders = useMemo(
    () => pastFilterFolders(folders, allCompletedGroups),
    [folders, allCompletedGroups],
  );
  const activeFolder = folderId ? selectableFolders.find(f => f.id === folderId) ?? null : null;
  const effectiveFolderId = activeFolder?.id ?? null;

  const filteredTasks = useMemo(
    () => filterPastTasksByFolder(tasks, effectiveFolderId),
    [tasks, effectiveFolderId],
  );
  const filteredRepeats = useMemo(
    () => filterPastRepeatsByFolder(repeatDays, effectiveFolderId),
    [repeatDays, effectiveFolderId],
  );
  const foldedRepeats = useMemo(
    () => foldPausedPastRepeats(filteredRepeats),
    [filteredRepeats],
  );
  const filteredMemos = useMemo(
    () => filterPastMemosByFolder(memos, effectiveFolderId),
    [memos, effectiveFolderId],
  );
  const filteredHistory = useMemo(
    () => filterPastHistoryByFolder(history, tasks, effectiveFolderId),
    [history, tasks, effectiveFolderId],
  );

  const traces = useMemo(() => {
    const days: string[] = [];
    for (const [day, entries] of filteredHistory) {
      if (day < today && entries.some(e => !e.record.deleted_at)) days.push(day);
    }
    for (const [day, list] of filteredMemos) {
      if (day && day < today && list.some(m => !m.deleted_at && m.body.trim())) days.push(day);
    }
    for (const day of foldedRepeats.visibleDays.keys()) days.push(day);
    for (const day of foldedRepeats.runsByDay.keys()) days.push(day);
    return days;
  }, [filteredHistory, filteredMemos, today, foldedRepeats]);

  const { days, more } = pastPage(filteredTasks, today, pages, undefined, traces, focus?.date);

  const doneGroups = useMemo(
    () => (effectiveFolderId
      ? completedHistoryGroups({ tasks: completedTasks, repeats, occurrences, period: 'all', folderId: effectiveFolderId, today })
      : allCompletedGroups),
    [completedTasks, repeats, occurrences, effectiveFolderId, today, allCompletedGroups],
  );
  const donePage = useMemo(
    () => pageCompletedGroups(doneGroups, donePages, undefined, focus?.date),
    [doneGroups, donePages, focus?.date],
  );

  useLayoutEffect(() => {
    if (!focus) return;
    const at = mode === 'all'
      ? days.find(d => d.date <= focus.date)?.date
      : donePage.groups.find(([day]) => day !== null && day <= focus.date)?.[0];
    const el = at ? document.querySelector<HTMLElement>('[data-tu-scroll="past"] [data-tu-past-day="' + at + '"]') : null;
    el?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const md = (d: string) => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일';
  const monthBadge = (d: string) =>
    (d.slice(0, 4) !== today.slice(0, 4) ? d.slice(0, 4) + '년 ' : '') + Number(d.slice(5, 7)) + '월';
  const folderTitleOf = (id: string | null) => (id ? folders.find(f => f.id === id)?.title ?? null : null);

  function chooseFolder(next: string | null) {
    setFolderId(next);
    setPages(1);
    setDonePages(1);
    setFolderOpen(false);
  }

  function openDoneDetail(item: FinishedItem) {
    if (item.target.kind === 'repeat') {
      const repeat = repeats.find(r => r.id === item.target.id && !r.deleted_at);
      if (repeat && item.target.day) {
        setDoneMenu(null);
        openRepeatDetail({ repeatId: repeat.id, day: item.target.day });
        return;
      }
    } else if (actions?.openDetail && store.getTask(item.target.id)) {
      setDoneMenu(null);
      actions.openDetail(item.target.id);
      return;
    }
    setReopenError(false);
    setDoneMenu(item);
  }

  async function reopenDoneItem(item: FinishedItem) {
    if (store.readOnly || reopenBusy) return;
    setReopenBusy(true);
    setReopenError(false);
    try {
      if (item.target.kind === 'repeat') {
        const repeat = repeats.find(r => r.id === item.target.id);
        if (!repeat || !item.target.day) throw Error('missing-repeat');
        await setOccurrence(store, repeat, item.target.day, { status: 'open', percent: 0, done_on: null });
      } else {
        await store.setDone(item.target.id, false, today);
      }
      setDoneMenu(null);
      snack({ text: `“${item.title}” 안 끝낸 것으로 바꿨어요`, undo: 'last' });
    } catch {
      setReopenError(true);
    } finally {
      setReopenBusy(false);
    }
  }

  const canDetailMenu = doneMenu
    ? (doneMenu.target.kind === 'repeat'
      ? !!doneMenu.target.day && repeats.some(r => r.id === doneMenu.target.id && !r.deleted_at)
      : !!actions?.openDetail && !!store.getTask(doneMenu.target.id))
    : false;

  return <div className={v4.pastView} data-tu-scroll="past" data-v4-past-view={mode}>
    <div className={v4.pastChips} role="toolbar" aria-label="지난 날 보기" data-v4-past-chips="">
      <button
        type="button"
        className={v4.pastChip}
        aria-pressed={mode === 'all'}
        data-v4-past-mode="all"
        onClick={() => setMode('all')}
      >모두</button>
      <button
        type="button"
        className={v4.pastChip}
        aria-pressed={mode === 'done'}
        data-v4-past-mode="done"
        onClick={() => setMode('done')}
      >끝낸 것만</button>
      <button
        type="button"
        className={v4.pastChip + ' ' + v4.pastFolderChip}
        data-on={activeFolder ? 'true' : undefined}
        aria-haspopup="dialog"
        aria-expanded={folderOpen}
        aria-label={'폴더: ' + (activeFolder?.title ?? '모든 폴더')}
        title={activeFolder?.title ?? '모든 폴더'}
        data-v4-past-folder=""
        onClick={() => setFolderOpen(true)}
      >{activeFolder ? activeFolder.title : '폴더'} ▾</button>
    </div>

    {showPastOverdueRow(mode, overdue) && (
      <button type="button" className={v4.pastOd} data-v4-past-overdue="" onClick={openOverdue}>
        <span>밀린 일 {overdue}개 처리하기</span>
        <span aria-hidden="true">›</span>
      </button>
    )}

    {mode === 'all' ? <>
      {!days.length && <p className={v4.pastNone}>{activeFolder ? '이 폴더에 지난 날 기록이 없습니다.' : '지난 날에 적힌 할 일이 없습니다.'}</p>}
      {days.map((day, i) => {
        const dayRepeats = foldedRepeats.visibleDays.get(day.date) ?? [];
        const dayPauses = foldedRepeats.runsByDay.get(day.date) ?? [];
        const { done, undone } = pastDayCounts(day.tasks, dayRepeats);
        const summary = pastDaySummary(done, undone);
        const dayHistory = filteredHistory.get(day.date);
        const dayMemos = (filteredMemos.get(day.date) ?? []).filter(m => !m.deleted_at && m.body.trim());
        return <section key={day.date} className={v4.pastDay} aria-label={md(day.date)} data-tu-past-day={day.date}>
          {i > 0 && <div className={v4.dv} aria-hidden="true"/>}
          <h2 className={v4.pastHead}>
            <span className={v4.dn}>{Number(day.date.slice(8))}</span>
            <span className={v4.wd} data-wd={weekday(day.date)}>{WEEKDAY[weekday(day.date) - 1]}</span>
            {day.date === addDays(today, -1) && <span className={v4.tag + ' ' + v4.soft}>어제</span>}
            {day.date.slice(0, 7) !== today.slice(0, 7) && <span className={v4.rg}>{monthBadge(day.date)}</span>}
            <span className={v4.meta} data-v4-past-day-meta="">{summary}</span>
          </h2>
          {/* V12-3/7: the same lines as today (edit in place, tick done); its write line creates a task done on this day. */}
          <div className={v4.section + ' ' + v4.pastLines} data-tu-place="" data-tu-unit="day" data-tu-date={day.date} data-tu-folder-id={effectiveFolderId ?? ''} data-tu-parent-id="">
            <TuLineList
              store={store}
              ids={day.tasks.map(row => row.id)}
              place={{ do_unit: 'day', do_date: day.date, folder_id: effectiveFolderId, parent_id: null }}
              showBlank
              createDone={day.date}
              onMenu={actions?.openMenu}
              renderAfter={id => {
                const t = store.getTask(id);
                const doneNote = t?.status === 'done' ? resolvedDoneNoteLine(store, 'task', id, t.done_on) : null;
                // F③: a line written on a later day stays on the done day, marked 'M/D에 덧붙임'.
                const added = doneNote && t ? appendedText(appendedOn(store, id, t.done_on)) : null;
                const p = t?.parent_id ? store.getTask(t.parent_id) : undefined;
                const liveParent = p && !p.deleted_at ? p : null;
                if (!doneNote && !liveParent) return null;
                return <>
                  {doneNote && <div className={v4.pastDoneMeta}><button type="button" style={{ all: 'unset', cursor: 'pointer' }} data-v4-done-note={id} onClick={() => setRetro(id)}>{doneNote}</button></div>}
                  {(added || liveParent) && (
                    <div className={v4.pastDoneMeta} data-v4-past-sub-parent={liveParent?.id}>
                      {added && <span data-v4-done-added="">{added}</span>}
                      {added && liveParent ? ' · ' : null}
                      {!liveParent ? null : actions?.openDetail ? (
                        <button type="button" style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }} onClick={() => actions.openDetail(liveParent.id)}>
                          {subtaskTail(liveParent.title)} ›
                        </button>
                      ) : (
                        <span>{subtaskTail(liveParent.title)}</span>
                      )}
                    </div>
                  )}
                </>;
              }}
            />
          </div>
          {dayRepeats.map(({ row, late }) => <div key={row.repeat.id + '|' + row.day} className={v4.pastRepeat}>
            <RepeatOccurrenceRow store={store} repeat={row.repeat} day={row.day} occurrence={row.occurrence} today={today} projected={row} past late={late} />
          </div>)}
          {dayPauses.map(run => {
            const expanded = openPauses.has(run.key);
            return (
              <div key={run.key} className={v4.pastPauseWrap}>
                <button
                  type="button"
                  className={v4.pastPause}
                  data-v4-past-pause={run.key}
                  aria-expanded={expanded}
                  onClick={() =>
                    setOpenPauses(prev => {
                      const next = new Set(prev);
                      if (!next.delete(run.key)) next.add(run.key);
                      return next;
                    })
                  }
                >
                  <span><b>{run.label}</b> · {run.title}</span>
                  <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
                </button>
                {expanded &&
                  run.items.map(({ row, late }) => (
                    <div key={row.repeat.id + '|' + row.day} className={v4.pastRepeat}>
                      <RepeatOccurrenceRow store={store} repeat={row.repeat} day={row.day} occurrence={row.occurrence} today={today} projected={row} past late={late} />
                    </div>
                  ))}
              </div>
            );
          })}
          {dayMemos.map(m =>
            <p key={m.id} className={v4.pastMemo} data-tu-past-memo={m.id}><span>메모</span>{m.body}</p>)}
          {dayHistory && <div className={v4.pastTrace}><DayHistory entries={dayHistory} today={today} day={day.date}/></div>}
        </section>;
      })}
      {more && <button type="button" className={v4.loadMore} onClick={() => setPages(pages + 1)}>{md(more)} 이전 더 보기</button>}
    </> : <>
      {!donePage.groups.length && <p className={v4.pastNone}>{activeFolder ? '이 폴더에 끝낸 일이 없습니다.' : '끝낸 일이 없습니다.'}</p>}
      {donePage.groups.map(([day, items], i) => (
        <section
          key={day ?? 'unknown'}
          className={v4.pastDay}
          aria-label={day ? md(day) : '끝낸 날 모름'}
          data-tu-past-day={day ?? 'unknown'}
        >
          {i > 0 && <div className={v4.dv} aria-hidden="true"/>}
          <h2 className={v4.pastHead}>
            {day ? <>
              <span className={v4.dn}>{Number(day.slice(8))}</span>
              <span className={v4.wd} data-wd={weekday(day)}>{WEEKDAY[weekday(day) - 1]}</span>
              {day === today && <span className={v4.tag}>오늘</span>}
              {day === addDays(today, -1) && <span className={v4.tag + ' ' + v4.soft}>어제</span>}
              {day.slice(0, 7) !== today.slice(0, 7) && <span className={v4.rg}>{monthBadge(day)}</span>}
            </> : <span className={v4.lb}>끝낸 날 모름</span>}
            <span className={v4.meta} data-v4-past-day-meta="">{pastDaySummary(items.length, 0)}</span>
          </h2>
          <div className={v4.pastDoneList} data-v4-past-done-list="">
            {items.map(item => {
              const id = item.target.kind + ':' + item.target.id + ':' + (item.target.day ?? '');
              const folderTitle = folderTitleOf(item.target.folderId);
              const isRepeat = item.target.kind === 'repeat';
              const occ = isRepeat ? occurrences.find(o => o.repeat_id === item.target.id && o.day === item.target.day && !o.deleted_at) : undefined;
              const doneNote = resolvedDoneNoteLine(store, isRepeat ? 'repeat' : 'task', item.target.id, isRepeat ? item.target.day : item.doneDay, occ?.ext);
              const noteKey = isRepeat ? 'rep|' + item.target.id + '|' + (item.target.day ?? '') : item.target.id;
              const added = doneNote && !isRepeat ? appendedText(appendedOn(store, item.target.id, item.doneDay)) : null;
              return <div key={id} className={v4.pastDoneRow} data-v4-past-done-row={id}>
                <span className={v4.pastDoneMark} aria-hidden="true"><span>✓</span></span>
                {/* F②: a task row opens its record window; a repeat keeps its 자세히. */}
                <button type="button" className={v4.pastDoneBody} onClick={() => item.target.kind === 'task' ? setRetro(item.target.id) : openDoneDetail(item)}>
                  <span className={v4.pastDoneTitle}>{item.title}</span>
                  {doneNote && <span className={v4.pastDoneMeta} data-v4-done-note={noteKey}>{doneNote}</span>}
                  {added && <span className={v4.pastDoneMeta} data-v4-done-added="">{added}</span>}
                  {(folderTitle || isRepeat) && (
                    <span className={v4.pastDoneMeta}>
                      {folderTitle}
                      {folderTitle && isRepeat ? ' · ' : null}
                      {isRepeat && <><span className={v4.pastDoneRp} aria-hidden="true">↻</span> {item.repeatLabel ?? '반복'}</>}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={v4.pastDoneMore}
                  aria-label={item.title + ' 메뉴'}
                  aria-haspopup="dialog"
                  data-v4-past-done-menu={id}
                  onClick={() => { setReopenError(false); setDoneMenu(item); }}
                >⋯</button>
              </div>;
            })}
          </div>
        </section>
      ))}
      {donePage.hasMore && (
        <button type="button" className={v4.loadMore} data-v4-past-done-more="" onClick={() => setDonePages(donePages + 1)}>
          {donePage.more ? md(donePage.more) + ' 이전 더 보기' : '더 보기'}
        </button>
      )}
    </>}

    {folderOpen && (
      <D4Sheet title="폴더로 걸러 보기" close={() => setFolderOpen(false)}>
        <div className={v4.pastFolderList} data-v4-past-folder-list="">
          <button
            type="button"
            aria-pressed={!activeFolder}
            data-v4-past-folder-opt=""
            onClick={() => chooseFolder(null)}
          >모든 폴더</button>
          {selectableFolders.map(folder => (
            <button
              type="button"
              key={folder.id}
              aria-pressed={activeFolder?.id === folder.id}
              data-v4-past-folder-opt={folder.id}
              onClick={() => chooseFolder(folder.id)}
            >{folder.title}</button>
          ))}
          {!selectableFolders.length && <p className={d4.sub}>만든 폴더가 없어요.</p>}
        </div>
      </D4Sheet>
    )}

    {doneMenu && (
      <D4Sheet title={doneMenu.title} close={() => { if (!reopenBusy) { setDoneMenu(null); setReopenError(false); } }}>
        <p className={d4.sub}>
          {[
            doneMenu.doneDay ? md(doneMenu.doneDay) : '끝낸 날 모름',
            folderTitleOf(doneMenu.target.folderId),
            doneMenu.repeatLabel,
          ].filter(Boolean).join(' · ')}
        </p>
        <button
          type="button"
          className={d4.item}
          data-v4-past-reopen=""
          disabled={store.readOnly || reopenBusy}
          onClick={() => void reopenDoneItem(doneMenu)}
        ><span>안 끝낸 것으로 바꾸기</span></button>
        {canDetailMenu && (
          <button
            type="button"
            className={d4.item}
            data-v4-past-done-detail=""
            onClick={() => openDoneDetail(doneMenu)}
          ><span>자세히 보기</span><span className={d4.meta}>›</span></button>
        )}
        {reopenError && <p role="alert" className={d4.error}>끝낸 표시를 바꾸지 못했어요.</p>}
      </D4Sheet>
    )}
    {retro && <RecordSheetFor store={store} id={retro} close={() => setRetro(null)} />}
  </div>;
}
