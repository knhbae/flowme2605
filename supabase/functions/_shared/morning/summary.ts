// FlowMe morning summary (NOTIFY-PLAN-DRAFT-20261123 §2, DECISIONS-NOW "알림"): title 1 line + body up to 2 lines,
// no guilt words. Pure: shared by the morning-push Edge Function (Deno) and the unit tests (Node). No imports.

/**
 * One account's day, as flowme_private.tu_morning_rows_internal_v1 returns it. "Task" is an open root task or, since
 * 20261205090000 (rule A), an open subtask with a date of its own; an undated subtask is never one.
 */
export type MorningDay = {
  /** Tasks on today (day unit) or due today, counted once. */
  total: number;
  /** Tasks due today. */
  due: number;
  /** Tasks that are late as the app's 밀린 일 counts them (repeats excluded); used only as "any or none". */
  overdue: number;
  /** The first task due today. */
  firstDue: string | null;
  /** The task above firstDue when it is a subtask (absent before 20261205090000). */
  firstDueParent?: string | null;
  /** The earliest task with a time today; parent when it is a subtask. */
  firstTimed: { time: string; title: string; parent?: string | null } | null;
  /** The first two titles of today's tasks, in day order. */
  titles: string[];
  /** The task above each entry of titles (null for a top-level task), same order. */
  titleParents?: (string | null)[];
  /**
   * 시각 알림 1단계 (20261207120000 tu_alarm_summary_v1): 시작 전 알림 skipped in 알리지 않는 시간 and still due, counted once
   * across devices; quietExtra are those not already in total; firstQuiet the first title. Absent from the 11/23 claim.
   */
  quietCount?: number;
  quietExtra?: number;
  firstQuiet?: string | null;
  /**
   * 일정 줄 2a (20261210100000): today's 일정 (a 여러 날 일정 running through today too). They are inside total, which
   * decides whether a summary is sent, but never in titles/firstTimed/firstDue/due; the text counts them apart.
   * Absent when there is none (and before 20261210100000).
   */
  events?: number;
  /** The first two 일정, timed first by time ('15:00'), then all-day (time null). */
  eventItems?: { time: string | null; title: string }[];
  /** Of quietExtra, the 일정 (a timed 일정 that would have rung in 알리지 않는 시간): told as 일정, not 할 일. Absent when 0. */
  quietEvents?: number;
};
export type MorningText = { title: string; body: string };

const short = (text: string, max = 20) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return Array.from(clean).length > max ? Array.from(clean).slice(0, max - 1).join('') + '…' : clean;
};
const hhmm = (time: string) => time.slice(0, 5);
/** Rule A: a subtask's line names the task above, as the app does (subtask-own.ts subtaskTail): ' · ↳ 위 할 일'. */
const tail = (parent: string | null | undefined, max = 10) =>
  typeof parent === 'string' ? ' · ↳ ' + (short(parent, max) || '제목 없음') : '';

/**
 * null means "send nothing": a day with no task and no due date today, including a day with only overdue tasks
 * (approved 11/23: overdue-only days are skipped).
 */
