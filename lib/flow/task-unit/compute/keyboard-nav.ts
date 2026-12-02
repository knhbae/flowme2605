// Pure keyboard navigation rules for today-v4 (preview accounts only, PC and tablet with a keyboard).
// Spec: GEMINI-REVIEW-KEYBOARD-NAV-20261126.md ("추천 규칙" & "총괄 판단").
import { addDays } from './dates';
import { isImeComposing, type ImeEventLike } from './line-input';
import { bucketLabel, isBucketEmpty, type V4BucketGroup, type V4Row } from './today-v4';
import { periodStart } from './workspace';

export { isImeComposing, type ImeEventLike };

export type NavStopKind =
  | 'task'
  | 'today-spacer'
  | 'empty-day'
  | 'period'
  | 'folded-period'
  | 'folded-empty-days'
  | 'folded-months'
  | 'bucket-folded'
  | 'bucket-open'
  | 'bucket-empty'
  | 'bucket-write';

export type NavStop = {
  /** Unique identifier in current screen order. */
  id: string;
  kind: NavStopKind;
  /** True when the stop is a folded row (multi-day, multi-month, folded period, collapsed non-empty bucket). */
  folded: boolean;
  /** True when ← can collapse this stop (or its enclosing expanded run/group/bucket/period). */
  collapsible: boolean;
  /** True when Enter or typing starts a write line in place at a single unambiguous target. */
  singleTarget: boolean;
  /** Target block key (e.g. "day/2026-11-27", "week/2026-11-30", "month/2027-01-01") when singleTarget is true. */
  targetKey?: string;
  /** True when Ctrl/Cmd+↑↓ stops here (section heads and start of task sections). */
  sectionStart: boolean;
  /** Optional collapse target id (empty run range, bucket group range, bucket month, or 'periods'). */
  collapseId?: string;
  /** Optional faint right-side hint shown inside the row's fixed height when stopped. */
  hint?: string;
};

export const TODAY_SPACER_HINT = '오늘(폴더 없이)';
export const FOLDED_ROW_HINT = 'Enter로 펼치기';

/** Faint right-side hint for a single empty day stop (e.g. "입력해 27일에 쓰기"). */
export function emptyDayNavHint(date: string): string {
  return `입력해 ${Number(date.slice(8))}일에 쓰기`;
}

/** Faint right-side hint for a period write row (e.g. "입력해 이번 주 안에 쓰기", "입력해 다음 주 안에 쓰기"). */
export function periodNavHint(label: string): string {
  return `입력해 ${label} 쓰기`;
}

/** Faint right-side hint for an empty single month bucket (e.g. "입력해 1월 안에 쓰기"). */
export function bucketEmptyNavHint(month: string): string {
  return `입력해 ${Number(month.slice(5, 7))}월 안에 쓰기`;
}

export type NavKeyEvent = {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  composing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
};

export type NavKeyOptions = {
  /** True when focus is inside a task/memo textarea rather than a non-textarea nav stop button. */
  inTextarea?: boolean;
  /** Inside a textarea: caret is on the first visual row (↑ may leave). */
  atTopEdge?: boolean;
  /** Inside a textarea: caret is on the last visual row (↓ may leave). */
  atBottomEdge?: boolean;
  /** True when a modal dialog/sheet/popup is open and owns keyboard input. */
  modalOpen?: boolean;
  /** True when the store is read-only (writing disabled, navigation & expand/collapse still allowed). */
  readOnly?: boolean;
};

export type NavAction =
  | { kind: 'none' }
  | { kind: 'move'; dir: -1 | 1 }
  | { kind: 'section-jump'; dir: -1 | 1 }
  | { kind: 'expand' }
  | { kind: 'collapse' }
  | { kind: 'start-write'; initialChar?: string };

/** True when an IME composition is active (isComposing, tracked composition state, or keyCode 229). */
export function isNavComposing(e: Pick<NavKeyEvent, 'isComposing' | 'composing' | 'keyCode'>): boolean {
  return isImeComposing(e, !!e.composing);
}

