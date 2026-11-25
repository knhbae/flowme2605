'use client';
// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md Task 2): preview folder list screen.
// 3-line journey cards with NO buttons on cards; 📌 pinned, recently ended 7d rows, collapsed ended toggle.
// Loaded lazily inside the v4-parts chunk (preview accounts only).
import { useMemo, useSyncExternalStore } from 'react';
import { folderJourneyList, type FolderJourneyCard } from '../../../../lib/flow/task-unit/compute/folder-journey';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { SecondLineView, StatusTagView, useStoreTick } from './FolderJourneyParts';
import s from './FolderJourney.module.css';

export function FolderJourneyList({
  store,
  folders,
  tasks,
  today,
  imports,
  selected,
  sort,
  completed,
  setCompleted,
  open,
  planEntry,
  libraryLabel,
  openLibrary,
}: {
  store: TuStore;
  folders: readonly TuFolder[];
  tasks: readonly TuTask[];
  today: string;
  imports?: readonly FlowImport[];
  selected: string | null;
  sort: string;
  completed: boolean;
  setCompleted: (next: boolean) => void;
  open: (id: string) => void;
  planEntry?: React.ReactNode;
  libraryLabel?: string | null;
  openLibrary?: () => void;
}) {
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const storeTick = useStoreTick(store);

  const dayRecords = useMemo(
    () => tasks.flatMap(t => (!t.parent_id && t.folder_id ? store.getDayRecords(t.id) : [])),
    // Re-read when store notifies (day records can change without the task row changing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, store, storeTick],
  );

  const { importAnchors, importedFolderIds } = useMemo(() => {
    const anchors = new Map<string, string | null>();
    const ids = new Set<string>();
    for (const run of imports ?? []) {
      if (run.undone) continue;
      anchors.set(run.folderId, run.anchor);
      ids.add(run.folderId);
    }
    return { importAnchors: anchors, importedFolderIds: ids };
  }, [imports]);

  const journey = useMemo(
    () => folderJourneyList({ folders, tasks, repeats, occurrences, dayRecords, importAnchors, importedFolderIds, today }),
    [folders, tasks, repeats, occurrences, dayRecords, importAnchors, importedFolderIds, today],
  );

  const active = useMemo(() => {
    if (sort === '이름') {
      return [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.folder.title.localeCompare(b.folder.title, 'ko'));
    }
    if (sort === '최근 고침') {
      return [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.folder.updated_at.localeCompare(a.folder.updated_at));
    }
    return journey.active;
  }, [journey.active, sort]);

  function renderCard(card: FolderJourneyCard) {
    const isSelected = selected === card.folder.id;
    return (
      <button
        type="button"
        key={card.folder.id}
        className={s.card + (card.overdue ? ' ' + s.overdue : '')}
        aria-current={isSelected ? 'true' : undefined}
        data-tu-folder-target={card.folder.id}
        data-v4-folder-card={card.folder.id}
        onClick={() => open(card.folder.id)}
      >
        <div className={s.cardTop}>
          <b>{card.pinned ? '📌 ' : ''}{card.folder.title}</b>
          {(card.statusTag || card.warnTag) && (
            <span className={s.tags}>
              {card.statusTag && <StatusTagView tag={card.statusTag} />}
              {card.warnTag && <span className={s.warnt}>{card.warnTag}</span>}
            </span>
          )}
        </div>
        <SecondLineView line={card.secondLine} />
        <div className={s.nx + (card.nextLine ? '' : ' ' + s.nxDim)}>
          {card.nextLine ? card.nextLine.text : card.nextEmptyText}
        </div>
      </button>
    );
  }

  return (
    <div className={s.listWrap} data-journey-list="">
      {(planEntry || (libraryLabel && openLibrary)) && (
        <div className={s.listTools} data-journey-list-tools="">
          {planEntry}
          {libraryLabel && openLibrary && (
            <button type="button" className={s.toolBtn} data-journey-library="" onClick={openLibrary}>
              {libraryLabel}
            </button>
          )}
        </div>
      )}
      <div className={s.sec}>진행 중 {active.length}</div>
      {active.length === 0 && journey.recentlyEnded.length === 0 && journey.collapsedEnded.length === 0 && (
        <p className={s.emptyList}>아직 폴더가 없어요. 위에서 새 폴더를 만들어 보세요.</p>
      )}
      {active.map(renderCard)}

      {journey.recentlyEnded.map(card => (
        <button
          type="button"
          key={card.folder.id}
          className={s.endrow}
          data-journey-recent-ended={card.folder.id}
          onClick={() => open(card.folder.id)}
        >
          <b>{card.folder.title}</b>
          <span>끝남 · 돌아보기 ›</span>
        </button>
      ))}

      {journey.collapsedEnded.length > 0 && (
        <>
          <button
            type="button"
            className={s.fold}
            aria-expanded={completed}
            data-journey-ended-fold=""
            onClick={() => setCompleted(!completed)}
          >
            <span>끝난 일 {journey.collapsedEnded.length}</span>
            <span aria-hidden="true">{completed ? '▴' : '›'}</span>
          </button>
          {completed && journey.collapsedEnded.map(card => (
            <button
              type="button"
              key={card.folder.id}
              className={s.endrow}
              data-journey-collapsed-ended={card.folder.id}
              onClick={() => open(card.folder.id)}
            >
              <b>{card.folder.title}</b>
              <span>끝남 · 돌아보기 ›</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
