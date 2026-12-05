'use client';
// v1.4 Today screen parts (M5 + e5 + adds B):
// - MissedRepeatsBanner (오늘 화면 정리 2 — D4: one quiet line '놓친 반복 N ›' that opens the [했음][넘김] sheet)
// - YesterdayAsk ('어제 못 한 일 N' [오늘로][날짜 빼기], the day after only) and LateDueRows ('마감 12/2 · 2일 지남'), D4
// - TodayFolderFoldRow (5+ foldable open items in same folder -> '폴더 · N개 더 [펼치기]')
// - DueSoonChip ('오늘 마감' / '곧 마감 · N일 남음' neutral grey chip)
// - DueSoonPastRows (date-passed tasks within 3 days of due_date surfaced unfolded on Today)
// - DueWaitingFold (date-passed + due > 3 days away -> bottom '마감 남은 일 · N개 [펼치기]')
// Only rendered when V14_UI is enabled (or explicitly in unit tests).
import { useMemo, useState } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { dueLateLabel, overdueMoveOps, ownPlaceOnList, type OverdueItem } from '../../../../lib/flow/task-unit/compute/overdue';
import { liveParentAndRoot, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { doneText, eulReul, movedText, movingText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { todayPeriodLabel } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { folderColors } from '../folders/FolderIcon';
import { V14Icon } from '../v14-icons';
import s from '../v14-ui.module.css';
import v4 from './TuTodayV4.module.css';
import { milestoneFlag } from '../../../../lib/flow/task-unit/model/task-base';
import {
  classifyOverdueAndDueWaiting,
  dueSoonStatus,
  formatV14Day,
  formatV14ShortDay,
  missedRepeatLineText,
  missedRepeatOps,
  planMissedRepeats,
  undatedNotice,
  type V14DueStatus,
  type V14MissedRepeatGroup,
} from '../v14-view';
import { doneButtonText } from '../../../../lib/flow/task-unit/compute/repeat-done-text';
import { openRepeatDetail, snack } from './preview-context';
import { SheetHead, SheetSection } from './SheetShell';

/** Neutral grey chip for '오늘 마감' (0d) or '곧 마감 · N일 남음' (1..3d). Never late amber. */
export function DueSoonChip({ status }: { status: Extract<V14DueStatus, { kind: 'due-today' | 'due-soon' }> }) {
  return (
    <span className={s.info} data-v14-due-chip={status.kind}>
      <V14Icon name="clock" size={12} />
      {status.label}
    </span>
  );
}

/** An open line's due chip (line/TuLine): the line checks the day only, the words are read here (G-02, Codex int-v14 r1 FIX 6). */
export function LineDueChip({ due, today }: { due: string; today: string }) {
  const status = dueSoonStatus({ status: 'open', due_date: due }, today);
  return status && (status.kind === 'due-today' || status.kind === 'due-soon') ? <DueSoonChip status={status} /> : null;
}

/** M5 ⑤~⑥: Same-folder >= 5 foldable items header ('폴더 · N개 더 [펼치기]' / '폴더 · N개 [접기]'). */
export function TodayFolderFoldRow({
  folder,
  count,
  preview,
  open,
  onToggle,
}: {
  folder: Pick<TuFolder, 'id' | 'title' | 'color' | 'icon'>;
  count: number;
  preview: string;
  open: boolean;
  onToggle: () => void;
}) {
  // 머리 3단계 v2 (12/5): a level-3 fold row under the folder head ('15개 더 ›' / '15개 ⌄'): no folder picture, no box,
  // no preview words; the folder's name is in the head above it.
  return (
    <div data-v14-today-folder-fold={folder.id} data-v14-fold-open={open ? 'true' : 'false'}>
      <button
        type="button"
        className={v4.f3}
        aria-expanded={open}
        aria-label={`${folder.title} ${open ? `${count}개 접기` : `${count}개 더 펼치기`}`}
        title={open ? undefined : preview}
        data-v14-today-folder-toggle={folder.id}
        onClick={onToggle}
      >
        <span>{open ? `${count}개` : `${count}개 더`}</span>
        <span className={v4.chev} aria-hidden="true">{open ? '⌄' : '›'}</span>
      </button>
    </div>
  );
}

/** M5 ① / ③ / ④ / ⑦: Missed repeats banner (1..3 individual rows, 4+ folded + sheet). */
export function MissedRepeatsBanner({
  store,
  repeats,
  occurrences,
  paused,
  today,
}: {
  store: TuStore;
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  paused?: ReadonlySet<string>;
  today: string;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleRepeats = useMemo(
    () => (paused?.size ? repeats.filter(r => !r.folder_id || !paused.has(r.folder_id)) : repeats),
    [repeats, paused],
  );
  const plan = useMemo(
    () => planMissedRepeats(visibleRepeats, occurrences, today),
    [visibleRepeats, occurrences, today],
  );

  if (plan.totalRepeats === 0) return null;

  async function actOnceDone(group: V14MissedRepeatGroup<TuRepeat>) {
    if (store.readOnly || busyId) return;
    setBusyId(group.repeat.id);
    try {
      // The latest missed day done today (done_on = today, §10), the older ones skipped so history stays factual (§8-2),
      // each written to the series that owns that day (a split day's record may sit on the stopped one, Codex r9).
      const ops = missedRepeatOps(group, store.getOccurrences(), 'once', today);
      await store.commitOps(checkCommand(ops));
      const latestShort = formatV14ShortDay(group.latestDay);
      const olderSub = group.olderDays.length
        ? `${group.olderDays.map(formatV14ShortDay).join(', ')}은 넘김`
        : '';
      const nextSub = group.nextDay ? `다음 ${formatV14Day(group.nextDay)}` : '';
      snack({
        text: `${group.repeat.title} ${latestShort}${eulReul(latestShort)} 한 것으로 남겼어요`,
        sub: [olderSub, nextSub].filter(Boolean).join(' · ') || undefined,
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusyId(null);
    }
  }

  async function actSkip(group: V14MissedRepeatGroup<TuRepeat>) {
    if (store.readOnly || busyId) return;
    setBusyId(group.repeat.id);
    try {
      const ops = missedRepeatOps(group, store.getOccurrences(), 'skip', today);
      await store.commitOps(checkCommand(ops));
      const nextPart = group.nextDay ? ` · 다음 ${formatV14Day(group.nextDay)}` : '';
      snack({
        text: `${group.repeat.title} 놓친 ${group.count}번을 넘겼어요${nextPart}`,
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusyId(null);
    }
  }

  // 오늘 화면 정리 2 — D4: one quiet line however many (mockup s1a '놓친 반복 1 · 점심 산책 12/3 ›'); the sheet keeps
  // its two buttons, worded like 반복 기록's fix line since 12/5 ([했음 3회] / [했음] · [넘김]), and adds 기록에서 보기 ›.
  return (
    <div data-v14-missed-repeats={plan.totalRepeats}>
      <button
        type="button"
        className={s.quietRow}
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
        data-v14-missed-open=""
        data-v14-missed-line=""
        onClick={() => setSheetOpen(true)}
      >
        <span>{missedRepeatLineText(plan, today)}</span>
        <span aria-hidden="true">›</span>
      </button>

      {sheetOpen && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setSheetOpen(false)}>
          <SheetSection
            close={() => setSheetOpen(false)}
            className={s.sheet + ' ' + s.sheetTall}
            role="dialog"
            aria-modal="true"
            aria-label={`놓친 반복 ${plan.totalRepeats}개`}
            data-v14-missed-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title={`놓친 반복 ${plan.totalRepeats}개`} close={() => setSheetOpen(false)} />
            <p className={s.sheetSub}>[했음]은 가장 최근 회차 하나만 한 것으로 남겨요.</p>
            <div className={s.sbody}>
              {plan.groups.map(group => (
                <div key={group.repeat.id} className={s.mrow + ' ' + s.mrowWrap} data-v14-missed-sheet-row={group.repeat.id}>
                  <span className={s.mrowN}>
                    {group.repeat.title}
                    <small>
                      놓친 {group.count}번 · {group.ruleText}
                    </small>
                  </span>
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
                    disabled={store.readOnly || busyId === group.repeat.id}
                    data-v14-missed-once={group.repeat.id}
                    onClick={() => void actOnceDone(group)}
                  >
                    {doneButtonText(group.repeat.goal)}
                  </button>
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                    disabled={store.readOnly || busyId === group.repeat.id}
                    data-v14-missed-skip={group.repeat.id}
                    onClick={() => void actSkip(group)}
                  >
                    넘김
                  </button>
                  {/* 반복 기록 보기 (12/5, 규칙 6): the repeat's 기록 tab, on the latest missed day's month with that day chosen. */}
                  <button
                    type="button"
                    className={s.mrowLink}
                    data-v14-missed-history={group.repeat.id}
                    onClick={() => {
                      setSheetOpen(false);
                      openRepeatDetail({ repeatId: group.repeat.id, day: group.nextDay ?? group.latestDay, history: group.latestDay });
                    }}
                  >
                    기록에서 보기 ›
                  </button>
                </div>
              ))}
            </div>
          </SheetSection>
        </div>
      )}
    </div>
  );
}

function FolderMark({ folder }: { folder: Pick<TuFolder, 'title' | 'color'> }) {
  const dotColor = folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1];
  return (
    <span>
      ·{' '}
      <i
        aria-hidden="true"
        style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: dotColor, marginRight: 4, verticalAlign: 1 }}
      />
      {folder.title}
    </span>
  );
}

/**
 * 오늘 화면 정리 2 — D4 (TODAY2-PLAN-v3 §1, mockup s1a): a one-off task with no due date whose day (or period) ended
 * yesterday is asked about once, at the top of today: [오늘로] moves it to today, [날짜 빼기] takes its date away (the same
 * move as 밀린 일's '날짜 없이 두기'), each with 되돌리기. Left alone it is only in '밀린 일' from tomorrow. `items` are
 * useOverdue's `ask` (compute/overdue overdueWay).
 */
export function YesterdayAsk({
  store,
  items,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  items: readonly Pick<OverdueItem, 'id' | 'parentId' | 'parentTitle' | 'groupedUnderParent'>[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const folderById = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f])), [folders]);
  const entries = items
    .map(item => ({ item, row: store.getTask(item.id) }))
    .filter((e): e is { item: typeof items[number]; row: TuTask } => !!e.row && !e.row.deleted_at && e.row.status === 'open');
  if (!entries.length) return null;

  async function act(row: TuTask, how: 'today' | 'undate') {
    if (store.readOnly || busy) return;
    const when: TuWhen = how === 'today'
      ? { do_unit: 'day', do_date: today, do_time: row.do_unit === 'day' ? row.do_time : null }
      : { do_unit: 'none', do_date: null, do_time: null };
    const ops = overdueMoveOps(row, when, today, store.getTimeBlocks?.());
    if (!ops.length) return;
    setBusy(row.id);
    try {
      await store.commitOps(checkCommand(ops));
      const undo = { firstOpId: ops[0].opId };
      snack(how === 'today'
        ? { text: movedText(today, 1), pending: movingText(today, 1), sub: '“' + row.title + '”', view: today, undo }
        : { text: row.parent_id ? `'${row.title.trim() || '제목 없음'}' 날짜를 뺐어요. 위 할 일을 따라가요` : undatedNotice(row.title), undo });
    } catch {
      snack({ text: '바꾸지 못했어요. 다시 해 주세요' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
    <section className={s.ask} aria-label={`어제 못 한 일 ${entries.length}`} data-v14-yesterday-ask={entries.length}>
      <div className={s.askHead}>
        <b>{`어제 못 한 일 ${entries.length}`}</b>
        <span>{formatV14ShortDay(addDays(today, -1))}</span>
      </div>
      {entries.map(({ item, row }) => {
        const isSub = !!row.parent_id;
        const indented = isSub && !!item.groupedUnderParent;
        const parent = row.parent_id ? store.getTask(row.parent_id) : undefined;
        const parentId = item.parentId ?? row.parent_id;
        const parentTitle = item.parentTitle ?? parent?.title ?? '';
        const folder = row.folder_id ? folderById.get(row.folder_id) : undefined;
        const period = row.do_unit === 'week' || row.do_unit === 'month' || row.do_unit === 'year'
          ? todayPeriodLabel(row.do_unit, row.do_date ?? today, today, true) + ' 안에'
          : null;
        const time = row.do_unit === 'day' && row.do_time ? row.do_time.slice(0, 5) : null;
        const whenMeta = period ?? (time ? `어제 ${time}` : '어제');
        const meta = isSub ? whenMeta : [period, folder?.title ?? null].filter(Boolean).join(' · ');
        return (
          <div
            key={row.id}
            className={s.askRow}
            style={indented ? { paddingInlineStart: 18 } : undefined}
            data-v14-ask-row={row.id}
            data-v14-ask-sub-indent={indented ? '' : undefined}
            data-v14-ask-sub-solo={isSub && !indented ? '' : undefined}
          >
            {isSub && !indented && parentId ? (
              <div className={s.askText}>
                <button
                  type="button"
                  style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}
                  onClick={() => openDetail?.(row.id)}
                >
                  <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
                </button>
                <span className={s.askMeta}>
                  {whenMeta} ·{' '}
                  <button
                    type="button"
                    data-v14-ask-parent={parentId}
                    style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                    onClick={() => openDetail?.(parentId)}
                  >
                    {subtaskTail(parentTitle)} ›
                  </button>
                </span>
              </div>
            ) : (
              <button type="button" className={s.askText} onClick={() => openDetail?.(row.id)}>
                <span className={s.rowTitle}>{row.title.trim() || '제목 없음'}</span>
                {meta && <span className={s.askMeta}>{meta}</span>}
              </button>
            )}
            <div className={s.askBt}>
              <button
                type="button"
                className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
                disabled={store.readOnly || !!busy}
                data-v14-ask-today={row.id}
                onClick={() => void act(row, 'today')}
              >
                오늘로
              </button>
              <button
                type="button"
                className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                disabled={store.readOnly || !!busy}
                data-v14-ask-undate={row.id}
                onClick={() => void act(row, 'undate')}
              >
                날짜 빼기
              </button>
            </div>
          </div>
        );
      })}
      <p className={s.askFoot}>오늘만 물어요. 그냥 두면 내일부터 &apos;밀린 일&apos;에만 있어요</p>
    </section>
    {/* 머리 3단계 v2 (12/5): today's rows start under one 1px line, with no '오늘 할 일' head. */}
    <div className={v4.askSep} data-v14-ask-sep="" aria-hidden="true" />
    </>
  );
}

/**
 * 오늘 화면 정리 2 — D4: a task whose due date passed stays on today until it is done, with '마감 12/2 · 2일 지남'
 * (mockup s1a). A row already in its own place on the list (a day from today on, this week / month / year) shows the same
 * words on its line; these are the rest (an earlier day, no day, an earlier period). `items` are useOverdue's `due`.
 */
export function LateDueRows({
  store,
  items,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  items: readonly Pick<OverdueItem, 'id'>[];
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const rows = useMemo(() => {
    return items
      .map(item => byId.get(item.id))
      .filter((t): t is TuTask => !!t && !t.deleted_at && (!t.parent_id || !!liveParentAndRoot(byId, t)) && t.status === 'open' && !ownPlaceOnList(t, today) && !!dueLateLabel(t.due_date, today));
  }, [items, byId, today]);
  const folderById = useMemo(() => new Map(folders.filter(f => !f.deleted_at).map(f => [f.id, f])), [folders]);
  if (!rows.length) return null;
  return (
    <div data-v14-due-late-rows={rows.length}>
      {rows.map(t => {
        const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
        const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
        const folder = folderId ? folderById.get(folderId) : undefined;
        return (
          <div key={t.id} className={s.row} data-v14-due-late-task={t.id}>
            <button
              type="button"
              className={s.rowCk}
              aria-label="끝냄"
              aria-pressed="false"
              disabled={store.readOnly}
              onClick={() => void store.setDone(t.id, true, today).then(() => snack({ text: doneText(t.title, true), undo: 'last' }))}
            >
              <i aria-hidden="true" />
            </button>
            <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
              <div className={s.rowTitle}>{t.title}</div>
              <div className={s.rowMeta}>
                <span className={s.info + ' ' + s.infoLate} data-v14-due-late="">{dueLateLabel(t.due_date, today)}</span>
                {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                {folder && <FolderMark folder={folder} />}
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** adds B ⑤: Past-dated open tasks whose due_date is within 3 days (surface unfolded on Today with '곧 마감' chip). */
export function DueSoonPastRows({
  store,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const { dueSoon } = useMemo(() => classifyOverdueAndDueWaiting(tasks, today), [tasks, today]);
  const pastDueSoon = useMemo(
    () => dueSoon.filter(t => t.do_unit !== 'day' || t.do_date !== today),
    [dueSoon, today],
  );
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);

  if (!pastDueSoon.length) return null;

  return (
    <div data-v14-due-soon-rows={pastDueSoon.length}>
      {pastDueSoon.map(t => {
        const status = dueSoonStatus(t, today);
        const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
        const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
        const folder = folderId ? folderById.get(folderId) : undefined;
        const dotColor = folder ? folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1] : null;
        return (
          <div key={t.id} className={s.row} data-v14-due-soon-task={t.id}>
            <button
              type="button"
              className={s.rowCk}
              aria-label={milestoneFlag(t) ? '이정표' : '끝냄'}
              aria-pressed="false"
              data-milestone-mark={milestoneFlag(t) ? '' : undefined}
              disabled={store.readOnly || milestoneFlag(t)}
              onClick={() => void store.setDone(t.id, true, today)}
            >
              <i aria-hidden="true">{milestoneFlag(t) ? '⚑' : null}</i>
            </button>
            <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
              <div className={s.rowTitle}>{t.title}</div>
              <div className={s.rowMeta}>
                {status && <span>{status.dueLabel}</span>}
                {status && (status.kind === 'due-today' || status.kind === 'due-soon') && (
                  <DueSoonChip status={status} />
                )}
                {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                {folder && (
                  <span>
                    ·{' '}
                    <i
                      aria-hidden="true"
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: dotColor ?? undefined,
                        marginRight: 4,
                        verticalAlign: 1,
                      }}
                    />
                    {folder.title}
                  </span>
                )}
              </div>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** adds B ④: Bottom-of-Today folded line '마감 남은 일 · N개 [펼치기]' for date-passed tasks with due > 3 days away. */
export function DueWaitingFold({
  store,
  tasks,
  folders,
  today,
  openDetail,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  folders: readonly TuFolder[];
  today: string;
  openDetail?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { dueWaiting } = useMemo(() => classifyOverdueAndDueWaiting(tasks, today), [tasks, today]);
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);

  if (!dueWaiting.length) return null;

  const first = dueWaiting[0];
  const firstMeta = `${first.title} · 마감 ${first.due_date ? formatV14ShortDay(first.due_date) : ''}`;
  const preview = dueWaiting.length === 1 ? firstMeta : `${firstMeta} 외 ${dueWaiting.length - 1}`;

  return (
    <section aria-label="마감 남은 일" data-v14-due-waiting={dueWaiting.length}>
      {/* 머리 3단계 v2 (12/5): a level-3 fold row '마감 남은 일 · 1 ›' (no clock picture, no box, no [펼치기] button). */}
      <button
        type="button"
        className={v4.f3}
        aria-expanded={open}
        aria-label={`마감 남은 일 ${dueWaiting.length}개 ${open ? '접기' : '펼치기'}`}
        title={open ? undefined : preview}
        data-v14-due-waiting-toggle=""
        onClick={() => setOpen(o => !o)}
      >
        <span>마감 남은 일 · </span><span className={v4.n}>{dueWaiting.length}</span>
        <span className={v4.chev} aria-hidden="true">{open ? '⌄' : '›'}</span>
      </button>
      {open &&
        dueWaiting.map(t => {
          const anc = t.parent_id ? liveParentAndRoot(byId, t) : null;
          const folderId = anc ? (anc.root.folder_id ?? t.folder_id) : t.folder_id;
          const folder = folderId ? folderById.get(folderId) : undefined;
          const dotColor = folder ? folderColors[folder.color ?? 'slate']?.[1] ?? folderColors.slate[1] : null;
          return (
            <div key={t.id} className={s.row + ' ' + s.rowIn} data-v14-due-waiting-row={t.id}>
              <button
                type="button"
                className={s.rowCk}
                aria-label={milestoneFlag(t) ? '이정표' : '끝냄'}
                aria-pressed="false"
                data-milestone-mark={milestoneFlag(t) ? '' : undefined}
                disabled={store.readOnly || milestoneFlag(t)}
                onClick={() => void store.setDone(t.id, true, today)}
              >
                <i aria-hidden="true">{milestoneFlag(t) ? '⚑' : null}</i>
              </button>
              <button type="button" className={s.rowBodyBtn} onClick={() => openDetail?.(t.id)}>
                <div className={s.rowTitle}>{t.title}</div>
                <div className={s.rowMeta}>
                  {t.due_date && <span>마감 {formatV14Day(t.due_date)}</span>}
                  {anc && <span data-v14-due-sub-parent={anc.parent.id}>· {subtaskTail(anc.parent.title)}</span>}
                  {folder && (
                    <span>
                      ·{' '}
                      <i
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: dotColor ?? undefined,
                          marginRight: 4,
                          verticalAlign: 1,
                        }}
                      />
                      {folder.title}
                    </span>
                  )}
                </div>
              </button>
            </div>
          );
        })}
    </section>
  );
}