/** All editable line/memo textareas (regular tasks and repeat occurrences) traversed by ↑↓ keyboard nav. */
export const LINE_FIELD_SELECTOR =
  'textarea[data-tu-title], textarea[aria-label="메모"], textarea[data-v4-repeat-title], textarea[data-v4-repeat-memo]';

/** Non-editable group/header buttons (folder heads, repeat heads, day heads, fold toggles) that ↑↓ should bridge across. */
export const HEADER_BRIDGE_SELECTOR = [
  '[data-v4-folder-head]',
  '[data-v4-folder-fold]',
  'section[data-tu-folder] [data-tu-folder-target] button',
  '[data-v4-repeat-fold]',
  '[data-tu-repeat-card] > h3 button',
  'h2[data-tu-date] > button',
  '[data-v4-today-done-toggle]',
  '[data-v4-tomorrow]',
].join(', ');

/** True when a focused element is a non-editable nav stop or block header button (never counts as "being written"). */
export function isNavHeadFocus(el: EventTarget | { closest?: (selector: string) => unknown } | null | undefined): boolean {
  if (!el || typeof el !== 'object') return false;
  const maybe = el as { closest?: (selector: string) => unknown };
  return typeof maybe.closest === 'function' && !!maybe.closest('h2[data-tu-date] > button, [data-v4-nav-stop]');
}

/**
 * Relative document order of `candidate` compared to `anchor`:
 * +1 when `candidate` follows `anchor`, -1 when `candidate` precedes `anchor`, 0 when same/contained/disconnected.
 */
export function compareNodeOrder(
  anchor: { compareDocumentPosition?: (other: unknown) => number },
  candidate: unknown,
): -1 | 0 | 1 {
  if (typeof anchor.compareDocumentPosition !== 'function') return 0;
  const pos = anchor.compareDocumentPosition(candidate);
  // DOCUMENT_POSITION_FOLLOWING = 4, DOCUMENT_POSITION_CONTAINED_BY = 16
  if ((pos & 4) !== 0 && (pos & 16) === 0) return 1;
  // DOCUMENT_POSITION_PRECEDING = 2, DOCUMENT_POSITION_CONTAINS = 8
  if ((pos & 2) !== 0 && (pos & 8) === 0) return -1;
  return 0;
}

/**
 * Given relative document orders (-1 before, 0 same, +1 after) of visible stops/fields compared to a focused header,
 * returns the index of the nearest stop/field in direction `dir` (-1 for ↑, +1 for ↓), or null at the boundary.
 */
export function adjacentIndexByOrder(orders: readonly number[], dir: -1 | 1): number | null {
  if (dir === 1) {
    for (let i = 0; i < orders.length; i++) {
      if (orders[i] > 0) return i;
    }
    return null;
  }
  for (let i = orders.length - 1; i >= 0; i--) {
    if (orders[i] < 0) return i;
  }
  return null;
}

/** Section-jump (Ctrl/Cmd+↑↓) target index from a focused header using relative document orders. */
export function sectionJumpIndexByOrder(
  stops: readonly NavStop[],
  orders: readonly number[],
  dir: -1 | 1,
): number | null {
  if (dir === 1) {
    for (let i = 0; i < orders.length; i++) {
      if (orders[i] > 0 && stops[i]?.sectionStart) return i;
    }
    return null;
  }
  for (let i = orders.length - 1; i >= 0; i--) {
    if (orders[i] < 0 && stops[i]?.sectionStart) return i;
  }
  return null;
}

/**
 * Pure key dispatcher for today-v4 keyboard navigation:
 * - IME composing: ↑↓←→ and other keys do nothing.
 * - Ctrl/Cmd+↑↓: jumps between section heads and task sections (from textareas or stop buttons).
 * - ↑↓: moves through visible stops in screen order (leaving a textarea only from its edge row).
 * - Folded rows: typing is ignored; Enter or → expands; ← collapses when open/expanded.
 * - Single-target rows: Enter or typing starts a write line in place.
 */
