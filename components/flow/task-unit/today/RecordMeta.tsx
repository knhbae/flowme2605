'use client';
import { useEffect, useState } from 'react';
import { formatRecordMeta, type RecordPrior, type RecordView } from '../../../../lib/flow/task-unit/compute/record-kind';

/**
 * Compact preview record meta line (e.g. "35% · 3일째", "10/30분 · ▶ 0:05").
 * While a timer is running (`view.timerStartedAt != null`), ticks once per second inside this
 * leaf component only so the surrounding day/repeat list does not re-render.
 */
export function RecordMeta({
  view,
  prior = null,
  as = 'span',
  className,
  now: nowProp,
}: {
  view: RecordView;
  prior?: RecordPrior | null;
  as?: 'span' | 'div';
  className?: string;
  /** Optional fixed timestamp for deterministic rendering; defaults to live clock while ticking. */
  now?: number;
}) {
  const startedAt = view.timerStartedAt ?? null;
  const [tickNow, setTickNow] = useState(() => nowProp ?? Date.now());
  useEffect(() => {
    if (startedAt == null || nowProp !== undefined) return;
    setTickNow(Date.now());
    const tick = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [startedAt, nowProp]);
  const currentNow = nowProp ?? (startedAt != null ? (tickNow < startedAt ? Date.now() : tickNow) : undefined);
  const text = formatRecordMeta(view, prior, currentNow);
  if (!text) return null;
  if (as === 'div') return <div className={className} data-v4-record-meta="">{text}</div>;
  return <span className={className} data-v4-record-meta="">{text}</span>;
}
