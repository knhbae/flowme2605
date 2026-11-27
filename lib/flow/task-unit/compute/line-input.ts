// 줄 쓰기 v2.1 (11/24, approved 09:17): the rules of the line being written, shared by today (D4) and later 계획 만들기.
// Mockup planning/20261117-talk/style-mockup/line-input-v2.html (v2.1); brief LINE-INPUT-v2-NOTES-20261124.md §8.
// A line is a task unless something is chosen; the buttons above the keyboard change the line itself.
import { addDays, startOfWeek, weekday } from './dates';

export type LineKind = 'task' | 'sub' | 'memo';
/** Where the line being written sits. */
export type LineSlot = {
  kind: LineKind;
  /** A task right above it in the same list: → 하위로 and 메모 attach the line to it. */
  above: boolean;
  /** The title of the folder the line writes into, when there is one. */
  folder: string | null;
  /** The line left its folder by an Enter on the empty line ("폴더 없이 할 일 쓰기"). */
  leftFolder?: boolean;
  /** The line's task has sub-tasks of its own, so it cannot become a sub-task or a memo. */
  hasChildren?: boolean;
};
export type BoardKey = 'sub' | 'up' | 'memo' | 'task' | 'folder' | 'date' | 'repeat' | 'more';

/** The hint in the empty line: where it writes. */
export function linePlaceholder(s: LineSlot): string {
  if (s.kind === 'sub') return '하위 할 일';
  if (s.kind === 'memo') return '메모';
  if (s.folder) return s.folder + (s.above ? '에 다음 할 일' : '에 할 일 쓰기');
  if (s.leftFolder) return '폴더 없이 할 일 쓰기';
  return s.above ? '다음 할 일' : '할 일 쓰기';
}
/**
 * The buttons above the keyboard for this line, in order; 완료 always comes after them. 더 보기 (11/24 19:5x, approved)
 * opens 자세히 for the line's task, so a memo line has none.
 */
export function boardKeys(s: LineSlot): BoardKey[] {
  if (s.kind === 'memo') return ['task'];
  if (s.kind === 'sub') return ['up', 'memo', 'date', 'more'];
  const keys: BoardKey[] = [];
  if (s.above && !s.hasChildren) keys.push('sub', 'memo');
  keys.push('folder', 'date', 'repeat', 'more');
  return keys;
}
/** One row (with 완료, four cells at most) for three choices or fewer; two rows otherwise. */
export function boardRows(choices: number): 1 | 2 { return choices <= 3 ? 1 : 2; }
/** Columns: every cell in one row; in two rows three columns, or more so the board never takes a third row (7 cells → 4). */
export function boardColumns(choices: number): number {
  const cells = choices + 1;
  return boardRows(choices) === 1 ? cells : Math.max(3, Math.ceil(cells / 2));
}
/**
 * The keys a physical keyboard uses on the line being written (11/24 19:3x feedback, rules by the orchestrator): shown on
 * the buttons of the board under the line. Ctrl+. moves to the board (←→↑↓, Enter), Esc goes back to the text.
 */
export function keyHints(mac: boolean): Partial<Record<BoardKey | 'done', string>> {
  const mod = mac ? '⌘' : 'Ctrl+';
  return { sub: 'Tab', up: '⇧Tab', memo: mod + 'M', task: mod + 'M', done: 'Esc' };
}
export type ImeEventLike = {
  isComposing?: boolean;
  keyCode?: number;
  which?: number;
  key?: string;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
    which?: number;
  };
};

/**
 * True while an IME composition is active on the event or tracked field state:
 * checks tracked `composing`, `isComposing` (DOM or React `nativeEvent`), `keyCode === 229`, or `key === 'Process'`.
 */
export function isImeComposing(event?: ImeEventLike | null, composing = false): boolean {
  if (composing) return true;
  if (!event) return false;
  const native = event.nativeEvent;
  return Boolean(
    event.isComposing
    || native?.isComposing
    || event.keyCode === 229
    || native?.keyCode === 229
    || event.which === 229
    || native?.which === 229
    || event.key === 'Process',
  );
}

/**
 * Removes a single '\n' only when the character at the recorded `index` is literally '\n',
 * adjusting selection bounds. Returns null when uncertain so user text or earlier newlines are never touched.
 */
export function removeNewlineAt(
  text: string,
  index: number | null,
  selectionStart: number,
  selectionEnd: number,
): { text: string; selectionStart: number; selectionEnd: number } | null {
  if (index === null || index < 0 || index >= text.length || text[index] !== '\n') return null;
  const nextStart = selectionStart > index ? selectionStart - 1 : selectionStart;
  const nextEnd = selectionEnd > index ? selectionEnd - 1 : selectionEnd;
  return {
    text: text.slice(0, index) + text.slice(index + 1),
    selectionStart: nextStart,
    selectionEnd: Math.max(nextStart, nextEnd),
  };
}

