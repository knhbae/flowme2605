// 시각 알림 1단계 (12/7 승인: N1 아침 요약 시각 + N2 시작 전 알림). Pure: the settings' choices and labels, when a task's
// push rings, the line 자세히 shows for it, the ledger key and the push link. The server decides what is really sent
// (20261207120000 tu_alarm_due_v1); this file says the same thing on screen. The Edge copy of the scope, link and tag is
// supabase/functions/_shared/morning/summary.ts (parity test: lib/flow/task-unit/notify/morning.test.ts).
import { alarmScope } from './alarm-scope';
import { addDays } from './dates';
import { inQuietHours, type NotificationPreferences } from './notification-plan';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (minutes: number) => { const m = ((minutes % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
const minutesOf = (time: string) => { const [h, m] = time.slice(0, 5).split(':').map(Number); return h * 60 + m; };

/** 아침 요약: 06:00–11:00 every 30 minutes (an older app may have saved any valid HH:mm; it is shown as it is). */
export const MORNING_CHOICES: readonly string[] = Array.from({ length: 11 }, (_, i) => clock(360 + i * 30));
/** 시각 있는 할 일: 5·10·30분·1시간 전 (older values 0–1440 stay readable and shown). */
export const LEAD_CHOICES: readonly number[] = [5, 10, 30, 60];
/** 알리지 않는 시간 pickers: start 20–24시, end 06–10시. */
export const QUIET_FROM_CHOICES: readonly string[] = ['20:00', '21:00', '22:00', '23:00', '00:00'];
export const QUIET_TO_CHOICES: readonly string[] = ['06:00', '07:00', '08:00', '09:00', '10:00'];

export function leadLabel(lead: number): string {
  if (lead <= 0) return '시작할 때';
  const h = Math.floor(lead / 60), m = lead % 60;
  return [h ? h + '시간' : '', m ? m + '분' : ''].filter(Boolean).join(' ') + ' 전';
}
/** '오전 8:00', '오후 1:30' (the morning row). */
export function clockLabel(time: string): string {
  const total = minutesOf(time), h = Math.floor(total / 60), m = total % 60;
  return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + pad(m);
}
/** '밤 10시', '아침 7시', '밤 11시 30분' (the quiet-time row and its picker). */
export function hourLabel(time: string): string {
  const total = minutesOf(time), h = Math.floor(total / 60), m = total % 60;
  const word = h === 0 || h >= 21 ? '밤' : h < 6 ? '새벽' : h < 12 ? '아침' : h < 18 ? '오후' : '저녁';
  return word + ' ' + (h % 12 || 12) + '시' + (m ? ' ' + m + '분' : '');
}
export const quietLabel = (prefs: Pick<NotificationPreferences, 'quietFrom' | 'quietTo'>) => hourLabel(prefs.quietFrom) + '~' + hourLabel(prefs.quietTo);

/** When the push for work starting at day+time rings: lead minutes before, the day before when it crosses midnight. */
export function alarmFire(day: string, time: string, lead: number): { day: string; time: string } {
  let at = minutesOf(time) - Math.max(0, lead), d = day;
  while (at < 0) { at += 1440; d = addDays(d, -1); }
  return { day: d, time: clock(at) };
}
/** Whether a morning summary is received at all (so a quiet-time task can say it goes there). */
export const morningReceives = (prefs: NotificationPreferences) => prefs.morning && !inQuietHours(prefs.morningTime, prefs);

/** This device, as the server last answered about it (settings/alarm-device.ts reads the note; no request). 'soon': on, but
 * the server's new schedule is not switched on yet, so nothing rings before a start (r2, Codex P1-8). */
export type AlarmDevice = 'on' | 'off' | 'timed-off' | 'soon';
export type AlarmLineInput = {
  /** The task's day, or the round's day. */
  day: string;
  /** HH:mm[:ss]; null: no time, so there is no alarm line. */
  time: string | null;
  finished?: 'done' | 'skipped' | null;
  /** Its Flow is paused (쉬는 중): the server sends nothing for it (r2, Codex P1-5). */
  paused?: boolean;
  /** task.notify_off. r5 원칙 6: v1 has no per-round mute (removed with its switch). */
  itemOff: boolean;
  prefs: NotificationPreferences;
  device: AlarmDevice;
  /** r5 (Codex r4 P1-15): a change to it is still on this device; the server rings by what it holds until it lands. */
  waiting?: boolean;
};
/** The 저장 대기 line under 알림 while a change waits on this device. */
export const ALARM_WAITING = '저장 대기 중이에요. 연결되면 바꾼 대로 알려요.';
type AlarmFields = { notify_off: boolean; status: string; do_unit: string; do_date: string | null; do_time: string | null; deleted_at?: string | null };
/** r6 (Codex r5 9): what the server rings a task by, as one string: 'off|…' when muted, '' when the server has no such task,
 * '?' when the store cannot tell (the screen's copy is used then). 자세히 compares the server's copy with the screen's. */
export const alarmKeyOf = (t: AlarmFields | null | undefined): string => t === undefined ? '?' : t === null ? '' :
  [t.notify_off ? 'off' : 'on', t.status, t.do_unit, t.do_date ?? '', t.do_time ?? '', t.deleted_at ?? ''].join('|');
/** toggle: 'on'/'off' a working switch, 'disabled' a switch that cannot change, 'none' no switch (a 설정 › link instead). */
export type AlarmLine = { text: string; sub?: string; toggle: 'on' | 'off' | 'disabled' | 'none'; link?: 'settings' };

/** The 자세히 알림 line (Gemini 화면 설계 ②, mockup v2 3장). null: no time, the row is hidden. */
export function alarmLine(x: AlarmLineInput): AlarmLine | null {
  const line = settledLine(x);
  return line && x.waiting ? { ...line, sub: ALARM_WAITING } : line;
}
function settledLine(x: AlarmLineInput): AlarmLine | null {
  if (!x.time) return null;
  if (x.finished) return { text: x.finished === 'skipped' ? '건너뛴 차례라 알리지 않아요' : '끝낸 일이라 알리지 않아요', toggle: 'disabled' };
  if (x.paused) return { text: '쉬는 중인 Flow라 알리지 않아요', toggle: 'disabled' };
  if (x.itemOff) return { text: '이 할 일은 알리지 않아요', toggle: 'off' };
  // menu1 (Codex 3차 FIX): an account or device line that stops every ring still keeps the task's own switch, so a task can
  // be muted ahead of turning notifications back on (the old line ⋯ 알리지 않기 could). 설정 › sits beside it.
  if (!x.prefs.timed) return { text: '시각 있는 할 일 알림이 꺼져 있어요', toggle: 'on', link: 'settings' };
  if (x.device === 'off') return { text: '기기 알림이 꺼져 있어요', toggle: 'on', link: 'settings' };
  // r3 (Codex r2 P1-8): before the switch the item's own switch still works (mute, unmute, mute again in place); only the
  // promise of a ring is held back.
  if (x.device === 'soon') return { text: '시작 전 알림은 준비 중이에요', toggle: 'on' };
  if (x.device === 'timed-off') return { text: '이 기기에서는 시각 알림을 받지 않아요', toggle: 'on', link: 'settings' };
  const fire = alarmFire(x.day, x.time, x.prefs.leadMinutes);
  if (inQuietHours(fire.time, x.prefs))
    return { text: '알리지 않는 시간이라 울리지 않아요', ...(morningReceives(x.prefs) ? { sub: '다음 아침 요약에 함께 알려 드려요' } : {}), toggle: 'disabled' };
  return { text: (fire.day === x.day ? '' : '전날 ') + fire.time + '에 알려 줘요 (' + leadLabel(x.prefs.leadMinutes) + ')', toggle: 'on' };
}

/** tu_alarm_log_v1's key past (owner, endpoint): kind, item, round day, start minute. The morning summary: '' and -1. */
export function alarmLedgerKey(kind: 'task' | 'repeat' | 'morning', item: string, day: string, start: string | null): string {
  return [kind, kind === 'morning' ? '' : item, day, kind === 'morning' || !start ? -1 : minutesOf(start)].join('|');
}

export { alarmScope };
/** The address a 시작 전 push opens (lib/flow/task-unit/alpha-routes.ts alarmArrival reads it back). */
export function alarmUrl(owner: string, kind: 'task' | 'repeat', id: string, day: string): string {
  return '/alpha?' + new URLSearchParams({ from: 'timed', kind, id, day, scope: alarmScope(owner) }).toString();
}