export function morningText(day: MorningDay): MorningText | null {
  const events = Math.max(0, (day.events ?? 0) | 0);
  const total = Math.max(0, (day.total | 0) - events), due = Math.max(0, day.due | 0), overdue = Math.max(0, day.overdue | 0);
  const quiet = Math.max(0, (day.quietExtra ?? 0) | 0);
  // Codex FIX 8: a carried 일정 is said as 일정 ('알리지 않는 시간에 있던 할 일 1개·일정 1개').
  const quietEvents = Math.min(quiet, Math.max(0, (day.quietEvents ?? 0) | 0));
  const quietWords = '알리지 않는 시간에 있던 ' + [quiet - quietEvents ? '할 일 ' + (quiet - quietEvents) + '개' : '',
    quietEvents ? '일정 ' + quietEvents + '개' : ''].filter(Boolean).join('·');
  if (!total && !due && events) {
    // A day with only 일정 (approved 12/9 ①: 일정 are told apart from the 할 일 count).
    const body = [eventNames(day, events), quiet ? quietWords + '도 있어요' : ''].filter(Boolean).join('\n');
    return { title: '오늘 일정 ' + events + '개', body };
  }
  if (!total && !due) {
    // Only work that was due to ring in 알리지 않는 시간 is left (approved 12/7: it joins the next morning summary).
    if (!quiet) return null;
    const first = typeof day.firstQuiet === 'string' ? short(day.firstQuiet) || '제목 없음' : '';
    return { title: quietWords, body: first ? first + (quiet > 1 ? ' 외 ' + (quiet - 1) + '개' : '') : '' };
  }
  const text = dayText(total, due, overdue, day);
  const first = text.body.split('\n')[0];
  // Today's list and the quiet ones are counted apart: a quiet task already in total is not added again.
  if (quiet) return { title: text.title + (events ? ' · 일정 ' + events + '개' : ''), body: (first ? first + '\n' : '') + quietWords + '도 있어요' };
  // 일정 take the second line: '일정 2개: 15:00 리허설, 여행'.
  if (events) return { title: text.title, body: (first ? first + '\n' : '') + '일정 ' + events + '개: ' + eventNames(day, events) };
  return text;
}
/** '15:00 리허설, 여행' (+ ' 외 N개'): the first two 일정 the server picked. */
function eventNames(day: MorningDay, events: number): string {
  const items = (day.eventItems ?? []).slice(0, 2);
  const names = items.map(e => (typeof e.time === 'string' ? hhmm(e.time) + ' ' : '') + (short(String(e.title ?? ''), 14) || '제목 없음'));
  return names.join(', ') + (events > items.length && items.length ? ' 외 ' + (events - items.length) + '개' : '');
}
function dayText(total: number, due: number, overdue: number, day: MorningDay): MorningText {
  // Earlier unfinished work is mentioned without a number: the app's 밀린 일 badge also counts missed repeats, which the
  // server summary does not (Codex QA a0011803 P3), so two different numbers would show.
  const title = total <= due
    ? '오늘 마감 ' + due + '개'
    : '오늘 할 일 ' + total + '개' + (due ? ' · 마감 ' + due + '개' : '');
  const lines: string[] = [];
  let shown = 0;
  if (due && day.firstDue) { lines.push('마감: ' + short(day.firstDue) + tail(day.firstDueParent)); shown = 1; }
  else if (day.firstTimed) { lines.push(hhmm(day.firstTimed.time) + ' ' + short(day.firstTimed.title) + tail(day.firstTimed.parent)); shown = 1; }
  else if (day.titles.length) {
    const two = day.titles.slice(0, 2);
    lines.push('오늘: ' + two.map((t, i) => short(t, 14) + tail(day.titleParents?.[i], 8)).join(', ')); shown = two.length;
  }
  const rest = Math.max(0, Math.max(total, due) - shown);
  if (lines[0]?.startsWith('마감: ') && day.firstTimed
    && (day.firstTimed.title !== day.firstDue || (day.firstTimed.parent ?? null) !== (day.firstDueParent ?? null))) {
    lines.push(hhmm(day.firstTimed.time) + ' ' + short(day.firstTimed.title) + tail(day.firstTimed.parent) + (rest > 1 ? ' 외 ' + (rest - 1) + '개' : ''));
  } else if (overdue && total > due) {
    lines.push('지난 일도 있어요. 열어서 천천히 골라요');
  } else if (rest > 0) {
    lines.push('그 밖에 ' + rest + '개');
  }
  return { title, body: lines.join('\n') };
}

/** 22:00–07:00 (Korea) never gets a scheduled morning summary. */
export function quietHour(now: Date): boolean {
  const hour = (now.getUTCHours() + 9) % 24;
  return hour >= 22 || hour < 7;
}
/** The Korean calendar day of an instant, YYYY-MM-DD. */
export function koreaDay(now: Date): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

