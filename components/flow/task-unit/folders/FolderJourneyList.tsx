'use client';
// 폴더 탭 여정판 1단계 (FOLDER-DIRECTION-v2.3.md Task 2): preview folder list screen.
// 3-line journey cards with NO buttons on cards; 📌 pinned, recently ended 7d rows, collapsed ended toggle.
// 폴더 탭 첫 화면 v1 (묶음 3, FLOW-FLOW-v1 5 · FOLDER-SCREEN-v1, 12/2): '내 폴더' rows first (7 at first), then the
// '따라 하는 Flow' section (imported Flows: one-line summary, 기준일 and the next task) whose head 'Flow ›' opens the Flow
// screen, and under it '내가 만든 Flow N · 만들기 ›' (always shown, even at 0). The big Flow banner is gone. A PC may put a
// side column (밀린 일 by Flow) to the right.
// 메뉴 2차 (MENU-PLAN-v2 89행 G10, 12/11): the three Flow buttons that all opened the same screen ('내 폴더'의 'Flow ›', the
// section's 'Flow ›', '내가 만든 Flow N · 만들기 ›') are one 'Flow 열기 ›' on the 내 폴더 head — where the 12/4 user note put a
// way in above the fold — saying what it holds; with a Flow of my own it opens on 내 Flow.
// Loaded lazily inside the v4-parts chunk (preview accounts only).
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { draftBox } from '../../../../lib/flow/task-unit/authoring/drafts';
import { CATALOG_COUNT, countMyFlows, flowEntrySubtitle } from '../../../../lib/flow/task-unit/compute/flow-hub';
import { buildSentList } from '../../../../lib/flow/task-unit/compute/sent-list';
import { useSentDay } from '../sent-list/use-sent-day';
import { useFirstCut } from '../FirstCut';
import { folderJourneyList, type FolderJourneyCard } from '../../../../lib/flow/task-unit/compute/folder-journey';
import { folderAnchor } from '../../../../lib/flow/task-unit/compute/folder-screen';
import { slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { countOpenUndated } from '../../../../lib/flow/task-unit/compute/undated';
import type { FlowImport, OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { SecondLineView, StatusTagView, useStoreTick } from './FolderJourneyParts';
import { FolderDropSheet, useFolderDrag } from './FolderDrag';
import { unfiledOpenCount } from './unfiled-plan';
import { manualFolderOrder } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { cardBadges } from './card-badges';
import s from './FolderJourney.module.css';

/** '내 폴더' shows this many rows before 'N개 더 보기'. */
export const FOLDER_FIRST_ROWS = 7;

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

/** An ended row: a 보관한 폴더 (closed_on) says so; it opens like any other, with [다시 열기] on its page. */
const endedLabel = (folder: { closed_on?: string | null }) => folder.closed_on ? '보관함 · 돌아보기 ›' : '끝남 · 돌아보기 ›';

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
  onOpenUndated,
  undatedSelected = false,
  onOpenUnfiled,
  unfiledSelected = false,
  side,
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
  /** 메뉴 2차: the one Flow button; 'mine' when there is a Flow of my own. */
  onOpenFlowHub?: (tab?: 'examples' | 'mine') => void;
  onOpenUndated?: () => void;
  undatedSelected?: boolean;
  /** 오늘 폴더 머리 v2 (12/8): the '폴더 없음 N' row (open tasks in no folder) opens the '폴더 없음' page. */
  onOpenUnfiled?: () => void;
  unfiledSelected?: boolean;
  /** PC (1200px+): a right column, e.g. 밀린 일 by Flow. */
  side?: ReactNode;
}) {
  const [allFolders, setAllFolders] = useState(false);
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const storeTick = useStoreTick(store);
  // 옮기기 v2 ③: a card dragged onto another card offers '안으로 넣기' (not yet) and '합치기'.
  const listRef = useRef<HTMLDivElement>(null);
  const [folderDrop, closeDrop] = useFolderDrag(listRef, store, sort === '순서');
  const published = useMemo(() => new Set((ownedFlows ?? []).filter(f => f.published && !f.archived && !f.link).map(f => f.folderId)), [ownedFlows]);

  const creator = useFirstCut().creator;
  const sentDay = useSentDay();
  const entry = useMemo(() => {
    const planDrafts = draftBox(safeStorage(), store.deviceId).list();
    if (creator) {
      const { counts, initialTab } = buildSentList({ owned: ownedFlows, planDrafts, today, nowMs: Date.now() });
      return { mine: counts.mine, tab: initialTab, subtitle: `내 Flow ${counts.mine} · 보낸 것 ${counts.sent}` };
    }
    const mine = myFlowCount ?? countMyFlows(ownedFlows, planDrafts);
    return { mine, tab: mine > 0 ? 'mine' as const : 'examples' as const, subtitle: flowEntrySubtitle(exampleCount, mine) };
    // Re-read localStorage plan drafts when draftTick increments after Flow Hub edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creator, myFlowCount, ownedFlows, store.deviceId, draftTick, exampleCount, today, sentDay]);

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

  // 끝이 있는 폴더 §3: a folder with a 기준 날 shows its short D-n on the card.
  const badges = useMemo(() => cardBadges(tasks, today), [tasks, today]);
  const runs = useMemo(() => new Map((imports ?? []).filter(r => !r.undone).map(r => [r.folderId, r])), [imports]);
  const undatedCount = useMemo(() => countOpenUndated(tasks, folders), [tasks, folders]);
  const unfiledCount = useMemo(() => unfiledOpenCount(tasks, folders), [tasks, folders]);
  const mine = active.filter(card => !card.imported);
  const following = active.filter(card => card.imported);
  const shownMine = allFolders ? mine : mine.slice(0, FOLDER_FIRST_ROWS);

  function renderFlowCard(card: FolderJourneyCard) {
    const run = runs.get(card.folder.id);
    const anchor = folderAnchor(card.folder, run);
    const summary = run?.flow.summary?.trim() ?? '';
    return (
      <button
        type="button"
        key={card.folder.id}
        className={s.card + (card.overdue ? ' ' + s.overdue : '')}
        aria-current={selected === card.folder.id ? 'true' : undefined}
        data-tu-folder-target={card.folder.id}
        data-v4-folder-card={card.folder.id}
        data-journey-following={card.folder.id}
        onClick={() => open(card.folder.id)}
      >
        <div className={s.cardTop}>
          <b>{card.pinned ? '📌 ' : ''}{card.folder.title}</b>
          {badges.get(card.folder.id) && <span className={s.tag} data-folder-card-dn={badges.get(card.folder.id)}>{badges.get(card.folder.id)}</span>}
          {card.warnTag && <span className={s.tags}><span className={s.warnt}>{card.warnTag}</span></span>}
        </div>
        {summary && <div className={s.tr}>{summary}</div>}
        <div className={s.tr}>
          {anchor.date ? (anchor.name ?? '기준일') + ' ' + slashDay(anchor.date) + ' 기준' : '기준일 없음'}
        </div>
        <div className={s.nx + (card.nextLine ? '' : ' ' + s.nxDim)}>
          {card.nextLine ? card.nextLine.text : card.nextEmptyText}
        </div>
      </button>
    );
  }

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
          {badges.get(card.folder.id) && <span className={s.tag} data-folder-card-dn={badges.get(card.folder.id)}>{badges.get(card.folder.id)}</span>}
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

  const list = (
    <div>
      {undatedCount > 0 && onOpenUndated && (
        <button
          type="button"
          className={s.undatedRow}
          aria-current={undatedSelected ? 'true' : undefined}
          data-journey-undated={undatedCount}
          onClick={onOpenUndated}
        >
          <span className={s.undatedIco} aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.5 4.25 4.25 0 0 0 7 18z" />
            </svg>
          </span>
          <span className={s.undatedTxt}>
            <b>날짜 없는 일</b>
            <small>폴더별로 모아 봐요</small>
          </span>
          <span className={s.undatedCount} aria-hidden="true">{undatedCount} ›</span>
        </button>
      )}
      <div className={s.sec}>
        <span>내 폴더 {mine.length}</span>
        {onOpenFlowHub && (
          <button type="button" className={s.secLink} data-flow-entry-top="" data-journey-my-flows={entry.mine}
            aria-label={'Flow 열기 · ' + entry.subtitle}
            onClick={() => onOpenFlowHub(entry.tab)}>Flow 열기 ›
            {creator && <small style={{ display: 'block' }} data-flow-entry-sub="">{entry.subtitle}</small>}
          </button>
        )}
      </div>
      {mine.length === 0 && journey.recentlyEnded.length === 0 && journey.collapsedEnded.length === 0 && (
        <p className={s.emptyList}>아직 폴더가 없어요. 위에서 새 폴더를 만들어 보세요.</p>
      )}
      {shownMine.map(renderCard)}
      {!allFolders && mine.length > FOLDER_FIRST_ROWS && (
        <button type="button" className={s.moreFolders} data-journey-more-folders="" onClick={() => setAllFolders(true)}>
          폴더 {mine.length - FOLDER_FIRST_ROWS}개 더 보기 ›
        </button>
      )}
      {/* 오늘 폴더 머리 v2 (시안 ⑤): '폴더 없음 N' at the end of 내 폴더 — no rename, colour or ⋯; gone at 0. */}
      {unfiledCount > 0 && onOpenUnfiled && (
        <button
          type="button"
          className={s.unfiledRow}
          aria-label={'폴더 없음 ' + unfiledCount + '개'}
          aria-current={unfiledSelected ? 'true' : undefined}
          data-journey-unfiled={unfiledCount}
          onClick={onOpenUnfiled}
        ><b>폴더 없음</b><span className={s.unfiledN}>{unfiledCount}</span></button>
      )}

      <div className={s.sec} data-journey-flow-section="">
        <span>따라 하는 Flow {following.length}</span>
      </div>
      {following.length === 0 && <p className={s.flowSecNote}>예시에서 가져온 Flow가 여기 모여요.</p>}
      {following.map(renderFlowCard)}

      {journey.recentlyEnded.map(card => (
        <button
          type="button"
          key={card.folder.id}
          className={s.endrow}
          data-journey-recent-ended={card.folder.id}
          onClick={() => open(card.folder.id)}
        >
          <b>{card.folder.title}</b>
          <span>{endedLabel(card.folder)}</span>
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
              <span>{endedLabel(card.folder)}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );

  return (
    <div ref={listRef} className={s.listWrap + (side ? ' ' + s.listWide : '')} data-journey-list="">
      {list}
      {side && <aside className={s.pcSide} data-journey-side="">{side}</aside>}
      {folderDrop && <FolderDropSheet store={store} drop={folderDrop} published={published} close={closeDrop} />}
    </div>
  );
}
