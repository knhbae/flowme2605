'use client';
// 보상 장치 v1 + next14c 2차 A·E:
// - 서버가 저장을 확인한 완료만 궤적·'오늘 끝낸 것' 시트 숫자에 집계
// - 보내는 중/대기 완료는 시트 아래 '저장하는 중' 구역에 별도 표시
// - 확정 0건이면 궤적 옆 문구 숨김(빈 트랙만), 확정 1건 이상은 '오늘 N개 끝냈어요'
// - 400 보관 메모가 있을 때 시트 안에도 '보관 메모 보기' 버튼 표시
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  partitionTodayCompletions,
  type PendingDoneItem,
} from '../../../../lib/flow/task-unit/compute/confirmed-done';
import {
  computeTodayTrace,
  kstHourOf,
  MAX_TODAY_BASELINE,
  MIN_TODAY_BASELINE,
  readTodayBaseline,
  rewardStorage,
  writeTodayBaseline,
  type TodayTraceItem,
  type TodayTraceSummary,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { activeSeriesFor } from '../../../../lib/flow/task-unit/repeat/engine';
import { D4Sheet } from '../today/D4Parts';
import { openRepeatDetail, openSaveStatus } from '../today/preview-context';
import rw from './Reward.module.css';

/** Dispatched when the user adjusts '오늘의 최소선' in Settings so TodayTraceBar updates at once. */
export const TODAY_BASELINE_EVENT = 'flowme:reward-baseline-change';

const BASELINE_OPTIONS = Array.from(
  { length: MAX_TODAY_BASELINE - MIN_TODAY_BASELINE + 1 },
  (_, i) => MIN_TODAY_BASELINE + i,
);

const NO_PENDING: readonly PendingDoneItem[] = [];
const DOT_STEP_PCT = 14;
const MAX_DOTS = 7;

/** The row's own 자세히: a task's 자세히 (task id), or 반복 자세히 on the occurrence's day (repeat id|day). */
export function traceItemTarget(item: TodayTraceItem): string {
  return item.kind === 'task' ? 'task:' + item.id : 'repeat:' + item.id + '|' + item.day;
}

/** Opens a done row's 자세히: the task's 자세히 through openTask, or 반복 자세히 (window event) on the occurrence's day for
 *  the series active that day (after a split, as TodayDoneFold does). */
export function openTraceItem(
  item: TodayTraceItem,
  { openTask, store, repeats }: { openTask: (id: string) => void; store?: TuStore; repeats: readonly TuRepeat[] },
) {
  if (item.kind === 'task') {
    openTask(item.id);
    return;
  }
  const all = store ? store.getRepeats() : repeats;
  const repeat = all.find(r => r.id === item.id);
  const series = repeat && store ? activeSeriesFor(repeat, all, store.getOccurrences(), item.day) : repeat;
  openRepeatDetail({ repeatId: series?.id ?? item.id, day: item.day });
}

/** '오늘 끝낸 것' 시트 (next14c 2차 A: 확정 목록 + '저장하는 중' 구역 + 400 보관 메모 보기).
 *  12/11: a done row opens that item's 자세히 (openItem; the sheet closes first). Without openItem rows stay plain. */
export function TodayDoneSheet({
  trace,
  pendingItems = NO_PENDING,
  hasHeldNote = false,
  close,
  openItem,
}: {
  trace: TodayTraceSummary;
  pendingItems?: readonly PendingDoneItem[];
  hasHeldNote?: boolean;
  close: () => void;
  openItem?: (item: TodayTraceItem) => void;
}) {
  const title = trace.count > 0 ? `오늘 ${trace.count}개 끝냈어요` : '오늘 끝낸 것';
  return (
    <D4Sheet title={title} close={close}>
      <div className={rw.scope} data-reward-sheet="">
        {trace.count > 0 && (
          <p className={rw.sheetSub} data-reward-sheet-sub="">
            {trace.sheetSub}
          </p>
        )}
        {trace.items.length === 0 ? (
          <p className={rw.sheetEmpty} data-reward-sheet-empty="">
            아직 끝낸 일이 없어요.
          </p>
        ) : (
          <ul className={rw.sheetList} data-reward-sheet-list="">
            {trace.items.map(item => {
              const body = (
                <>
                  <span className={rw.sheetLeft}>
                    <span className={rw.sheetDot} aria-hidden="true" />
                    <span className={rw.sheetTitle}>{item.title}</span>
                  </span>
                  {item.rightLabel && <span className={rw.sheetRight}>{item.rightLabel}</span>}
                </>
              );
              return (
                <li key={item.key} className={rw.sheetItem}>
                  {openItem ? (
                    <button
                      type="button"
                      className={rw.sheetRow + ' ' + rw.sheetBtn}
                      data-reward-sheet-item={item.key}
                      data-reward-sheet-open={traceItemTarget(item)}
                      aria-label={`“${item.title}” 자세히 보기`}
                      onClick={() => {
                        close();
                        openItem(item);
                      }}
                    >
                      {body}
                      <span className={rw.sheetChev} aria-hidden="true">
                        ›
                      </span>
                    </button>
                  ) : (
                    <div className={rw.sheetRow} data-reward-sheet-item={item.key}>
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {pendingItems.length > 0 && (
          <div className={rw.pendingZone} data-reward-pending-zone="">
            <p className={rw.pendingHead}>저장하는 중</p>
            <ul className={rw.pendingList}>
              {pendingItems.map(item => (
                <li
                  key={item.key}
                  className={rw.pendingRow}
                  data-reward-pending-item={item.key}
                  data-reward-pending-phase={item.phase}
                >
                  <span className={rw.pendingDot} aria-hidden="true" />
                  <span className={rw.pendingTitle}>{item.title}</span>
                  <span className={rw.pendingStatus}>{item.statusText}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {hasHeldNote && (
          <div className={rw.sheetVault} data-reward-sheet-vault="" role="status">
            <strong>저장하지 못해 보관 메모에 담아뒀어요</strong>
            <p>보관 메모에서 저장하지 못한 기록을 확인하고 다시 보낼 수 있어요.</p>
            <button
              type="button"
              className={rw.sheetVaultBtn}
              data-reward-sheet-vault-open=""
              onClick={() => {
                close();
                openSaveStatus();
              }}
            >
              보관 메모 보기
            </button>
          </div>
        )}
      </div>
    </D4Sheet>
  );
}

const noopSubscribe = () => () => {};
const emptyStatusKey = () => '0';

/** 오늘 화면 날짜 줄 바로 아래 궤적 바 + 점. 탭하면 '오늘 끝낸 것' 시트가 열린다. */
export function TodayTraceBar({
  store,
  owner,
  tasks,
  repeats,
  occurrences,
  timeBlocks,
  today,
  paused,
  wide = false,
  hour,
  baseline: baselineOverride,
  openTask,
  closeSheet,
}: {
  store?: TuStore;
  owner: string;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  timeBlocks?: readonly TuTimeBlock[];
  today: string;
  paused?: ReadonlySet<string>;
  wide?: boolean;
  /** The list opens this same sheet directly, even with only pending or held records. */
  closeSheet?: () => void;
  /** Optional KST hour override (0..23) for deterministic tests. */
  hour?: number;
  /** Optional baseline override (1..5) for deterministic tests. */
  baseline?: number;
  /** 12/11: the 오늘 screen's task 자세히 (TaskActions.openDetail). Given: done rows in the sheet open their 자세히. */
  openTask?: (id: string) => void;
}) {
  const [storedBaseline, setStoredBaseline] = useState(() => readTodayBaseline(rewardStorage(), owner));
  const [liveHour, setLiveHour] = useState(() => hour ?? kstHourOf());
  const [open, setOpen] = useState(false);

  // Re-evaluate whenever save/outbox/held status changes so confirmed/pending split updates immediately.
  const subscribeStatus = useCallback(
    (notify: () => void) => (store && typeof store.subscribeStatus === 'function' ? store.subscribeStatus(notify) : noopSubscribe()),
    [store],
  );
  const readStatusKey = useCallback(() => {
    if (!store) return '0';
    const st = store.getStatus?.();
    const heldLen = store.getHeld?.().length ?? 0;
    const chk = store.peekLocalCheck?.()?.opId ?? '';
    return `${st?.state ?? ''}:${st?.count ?? 0}:${st?.unconfirmed ?? 0}:${st?.stopped ?? ''}:${heldLen}:${chk}`;
  }, [store]);
  const statusKey = useSyncExternalStore(subscribeStatus, readStatusKey, emptyStatusKey);

  useEffect(() => {
    setStoredBaseline(readTodayBaseline(rewardStorage(), owner));
  }, [owner]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChange = () => setStoredBaseline(readTodayBaseline(rewardStorage(), owner));
    window.addEventListener(TODAY_BASELINE_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener(TODAY_BASELINE_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [owner]);

  useEffect(() => {
    if (hour !== undefined) {
      setLiveHour(hour);
      return;
    }
    setLiveHour(kstHourOf());
    const id = setInterval(() => setLiveHour(kstHourOf()), 60_000);
    return () => clearInterval(id);
  }, [hour]);

  const effectiveBaseline = baselineOverride ?? storedBaseline;
  const partitioned = useMemo(
    () =>
      partitionTodayCompletions({
        store,
        tasks,
        repeats,
        occurrences,
        today,
        paused,
      }),
    // statusKey triggers recomputation when outbox/held/sendState changes without changing task array refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, tasks, repeats, occurrences, today, paused, statusKey],
  );

  const trace = useMemo(
    () =>
      computeTodayTrace({
        tasks: partitioned.confirmedTasks,
        repeats,
        occurrences: partitioned.confirmedOccurrences,
        timeBlocks,
        today,
        baseline: effectiveBaseline,
        hour: hour ?? liveHour,
        paused,
      }),
    [partitioned.confirmedTasks, repeats, partitioned.confirmedOccurrences, timeBlocks, today, effectiveBaseline, hour, liveHour, paused],
  );

  // A done row opens the same 자세히 the 오늘 screen opens for it: a task's 자세히, or 반복 자세히 on that occurrence's day
  // (the active series after a split, as TodayDoneFold does). From there 남은 일로 / 체크 해제 is already offered.
  const openItem = useMemo(
    () => (openTask ? (item: TodayTraceItem) => openTraceItem(item, { openTask, store, repeats }) : undefined),
    [openTask, store, repeats],
  );

  const sheet = <TodayDoneSheet trace={trace} pendingItems={partitioned.pendingItems} hasHeldNote={partitioned.hasHeldNote}
    close={closeSheet ?? (() => setOpen(false))} openItem={openItem} />;
  if (closeSheet) return sheet;
  if (!trace.count && !open) return null;
  const dotCount = Math.max(0, Math.min(trace.count, MAX_DOTS));
  const fillPct = dotCount * DOT_STEP_PCT;
  const ariaLabel = trace.count > 0 ? `오늘의 궤적 · 오늘 ${trace.count}개 끝냈어요` : '오늘의 궤적 · 오늘 끝낸 것';

  return (
    <div className={rw.scope + ' ' + rw.traceWrap + (wide ? ' ' + rw.traceWrapWide : '')} data-reward-trace-wrap="">
      <button
        type="button"
        className={rw.traceBar + (trace.kind === 'night' ? ' ' + rw.traceNight : '')}
        data-reward-trace={trace.kind}
        data-reward-count={trace.count}
        data-reward-pending={partitioned.pendingItems.length}
        data-reward-baseline={trace.baseline}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen(true)}
      >
        <div className={rw.trajRow}>
          <div className={rw.meterTrack} aria-hidden="true">
            <div className={rw.meterEmpty} />
            <div className={rw.meterFill} style={{ width: `${fillPct}%` }} />
            <div className={rw.meterDots}>
              {Array.from({ length: dotCount }, (_, i) => (
                <span key={i} className={rw.meterDot} style={{ left: `${(i + 1) * DOT_STEP_PCT}%` }} />
              ))}
            </div>
          </div>
          {trace.count > 0 && (
            <span className={rw.traceLabel} data-reward-trace-label="">
              <span>{trace.copy}</span>
              <span className={rw.traceChev} aria-hidden="true">
                ›
              </span>
            </span>
          )}
        </div>
      </button>
      {open && sheet}
    </div>
  );
}

/** 설정: '오늘의 최소선' (기본 3, 1~5 조절), 이 기기 설정(localStorage, DB 변경 없음). */
export function TodayBaselineSetting({ owner }: { owner: string }) {
  const [value, setValue] = useState(() => readTodayBaseline(rewardStorage(), owner));

  useEffect(() => {
    setValue(readTodayBaseline(rewardStorage(), owner));
  }, [owner]);

  const pick = (n: number) => {
    const saved = writeTodayBaseline(rewardStorage(), owner, n);
    setValue(saved);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TODAY_BASELINE_EVENT, { detail: saved }));
    }
  };

  return (
    <div className={rw.scope + ' ' + rw.baseSetting} data-reward-baseline-setting="">
      <div className={rw.baseHead}>
        <span className={rw.baseLabel}>오늘의 최소선</span>
        <span className={rw.baseVal}>{value}개</span>
      </div>
      <div className={rw.baseChoices} role="group" aria-label="오늘의 최소선">
        {BASELINE_OPTIONS.map(n => (
          <button
            key={n}
            type="button"
            className={rw.baseBtn}
            aria-pressed={value === n}
            data-reward-baseline-pick={n}
            onClick={() => pick(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
