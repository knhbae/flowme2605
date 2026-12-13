/**
 * 첫 판 1 · 내 날짜로 따라 하기 (REQ v1.3 V1·V2, 시안 장면 4·6-1·6-2·6-3). The rules of the one sheet the receiving page opens
 * from its one button: the date question and chips, how to follow (phone calendar / this app's list), what the button says,
 * and the line under the date. Pure: the page keeps the state, the date stays on the device (never sent).
 */
import { addDays, daysBetween } from '../compute/dates';
import { FIRST_CUT_QA } from './first-cut-qa';
import { PUBLIC_RETURN_MS } from './public-fit';
import type { FlowRequest } from './api';
import { placeFollowDates, weekNumberOf, type FollowDateMode, type FollowDateStep, type PlacedFollowDate, type PlaceFollowDatesOptions } from './follow-dates';
import { isV14Draft, type FlowDraftV14 } from './types';

export { placeFollowDates, weekNumberOf, type FollowDateMode, type FollowDateStep, type PlacedFollowDate, type PlaceFollowDatesOptions };

/** The switch for the one-button page and its sheet. Off: the page keeps its three buttons as before. */
export const FOLLOW_MY_DATE: boolean = FIRST_CUT_QA;
/**
 * QA mvp-first #1: a Flow of plain numbered steps (no 묶음, no named 기준 날, counted from its start) is not v1.4 by shape,
 * so it went to the classic page. With the switch on it opens on the one-button page too, which counts it from the start
 * day picked in the sheet. Not a plan-text Flow (its own page), not one counted back from its last day, not an ask.
 */
export function plainFlowOnFollowPage(flow: { anchor?: unknown; planText?: unknown; steps: readonly unknown[] }, ask: boolean, on: boolean = FOLLOW_MY_DATE): boolean {
  return on && !ask && flow.steps.length > 0 && flow.anchor !== 'last' && !(typeof flow.planText === 'string' && flow.planText);
}

/**
 * Applies D1/I2 follow-date offsets onto a Flow when `on` is enabled and a date (or default D1 gaps) is requested.
 * Note: app import, .ics export, and preview all call `placeFollowDates` directly as their single source of truth;
 * this helper delegates to `placeFollowDates` for callers that want a materialized step offset copy.
 */
export function withFollowStart<D extends FlowDraftV14>(
  flow: D,
  on = FOLLOW_MY_DATE,
  options?: { date?: string | null; mode?: FollowDateMode; today?: string; ddayStepId?: string | null },
): D {
  if (!on || 'ask' in flow) return flow;
  if (!options?.date) {
    if (!plainFlowOnFollowPage(flow, false, on) || isV14Draft(flow) || flow.steps.some(s => s.when.unit !== 'none' || s.repeat || s.dueOffset !== null)) return flow;
    const probe = '2026-01-01';
    const placed = placeFollowDates(flow.steps, { date: probe, mode: options?.mode, today: probe, anchor: flow.anchor, sections: flow.sections, ddayStepId: options?.ddayStepId });
    return {
      ...flow,
      steps: flow.steps.map((s, i) => (placed[i]?.date ? { ...s, when: { unit: 'day' as const, offset: daysBetween(probe, placed[i].date!) } } : s)),
    };
  }
  const placed = placeFollowDates(flow.steps, {
    date: options.date,
    mode: options.mode,
    today: options.today ?? options.date,
    anchor: flow.anchor,
    anchors: flow.anchors,
    sections: flow.sections,
    ddayStepId: options.ddayStepId,
  });
  return {
    ...flow,
    steps: flow.steps.map((s, i) => (s.when.unit === 'none' && placed[i]?.date ? { ...s, when: { unit: 'day' as const, offset: daysBetween(options.date!, placed[i].date!) } } : s)),
  };
}

