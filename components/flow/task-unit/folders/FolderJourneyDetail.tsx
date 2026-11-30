'use client';
// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md Tasks 3, 4 & 6): opened folder journey screen for preview accounts.
// Top-to-bottom order: title & tags -> rhythm line -> (overdue) cleanup row -> (if Flow) Flow row ->
// next 3 tasks -> [+ 할 일] [남은 일 n개 ›] -> 지금까지 한 것 (done-focused + collapsed per-day changes).
// Loaded lazily inside the v4-parts chunk.
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, daysBetween, isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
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
import {
  FolderJourneyFlowSheet,
  FolderJourneyReuseSheet,
  SecondLineView,
  StatusTagView,
  useStoreTick,
} from './FolderJourneyParts';
import s from './FolderJourney.module.css';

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

  const { items: nextItems, remainingCount } = useMemo(
    () => folderNextItems(folder.id, tasks, repeats, occurrences, today, 3),
    [folder.id, tasks, repeats, occurrences, today],
  );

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
  const [reuseOpen, setReuseOpen] = useState(false);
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
      snack({ text: doneText(item.title, true), undo: 'last', redoDone: item.id, finish: { taskId: item.id, day: today } });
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

  return (
    <div className={s.openWrap} data-journey-open={folder.id}>
      {/* 1. 제목과 태그 */}
      <header className={s.fh}>
        <h2 className={s.fhTitle}>
          <span>{folder.pinned ? '📌 ' : ''}{folder.title}</span>
          {card.statusTag && <StatusTagView tag={card.statusTag} />}
          {card.warnTag && <span className={s.warnt}>{card.warnTag}</span>}
        </h2>
        {memo && <p className={s.fhMemo}>{memo}</p>}

        {/* 2. 리듬 한 줄 */}
        <SecondLineView line={card.secondLine} />

        {(authorDeleted || sourceLink || (run && flows)) && (
          <div className={s.fhMeta}>
            {authorDeleted && <span>작성자가 지운 Flow</span>}
            {sourceLink && <a href={sourceLink} target="_blank" rel="noreferrer">원래 Flow 보기 ›</a>}
            {!sourceLink && run && flows && (
              <button type="button" onClick={() => flows.openRun(folder.id, 'copy')}>원래 Flow 보기 ›</button>
            )}
          </div>
        )}

        {/* 3. Flow 줄: 만들기 전에는 "이 폴더를 Flow로 만들기", 만든 뒤에는 "Flow · 저장 날짜" */}
        {flows && owned?.draft && flowInfo ? (
          <div className={s.flowrow} data-journey-flow-row="">
            Flow · <b>{flowInfo.savedLabel}</b>
            {flowInfo.sinceCount > 0 ? ` · 그 뒤 기록 ${flowInfo.sinceCount}개` : ''}
            <div className={s.fbtns}>
              <button
                type="button"
                className={s.fbtnPri}
                disabled={store.readOnly}
                data-journey-open-flow=""
                onClick={() => setFlowSheetOpen(true)}
              >
                Flow 고치기
              </button>
              <button
                type="button"
                disabled={store.readOnly}
                data-journey-open-reuse=""
                onClick={() => setReuseOpen(true)}
              >
                이 Flow로 새 폴더 만들기
              </button>
            </div>
          </div>
        ) : flows ? (
          <div className={s.flowmake} data-journey-flow-make="">
            <div className={s.ftxt}>
              <b>이 폴더를 Flow로 만들기</b>
              <small>지금 할 일을 다시 쓸 수 있는 틀로 저장해요</small>
            </div>
            <button
              type="button"
              className={s.fbtn}
              disabled={store.readOnly}
              data-journey-make-flow=""
              onClick={() => setFlowSheetOpen(true)}
            >
              Flow로 만들기
            </button>
          </div>
        ) : null}

        {/* 4. (기한 지남) 정리 줄 */}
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

      {/* 5. 다음 할 일 3개 */}
      <div className={s.sec}>다음 할 일</div>
      {nextItems.length === 0 ? (
        <p className={s.stepEmpty}>남은 할 일이 없어요.</p>
      ) : (
        nextItems.map(item => (
          <div key={item.kind + ':' + item.id} className={s.step} data-journey-next-item={item.id}>
            <button
              type="button"
              className={s.stepCheck}
              aria-label={item.title + ' 끝냄'}
              disabled={store.readOnly}
              onClick={() => void completeNext(item)}
            >
              <i aria-hidden="true" />
            </button>
            <button type="button" className={s.stepTitle} onClick={openFullList}>
              {item.title}
            </button>
            {item.whenLabel && (
              <small className={item.late ? s.stepLate : undefined}>{item.whenLabel}</small>
            )}
          </div>
        ))
      )}

      {adding && (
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
      )}

      {/* 6. [+ 할 일] [남은 일 n개 ›] */}
      <div className={s.tools2}>
        <button
          type="button"
          className={s.a}
          disabled={store.readOnly}
          data-journey-quick-add=""
          onClick={() => {
            setAdding(true);
            requestAnimationFrame(() => addInput.current?.focus());
          }}
        >
          + 할 일
        </button>
        <button type="button" data-journey-remaining="" onClick={openFullList}>
          남은 일 {remainingCount}개 ›
        </button>
      </div>

      {/* 7. 지금까지 한 것 */}
      <div className={s.sec}>지금까지 한 것</div>
      {history.length === 0 ? (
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

      {/* 기한 미루기 dialog */}
      {postponeOpen && (
        <div className={s.flowOverlay} onClick={() => { if (!busy) setPostponeOpen(false); }}>
          <section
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
