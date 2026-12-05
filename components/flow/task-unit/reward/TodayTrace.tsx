'use client';
// 보상 장치 v1 (2026-12-05): 오늘의 궤적 막대 + '오늘 끝낸 것' 시트 + 설정 '오늘의 최소선' (1~5).
// 목업: reward-mockup-v1.html ①~⑥. 점수·%·빨강 경고 없음. '오늘 마감' 버튼은 이번 v1에 넣지 않는다.
import { useEffect, useMemo, useState } from 'react';
import {
  computeTodayTrace,
  kstHourOf,
  MAX_TODAY_BASELINE,
  MIN_TODAY_BASELINE,
  readTodayBaseline,
  rewardStorage,
  writeTodayBaseline,
  type TodayTraceSummary,
} from '../../../../lib/flow/task-unit/compute/reward';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { D4Sheet } from '../today/D4Parts';
import rw from './Reward.module.css';

/** Dispatched when the user adjusts '오늘의 최소선' in Settings so TodayTraceBar updates at once. */
export const TODAY_BASELINE_EVENT = 'flowme:reward-baseline-change';

const BASELINE_OPTIONS = Array.from(
  { length: MAX_TODAY_BASELINE - MIN_TODAY_BASELINE + 1 },
  (_, i) => MIN_TODAY_BASELINE + i,
);

/** '오늘 끝낸 것' 시트 (목업 ⑥). 완료 목록과 요약만 보여 주며 '오늘 마감' 버튼은 두지 않는다. */
export function TodayDoneSheet({ trace, close }: { trace: TodayTraceSummary; close: () => void }) {
  return (
    <D4Sheet title="오늘 끝낸 것" close={close}>
      <div className={rw.scope} data-reward-sheet="">
        <p className={rw.sheetSub} data-reward-sheet-sub="">
          {trace.sheetSub}
        </p>
        {trace.items.length === 0 ? (
          <p className={rw.sheetEmpty} data-reward-sheet-empty="">
            아직 기록된 완료가 없어요
          </p>
        ) : (
          <ul className={rw.sheetList} data-reward-sheet-list="">
            {trace.items.map(item => (
              <li key={item.key} className={rw.sheetItem} data-reward-sheet-item={item.key}>
                <span className={rw.sheetLeft}>
                  <span className={rw.sheetDot} aria-hidden="true" />
                  <span className={rw.sheetTitle}>{item.title}</span>
                </span>
                {item.rightLabel && <span className={rw.sheetRight}>{item.rightLabel}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </D4Sheet>
  );
}

/** 오늘 화면 날짜 줄 바로 아래 1줄 요약 + 진행 막대 + 링 점 (목업 ①~⑤). 탭하면 '오늘 끝낸 것' 시트가 열린다. */
export function TodayTraceBar({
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
}: {
  owner: string;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  timeBlocks?: readonly TuTimeBlock[];
  today: string;
  paused?: ReadonlySet<string>;
  wide?: boolean;
  /** Optional KST hour override (0..23) for deterministic tests. */
  hour?: number;
  /** Optional baseline override (1..5) for deterministic tests. */
  baseline?: number;
}) {
  const [storedBaseline, setStoredBaseline] = useState(() => readTodayBaseline(rewardStorage(), owner));
  const [liveHour, setLiveHour] = useState(() => hour ?? kstHourOf());
  const [open, setOpen] = useState(false);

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
  const trace = useMemo(
    () =>
      computeTodayTrace({
        tasks,
        repeats,
        occurrences,
        timeBlocks,
        today,
        baseline: effectiveBaseline,
        hour: hour ?? liveHour,
        paused,
      }),
    [tasks, repeats, occurrences, timeBlocks, today, effectiveBaseline, hour, liveHour, paused],
  );

  const fillClass =
    rw.meterFill +
    (trace.barTone === 'calm' ? ' ' + rw.meterCalm : trace.barTone === 'soft' ? ' ' + rw.meterSoft : '');
  const ringClass =
    rw.ringDot +
    (trace.ringState === 'closed'
      ? ' ' + rw.ringClosed
      : trace.ringState === 'overflow'
        ? ' ' + rw.ringOverflow
        : '');
  const strongCopy = trace.kind === 'reached' || trace.kind === 'overflow';

  return (
    <div className={rw.scope + ' ' + rw.traceWrap + (wide ? ' ' + rw.traceWrapWide : '')} data-reward-trace-wrap="">
      <button
        type="button"
        className={rw.traceBar + (trace.kind === 'night' ? ' ' + rw.traceNight : '')}
        data-reward-trace={trace.kind}
        data-reward-count={trace.count}
        data-reward-baseline={trace.baseline}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`오늘의 궤적 · ${trace.count}개 / 최소선 ${trace.baseline}개 · ${trace.copy}`}
        onClick={() => setOpen(true)}
      >
        <div className={rw.traceTop}>
          <div className={rw.traceLeft}>
            <span className={rw.traceNum + (trace.count === 0 ? ' ' + rw.traceNumMuted : '')}>
              {trace.count} / {trace.baseline}
            </span>
            <span className={rw.traceCopy + (strongCopy ? ' ' + rw.traceCopyStrong : '')}>{trace.copy}</span>
          </div>
          <span className={rw.traceChev} aria-hidden="true">
            ›
          </span>
        </div>
        <div className={rw.meterRow} aria-hidden="true">
          <div className={rw.meterTrack}>
            <div className={fillClass} style={{ width: `${trace.barWidth}%` }} />
            <span className={rw.meterTick} />
          </div>
          <span className={ringClass} data-reward-ring={trace.ringState}>
            {(trace.ringState === 'closed' || trace.ringState === 'overflow') && (
              <svg className={rw.ringCheck} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 6.3 5 8.8 9.5 3.6" />
              </svg>
            )}
          </span>
        </div>
      </button>
      {open && <TodayDoneSheet trace={trace} close={() => setOpen(false)} />}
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