export type FollowMethod = 'calendar' | 'app';
export type FollowState = {
  /** The day picked (the 기준 날, or the start for a Flow without one); null with '아직 몰라요' or before a pick. */
  date: string | null;
  unknown: boolean;
  method: FollowMethod;
  /** The person chose the method themselves (last choice by hand; '아직 몰라요' then moves it only off the calendar). */
  methodByHand: boolean;
  /** '아직 몰라요' moved the calendar to the app's list; picking a day brings the calendar back. A method picked by hand
   *  after that clears it, so the app chosen by hand stays (Codex 12/12). */
  autoSwitched: boolean;
  /** 따라 하는 사람 수에 더하기 (★9: on by default, only for the app's list, only while FLOW_FOLLOW_COUNT is on). */
  counted: boolean;
};

/** First choice as the app does now (12/10 바깥 연결): a phone that comes for the first time → calendar; a PC or one coming back → the app. */
export function initialFollow(o: { phone: boolean; returning: boolean; date: string | null }): FollowState {
  return { date: o.date, unknown: false, method: o.phone && !o.returning ? 'calendar' : 'app', methodByHand: false, autoSwitched: false, counted: true };
}

export function pickDate(s: FollowState, date: string): FollowState {
  return { ...s, date, unknown: false, method: s.autoSwitched ? 'calendar' : s.method, autoSwitched: false };
}

export function pickUnknown(s: FollowState): FollowState {
  if (s.method === 'calendar') return { ...s, date: null, unknown: true, method: 'app', autoSwitched: true };
  return { ...s, date: null, unknown: true };
}

export function pickMethod(s: FollowState, method: FollowMethod): FollowState {
  return { ...s, method, methodByHand: true, autoSwitched: false };
}

export const FOLLOW_COPY = {
  button: '내 날짜로 따라 하기',
  askStart: '언제 시작해요?',
  ask: (anchor: string) => `${anchor}${subjectJosa(anchor)} 언제예요?`,
  today: '오늘',
  pick: '날짜 고르기',
  unknown: '아직 몰라요',
  how: '어떻게 따라 할까요?',
  calendar: '휴대폰 캘린더에 넣기',
  calendarSub: (n: number) => `로그인 없이 일정 ${n}개가 들어가요. 알림은 캘린더가 해요.`,
  app: '이 앱 할 일 목록에 넣기',
  appSub: '하나씩 체크하고, 끝낼 때 후기도 남겨요. 구글로 로그인해요.',
  appSubIn: '하나씩 체크하고, 끝낼 때 후기도 남겨요.',
  switched: "날짜가 없으면 캘린더에 넣을 수 없어서 '이 앱 할 일 목록에 넣기'로 바꿨어요. 날짜는 나중에 정해도 돼요.",
  count: '따라 하는 사람 수에 더하기',
  countSub: '숫자만 보이고 이름은 안 보여요. 단계를 하나 끝내면 그때부터 세어요.',
  goCalendar: '캘린더에 넣기',
  goLogin: '로그인하고 넣기',
  goApp: '할 일 목록에 넣기',
  waiting: (n: number) => `날짜 없이 ${n}단계가 '날짜 기다림'에 들어가요`,
  // 6-3
  doneTitle: '캘린더에 일정 추가하기',
  doneAdd: (n: number) => `캘린더에서 '추가'를 누르면 일정 ${n}개가 들어가요.`,
  again: '파일 다시 받기',
  inApp: '앱 안에서는 파일이 안 열릴 수 있어요.',
  safariHint: '아래 버튼으로 주소를 복사한 뒤 Safari 주소창에 붙여 넣어 주세요.',
  safari: 'Safari에서 열기',
  otherBrowser: '다른 브라우저로 열기',
  memo: '일정 메모의 주소로 이 계획을 다시 볼 수 있어요.',
  took: (day: string) => `${monthDay(day)}에 캘린더 파일을 요청했어요`,
} as const;

/** The question: the 기준 날's own name ("시험 날이 언제예요?"), or "언제 시작해요?" for a Flow with none. */
export function followQuestion(anchorLabel: string | null): string {
  const name = anchorLabel?.trim();
  return name ? FOLLOW_COPY.ask(name) : FOLLOW_COPY.askStart;
}

