'use client';
// Preview-only today inline repeats, "폴더 없음" grouping, and today's done fold (loaded lazily via v4-parts).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CompositionEvent, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { pendingDonePhaseForRow } from '../../../../lib/flow/task-unit/compute/confirmed-done';
import {
  planTodayDoneItems, planTodayGroups, readTodayDoneOpen, writeTodayDoneOpen, type TodayGroupItem,
} from '../../../../lib/flow/task-unit/compute/today-repeat-done';
import { settlingLines, splitDoneLines } from '../../../../lib/flow/task-unit/compute/today-v4';
import type { TuDayBlock, TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { useFlows } from '../flows/FlowContext';
import type { LineGroup, MixedListItem } from '../line/TuLineList';
import { RepeatOccurrenceRow } from '../repeat/RepeatList';
import type { BlockOptions } from './DayBlock';
import type { RepeatDetailTarget } from './preview-context';
import d4 from './TodayD4.module.css';
import { TodayDoneFold } from './TodayDoneFold';
import { readFoldedFolders, toggleFoldedFolder } from './folder-fold';
import styles from './TuToday.module.css';
import v4css from './TuTodayV4.module.css';
import { V14_UI } from '../v14-flag';
import { planTodayFolderFold } from '../v14-view';
import { TodayFolderFoldRow } from './TodayV14Parts';

type ProjectedRepeat = ReturnType<typeof projectRepeats>[number];
/** 머리 3단계 v2: the '폴더 없음' head folds like a folder; its state sits with the folded folders under this key. */
export const UNFILED_FOLD_KEY = '__unfiled__';

export type TodayInlineBlockProps = {
  block: TuDayBlock;
  today: string;
  store: TuStore;
  unit: TuUnit;
  date: string | null;
  scope: string | null;
  doTime: string | null;
  showBlank: boolean;
  showGroupMove: boolean;
  flowHead?: boolean;
  flowFolders?: readonly TuFolder[];
  onHasDoneRows?: (hasRows: boolean) => void;
  openTodayRecord?: () => void;
  todayRepeats?: ReturnType<typeof projectRepeats>;
  openTaskDetail?: (id: string) => void;
  onOpenRepeatDetail?: (target: RepeatDetailTarget) => void;
  before?: ReactNode;
  tail?: ReactNode;
  children?: ReactNode;
  v4?: BlockOptions['v4'];
  folderMove?: (folder: { id: string; title: string }, ids: readonly string[], day: string | null) => void;
  /** 오늘 폴더 머리 v2 (12/8): a head's name opens that folder's page (null: the '폴더 없음' page); its ⌄ / › folds. */
  openFolder?: (id: string | null) => void;
  dayName: string;
  headAttrs: HTMLAttributes<HTMLHeadingElement> & Record<`data-${string}`, string | undefined>;
  sectionRef: RefObject<HTMLElement | null>;
  settleOn: boolean;
  settleNow: ReadonlySet<string>;
  onCompositionStart?: (e: CompositionEvent<HTMLElement>) => void;
  onCompositionEnd?: (e: CompositionEvent<HTMLElement>) => void;
  renderLineList: (
    lines: TuTaskLine[],
    base: LineGroup,
    place: LineGroup,
    beforeBlank?: ReactNode,
    blank?: boolean,
    key?: string,
    mixedItems?: readonly MixedListItem[],
    lineTag?: ReactNode,
  ) => ReactNode;
};

export function TodayInlineBlock({
  block,
  today,
  store,
  unit,
  date,
  scope,
  doTime,
  showBlank,
  flowHead,
  flowFolders,
  todayRepeats,
  onHasDoneRows,
  openTodayRecord,
  openTaskDetail,
  onOpenRepeatDetail,
  before,
  tail,
  children,
  v4,
  openFolder,
  dayName,
  headAttrs,
  sectionRef,
  settleOn,
  settleNow,
  onCompositionStart,
  onCompositionEnd,
  renderLineList,
}: TodayInlineBlockProps) {
  const flows = useFlows();
  const doneStorage = v4?.doneOpenStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const [folderTools, setFolderTools] = useState(false);
  const [foldedFolders, setFoldedFolders] = useState<ReadonlySet<string>>(() => readFoldedFolders());
  const [v14ExpandedFolders, setV14ExpandedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [todayDoneOpen, setTodayDoneOpen] = useState<boolean>(() =>
    v4?.initialDoneOpen !== undefined ? v4.initialDoneOpen : readTodayDoneOpen(doneStorage, today),
  );
  const lastDoneDay = useRef(today);
  useEffect(() => {
    if (lastDoneDay.current === today) return;
    lastDoneDay.current = today;
    setTodayDoneOpen(readTodayDoneOpen(doneStorage, today));
  }, [today, doneStorage]);

  const toggleTodayDone = () => {
    setTodayDoneOpen(old => {
      const next = !old;
      writeTodayDoneOpen(doneStorage, today, next);
      return next;
    });
  };

  const subStatus = useCallback((fn: () => void) => (typeof store.subscribeStatus === 'function' ? store.subscribeStatus(fn) : () => {}), [store]);
  const readStatusKey = useCallback(() => {
    const st = store.getStatus?.();
    const heldLen = store.getHeld?.().length ?? 0;
    const chk = store.peekLocalCheck?.()?.opId ?? '';
    return `${st?.state ?? ''}:${st?.count ?? 0}:${st?.unconfirmed ?? 0}:${st?.stopped ?? ''}:${heldLen}:${chk}`;
  }, [store]);
  useSyncExternalStore(subStatus, readStatusKey, () => '');

  const repeatKey = (r: ProjectedRepeat) => 'rep|' + r.repeat.id + '|' + r.day;
  const rawRepeats = todayRepeats ?? [];
  // next14c r2 #3: 보내는 중/대기 중인 완료는 3초 뒤에도 '끝낸 일'로 접히지 않고 원래 자리에 남아 다시 눌러 취소할 수 있다.
  // 서버가 저장을 확인(pendingDonePhaseForRow === null)한 뒤에만 '끝낸 일'로 접힌다.
  const effectiveSettle = new Set(settleNow);
  for (const line of [...block.unfiled, ...block.folders.flatMap(g => g.lines)]) {
    if (!line.depth && line.task.status === 'done' && pendingDonePhaseForRow(store, 'task', line.task.id, today, true)) {
      effectiveSettle.add(line.task.id);
    }
  }
  for (const r of rawRepeats) {
    if (r.status === 'done' && pendingDonePhaseForRow(store, 'repeat', r.repeat.id, r.day, true)) {
      effectiveSettle.add(repeatKey(r));
    }
  }
  const [unfiledSettled, ...folderSettled] = settleOn || effectiveSettle.size > 0
    ? settlingLines([block.unfiled, ...block.folders.map(g => g.lines)], effectiveSettle)
    : [block.unfiled, ...block.folders.map(g => g.lines)];
  const splitUnfiled = splitDoneLines(unfiledSettled);
  const splitFolders = block.folders.map((g, i) => ({ folder: g.folder, ...splitDoneLines(folderSettled[i]) }));
  const openRepeats = rawRepeats.filter(r => r.status !== 'done' || effectiveSettle.has(repeatKey(r)));
  const doneRepeats = rawRepeats.filter(r => r.day === date && r.status === 'done' && !effectiveSettle.has(repeatKey(r)));
  const allFolders = flowFolders ?? store.getFolders();
  const planned = planTodayGroups({
    unfiledLines: splitUnfiled.open,
    folderGroups: splitFolders.map(g => ({ folder: g.folder, lines: g.open })),
    openRepeats,
    folders: allFolders,
    writeFolder: v4?.writeFolder,
  });
  const assignedToday = (line: TuTaskLine) => !line.depth && line.task.do_unit === 'day' && line.task.do_date === date;
  const doneItems = planTodayDoneItems({
    doneUnfiled: splitUnfiled.done.filter(assignedToday),
    doneFolders: splitFolders.map(g => ({ folder: g.folder, lines: g.done.filter(assignedToday) })),
    doneRepeats,
    folders: allFolders,
  });
  // The record entry follows the settled fold, not the count of completions dated today.
  const hasDoneRows = doneItems.length > 0;
  useEffect(() => { onHasDoneRows?.(hasDoneRows); }, [hasDoneRows, onHasDoneRows]);
  const hasAnyFolder = planned.namedFolders.length > 0 || doneItems.some(d => d.folderTitle !== null);

  // Fold-in (b): when the last open section holds only 1 visible row, mark the previous open section
  // so phone CSS keeps both of the last two rows' ⋯ clear of the + button even across folder boundaries.
  const openSectionCounts: { key: string; rows: number }[] = [];
  for (const g of planned.namedFolders) {
    const writingHere = !!v4 && v4.writeFolder === g.folder.id;
    const closed = !!v4 && foldedFolders.has(g.folder.id) && !writingHere;
    if (closed) continue;
    const rows = g.lines.length + g.repeats.length;
    if (rows > 0) openSectionCounts.push({ key: g.folder.id, rows });
  }
  const unfiledClosedTop = !!v4 && planned.showUnfiledHead && !showBlank && foldedFolders.has(UNFILED_FOLD_KEY);
  if (!unfiledClosedTop && planned.unfiled.items.length > 0) {
    const unfiledRows = planned.unfiled.items.reduce((n, it) => n + (it.kind === 'task' ? it.lines.length : 1), 0);
    if (unfiledRows > 0) openSectionCounts.push({ key: UNFILED_FOLD_KEY, rows: unfiledRows });
  }
  const tailPrevKey = openSectionCounts.length >= 2 && openSectionCounts.at(-1)!.rows === 1
    ? openSectionCounts.at(-2)!.key
    : null;

  // 오늘 폴더 머리 v2 (12/8, mockup today-folder-head-v2, replaces 12/5's fold-only head): the name goes to that folder's page
  // (폴더 탭, as 다른 날 화면's '폴더 열기'); the ⌄ / › at the right end folds (44px to press). '폴더 없음' works the same and
  // opens the '폴더 없음' page, its words one tone lighter. `key` is the folder id (UNFILED_FOLD_KEY for 폴더 없음).
  const folderHead = (key: string, title: string, closed: boolean, count: number, small?: ReactNode) => {
    const unfiled = key === UNFILED_FOLD_KEY;
    const nameClass = v4css.s2 + ' ' + v4css.ghGo + (unfiled ? ' ' + v4css.ghNone : '');
    const words = (
      <>
        <span className={v4css.ghName}>{title}</span>
        {closed && count > 0 && <span className={v4css.n} data-v4-group-count="">{count}</span>}
        {small}
      </>
    );
    return (
      <>
        {openFolder ? (
          <button type="button" className={nameClass} data-v4-folder-go={key}
            aria-label={title + (unfiled ? ' 화면으로 가기' : ' 폴더로 가기')} onClick={() => openFolder(unfiled ? null : key)}>{words}</button>
        ) : <span className={nameClass}>{words}</span>}
        <button type="button" className={v4css.s2 + ' ' + v4css.ghFold} aria-expanded={!closed} data-v4-folder-fold={key}
          aria-label={title + (closed ? ' 펼치기' : ' 접기')} onClick={() => { setFolderTools(false); setFoldedFolders(old => toggleFoldedFolder(old, key)); }}>
          <span className={v4css.chev} aria-hidden="true">{closed ? '›' : '⌄'}</span>
        </button>
      </>
    );
  };

  const renderMixedGroup = (items: readonly TodayGroupItem<ProjectedRepeat>[], folderId: string | null, blank: boolean, folderTitle?: string) => {
    const base = { do_unit: unit, do_date: date, folder_id: folderId, parent_id: null };
    const place = unit === 'day' && doTime ? { ...base, do_time: doTime } : base;
    const tag = v4 && folderTitle && <button type="button" aria-label={folderTitle + ' 폴더 도구'} aria-expanded={folderTools}
      onClick={() => setFolderTools(shown => !shown)}>{folderTitle}</button>;
    const taskLines: TuTaskLine[] = [];
    const mixedItems: MixedListItem[] = [];
    for (const item of items) {
      if (item.kind === 'task') {
        taskLines.push(...item.lines);
        mixedItems.push({ kind: 'task', id: item.key });
      } else {
        mixedItems.push({
          kind: 'repeat',
          key: item.key,
          node: (
            <RepeatOccurrenceRow
              store={store}
              today={today}
              repeat={item.entry.repeat}
              day={item.entry.day}
              occurrence={item.entry.occurrence}
              projected={item.entry}
              folderTag={tag}
              compactMark
            />
          ),
        });
      }
    }
    const showRepeatBand = !blank && !store.readOnly && items.at(-1)?.kind === 'repeat';
    return (
      <div data-tu-place="" data-tu-unit={unit} data-tu-date={date ?? ''} data-tu-folder-id={folderId ?? ''} data-tu-parent-id="">
        {renderLineList(taskLines, base, place, undefined, blank, folderId ? 'f-' + folderId : 'f-unfiled', mixedItems, tag)}
        {showRepeatBand && (
          <button type="button" tabIndex={-1} className={d4.repeatBand} data-v4-repeat-band="" data-v4-repeat-band-folder={folderId ?? ''} aria-label="반복 아래에 할 일 쓰기" onMouseDown={e => e.preventDefault()} />
        )}
      </div>
    );
  };

  return (
    <section
      ref={sectionRef}
      className={styles.day + (v4?.sectionClass ? ' ' + v4.sectionClass : '')}
      data-tu-day={unit === 'day' ? date : unit === 'none' ? 'none' : undefined}
      data-tu-block={unit}
      data-v4-inline-folders={v4 && !folderTools ? '' : undefined}
      data-v4-settling={settleOn && settleNow.size ? settleNow.size : undefined}
      // 머리 3단계 v2 r1: today has no head; a block dragged out of the PC time panel lands on today's section instead.
      data-v4-drop-day={v4?.hideHead && unit === 'day' && date === today ? date : undefined}
      aria-label={dayName}
      onCompositionStart={onCompositionStart}
      onCompositionEnd={onCompositionEnd}
    >
      {v4 ? (
        v4.hideHead ? null : (
          <h2 {...headAttrs} className={v4.headClass}>
            <button
              type="button"
              aria-label={dayName + ' 할 일 쓰기'}
              data-v4-nav-stop={v4.nav?.stop}
              data-v4-nav-id={v4.nav?.id}
              data-v4-nav-target={v4.nav?.target}
              data-v4-nav-collapsible={v4.nav?.collapsible}
              data-v4-nav-section={v4.nav?.section ? 'true' : undefined}
              onClick={v4.onHead}
            >
              {v4.head}
            </button>
          </h2>
        )
      ) : (
        <h2 {...headAttrs}>{unit === 'day' && date === today ? '오늘 · ' : ''}{dayName}</h2>
      )}
      {before}
      {planned.namedFolders.map(({ folder, lines, repeats: folderReps, items }) => {
        // today v5 (답 6): folded only when the person folded it (kept on this device); a folder being written in stays open.
        // 머리 3단계 v2 (12/5): the folder head is one fold button ('FM ⌄' ↔ 'FM 3 ›'); the folder menu is on the folder tab only.
        const writingHere = !!v4 && v4.writeFolder === folder.id;
        const closed = !!v4 && foldedFolders.has(folder.id) && !writingHere;
        const openCount = lines.filter(line => !line.depth && line.task.status === 'open').length + folderReps.filter(r => r.status === 'open').length;
        let body: ReactNode = null;
        let v14Folded = false;
        if (!closed && V14_UI) {
          // v1.4 e5 (M5 ⑤~⑥): folders with >= 5 foldable open items fold behind one fold row ('N개 더 ›'), while timed /
          // due-today / due-soon items stay pinned above it.
          const foldInput = items.map(it => ({
            key: it.key,
            title: it.kind === 'task' ? it.task.title : it.entry.title,
            time: it.time,
            dueDate: it.kind === 'task' ? it.task.due_date : null,
            raw: it,
          }));
          const plan = planTodayFolderFold(foldInput, today);
          if (plan.folded) {
            const expanded = v14ExpandedFolders.has(folder.id) || writingHere;
            v14Folded = !expanded;
            body = (
              <>
                {plan.pinned.length > 0 && renderMixedGroup(plan.pinned.map(p => p.raw), folder.id, false, folder.title)}
                <TodayFolderFoldRow
                  folder={folder}
                  count={plan.rest.length}
                  preview={plan.previewText}
                  open={expanded}
                  onToggle={() =>
                    setV14ExpandedFolders(old => {
                      const next = new Set(old);
                      if (!next.delete(folder.id)) next.add(folder.id);
                      return next;
                    })
                  }
                />
                {expanded && renderMixedGroup(plan.rest.map(r => r.raw), folder.id, writingHere, folder.title)}
              </>
            );
          }
        }
        if (!closed && !body) body = renderMixedGroup(items, folder.id, v4 ? writingHere : showBlank, folder.title);
        const flowSmall = flowHead &&
          flows?.imports
            .filter(i => i.folderId === folder.id && !i.undone)
            .map(i => {
              const ids = new Set(lines.filter(l => !l.depth).map(l => l.task.id));
              for (const r of folderReps) ids.add(r.repeat.id);
              const item = i.items.find(row => ids.has(row.id));
              const index = i.flow.steps.findIndex(s => s.id === item?.stepId);
              return index < 0 ? null : (
                <small key={i.id}> · {i.flow.steps.length}개 중 {index + 1}번째</small>
              );
            });
        return (
        <section key={folder.id} className={styles.folder} data-tu-folder={folder.id} data-v4-group=""
          data-v4-tail-prev={tailPrevKey === folder.id ? '' : undefined}
          data-v4-folder-folded={closed ? '' : undefined} data-v14-today-folded={v14Folded ? '' : undefined}>
          <div className={styles.groupHead} data-tu-folder-target={folder.id} data-v4-fold-tools={!closed && !writingHere && !v14Folded ? '' : undefined}>
            <h3 className={v4 ? v4css.gh : undefined}>
              {v4 ? folderHead(folder.id, folder.title, closed, openCount, flowSmall) : <>{folder.title}{flowSmall}</>}
            </h3>
          </div>
          {body}
        </section>
      );})}
      {(planned.unfiled.items.length > 0 || showBlank) && (() => {
        // 머리 3단계 v2: '폴더 없음' is a folder head like the others (last, foldable), shown only beside a named folder.
        const unfiledClosed = !!v4 && planned.showUnfiledHead && !showBlank && foldedFolders.has(UNFILED_FOLD_KEY);
        return (
          <section
            key="unfiled-group"
            className={planned.showUnfiledHead ? styles.folder + ' ' + d4.unfiledGroup : undefined}
            data-v4-unfiled-group={planned.showUnfiledHead ? '' : undefined}
            data-v4-group={planned.showUnfiledHead ? '' : undefined}
            data-v4-folder-folded={unfiledClosed ? '' : undefined}
          >
            {planned.showUnfiledHead && (
              <div className={styles.groupHead} data-v4-group-head="" data-v4-fold-tools={!unfiledClosed ? '' : undefined}>
                <h3 data-v4-unfiled-head="" className={v4 ? v4css.gh : undefined}>
                  {v4 ? folderHead(UNFILED_FOLD_KEY, '폴더 없음', unfiledClosed, planned.unfiled.items.length) : '폴더 없음'}
                </h3>
              </div>
            )}
            {!unfiledClosed && renderMixedGroup(planned.unfiled.items, scope, showBlank)}
          </section>
        );
      })()}
      {tail}
      {children}
      {v4?.beforeDone}
      <TodayDoneFold
        store={store}
        today={today}
        entries={doneItems}
        openTodayRecord={openTodayRecord}
        hasAnyFolder={hasAnyFolder}
        open={todayDoneOpen}
        onToggle={toggleTodayDone}
        openDetail={openTaskDetail}
        onOpenRepeatDetail={onOpenRepeatDetail}
      />
    </section>
  );
}