export function decideNavKey(e: NavKeyEvent, stop: NavStop, opts: NavKeyOptions = {}): NavAction {
  if (e.defaultPrevented || opts.modalOpen) return { kind: 'none' };

  // IME guard: while composing, ↑↓, ←, → (and other keys) do nothing here.
  if (isNavComposing(e)) return { kind: 'none' };

  // Ctrl/Cmd+↑↓ jumps between section heads and task sections.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    if (e.key === 'ArrowUp') return { kind: 'section-jump', dir: -1 };
    if (e.key === 'ArrowDown') return { kind: 'section-jump', dir: 1 };
    return { kind: 'none' };
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return { kind: 'none' };

  // Inside a task/memo textarea: only plain ↑/↓ at visual edge leave the field.
  if (opts.inTextarea) {
    if (e.shiftKey) return { kind: 'none' };
    if (e.key === 'ArrowUp' && opts.atTopEdge !== false) return { kind: 'move', dir: -1 };
    if (e.key === 'ArrowDown' && opts.atBottomEdge !== false) return { kind: 'move', dir: 1 };
    return { kind: 'none' };
  }

  // On a non-textarea writable/folded stop button:
  if (!e.shiftKey) {
    if (e.key === 'ArrowUp') return { kind: 'move', dir: -1 };
    if (e.key === 'ArrowDown') return { kind: 'move', dir: 1 };
    if (e.key === 'ArrowRight') return stop.folded ? { kind: 'expand' } : { kind: 'none' };
    if (e.key === 'ArrowLeft') return stop.collapsible ? { kind: 'collapse' } : { kind: 'none' };
    if (e.key === 'Enter') {
      if (stop.folded) return { kind: 'expand' };
      if (stop.singleTarget && !opts.readOnly) return { kind: 'start-write' };
      return { kind: 'none' };
    }
  }

  // Printable character typing: ignored on folded rows; starts write line in place on single-target rows.
  if (e.key.length === 1) {
    if (stop.folded) return { kind: 'none' };
    if (stop.singleTarget && !opts.readOnly) {
      if (e.key === ' ') return { kind: 'start-write' };
      return { kind: 'start-write', initialChar: e.key };
    }
  }

  return { kind: 'none' };
}

/** Next stop index for plain ↑ (-1) or ↓ (+1), or null at the list boundary. */
export function nextStopIndex(stops: readonly NavStop[], currentIndex: number, dir: -1 | 1): number | null {
  if (currentIndex < 0 || currentIndex >= stops.length) return null;
  const next = currentIndex + dir;
  return next >= 0 && next < stops.length ? next : null;
}

/** Next section-head or task-section start index for Ctrl/Cmd+↑ (-1) or Ctrl/Cmd+↓ (+1). */
export function sectionJumpIndex(stops: readonly NavStop[], currentIndex: number, dir: -1 | 1): number | null {
  if (currentIndex < 0 || currentIndex >= stops.length) return null;
  if (dir === 1) {
    for (let i = currentIndex + 1; i < stops.length; i++) {
      if (stops[i].sectionStart) return i;
    }
    return null;
  }
  for (let i = currentIndex - 1; i >= 0; i--) {
    if (stops[i].sectionStart) return i;
  }
  return null;
}

export type SampleLayoutInput = {
  today: string;
  phone: boolean;
  displayRows: readonly (V4Row | V4BucketGroup)[];
  hasFold: boolean;
  foldOpen: boolean;
  foldWeekTasks?: readonly string[];
  foldMonthTasks?: readonly string[];
  dayTasks: (date: string) => readonly string[];
  periodTasks: (unit: 'week' | 'month', date: string) => readonly string[];
  expandedEmpty?: ReadonlySet<string>;
  openBuckets?: ReadonlySet<string>;
  expandedBucketMonths?: ReadonlySet<string>;
};

/**
 * Pure reference builder for the visible writable stop list in screen order from a V4 layout.
 * Mirrors the DOM order rendered by V4Days for unit testing and verification.
 */
