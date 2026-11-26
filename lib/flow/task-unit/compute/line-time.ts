// The small part of the PC time grid rules that a list line needs (its time label). TuLine is on the first load, so it
// imports only this file; the rest of the grid rules (time-grid.ts) load with the preview-only PcTimePanel.
import { goalKind } from '../model/goal';
import { readExtra, readGoal } from '../model/task-extra';

export const DAY_MINUTES = 24 * 60;

/** Parses "HH:MM" or "HH:MM:SS" (00:00..24:00) into minutes from midnight, or null if invalid. */
export function parseTimeMinutes(time: string | null | undefined): number | null {
  if (!time) return null;
  const m = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(time.trim());
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh === 24 && mm === 0) return DAY_MINUTES;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/** Formats minutes from midnight (0..1440) as "HH:MM" ("24:00" at 1440). */
export function formatTimeMinutes(minutes: number): string {
  const clamped = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

/**
 * Parses human-written duration text from `own_values.duration` into positive integer minutes.
 * Accepts "30분", "1시간", "2시간", "1시간 30분", "1.5시간", "45"; returns null for unparseable text like "한참".
 */
export function parseDurationMinutes(text: string | null | undefined): number | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const hm = /^(\d+(?:\.\d+)?)\s*시간(?:\s*(\d+)\s*분)?$/.exec(trimmed);
  if (hm) {
    const total = Math.round(Number(hm[1]) * 60) + (hm[2] ? Number(hm[2]) : 0);
    return Number.isFinite(total) && total > 0 ? total : null;
  }
  const mOnly = /^(\d+)\s*분$/.exec(trimmed);
  if (mOnly) {
    const total = Number(mOnly[1]);
    return Number.isFinite(total) && total > 0 ? total : null;
  }
  const plain = /^(\d+)$/.exec(trimmed);
  if (plain) {
    const total = Number(plain[1]);
    return Number.isFinite(total) && total > 0 ? total : null;
  }
  return null;
}

export type DurationInfo =
  | { kind: 'goal'; minutes: number; label: string }
  | { kind: 'duration'; minutes: number; raw: string }
  | { kind: 'unknown'; raw: string | null };

/**
 * Resolves a task's effective duration from `own_values`:
 * 1. Time goal (`분` or `시간`) takes precedence and shows `목표 N분`/`목표 N시간`.
 * 2. Parseable `own_values.duration` supplies its duration in minutes.
 * 3. Otherwise unknown (`raw` keeps any unparseable text like "한참" for display in the popover).
 */
export function readTaskDuration(ownValues: unknown): DurationInfo {
  const goal = readGoal(ownValues);
  if (goal && goalKind(goal) === 'time') {
    const minutes = goal.unit === '시간' ? Math.round(goal.target * 60) : Math.round(goal.target);
    if (Number.isFinite(minutes) && minutes > 0) {
      return { kind: 'goal', minutes, label: `목표 ${goal.target}${goal.unit}` };
    }
  }
  const raw = readExtra(ownValues).duration ?? null;
  const parsed = parseDurationMinutes(raw);
  if (parsed !== null && raw !== null) {
    return { kind: 'duration', minutes: parsed, raw };
  }
  return { kind: 'unknown', raw };
}

/**
 * Preview-only line time label:
 * - with a known duration or time goal (not passing 24:00): "09:00–10:00" (en-dash);
 * - without one (or unparseable text like "한참"): "12:30".
 */
export function formatLineTimeLabel(doTime: string | null | undefined, ownValues: unknown): string | null {
  const startMin = parseTimeMinutes(doTime);
  if (startMin === null) return null;
  const start = formatTimeMinutes(startMin);
  const info = readTaskDuration(ownValues);
  if (info.kind !== 'unknown' && startMin + info.minutes <= DAY_MINUTES) {
    return `${start}–${formatTimeMinutes(startMin + info.minutes)}`;
  }
  return start;
}
