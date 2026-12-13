'use client';
// r1-direct-time: expanded panel under '직접' — frequent times (last 30 days top 4 + next free slot)
// with live overlap status, folded '다른 시각' (06–23 then 00–05 hours + 00/15/30/45 mins + preview),
// and folded '숫자로 적기' numeric input that preserves invalid text on error.
import { useState } from 'react';
import {
  clashBusyText,
  DIRECT_HOURS,
  DIRECT_MINUTES,
  DIRECT_TIME_ERROR,
  findClashes,
  parseDirectTimeInput,
  type FrequentTimeSlot,
  type TimedSpan,
} from '../../../../lib/flow/task-unit/compute/when-direct';
import { minutesClock } from '../../../../lib/flow/task-unit/model/time-blocks';
import w from './WhenSheet.module.css';

export type DirectTimePickerProps = {
  frequent: readonly FrequentTimeSlot[];
  spans: readonly TimedSpan[];
  durationMin: number;
  selfTaskId?: string | null;
  selfSpanId?: string | null;
  currentValue?: string | null;
  onChoose: (time: string) => void;
  /** Test hooks for static/unit rendering. */
  initialMoreOpen?: boolean;
  initialTypeOpen?: boolean;
  initialHour?: number | null;
};

export function DirectTimePicker({
  frequent,
  spans,
  durationMin,
  selfTaskId,
  selfSpanId,
  currentValue,
  onChoose,
  initialMoreOpen = false,
  initialTypeOpen = false,
  initialHour = null,
}: DirectTimePickerProps) {
  const [moreOpen, setMoreOpen] = useState(initialMoreOpen || frequent.length === 0);
  const [hour, setHour] = useState<number | null>(initialHour);
  const [minute, setMinute] = useState<number>(0);
  const [typeOpen, setTypeOpen] = useState(initialTypeOpen);
  const [typed, setTyped] = useState(currentValue ?? '');
  const [typeErr, setTypeErr] = useState('');

  const applyTyped = () => {
    const mins = parseDirectTimeInput(typed);
    if (mins === null) {
      setTypeErr(DIRECT_TIME_ERROR);
      return;
    }
    setTypeErr('');
    onChoose(minutesClock(mins));
  };

  const previewMin = hour !== null ? hour * 60 + minute : null;
  const previewClashes = previewMin !== null ? findClashes(spans, previewMin, durationMin, selfTaskId, selfSpanId) : [];

  return (
    <div className={w.direct} data-when-direct="">
      {frequent.length > 0 && (
        <div className={w.subSec}>
          <span className={w.head}>자주 고른 시각</span>
          <div className={w.favs} role="group" aria-label="자주 고른 시각">
            {frequent.map(slot => {
              const clashes = findClashes(spans, slot.min, durationMin, selfTaskId, selfSpanId);
              const busy = clashBusyText(clashes);
              return (
                <button
                  key={slot.time}
                  type="button"
                  className={[w.fav, clashes.length > 0 && w.favWarn].filter(Boolean).join(' ') || undefined}
                  data-when-fav={slot.time}
                  data-when-fav-source={slot.source}
                  data-when-clash={clashes.length ? 'true' : undefined}
                  aria-label={`${slot.time}, ${busy}`}
                  onClick={() => onChoose(slot.time)}
                >
                  <b>{slot.time}</b>
                  <small>{busy}</small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className={w.subSec}>
        <button
          type="button"
          className={[w.chip, w.wide].filter(Boolean).join(' ') || undefined}
          data-when-more-time=""
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(o => !o)}
        >
          다른 시각
        </button>

        {moreOpen && (
          <div className={w.moreTime} data-when-more-panel="">
            <div className={w.hours} role="group" aria-label="시 고르기">
              {DIRECT_HOURS.map(h => {
                const hourClashes = findClashes(spans, h * 60, 60, selfTaskId, selfSpanId);
                return (
                  <button
                    key={h}
                    type="button"
                    className={[w.hourBtn, hourClashes.length > 0 && w.hourBusy].filter(Boolean).join(' ') || undefined}
                    data-when-hour={h}
                    aria-pressed={hour === h ? 'true' : 'false'}
                    aria-label={hourClashes.length ? `${h}시, ${hourClashes[0].title} 있음` : `${h}시`}
                    onClick={() => setHour(h)}
                  >
                    {h}시
                  </button>
                );
              })}
            </div>

            {previewMin !== null && (
              <>
                <div className={w.mins} role="group" aria-label="분 고르기">
                  {DIRECT_MINUTES.map(n => (
                    <button
                      key={n}
                      type="button"
                      className={w.minBtn}
                      data-when-min={n}
                      aria-pressed={minute === n ? 'true' : 'false'}
                      onClick={() => setMinute(n)}
                    >
                      {String(n).padStart(2, '0')}분
                    </button>
                  ))}
                </div>
                <div className={w.preview} data-when-time-preview="">
                  <p className={previewClashes.length ? w.previewBad : w.previewOk}>
                    <b>{minutesClock(previewMin)}</b> · {clashBusyText(previewClashes)}
                  </p>
                  <button
                    type="button"
                    className={[w.chip, w.primary].filter(Boolean).join(' ') || undefined}
                    data-when-time-set=""
                    onClick={() => onChoose(minutesClock(previewMin))}
                  >
                    정하기
                  </button>
                </div>
              </>
            )}

            <div className={w.typeRow}>
              <button
                type="button"
                className={w.link}
                data-when-type-toggle=""
                aria-expanded={typeOpen}
                onClick={() => setTypeOpen(o => !o)}
              >
                숫자로 적기 ▾
              </button>
            </div>

            {typeOpen && (
              <div className={w.custom} data-when-type-box="">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label="시간 직접 입력"
                  placeholder="14:05"
                  value={typed}
                  onChange={e => {
                    setTyped(e.target.value);
                    if (typeErr) setTypeErr('');
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                      e.preventDefault();
                      applyTyped();
                    }
                  }}
                />
                <button
                  type="button"
                  className={[w.chip, w.primary].filter(Boolean).join(' ') || undefined}
                  data-when-type-apply=""
                  onClick={applyTyped}
                >
                  확인
                </button>
              </div>
            )}
            {typeOpen && typeErr && (
              <p className={w.err} role="alert" data-when-type-error="">
                {typeErr}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