export type ShortcutKey = { key: string; code?: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
export type LineShortcut = 'sub' | 'up' | 'memo' | 'board' | 'close-panel' | 'done' | 'stay';
/**
 * What a key does on the line being written: Tab → 하위로 (where offered), Shift+Tab ← 위로 (a 하위 or 메모 line), Ctrl/⌘+M
 * 메모 ↔ 할 일, Ctrl/⌘+. onto the board, Esc closes an open panel, else 완료. Tab never leaves the line ('stay'). Null:
 * the key is the line's or the browser's.
 */
export function lineShortcut(e: ShortcutKey, s: { kind: LineKind; canSub: boolean; panelOpen: boolean }): LineShortcut | null {
  const mod = !!(e.ctrlKey || e.metaKey);
  if (e.key === 'Tab' && !mod && !e.altKey) return e.shiftKey ? (s.kind !== 'task' ? 'up' : 'stay') : s.canSub ? 'sub' : 'stay';
  if (mod && !e.altKey && !e.shiftKey && (e.code === 'KeyM' || e.key === 'm' || e.key === 'M')) return 'memo';
  if (mod && !e.altKey && (e.code === 'Period' || e.key === '.')) return 'board';
  if (e.key === 'Escape' && !mod && !e.altKey) return s.panelOpen ? 'close-panel' : 'done';
  return null;
}
/** Labels keep their words together at large text (no-break spaces). */
export const BOARD_LABEL: Record<BoardKey, string> = {
  sub: '→ 하위로', up: '← 위로', memo: '메모', task: '할 일로', folder: '폴더', date: '날짜', repeat: '반복', more: '더 보기',
};
/** Enter on an empty line goes one step out: 하위 · 메모 → 할 일, a folder's line → out of the folder, then writing ends. */
export function emptyEnter(s: LineSlot): 'to-task' | 'leave-folder' | 'finish' {
  if (s.kind !== 'task') return 'to-task';
  return s.folder ? 'leave-folder' : 'finish';
}
/** The short notice when an empty Enter steps out. */
export const OUT_NOTICE = { 'to-task': '할 일로 나왔어요', 'leave-folder': '폴더 밖으로 나왔어요' } as const;

type When = { do_unit: string; do_date: string | null };
const WEEKDAY = '월화수목금토일';
const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8));
/** The small value under 날짜: 오늘 · 내일 · 11/26(목) · 이번 주 · 다음 주 · 12월 · 날짜 없음. */
export function dateValue(when: When, today: string): string {
  const d = when.do_date;
  if (!d || when.do_unit === 'none') return '날짜 없음';
  if (when.do_unit === 'week') {
    const week = startOfWeek(today);
    return d === week ? '이번 주' : d === addDays(week, 7) ? '다음 주' : slash(d) + ' 주';
  }
  if (when.do_unit === 'month') return Number(d.slice(5, 7)) + '월';
  if (when.do_unit === 'year') return d.slice(0, 4) + '년';
  if (d === today) return '오늘';
  if (d === addDays(today, 1)) return '내일';
  return slash(d) + '(' + WEEKDAY[weekday(d) - 1] + ')';
}
export type DateChoice = { key: 'today' | 'tomorrow' | 'next-week' | 'same' | 'time' | 'pick'; label: string;
  when?: { do_unit: 'day' | 'week'; do_date: string } };
/**
 * The 날짜 panel: 오늘 · 내일 · 다음 주 · 시간 · 날짜·마감 정하기; a sub-task's starts with 위 할 일과 같이 and has no 시간
 * (sub-tasks share their parent's day). 시간 (11/24 19:5x, approved) opens the time and 알림 below the board.
 */
export function dateChoices(today: string, sub: boolean): DateChoice[] {
  const tomorrow: DateChoice = { key: 'tomorrow', label: '내일', when: { do_unit: 'day', do_date: addDays(today, 1) } };
  const nextWeek: DateChoice = { key: 'next-week', label: '다음 주', when: { do_unit: 'week', do_date: addDays(startOfWeek(today), 7) } };
  if (sub) return [{ key: 'same', label: '위 할 일과 같이' }, tomorrow, nextWeek, { key: 'pick', label: '날짜 정하기' }];
  return [{ key: 'today', label: '오늘', when: { do_unit: 'day', do_date: today } }, tomorrow, nextWeek, { key: 'time', label: '시간' },
    { key: 'pick', label: '날짜·마감 정하기' }];
}
/**
 * Whether a date choice is the line's date now. It is the line's own date, so on another day's line (11/26) no 오늘 is
 * marked and 오늘 moves it (Gemini 3rd review on v2.1).
 */
export function dateChoiceOn(choice: DateChoice, when: When): boolean {
  if (choice.key === 'same') return true;
  return !!choice.when && choice.when.do_unit === when.do_unit && choice.when.do_date === when.do_date;
}
export type RepeatChoice = { key: 'none' | 'daily' | 'weekly' | 'pick'; label: string };
export const REPEAT_CHOICES: readonly RepeatChoice[] = [
  { key: 'none', label: '안 함' }, { key: 'daily', label: '매일' }, { key: 'weekly', label: '매주' }, { key: 'pick', label: '반복 정하기' }];
/**
 * The 폴더 panel: 폴더 없음, the line's folder and the first others (two in all), then the full list (다른 폴더 when there
 * are more, + 새 폴더 otherwise). With ← 폴더 and 완료 it stays two rows.
 */
export function folderChoices<F extends { id: string }>(folders: readonly F[], current: string | null): { shown: F[]; more: boolean } {
  const mine = current ? folders.filter(f => f.id === current) : [];
  const shown = [...mine, ...folders.filter(f => f.id !== current)].slice(0, 2);
  return { shown, more: folders.length > shown.length };
}
/**
 * The 시간 panel's quick times, 30 minutes apart: on today's line from the next half hour (not past 23:30), on another
 * day from 09:00. Six of them; any other time is typed in the time field.
 */
export function quickTimes(onToday: boolean, nowMinutes: number, count = 6): string[] {
  const start = onToday ? Math.min(23 * 60 + 30, Math.ceil((nowMinutes + 1) / 30) * 30) : 9 * 60;
  const out: string[] = [];
  for (let m = start; m < 24 * 60 && out.length < count; m += 30) out.push(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
  return out;
}
