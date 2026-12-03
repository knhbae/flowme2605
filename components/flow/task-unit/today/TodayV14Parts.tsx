'use client';
// v1.4 Today screen parts (M5 + e5 + adds B):
// - MissedRepeatsBanner (1~3 rows with [한 번 했음][넘기기]; 4+ folded to '놓친 반복 N개 [보기]' + sheet)
// - TodayFolderFoldRow (5+ foldable open items in same folder -> '폴더 · N개 더 [펼치기]')
// - DueSoonChip ('오늘 마감' / '곧 마감 · N일 남음' neutral grey chip)
// - DueSoonPastRows (date-passed tasks within 3 days of due_date surfaced unfolded on Today)
// - DueWaitingFold (date-passed + due > 3 days away -> bottom '마감 남은 일 · N개 [펼치기]')
// - UndatedTasksBanner (날짜 없는 할 일 N개 + [보기] + [모두 오늘로])
// Only rendered when V14_UI is enabled (or explicitly in unit tests).
import { useMemo, useState } from 'react';
import { checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { eulReul } from '../../../../lib/flow/task-unit/compute/today-d4';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { FolderIcon, folderColors } from '../folders/FolderIcon';
import { V14Icon } from '../v14-icons';
import s from '../v14-ui.module.css';
import { milestoneFlag } from '../../../../lib/flow/task-unit/model/task-base';
import {
  classifyOverdueAndDueWaiting,
  dueSoonStatus,
  formatV14Day,
  formatV14ShortDay,
  planMissedRepeats,
  undatedTasksSummary,
  type V14DueStatus,
  type V14MissedRepeatGroup,
} from '../v14-view';
import { snack } from './preview-context';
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
  return (
    <div
      className={s.fgl + (open ? ' ' + s.fglOpen : '')}
      data-v14-today-folder-fold={folder.id}
      data-v14-fold-open={open ? 'true' : 'false'}
    >
      <FolderIcon icon={folder.icon ?? 'folder'} color={folder.color} size={22} />
      <div className={s.fglTx}>
        <b>{folder.title}</b> · {open ? `${count}개` : `${count}개 더`}
        {!open && <small>{preview}</small>}
      </div>
      <button
        type="button"
        className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
        aria-expanded={open}
        data-v14-today-folder-toggle={folder.id}
        onClick={onToggle}
      >
        {open ? '접기' : '펼치기'}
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
      const at = Date.now();
      const occs = store.getOccurrences();
      const findSeq = (day: string) =>
        occs.find(o => o.repeat_id === group.repeat.id && o.day === day)?.seq ?? 0;
      const ops: TuOp[] = [
        // Most recent missed round only is marked done (done_on = today per §10)
        {
          kind: 'occ.put',
          id: group.repeat.id,
          opId: newOpId(),
          at,
          day: group.latestDay,
          base: findSeq(group.latestDay),
          value: { status: 'done', percent: 100, done_on: today, title_snapshot: group.repeat.title },
        },
        // Earlier missed rounds are marked skipped so history stays factual (§8-2)
        ...group.olderDays.map<TuOp>(day => ({
          kind: 'occ.put',
          id: group.repeat.id,
          opId: newOpId(),
          at,
          day,
          base: findSeq(day),
          value: { status: 'skipped', percent: 0 },
        })),
      ];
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
      const at = Date.now();
      const occs = store.getOccurrences();
      const findSeq = (day: string) =>
        occs.find(o => o.repeat_id === group.repeat.id && o.day === day)?.seq ?? 0;
      const ops: TuOp[] = group.missedDays.map(day => ({
        kind: 'occ.put',
        id: group.repeat.id,
        opId: newOpId(),
        at,
        day,
        base: findSeq(day),
        value: { status: 'skipped', percent: 0 },
      }));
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

  return (
    <div data-v14-missed-repeats={plan.totalRepeats}>
      {plan.folded ? (
        <div className={s.miss} data-v14-missed-folded="">
          <V14Icon name="rep" />
          <div className={s.missTx}>
            <b>놓친 반복 {plan.totalRepeats}개</b>
            <span>{plan.summaryPreview}</span>
          </div>
          <div className={s.missBt}>
            <button
              type="button"
              className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
              data-v14-missed-open=""
              onClick={() => setSheetOpen(true)}
            >
              보기
            </button>
          </div>
        </div>
      ) : (
        plan.groups.map(group => (
          <div key={group.repeat.id} className={s.miss} data-v14-missed-row={group.repeat.id}>
            <V14Icon name="rep" />
            <div className={s.missTx}>
              <b>
                {group.repeat.title} · 놓친 {group.count}번
              </b>
              <span>
                {group.datesSummary} · {group.ruleText}
              </span>
            </div>
            <div className={s.missBt}>
              <button
                type="button"
                className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
                disabled={store.readOnly || busyId === group.repeat.id}
                data-v14-missed-once={group.repeat.id}
                onClick={() => void actOnceDone(group)}
              >
                한 번 했음
              </button>
              <button
                type="button"
                className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                disabled={store.readOnly || busyId === group.repeat.id}
                data-v14-missed-skip={group.repeat.id}
                onClick={() => void actSkip(group)}
              >
                넘기기
              </button>
            </div>
          </div>
        ))
      )}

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
            <p className={s.sheetSub}>[한 번 했음]은 가장 최근 회차 하나만 한 것으로 남겨요.</p>
            <div className={s.sbody}>
              {plan.groups.map(group => (
                <div key={group.repeat.id} className={s.mrow} data-v14-missed-sheet-row={group.repeat.id}>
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
                    onClick={() => void actOnceDone(group)}
                  >
                    한 번 했음
                  </button>
                  <button
                    type="button"
                    className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
                    disabled={store.readOnly || busyId === group.repeat.id}
                    onClick={() => void actSkip(group)}
                  >
                    넘기기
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
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);

  if (!pastDueSoon.length) return null;

  return (
    <div data-v14-due-soon-rows={pastDueSoon.length}>
      {pastDueSoon.map(t => {
        const status = dueSoonStatus(t, today);
        const folder = t.folder_id ? folderById.get(t.folder_id) : undefined;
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
  const folderById = useMemo(() => new Map(folders.map(f => [f.id, f])), [folders]);

  if (!dueWaiting.length) return null;

  const first = dueWaiting[0];
  const firstMeta = `${first.title} · 마감 ${first.due_date ? formatV14ShortDay(first.due_date) : ''}`;
  const preview = dueWaiting.length === 1 ? firstMeta : `${firstMeta} 외 ${dueWaiting.length - 1}`;

  return (
    <section aria-label="마감 남은 일" data-v14-due-waiting={dueWaiting.length}>
      <div className={s.fgl + (open ? ' ' + s.fglOpen : '')}>
        <V14Icon name="clock" />
        <div className={s.fglTx}>
          <b>마감 남은 일</b> · {dueWaiting.length}개
          {!open && <small>{preview}</small>}
        </div>
        <button
          type="button"
          className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
          aria-expanded={open}
          data-v14-due-waiting-toggle=""
          onClick={() => setOpen(o => !o)}
        >
          {open ? '접기' : '펼치기'}
        </button>
      </div>
      {open &&
        dueWaiting.map(t => {
          const folder = t.folder_id ? folderById.get(t.folder_id) : undefined;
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

/** 날짜 없음 알림 + [모두 오늘로] (and optional detail sheet). */
export function UndatedTasksBanner({
  store,
  tasks,
  today,
}: {
  store: TuStore;
  tasks: readonly TuTask[];
  today: string;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const summary = useMemo(() => undatedTasksSummary(tasks), [tasks]);
  if (dismissed || !summary.showBanner) return null;

  async function moveAllToday(ids: readonly string[]) {
    if (store.readOnly || busy || !ids.length) return;
    setBusy(true);
    try {
      const ops = checkCommand(
        transferTasks(store, ids, { when: { do_unit: 'day', do_date: today, do_time: null } }, 'move'),
      );
      if (!ops.length) return;
      await store.commitOps(ops);
      setSheetOpen(false);
      snack({
        text: `날짜 없는 할 일 ${ids.length}개를 오늘로 옮겼어요`,
        undo: { firstOpId: ops[0].opId },
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={s.undatedBar} data-v14-undated-banner={summary.count}>
        <V14Icon name="cal" />
        <div className={s.missTx}>
          <b>날짜 없는 할 일 {summary.count}개</b>
          <span>오늘 할 일로 한 번에 옮길 수 있어요</span>
        </div>
        <div className={s.missBt}>
          <button
            type="button"
            className={s.btn + ' ' + s.btnS + ' ' + s.btnSm}
            disabled={store.readOnly || busy}
            data-v14-undated-all-today=""
            onClick={() => void moveAllToday(summary.tasks.map(t => t.id))}
          >
            모두 오늘로
          </button>
          <button
            type="button"
            className={s.btn + ' ' + s.btnTx + ' ' + s.btnSm}
            onClick={() => setSheetOpen(true)}
          >
            보기
          </button>
          <button
            type="button"
            className={s.undatedX}
            aria-label="날짜 없는 할 일 알림 닫기"
            onClick={() => setDismissed(true)}
          >
            <V14Icon name="x" size={18} />
          </button>
        </div>
      </div>

      {sheetOpen && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setSheetOpen(false)}>
          <SheetSection
            close={() => setSheetOpen(false)}
            className={s.sheet + ' ' + s.sheetTall + ' ' + s.sheetHasFoot}
            role="dialog"
            aria-modal="true"
            aria-label={`날짜 없는 할 일 ${summary.count}개`}
            data-v14-undated-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title={`날짜 없는 할 일 ${summary.count}개`} close={() => setSheetOpen(false)} />
            <div className={s.sbody}>
              <div className={s.lns}>
                {summary.tasks.map(t => (
                  <div key={t.id} className={s.ln}>
                    <span className={s.lnName}>{t.title}</span>
                    <button
                      type="button"
                      className={s.lnAct}
                      disabled={store.readOnly || busy}
                      onClick={() => void moveAllToday([t.id])}
                    >
                      오늘로
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className={s.sfoot}>
              <button
                type="button"
                className={s.btn + ' ' + s.btnP + ' ' + s.btnW}
                disabled={store.readOnly || busy}
                onClick={() => void moveAllToday(summary.tasks.map(t => t.id))}
              >
                모두 오늘로
              </button>
            </div>
          </SheetSection>
        </div>
      )}
    </>
  );
}
