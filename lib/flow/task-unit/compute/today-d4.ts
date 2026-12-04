// today-v4 preview, D layout (4th round, 11/23): the pure rules behind the roomier today screen.
// Mockup: planning/20261117-talk/style-mockup/today-roomy-compare.html (D), notes TODAY-ROOMY-D4-NOTES-20261123.md.
import { addDays, startOfWeek, weekday } from './dates';

const WEEKDAY = '월화수목금토일';

/** A final Hangul syllable, digit, or Latin letter (read aloud) that has a final consonant. Trailing quotes and punctuation are skipped. */
function lastSound(text: string): { batchim: boolean; rieul: boolean } {
  const clean = String(text ?? '').replace(/[\s"'”’)\]}>.,!?…]+$/u, '');
  if (!clean) return { batchim: false, rieul: false };
  const ch = clean.charCodeAt(clean.length - 1);
  if (ch >= 0xac00 && ch <= 0xd7a3) {
    const final = (ch - 0xac00) % 28;
    return { batchim: final !== 0, rieul: final === 8 };
  }
  if (ch >= 0x30 && ch <= 0x39) {
    // 영 일 삼 육 칠 팔 end in a consonant; 일 칠 팔 in ㄹ.
    const d = ch - 0x30;
    return { batchim: [0, 1, 3, 6, 7, 8].includes(d), rieul: [1, 7, 8].includes(d) };
  }
  const last = clean[clean.length - 1].toUpperCase();
  if (last >= 'A' && last <= 'Z') {
    // L(엘) · M(엠) · N(엔) · R(알) end in a consonant; L · R in ㄹ.
    return { batchim: 'LMNR'.includes(last), rieul: last === 'L' || last === 'R' };
  }
  return { batchim: false, rieul: false };
}
/** 을/를 after the word. */
export function eulReul(text: string): '을' | '를' { return lastSound(text).batchim ? '을' : '를'; }
/** 은/는 after the word. */
export function eunNeun(text: string): '은' | '는' { return lastSound(text).batchim ? '은' : '는'; }
/** 으로/로 after the word (ㄹ takes 로). */
export function euroRo(text: string): '으로' | '로' { const s = lastSound(text); return s.batchim && !s.rieul ? '으로' : '로'; }
/** 과/와 after the word. */
export function gwaWa(text: string): '과' | '와' { return lastSound(text).batchim ? '과' : '와'; }

/** "11월 30일". */
export function monthDay(date: string): string { return Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8)) + '일'; }
/** "11/21". */
export function slashDay(date: string): string { return Number(date.slice(5, 7)) + '/' + Number(date.slice(8)); }
/** "12월 2일(수)에": the day + 할 일 writes into when it is not today. */
export function writePrefix(date: string): string { return monthDay(date) + '(' + WEEKDAY[weekday(date) - 1] + ')에'; }
/** "11월 30일로 옮겼어요" / "11월 30일로 2건 옮겼어요": the date comes first, the title goes on the next line. */
export function movedText(date: string, count: number): string {
  const day = monthDay(date);
  return day + euroRo(day) + (count > 1 ? ' ' + count + '건' : '') + ' 옮겼어요';
}
/** 12/4 rule A (mockup subtask-rule-a-v2 s4): one 하위 할 일 put on a day — "견적 받기를 12/5 금요일로 옮겼어요". */
export function subMovedText(title: string, date: string): string {
  const t = title.trim() || '제목 없음', day = slashDay(date) + ' ' + WEEKDAY[weekday(date) - 1] + '요일';
  return t + eulReul(t) + ' ' + day + euroRo(day) + ' 옮겼어요';
}
/** 저장 믿음 (12/1): "11월 30일로 옮기는 중이에요" until the server has the move (D4Snackbar), then movedText. */
export function movingText(date: string, count: number): string {
  return movedText(date, count).replace(/ 옮겼어요$/, ' 옮기는 중이에요');
}
/** "“보고서 초안”을 끝냈어요". */
export function doneText(title: string, done: boolean): string {
  const quoted = '“' + title + '”';
  return done ? quoted + eulReul(title) + ' 끝냈어요' : quoted + eulReul(title) + ' 다시 남은 일로 돌렸어요';
}