/** The Monday after today (today a Monday → the next one). */
export function nextMonday(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun … 6 Sat
  return addDays(today, ((8 - w) % 7) || 7);
}

export type FollowChip = { key: 'today' | 'monday' | 'pick' | 'unknown'; label: string; date: string | null };
/** With a named 기준 날: [날짜 고르기] [아직 몰라요] (the first shows the day once picked). Without: [오늘] [다음 월요일] too. */
export function followChips(o: { named: boolean; today: string; picked: string | null }): FollowChip[] {
  const pick: FollowChip = { key: 'pick', label: o.picked && !(!o.named && (o.picked === o.today || o.picked === nextMonday(o.today))) ? monthDayWeek(o.picked) : FOLLOW_COPY.pick, date: null };
  const unknown: FollowChip = { key: 'unknown', label: FOLLOW_COPY.unknown, date: null };
  if (o.named) return [pick, unknown];
  const mon = nextMonday(o.today);
  return [{ key: 'today', label: FOLLOW_COPY.today, date: o.today }, { key: 'monday', label: `월요일 ${Number(mon.slice(5, 7))}/${Number(mon.slice(8, 10))}`, date: mon }, pick, unknown];
}

/** The sheet's button: [캘린더에 넣기] / [로그인하고 넣기] / [할 일 목록에 넣기]. Short, one line at 150% (Fable P1-5). */
export function followButton(s: Pick<FollowState, 'method' | 'date'>, signedIn: boolean, eventCount: number): { label: string; disabled: boolean } {
  if (s.method === 'calendar') return { label: FOLLOW_COPY.goCalendar, disabled: !s.date || eventCount === 0 };
  return { label: signedIn ? FOLLOW_COPY.goApp : FOLLOW_COPY.goLogin, disabled: false };
}

export type FollowStepLike = { title: string; date: string | null; past: boolean; off: boolean };
/**
 * The line under the date: "일정 7개 · 12월 27일 시험 날 정하고 → 1월 16일 전날은 오답", and what stays out ("날짜 없는 1개는
 * 캘린더에서 빠져요", "지난 단계 1개는 빼요"). Counts are the calendar file's (eventCount), the span is from the steps' days.
 */
export function followSpanLine(o: { method: FollowMethod; date: string | null; eventCount: number; steps: readonly FollowStepLike[]; undated: number; past: number }): string[] {
  const live = o.steps.filter(s => !s.off);
  if (!o.date) return o.method === 'app' ? [FOLLOW_COPY.waiting(live.length)] : [];
  const dated = live.filter(s => s.date && !s.past).sort((a, b) => (a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0));
  const head = o.method === 'calendar' ? `일정 ${o.eventCount}개` : `${live.length}단계`;
  const span = dated.length ? ` · ${monthDay(dated[0].date!)} ${clip(dated[0].title)}${dated.length > 1 ? ` → ${monthDay(dated[dated.length - 1].date!)} ${clip(dated[dated.length - 1].title)}` : ''}` : '';
  const out = [head + span];
  if (o.method === 'calendar' && o.undated > 0) out.push(`날짜 없는 ${o.undated}개는 캘린더에서 빠져요`);
  if (o.method === 'calendar' && o.past > 0) out.push(`지난 단계 ${o.past}개는 빼요`);
  return out;
}

/** This browser's storage for the two marks below (never a date the person picked), or null where it is refused. */
export function followDeviceStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

/** The calendar file taken on this device for this Flow (6-3 "다시 열어도"): the day only, this device only, never sent. */
const tookKey = (flowId: string) => 'flowme:follow-calendar:v1:' + flowId;
export function calendarTookOn(storage: Pick<Storage, 'getItem'> | null, flowId: string): string | null {
  try { const v = storage?.getItem(tookKey(flowId)) ?? null; return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; } catch { return null; }
}
export function rememberCalendarTook(storage: Pick<Storage, 'setItem'> | null, flowId: string, day: string) {
  try { storage?.setItem(tookKey(flowId), day); } catch { /* a private window keeps nothing */ }
}