// ---- 시각 알림 1단계 (12/7): what each push says, where it opens, and the tag that keeps it apart. The app's copy of the
// scope and the link is lib/flow/task-unit/compute/alarm-plan.ts (parity test in lib/flow/task-unit/notify/morning.test.ts).

/** FNV-1a 32, 8 hex. */
export function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
/** The account part of a push link and tag: never the account id itself. */
export const alarmScope = (owner: string) => fnv(owner);
export function alarmUrl(owner: string, kind: 'task' | 'repeat', id: string, day: string): string {
  return '/alpha?' + new URLSearchParams({ from: 'timed', kind, id, day, scope: alarmScope(owner) }).toString();
}
const leadWords = (lead: number) => {
  const h = Math.floor(lead / 60), m = lead % 60;
  return [h ? h + '시간' : '', m ? m + '분' : ''].filter(Boolean).join(' ');
};
/** One 시작 전 알림 (tu_alarm_due_v1 content {title,time,lead}): '14:00 치과 예약' / '10분 뒤 시작해요'. */
export function timedText(content: { title?: unknown; time?: unknown; lead?: unknown }): MorningText {
  const time = typeof content.time === 'string' ? hhmm(content.time) : '';
  const title = typeof content.title === 'string' ? short(content.title, 40) || '제목 없음' : '제목 없음';
  const lead = typeof content.lead === 'number' && content.lead > 0 ? Math.floor(content.lead) : 0;
  return { title: (time ? time + ' ' : '') + title, body: lead ? leadWords(lead) + ' 뒤 시작해요' : '지금 시작해요' };
}
/** exp (r4 원칙 6, Codex r3 새 위험 5): the notice's absolute end, ms since 1970 (the ledger row's expires_at: a round's
 * start, the summary's 5 minutes). The worker drops a notice past it right before showing; TTL alone does not promise that. */
export type PushMessage = { kind: 'timed' | 'morning' | 'test'; title: string; body: string; url: string; tag: string; eventId: string; exp?: number };
const expOf = (at: unknown) => { const t = typeof at === 'string' ? Date.parse(at) : NaN; return Number.isFinite(t) ? { exp: t } : {}; };
/** A prepared ledger row (flowme_tu_alarm_prepare_v1) as the message the worker shows. null: nothing to say. */
export function ledgerMessage(row: { kind: string; item: string; day: string; startMin: number; owner: string; content: unknown; expiresAt?: string }): PushMessage | null {
  const scope = alarmScope(row.owner), content = (row.content && typeof row.content === 'object' ? row.content : {}) as Record<string, unknown>;
  if (row.kind === 'morning') {
    const text = morningText(content as unknown as MorningDay);
    return text && { kind: 'morning', ...text, url: '/alpha?from=morning', tag: 'morning:' + scope + ':' + row.day, eventId: 'm:' + scope + ':' + row.day, ...expOf(row.expiresAt) };
  }
  if (row.kind !== 'task' && row.kind !== 'repeat') return null;
  const text = timedText(content), start = hhmm(typeof content.time === 'string' ? content.time : '');
  const item = fnv(row.kind + '|' + row.item);
  return { kind: 'timed', ...text, url: alarmUrl(row.owner, row.kind, row.item, row.day),
    tag: 'task:' + row.kind + '-' + scope + '-' + item + ':' + row.day + 'T' + start,
    eventId: 't:' + scope + ':' + item + ':' + row.day + ':' + row.startMin, ...expOf(row.expiresAt) };
}
/** The test from 알림 settings: this device only, one tag per tap so a second test pops up again. exp: the send's TTL end. */
export function testMessage(requestId: string, exp?: number): PushMessage {
  return { kind: 'test', title: 'FlowMe 알림이 잘 와요', body: '이 팝업이 뜨면 준비 끝이에요', url: '/alpha?from=push-test',
    tag: 'test:' + requestId, eventId: 'x:' + requestId, ...(exp !== undefined && Number.isFinite(exp) ? { exp } : {}) };
}