export type TomorrowBar = { label: string; action: 'scroll' | 'day'; sub: string | null };
/**
 * The bar at the bottom of today (user decision 11/23): one task shows its title, two or more a count, none but a repeat
 * "내일 반복 보기 ›" (it opens that day; repeats after today are not listed). "이후 N건" when tomorrow is empty.
 */
export function tomorrowBar(titles: readonly string[], repeats: number, later: number): TomorrowBar {
  const sub = !titles.length && later > 0 ? '이후 ' + later + '건' : null;
  if (titles.length === 1) return { label: '내일 · ' + titles[0] + ' ↓', action: 'scroll', sub };
  if (titles.length > 1) return { label: '내일 · ' + titles.length + '건 ↓', action: 'scroll', sub };
  if (repeats > 0) return { label: '내일 반복 보기 ›', action: 'day', sub };
  return { label: '내일 · 0건 ↓', action: 'scroll', sub };
}

/**
 * Repeats on the D list: only the occurrences that are due now; later ones stay on the calendar as faint dots.
 * A day repeat is due on its day. A "매주 안에" / "매달 안에" repeat (period_only) has its occurrence on the week's Monday
 * or the month's 1st and is due for that whole week or month, so it shows on every day of it ("이번 주 안에",
 * "이번 달 안에"), not only on its Monday or 1st (Codex int-20261124c P1). Next week's or month's stays off the list.
 */
export function repeatOnDList(day: string, today: string, unit: string = 'day'): boolean {
  if (unit === 'week') return startOfWeek(day) === startOfWeek(today);
  if (unit === 'month') return day.slice(0, 7) === today.slice(0, 7);
  return day === today;
}

export type QuickDay = { key: 'today' | 'tomorrow' | 'weekend' | 'next-monday'; label: string; date: string; meta: string };
/** "이번 주말": this week's Saturday; on Saturday it is Sunday, on Sunday next Saturday. */
export function weekendOf(today: string): string {
  const saturday = addDays(startOfWeek(today), 5);
  if (saturday > today) return saturday;
  return today === saturday ? addDays(saturday, 1) : addDays(saturday, 7);
}
/** The date list of 밀린 일 (and a folder's N건 옮기기): 오늘 · 내일 · 이번 주말 · 다음 주 월요일, then 날짜 고르기. */
export function quickDays(today: string): QuickDay[] {
  const meta = (d: string) => slashDay(d) + ' (' + WEEKDAY[weekday(d) - 1] + ')';
  const list: [QuickDay['key'], string, string][] = [['today', '오늘', today], ['tomorrow', '내일', addDays(today, 1)],
    ['weekend', '이번 주말', weekendOf(today)], ['next-monday', '다음 주 월요일', addDays(startOfWeek(today), 7)]];
  return list.map(([key, label, date]) => ({ key, label, date, meta: meta(date) }));
}

/**
 * "11/21에서 옮김": a task moved out of 밀린 일 keeps where it came from. The move left a record on the old day with
 * moved_to = the new date and late_days set (the old day had passed); the latest such record for the task's current day.
 */
export function movedFrom(task: { do_unit: string; do_date: string | null },
  records: readonly { day: string; moved_to: string | null; moved_unit: string | null; late_days: number | null; deleted_at: string | null; at_ms?: number | null }[]): string | null {
  if (!task.do_date) return null;
  const hit = records.filter(r => !r.deleted_at && r.moved_to === task.do_date && r.moved_unit === task.do_unit && r.late_days !== null && r.day !== task.do_date)
    .sort((a, b) => (a.at_ms ?? 0) - (b.at_ms ?? 0) || a.day.localeCompare(b.day)).at(-1);
  return hit ? slashDay(hit.day) + '에서 옮김' : null;
}

/** A line written on today that starts with "내일" is offered to move to tomorrow (D4: 민정). */
export function startsWithTomorrow(title: string): boolean { return /^내일(\s|$)/.test(title.trim()); }

/** "최근 변경 되돌리기 · 제목": the first row of the last undo step that has a title. */
export function undoTarget(ids: readonly string[], titleOf: (id: string) => string | undefined): string | null {
  for (const id of ids) { const t = titleOf(id)?.trim(); if (t) return t; }
  return null;
}

/** 폴더 소제목의 "N건 옮기기": only a folder with two or more open tasks on that day. */
export function folderMoveCount(open: number): number | null { return open >= 2 ? open : null; }