/** 이/가 after a name (시험 날이, 디데이가). */
export function subjectJosa(word: string): '이' | '가' {
  const last = word.trim().slice(-1).charCodeAt(0);
  return last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 === 0 ? '가' : '이';
}
const countKey = (flowId: string, versionId: string) => 'flowme:follow-count:signin:v2:' + flowId + ':' + versionId;
export function followTabStore(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}
/** Only the pre-login page writes this ticket, in the same tab as its login return. */
export function rememberFollowCount(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, flowId: string, versionId: string, counted: boolean | null) {
  try {
    const key = countKey(flowId, versionId);
    storage?.removeItem(key);
    if (counted !== null) storage?.setItem(key, JSON.stringify({ counted, at: Date.now() }));
  } catch { /* A missing ticket requires a fresh choice after sign-in. */ }
}
/** A check on a task supplies no ticket/version. It always keeps the signed account's server choice. */
export function pendingFollowCount(storage: Pick<Storage, 'getItem'> | null, flowId: string, versionId?: string): boolean | null {
  if (!versionId) return null;
  try {
    const ticket = JSON.parse(storage?.getItem(countKey(flowId, versionId)) ?? 'null');
    const age = Date.now() - ticket?.at;
    return typeof ticket?.counted === 'boolean' && Number.isSafeInteger(ticket.at) && age >= 0 && age <= PUBLIC_RETURN_MS ? ticket.counted : null;
  } catch { return null; }
}
export function settleFollowCount(storage: Pick<Storage, 'getItem' | 'removeItem'> | null, flowId: string, sent: boolean | null, versionId?: string): boolean {
  if (!storage || !versionId || sent === null || pendingFollowCount(storage, flowId, versionId) !== sent) return false;
  try { storage.removeItem(countKey(flowId, versionId)); return true; } catch { return false; }
}
export function takeFollowCount(storage: Pick<Storage, 'getItem' | 'removeItem'> | null, flowId: string, versionId: string): boolean | null {
  const value = pendingFollowCount(storage, flowId, versionId);
  return settleFollowCount(storage, flowId, value, versionId) ? value : null;
}
/** Clean up old, device-wide choices. They are never sent on a new account's behalf. */
export function dropFollowCount(storage: Pick<Storage, 'removeItem'> | null, flowId: string) {
  try { storage?.removeItem('flowme:follow-count:v1:' + flowId); } catch { /* nothing kept */ }
}
export const FOLLOW_COUNT_FAILED = '참여자 수에 넣을지 저장하지 못했어요. 다시 시도해 주세요.';

type ImportCall = (request: FlowRequest, signal: AbortSignal) => Promise<unknown>;
type ConsentCall = (request: { kind: 'follow'; flowId: string; counted: boolean; finished: null }) => Promise<Record<string, unknown>>;
/** Runs inside the signed import form. Read-only calls pass through. A retry of the same request keeps a later folder choice. */
export function withFollowConsent(call: ImportCall, save: ConsentCall | null, flowId: string, counted: boolean | null, failed: (value: boolean) => void): ImportCall {
  let confirmedRequest: string | null = null;
  return async (request, signal) => {
    if (request.kind !== 'import.create' && request.kind !== 'import.again') return call(request, signal);
    if ((request.kind === 'import.create' && request.flowId !== flowId) || counted === null || !save || signal.aborted) {
      return { ok: false, reason: 'unavailable' };
    }
    if (confirmedRequest !== request.requestId) {
      const result = await save({ kind: 'follow', flowId, counted, finished: null }).catch(() => null);
      if (signal.aborted) return { ok: false, reason: 'unavailable' };
      const confirmed = result?.ok === true && result.counted === counted;
      failed(!confirmed);
      if (!confirmed) return { ok: false, reason: 'unavailable' };
      confirmedRequest = request.requestId;
    }
    return call(request, signal);
  };
}

function monthDay(date: string): string { return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`; }
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function monthDayWeek(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}월 ${d}일 ${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`;
}
function clip(t: string): string { const c = Array.from(t.trim()); return c.length > 10 ? c.slice(0, 10).join('') + '…' : c.join(''); }
