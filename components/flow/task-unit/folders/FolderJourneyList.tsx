'use client';
// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md Task 2): preview folder list screen.
// 3-line journey cards with NO buttons on cards; 📌 pinned, recently ended 7d rows, collapsed ended toggle.
// Loaded lazily inside the v4-parts chunk (preview accounts only).
import { useMemo, useRef, useSyncExternalStore } from 'react';
import { draftBox } from '../../../../lib/flow/task-unit/authoring/drafts';
import { CATALOG_COUNT, countMyFlows, flowEntrySubtitle } from '../../../../lib/flow/task-unit/compute/flow-hub';
import { folderJourneyList, type FolderJourneyCard } from '../../../../lib/flow/task-unit/compute/folder-journey';
import type { FlowImport, OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { SecondLineView, StatusTagView, useStoreTick } from './FolderJourneyParts';
import { FolderDropSheet, useFolderDrag } from './FolderDrag';
import { manualFolderOrder } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import s from './FolderJourney.module.css';

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** Single Flow entry card at the top of the preview folder list (FLOW-HUB-v1.md). */
export function FlowEntryCard({
  exampleCount = CATALOG_COUNT,
  myFlowCount,
  onOpen,
}: {
  exampleCount?: number;
  myFlowCount: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={s.flowEntry}
      data-flow-entry=""
      onClick={onOpen}
    >
      <span className={s.flowEntryIco} aria-hidden="true">F</span>
      <span className={s.flowEntryTxt}>
        <b>Flow</b>
        <small data-flow-entry-sub="">{flowEntrySubtitle(exampleCount, myFlowCount)}</small>
      </span>
      <span className={s.flowEntryChev} aria-hidden="true">›</span>
    </button>
  );
}

export function FolderJourneyList({
  store,
  folders,
  tasks,
  today,
  imports,
  ownedFlows,
  selected,
  sort,
  completed,
  setCompleted,
  open,
  exampleCount = CATALOG_COUNT,
  myFlowCount,
  draftTick = 0,
  onOpenFlowHub,
}: {
  store: TuStore;
  folders: readonly TuFolder[];
  tasks: readonly TuTask[];
  today: string;
  imports?: readonly FlowImport[];
  ownedFlows?: readonly OwnedFlow[];
  selected: string | null;
  sort: string;
  completed: boolean;
  setCompleted: (next: boolean) => void;
  open: (id: string) => void;
  exampleCount?: number;
  myFlowCount?: number;
  draftTick?: number;
  onOpenFlowHub?: () => void;
}) {
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const storeTick = useStoreTick(store);
  // 옮기기 v2 ③: a card dragged onto another card offers '안으로 넣기' (not yet) and '합치기'.
  const listRef = useRef<HTMLDivElement>(null);
  const [folderDrop, closeDrop] = useFolderDrag(listRef, store, sort === '순서');
  const published = useMemo(() => new Set((ownedFlows ?? []).filter(f => f.published && !f.archived).map(f => f.folderId)), [ownedFlows]);

  const computedMyFlowCount = useMemo(() => {
    if (typeof myFlowCount === 'number') return myFlowCount;
    const planDrafts = draftBox(safeStorage(), store.deviceId).list();
    return countMyFlows(ownedFlows, planDrafts);
    // Re-read localStorage plan drafts when draftTick increments after Flow Hub edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myFlowCount, ownedFlows, store.deviceId, draftTick]);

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
    () => folderJourneyList({ folders, tasks, repeats, occurrences, dayRecords, notes: store.getRecordNotes(), importAnchors, importedFolderIds, today }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folders, tasks, repeats, occurrences, dayRecords, importAnchors, importedFolderIds, today, storeTick],
  );

  const active = useMemo(() => {
    if (sort === '이름') {
      return [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.folder.title.localeCompare(b.folder.title, 'ko'));
    }
    if (sort === '최근 고침') {
      return [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.folder.updated_at.localeCompare(a.folder.updated_at));
    }
    // 11/30 사용자 "추천안으로": 📌 on top (automatic), the rest in the user's order (folder drag moves it).
    return manualFolderOrder(journey.active);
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
    <div ref={listRef} className={s.listWrap} data-journey-list="">
      <FlowEntryCard
        exampleCount={exampleCount}
        myFlowCount={computedMyFlowCount}
        onOpen={() => onOpenFlowHub?.()}
      />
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
      {folderDrop && <FolderDropSheet store={store} drop={folderDrop} published={published} close={closeDrop} />}
    </div>
  );
}