export function collectLayoutStops(input: SampleLayoutInput): NavStop[] {
  const {
    today, phone, displayRows, hasFold, foldOpen,
    foldWeekTasks = [], foldMonthTasks = [],
    dayTasks, periodTasks,
    expandedEmpty = new Set<string>(),
    openBuckets = new Set<string>(),
    expandedBucketMonths = new Set<string>(),
  } = input;
  const stops: NavStop[] = [];
  const thisWeek = periodStart('week', today);
  const nextWeek = addDays(thisWeek, 7);
  const thisWeekKey = 'week/' + thisWeek;
  const nextWeekKey = 'week/' + nextWeek;
  const hasNextWeekRow = displayRows.some(r => r.kind === 'period' && r.key === nextWeekKey);

  const pushEmptyNextWeek = () => {
    stops.push({
      id: 'period/' + nextWeekKey,
      kind: 'period',
      folded: false,
      collapsible: false,
      singleTarget: true,
      targetKey: nextWeekKey,
      sectionStart: true,
      hint: periodNavHint('다음 주 안에'),
    });
  };

  const pushPeriodFold = () => {
    if (!hasFold) {
      stops.push({
        id: 'period/' + thisWeekKey,
        kind: 'period',
        folded: false,
        collapsible: false,
        singleTarget: true,
        targetKey: thisWeekKey,
        sectionStart: true,
        hint: periodNavHint('이번 주 안에'),
      });
      return;
    }
    if (!foldOpen) {
      stops.push({
        id: 'periods',
        kind: 'folded-period',
        folded: true,
        collapsible: false,
        singleTarget: false,
        sectionStart: true,
        collapseId: 'periods',
        hint: FOLDED_ROW_HINT,
      });
      return;
    }
    stops.push({
      id: 'period/' + thisWeekKey,
      kind: 'period',
      folded: false,
      collapsible: true,
      singleTarget: true,
      targetKey: thisWeekKey,
      sectionStart: true,
      collapseId: 'periods',
      hint: periodNavHint('이번 주 안에'),
    });
    for (const id of foldWeekTasks) {
      stops.push({ id: 'task/' + id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false });
    }
    if (foldMonthTasks.length > 0) {
      stops.push({
        id: 'period/month-this',
        kind: 'period',
        folded: false,
        collapsible: true,
        singleTarget: true,
        targetKey: 'month/this',
        sectionStart: true,
        collapseId: 'periods',
        hint: periodNavHint('이번 달 안에'),
      });
      for (const id of foldMonthTasks) {
        stops.push({ id: 'task/' + id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false });
      }
    }
  };

  const pushDayTasks = (date: string) => {
    const ids = dayTasks(date);
    ids.forEach((id, idx) => {
      stops.push({
        id: 'task/' + id,
        kind: 'task',
        folded: false,
        collapsible: false,
        singleTarget: false,
        sectionStart: idx === 0,
      });
    });
  };

  const pushTodaySpacer = () => {
    stops.push({
      id: 'today-spacer',
      kind: 'today-spacer',
      folded: false,
      collapsible: false,
      singleTarget: true,
      targetKey: 'day/' + today,
      sectionStart: dayTasks(today).length === 0,
      hint: TODAY_SPACER_HINT,
    });
  };

  for (const row of displayRows) {
    if (row.kind === 'day') {
      const isToday = row.date === today;
      if (isToday && !phone) pushPeriodFold();
      if (!hasNextWeekRow && row.date === nextWeek) pushEmptyNextWeek();
      pushDayTasks(row.date);
      if (isToday) {
        if (phone) pushPeriodFold();
        pushTodaySpacer();
      }
    } else if (row.kind === 'period') {
      const label = row.unit === 'week' ? '다음 주 안에' : `${Number(row.date.slice(5, 7))}월 안에`;
      stops.push({
        id: 'period/' + row.key,
        kind: 'period',
        folded: false,
        collapsible: false,
        singleTarget: true,
        targetKey: row.key,
        sectionStart: true,
        hint: periodNavHint(label),
      });
      for (const id of periodTasks(row.unit === 'month' ? 'month' : 'week', row.date)) {
        stops.push({ id: 'task/' + id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false });
      }
    } else if (row.kind === 'empty') {
      if (!phone || row.dates.length === 1) {
        const d = row.dates[0];
        if (!hasNextWeekRow && d === nextWeek) pushEmptyNextWeek();
        stops.push({
          id: 'empty/' + d,
          kind: 'empty-day',
          folded: false,
          collapsible: false,
          singleTarget: true,
          targetKey: 'day/' + d,
          sectionStart: false,
          hint: emptyDayNavHint(d),
        });
      } else {
        const rangeKey = row.dates[0] + '..' + row.dates[row.dates.length - 1];
        const isExp = row.dates.some(d => expandedEmpty.has(d));
        if (!isExp) {
          if (!hasNextWeekRow && row.dates.includes(nextWeek)) pushEmptyNextWeek();
          stops.push({
            id: 'empty-run/' + rangeKey,
            kind: 'folded-empty-days',
            folded: true,
            collapsible: false,
            singleTarget: false,
            sectionStart: false,
            collapseId: rangeKey,
            hint: FOLDED_ROW_HINT,
          });
        } else {
          for (const d of row.dates) {
            if (!hasNextWeekRow && d === nextWeek) pushEmptyNextWeek();
            stops.push({
              id: 'empty/' + d,
              kind: 'empty-day',
              folded: false,
              collapsible: true,
              singleTarget: true,
              targetKey: 'day/' + d,
              sectionStart: false,
              collapseId: rangeKey,
              hint: emptyDayNavHint(d),
            });
          }
        }
      }
    } else if (row.kind === 'bucket-group') {
      const first = row.buckets[0], last = row.buckets[row.buckets.length - 1];
      const rangeKey = first.month + '..' + last.month;
      stops.push({
        id: 'bucket-group/' + rangeKey,
        kind: 'folded-months',
        folded: true,
        collapsible: false,
        singleTarget: false,
        sectionStart: true,
        collapseId: rangeKey,
        hint: FOLDED_ROW_HINT,
      });
    } else if (row.kind === 'bucket') {
      const hasAny = !isBucketEmpty(row);
      const isOpen = openBuckets.has(row.month) && hasAny;
      const fromGroup = expandedBucketMonths.has(row.month);
      if (!hasAny) {
        stops.push({
          id: 'bucket/' + row.month,
          kind: 'bucket-empty',
          folded: false,
          collapsible: fromGroup,
          singleTarget: true,
          targetKey: 'month/' + row.month,
          sectionStart: true,
          collapseId: fromGroup ? 'bucket-group:' + row.month : undefined,
          hint: bucketEmptyNavHint(row.month),
        });
      } else if (!isOpen) {
        stops.push({
          id: 'bucket/' + row.month,
          kind: 'bucket-folded',
          folded: true,
          collapsible: false,
          singleTarget: false,
          sectionStart: true,
          collapseId: row.month,
          hint: FOLDED_ROW_HINT,
        });
      } else {
        stops.push({
          id: 'bucket/' + row.month,
          kind: 'bucket-open',
          folded: false,
          collapsible: true,
          singleTarget: false,
          sectionStart: true,
          collapseId: row.month,
          hint: bucketLabel(row, today),
        });
        if (row.hasMonthBlock && row.monthHasContent) {
          for (const id of periodTasks('month', row.month)) {
            stops.push({ id: 'task/' + id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false });
          }
        }
        for (const ws of row.weeks) {
          for (const id of periodTasks('week', ws)) {
            stops.push({ id: 'task/' + id, kind: 'task', folded: false, collapsible: false, singleTarget: false, sectionStart: false });
          }
        }
        for (const d of row.days) pushDayTasks(d);
        stops.push({
          id: 'bucket-add/' + row.month,
          kind: 'bucket-write',
          folded: false,
          collapsible: true,
          singleTarget: true,
          targetKey: 'month/' + row.month,
          sectionStart: false,
          collapseId: row.month,
          hint: bucketEmptyNavHint(row.month),
        });
      }
    }
  }

  return stops;
}
