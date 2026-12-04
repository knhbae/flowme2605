'use client';
// Preview-only today inline repeats, "폴더 없음" grouping, and today's done fold (loaded lazily via v4-parts).
import { useEffect, useRef, useState, type CompositionEvent, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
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
import { V14_UI } from '../v14-flag';
import { planTodayFolderFold } from '../v14-view';
import { TodayFolderFoldRow } from './TodayV14Parts';

type ProjectedRepeat = ReturnType<typeof projectRepeats>[number];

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
  todayRepeats?: ReturnType<typeof projectRepeats>;
  openTaskDetail?: (id: string) => void;
  onOpenRepeatDetail?: (target: RepeatDetailTarget) => void;
  before?: ReactNode;
  tail?: ReactNode;
  children?: ReactNode;
  v4?: BlockOptions['v4'];
  folderMove?: (folder: { id: string; title: string }, ids: readonly string[], day: string | null) => void;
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
  showGroupMove,
  flowHead,
  flowFolders,
  todayRepeats,
  openTaskDetail,
  onOpenRepeatDetail,
  before,
  tail,
  children,
  v4,
  folderMove,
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

  const repeatKey = (r: ProjectedRepeat) => 'rep|' + r.repeat.id + '|' + r.day;
  const [unfiledSettled, ...folderSettled] = settleOn
    ? settlingLines([block.unfiled, ...block.folders.map(g => g.lines)], settleNow)
    : [block.unfiled, ...block.folders.map(g => g.lines)];
  const splitUnfiled = splitDoneLines(unfiledSettled);
  const splitFolders = block.folders.map((g, i) => ({ folder: g.folder, ...splitDoneLines(folderSettled[i]) }));
  const rawRepeats = todayRepeats ?? [];
  const openRepeats = rawRepeats.filter(r => r.status !== 'done' || settleNow.has(repeatKey(r)));
  const doneRepeats = rawRepeats.filter(r => r.day === date && r.status === 'done' && !settleNow.has(repeatKey(r)));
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
  const hasAnyFolder = planned.namedFolders.length > 0 || doneItems.some(d => d.folderTitle !== null);

  const renderMixedGroup = (items: readonly TodayGroupItem<ProjectedRepeat>[], folderId: string | null, blank: boolean) => {
    const base = { do_unit: unit, do_date: date, folder_id: folderId, parent_id: null };
    const place = unit === 'day' && doTime ? { ...base, do_time: doTime } : base;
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
              compactMark
            />
          ),
        });
      }
    }
    const showRepeatBand = !blank && !store.readOnly && items.at(-1)?.kind === 'repeat';
    return (
      <div data-tu-place="" data-tu-unit={unit} data-tu-date={date ?? ''} data-tu-folder-id={folderId ?? ''} data-tu-parent-id="">
        {renderLineList(taskLines, base, place, undefined, blank, folderId ? 'f-' + folderId : 'f-unfiled', mixedItems)}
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
      data-v4-settling={settleOn && settleNow.size ? settleNow.size : undefined}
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
        const writingHere = !!v4 && v4.writeFolder === folder.id;
        const closed = foldedFolders.has(folder.id) && !writingHere;
        const openCount = lines.filter(line => !line.depth && line.task.status === 'open').length + folderReps.filter(r => r.status === 'open').length;
        // v1.4 e5 (M5 ⑤~⑥): when V14_UI is on, folders with >= 5 foldable open items fold behind '폴더 · N개 더 [펼치기]',
        // while timed / due-today / due-soon items stay pinned above the folded line.
        if (V14_UI) {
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
            return (
              <section key={folder.id} className={styles.folder} data-tu-folder={folder.id} data-v14-today-folded={!expanded ? '' : undefined}>
                {plan.pinned.length > 0 && renderMixedGroup(plan.pinned.map(p => p.raw), folder.id, false)}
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
                {expanded && renderMixedGroup(plan.rest.map(r => r.raw), folder.id, writingHere)}
              </section>
            );
          }
        }
        return (
        <section key={folder.id} className={styles.folder} data-tu-folder={folder.id} data-v4-folder-folded={closed ? '' : undefined}>
          <div className={styles.groupHead} data-tu-folder-target={folder.id}>
            {folderMove && showGroupMove && !store.readOnly ? (
              <h3>
                <button
                  type="button"
                  className={d4.folderHead}
                  aria-haspopup="dialog"
                  data-v4-folder-head=""
                  aria-label={folder.title + ' 폴더 메뉴'}
                  onClick={() =>
                    folderMove(
                      { id: folder.id, title: folder.title },
                      lines.filter(line => !line.depth && line.task.status === 'open').map(line => line.task.id),
                      date,
                    )
                  }
                >
                  {folder.title}
                </button>
              </h3>
            ) : (
              <h3>{folder.title}</h3>
            )}
            {flowHead &&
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
                })}
            {v4 && <button type="button" className={d4.folderFold} aria-expanded={!closed} data-v4-folder-fold={folder.id}
              aria-label={folder.title + (closed ? ' 펼치기' : ' 접기')} onClick={() => setFoldedFolders(old => toggleFoldedFolder(old, folder.id))}>
              {closed ? <>{openCount > 0 && <span>{openCount}개</span>}<span aria-hidden="true">›</span></> : <span aria-hidden="true">▾</span>}</button>}
          </div>
          {!closed && renderMixedGroup(items, folder.id, v4 ? v4.writeFolder === folder.id : showBlank)}
        </section>
      );})}
      {(planned.unfiled.items.length > 0 || showBlank) && (
        <section
          key="unfiled-group"
          className={planned.showUnfiledHead ? styles.folder + ' ' + d4.unfiledGroup : undefined}
          data-v4-unfiled-group={planned.showUnfiledHead ? '' : undefined}
        >
          {planned.showUnfiledHead && (
            <div className={styles.groupHead}>
              <h3 className={d4.unfiledHead} data-v4-unfiled-head="">폴더 없음</h3>
            </div>
          )}
          {renderMixedGroup(planned.unfiled.items, scope, showBlank)}
        </section>
      )}
      {tail}
      {children}
      {v4?.beforeDone}
      <TodayDoneFold
        store={store}
        today={today}
        entries={doneItems}
        hasAnyFolder={hasAnyFolder}
        open={todayDoneOpen}
        onToggle={toggleTodayDone}
        foldClass={v4?.foldClass}
        openDetail={openTaskDetail}
        onOpenRepeatDetail={onOpenRepeatDetail}
      />
    </section>
  );
}
