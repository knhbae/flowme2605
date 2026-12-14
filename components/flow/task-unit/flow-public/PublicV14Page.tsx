'use client';
/**
 * Flow 보내기 F4: 받는 사람 웹 페이지 (FLOW-WRITE-SEND-PLAN-v2 §5-5, mockup flow-write-send-v2.html ⑦·⑧).
 * - Renders a v1.4 draft or published Flow as a vertical timeline (milestones, sections, fixed dates, repeats, subchecks).
 * - Integrates milestone date picking directly on each root milestone row ([날짜 넣기 ▾] / [1/24 일 ▾]); no separate
 *   '내 날짜 넣어 보기' box. Entered dates stay strictly in device memory (never persisted or sent to the server).
 * - 2-tier sticky bottom bar:
 *     1) [FlowMe로 가져오기] → v1.4 FlowImportSheet carrying exact step count, sections, and entered milestone dates
 *     2) [달력 파일(.ics)] | [계획 글 복사] (both login-free; .ics omits undated steps with count note; copy reuses F2 fallback)
 * - Strictly reads only F1-allowlisted draft fields. Never imported on the app's first load (only from /f routes).
 */
import { useEffect, useMemo, useState } from 'react';
import type { AlphaAuthConfig } from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import { isTuDate, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { inAppBrowser, openElsewhereHint, type InAppBrowser } from '../../../../lib/flow/task-unit/flow/in-app-browser';
import {
  allowlistedDraftV14,
  buildPublicV14Calendar,
  buildPublicV14PlanText,
  buildPublicV14View,
  buildV14Choice,
  formatV14ShortDate,
  initialAnchorDates,
  NO_OFF,
  publicV14FitHash,
  publicV14FitDates,
  type PublicV14Input,
  type PublicV14Off,
} from '../../../../lib/flow/task-unit/flow/public-v14';
import {
  cleanPublicUrl,
  fitOffSets,
  phoneUserAgent,
  publicFitVersion,
  publicPlaceQuery,
  readPublicFit,
  rememberPublicReturnInTab,
  writePublicFit,
} from '../../../../lib/flow/task-unit/flow/public-fit';
import type { FlowPublicV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import { isPublicKey, isVersionKey } from '../../../../lib/flow/task-unit/server/flow-wire';
import { PlanCopyFallback, defaultCopyText } from '../flows/PlanCopyFallback';
import { FlowImportSheet } from '../import/FlowImportSheet';
import { fromFlowPublic, rereadFlowPreview, type ImportPreviewModel } from '../import/preview-model';
import { downloadText } from '../migration/client';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { V14Icon } from '../v14-icons';
import { BaseDayTag } from '../line/BaseDayTag';
import { useFlowAccess } from './Access';
import { ImportFolder } from './ImportFolder';
import '../import/import-v14.css';
import s from './public-v14.module.css';
import { AskReceive, askStartDay } from './AskReceive';
import { useFirstCut, useRuntimeCut } from '../FirstCut';
import { CHANGED_STEP_QA } from '../../../../lib/flow/task-unit/flow/first-cut-qa';
import { ASK_DONE_WRITE, askOfFlow, seoulDay } from '../../../../lib/flow/task-unit/flow/ask';
import type { AskPressAction, AskPressReply } from '../../../../lib/flow/task-unit/flow/ask-done';
import { useAskDone } from './ask-done-state';
import { noteMonth, type PublicNotes } from '../../../../lib/flow/task-unit/flow/loopa';
import {
  FOLLOW_COPY, FOLLOW_COUNT_FAILED, calendarTookOn, followSpanLine, initialFollow, pickDate, pickMethod, pickUnknown, rememberCalendarTook,
  followDeviceStore, followTabStore, rememberFollowCount, takeFollowCount, withFollowConsent, type FollowState,
} from '../../../../lib/flow/task-unit/flow/follow-sheet';
import { FLOW_FIRST_ANCHOR } from '../../../../lib/flow/task-unit/flow/place-v14';
import { anonNotesCall } from '../loopa/notes-client';
import { CalendarDoneSheet, FollowSheet } from './FollowSheet';
import type { FlowNotesCall } from '../loopa/notes-client';
import {
  CreatorHead, LoopFoot, OperatorReportsSheet, OwnerLine, PeopleAndChip, ReportSheet, StepNotes, WhatIsPublicSheet, usePageLoop, usePageNotesCall,
} from '../loopa/PageLoop';

export type PublicV14Sheet = 'none' | 'import' | 'login' | 'elsewhere' | 'copy-fallback';

export type PublicV14PageProps = {
  flow: PublicV14Input;
  config?: AlphaAuthConfig | null;
  today?: string;
  /** Optional device-local seed milestone dates (for tests or initial state; never stored). */
  initialDates?: Readonly<Record<string, string | null>>;
  /** Tests: the User-Agent to read instead of the browser's (undefined: navigator.userAgent after mount). */
  userAgent?: string;
  /** Optional initial sheet state for deterministic SSR tests. */
  initialSheet?: PublicV14Sheet;
  /** Optional root milestone key whose date picker opens initially (for tests). */
  initialEditingAnchor?: string | null;
  /** Injectable clipboard writer for tests (defaults to shared F2 helper). */
  copyText?: (text: string) => Promise<boolean>;
  /** Injectable downloader for tests (defaults to downloadText). */
  downloadIcs?: (filename: string, content: string, mime: string) => void;
  /** Optional callback when user confirms import in FlowImportSheet (for drafts / tests). */
  onImport?: (choice: TakeChoiceV14, model: ImportPreviewModel) => void;
  /** Tests: the address hash read on arrival (undefined: window.location.hash after mount). */
  initialHash?: string;
  /** 부탁 링크 (ASK-LINK v1.1 3절): the address had the ask mark (?ask=1) and the Flow has the ask's shape. */
  ask?: boolean;
  /** [했어요] 누른 수 세기: on with ASK_DONE_WRITE (tests and the local harness may turn it on, and give their own press). */
  askDone?: boolean;
  pressAsk?: (flowId: string, action: AskPressAction, undo: string | null) => Promise<AskPressReply>;
  /** 따라 하기 고리 A: (a) LOOPA_CREATOR, (d)+(e) FLOW_NOTES_PUBLIC (both off by default; tests and the local harness turn them
   *  on and may give the first read and their own calls). */
  loopa?: { creator?: boolean; notes?: boolean; initialNotes?: PublicNotes | null; anon?: FlowNotesCall; signed?: FlowNotesCall | null };
  /** 첫 판 1 (tests and the screen fixture): the one-button page and its sheet; default FOLLOW_MY_DATE (off). */
  follow?: { on?: boolean; count?: boolean; anon?: FlowNotesCall; signed?: FlowNotesCall | null; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null };
};

function editionLabel(flow: PublicV14Input) {
  if (!('number' in flow) || !Number.isSafeInteger(flow.number) || flow.number < 1 ||
    !Number.isFinite(Date.parse(flow.publishedAt))) return null;
  const [, month, day] = seoulDay(flow.publishedAt).split('-');
  return '판 ' + flow.number + ' · ' + Number(month) + '월 ' + Number(day) + '일';
}

function toPreviewFlow(raw: PublicV14Input): FlowPublicV14 {
  const draft = allowlistedDraftV14(raw);
  const pub = raw as Partial<FlowPublicV14>;
  return {
    ...draft,
    flowId: isPublicKey(pub.flowId) ? pub.flowId : '',
    versionId: isVersionKey(pub.versionId) ? pub.versionId : '',
    number: typeof pub.number === 'number' && Number.isSafeInteger(pub.number) ? pub.number : 1,
    publishedAt: typeof pub.publishedAt === 'string' ? pub.publishedAt : '',
  };
}

/**
 * Builds the exact FlowImportSheet handoff payload from a v1.4 draft/Flow and the receiver's
 * device-local milestone dates. Guarantees the same step count, sections, and milestone dates.
 */
export function buildV14ImportHandoff(
  raw: PublicV14Input,
  anchorDates: Readonly<Record<string, string | null>>,
  today: string,
  folderName?: string,
  off: PublicV14Off = NO_OFF,
  options?: { followDates?: boolean },
): { flow: FlowPublicV14; choice: TakeChoiceV14; model: ImportPreviewModel } {
  const flow = toPreviewFlow(raw);
  const choice = buildV14Choice(flow, anchorDates, off);
  const opened = fromFlowPublic(flow, choice, today, { folderName: folderName ?? flow.title, followDates: options?.followDates });
  const read = rereadFlowPreview(flow, opened, today, { followDates: options?.followDates }, choice);
  return { flow, choice: read.choice, model: read.model };
}

/**
 * A date the picker may commit: a whole yyyy-mm-dd day with a year from 1900. Typing the year on a PC keyboard passes
 * through 0002 → 0020 → 0202 → 2026, and the input fires change at each step (ux-eval 12/9 C-T21: 0002-12-10 was kept).
 */
export function committableMilestoneDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m || Number(m[1]) < 1900) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/**
 * The milestone's date field. A picker choice (a whole day) applies at once; a year still being typed stays in the field
 * (no commit, no close) until it is whole. Leaving the field with an unfinished date puts the saved one back.
 */
function MilestoneDateInput({ label, inputKey, value, commit }: {
  label: string; inputKey: string; value: string | null; commit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => { setDraft(value ?? ''); }, [value]);
  return (
    <input
      type="date"
      className={s.msDateInput}
      aria-label={`${label} 날짜`}
      value={draft}
      data-v14-ms-input={inputKey}
      onChange={e => {
        const next = e.target.value;
        setDraft(next);
        if (committableMilestoneDate(next)) commit(next);
      }}
      onBlur={() => {
        if (!committableMilestoneDate(draft)) setDraft(value ?? '');
      }}
    />
  );
}

function ActionIcon({ kind }: { kind: 'dl' | 'copy' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={18}
      height={18}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'dl' ? (
        <>
          <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" />
          <path d="M5 19.5h14" />
        </>
      ) : (
        <>
          <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
          <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
        </>
      )}
    </svg>
  );
}

type HashWindow = { location: Pick<Location, 'hash' | 'pathname' | 'search'>; history: Pick<History, 'state' | 'replaceState'> };
/**
 * Gemini 비평 12/10: the date just picked goes after '#' in the address (history.replaceState, no new history entry), so
 * opening the same address in another browser keeps it. It never reaches a server. Clearing the date drops a '#d=' hash;
 * any other hash is left alone.
 */
export function writeDateHash(flow: PublicV14Input, dates: Readonly<Record<string, string | null>>, w?: HashWindow) {
  writeFitHash(flow, dates, NO_OFF, {}, w);
}

/**
 * 바깥 연결 v1.2: the whole fit (기준 날, lines and 단계 left out, the memo's event count) goes after '#' the same way.
 * A hash that is not ours is left alone unless there is a fit to write.
 */
export function writeFitHash(
  flow: PublicV14Input,
  dates: Readonly<Record<string, string | null>>,
  off: PublicV14Off,
  extra: { count?: number | null; resume?: boolean },
  w?: HashWindow,
) {
  const target = w ?? (typeof window === 'undefined' ? undefined : window);
  if (!target) return;
  const hash = publicV14FitHash(flow, dates, off, extra), current = target.location.hash;
  if (hash === current || (!hash && readPublicFit(current) === null)) return;
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search + hash);
}

/** Codex 5f749037 FIX 1: the fit came from another version of this Flow; the page drops it and says so. */
export const STALE_FIT_NOTE = '계획이 새 판으로 바뀌어서, 전에 맞춘 날짜와 뺀 줄은 지웠어요. 다시 맞춰 주세요.';

/** Public reads expose only the current edition. A calendar return names the full edition and
 *  a step. New files carry excluded IDs. For old files link.update still guarantees identical ID order.
 *  A plain fit with a stale short tag has no such target and must still be discarded. */
function arrivalOf(previewFlow: FlowPublicV14, hash: string | undefined, enabled: boolean) {
  const fit = hash ? readPublicFit(hash, enabled) : null;
  if (!fit) return null;
  const mine = publicFitVersion(previewFlow.versionId);
  const changed = fit.version ? fit.version !== previewFlow.versionId : !!(fit.ver && mine && fit.ver !== mine);
  const step = fit.step && previewFlow.steps.some(s => s.id === fit.step) ? fit.step : null;
  if (changed && !step) return { fit, dates: [], off: NO_OFF, returned: null, step, stale: true, note: STALE_FIT_NOTE };
  const dates = publicV14FitDates(fit.dates, previewFlow);
  const sets = fitOffSets(previewFlow, fit);
  return {
    dates,
    off: { steps: sets.steps, sections: sets.sections } as PublicV14Off,
    returned: fit.count ? { date: dates[0]?.date ?? null, count: fit.count } : null,
    fit, step,
    note: changed ? '이전 판은 볼 수 없어 최신 판을 열었어요. 고른 날짜와 뺀 항목은 그대로예요.' : null,
    stale: false,
  };
}
const withArrivalDates = (dates: Record<string, string | null>, hits: { key: string; date: string }[]) =>
  hits.reduce((acc, h) => (acc[h.key] ? acc : { ...acc, [h.key]: h.date }), dates);

export function PublicV14Page({
  flow,
  config = null,
  today: initialToday,
  initialDates,
  initialSheet = 'none',
  initialEditingAnchor = null,
  copyText = defaultCopyText,
  downloadIcs = downloadText,
  onImport,
  userAgent,
  initialHash,
  ask = false,
  askDone = ASK_DONE_WRITE,
  pressAsk,
  loopa,
  follow: followOpts,
}: PublicV14PageProps) {
  const { visitor } = useFirstCut();
  const { owner, call, prepareCreate } = useFlowAccess(config);
  const [today, setToday] = useState(() => initialToday || localToday());
  const followEnabled = (followOpts?.on ?? visitor) && !ask && 'flowId' in flow;
  const followPlace = useMemo(() => (followEnabled ? { followDates: true } : undefined), [followEnabled]);
  const previewFlow = useMemo(() => toPreviewFlow(flow), [flow]);
  const hasPublishedRecord = isPublicKey(previewFlow.flowId) && isVersionKey(previewFlow.versionId);
  const edition = visitor && hasPublishedRecord && editionLabel(flow);
  const [arrived] = useState(() => arrivalOf(previewFlow, initialHash, visitor));
  const askInfo = useMemo(() => (ask ? askOfFlow(previewFlow) : null), [ask, previewFlow]);
  // 따라 하기 고리 A: (a) the maker's line, (d)+(e) the lines, people and 신고 — only on a published Flow that is not an ask.
  const creatorOn = loopa?.creator ?? visitor;
  const notesOn = (loopa?.notes ?? visitor) && hasPublishedRecord && !askInfo;
  const account = useRuntimeCut(config, notesOn ? owner : null);
  const pageSigned = usePageNotesCall(notesOn && (account.creator || account.operator) ? config : null, owner);
  const loop = usePageLoop({ on: notesOn, makerOn: visitor, readOwner: !!loopa?.signed || account.creator, readOperator: !!loopa?.signed || account.operator, flowId: previewFlow.flowId, signed: loopa?.signed !== undefined ? loopa.signed : pageSigned,
    ...(loopa?.anon ? { anon: loopa.anon } : {}), initial: loopa?.initialNotes ?? null });
  // Use the published source, never the edition date or an author's personal channel, for the verification line.
  const official = notesOn && previewFlow.source.kind === 'official' && previewFlow.source.url;
  const changed = CHANGED_STEP_QA && notesOn && loop.data?.changedStep;
  const [loopSheet, setLoopSheet] = useState<{ kind: 'report'; noteId: string | null } | { kind: 'what' } | { kind: 'op' } | null>(null);
  // Only a published ask link counts presses (a draft preview has no link yet).
  const askDoneView = useAskDone(previewFlow.flowId, askDone && !!askInfo && hasPublishedRecord, pressAsk);

  // Device-local milestone dates ONLY: never written to storage or sent to any server.
  const [anchorDates, setAnchorDates] = useState<Record<string, string | null>>(() => {
    const dates = withArrivalDates(initialAnchorDates(previewFlow, initialDates), arrived?.dates ?? []);
    // 부탁: the day to do it starts on the 마감 (today when it is gone or there is none); '#d=' keeps a changed one.
    const a = ask ? askOfFlow(previewFlow) : null;
    return a && previewFlow.anchors?.[0] && !dates[previewFlow.anchors[0].key]
      ? { ...dates, [previewFlow.anchors[0].key]: askStartDay(a.due, initialToday || localToday()) } : dates;
  });
  // 바깥 연결 v1.2 맞추기: lines and whole 단계 left out. Device memory and the address '#' only.
  const [off, setOff] = useState<PublicV14Off>(() => arrived?.off ?? NO_OFF);
  // F3: arrived through a calendar memo link ('c=' in the hash): the date and count that went into the calendar.
  const [returned, setReturned] = useState<{ date: string | null; count: number } | null>(() => arrived?.returned ?? null);
  // F7: the receiver asked for something only FlowMe does (더하기, 고쳐 쓰기, 하루 개수).
  const [writeAsked, setWriteAsked] = useState(false);
  // v1.1: on a PC FlowMe comes first (sign-in works there).
  const [pc, setPc] = useState(() => userAgent !== undefined && !phoneUserAgent(userAgent));
  const [editingAnchor, setEditingAnchor] = useState<string | null>(initialEditingAnchor);
  const [sheet, setSheet] = useState<PublicV14Sheet>(() =>
    initialSheet !== 'none' || !arrived?.fit.resume ? initialSheet : inAppBrowser(userAgent) ? 'elsewhere' : 'login');
  const [status, setStatus] = useState<string | null>(arrived?.note ?? null);
  const [returnStep, setReturnStep] = useState(arrived?.step ?? null);
  const [importModel, setImportModel] = useState<ImportPreviewModel | null>(() =>
    initialSheet === 'import'
      ? buildV14ImportHandoff(
          previewFlow,
          initialAnchorDates(previewFlow, initialDates),
          initialToday || localToday(),
          undefined,
          NO_OFF,
          followPlace,
        ).model
      : null,
  );
  const [pendingChoice, setPendingChoice] = useState<TakeChoiceV14 | null>(null);
  // 첫 판 1: the follow sheet (null: closed), the 6-3 screen after the calendar file, and the day this device took the file.
  const [followSheet, setFollowSheet] = useState<FollowState | null>(null);
  const [calendarDone, setCalendarDone] = useState(false);
  const [tookOn, setTookOn] = useState<string | null>(null);
  const [countChoice, setCountChoice] = useState<{ flowId: string; versionId: string; owner: string | null; counted: boolean } | null>(null);
  const [followCountFailed, setFollowCountFailed] = useState(false);

  useEffect(() => {
    if (initialToday) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setToday(localToday());
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [initialToday]);

  // Bind a choice to this account only on the follow path, including a same-tab login return.
  useEffect(() => {
    if (!owner || !followEnabled || !(followOpts?.count ?? visitor) || (sheet !== 'login' && sheet !== 'import')) return;
    const { flowId, versionId } = previewFlow;
    const ticket = sheet === 'login'
      ? takeFollowCount(followOpts?.storage === undefined ? followTabStore() : followOpts.storage, flowId, versionId) : null;
    setCountChoice(previous => {
      if (previous?.flowId === flowId && previous.versionId === versionId && previous.owner === null) return { ...previous, owner };
      return ticket === null ? previous : { flowId, versionId, owner, counted: ticket };
    });
  }, [owner, sheet, previewFlow, followEnabled, followOpts]);

  // If the visitor signed in in another tab while the login sheet was open, continue directly to import.
  useEffect(() => {
    if (owner && sheet === 'login') setSheet('import');
  }, [owner, sheet]);

  // 바깥 연결 1단계 (STAGE1-v1 4절 7번): a calendar memo link brings the receiver back with '#d=YYYY-MM-DD'. The hash
  // never reaches a server; it fills the one 기준 날 here, on this device only, unless a date is already in.
  // v1.2: the same hash carries the lines left out, the memo link's count (F3) and the one-time "continue to FlowMe"
  // mark (F1 hand-off, F2 sign-in return), which is dropped from the address as soon as it is read.
  useEffect(() => {
    if (initialHash !== undefined) return;
    const got = arrivalOf(previewFlow, window.location.hash, visitor);
    if (!got) return;
    setReturnStep(got.step);
    if (got.note) setStatus(got.note);
    if (got.stale) {
      // another version's fit: off the address, and said once
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    // 부탁: the day filled from the 마감 is only a default, so a day in '#d=' (picked here before) takes its place.
    if (got.dates.length) setAnchorDates(prev => withArrivalDates(askInfo
      ? Object.fromEntries(Object.entries(prev).filter(([k]) => !got.dates.some(h => h.key === k))) : prev, got.dates));
    if (got.off.steps.size || got.off.sections.size) setOff(got.off);
    if (got.returned) setReturned(got.returned);
    if (got.fit.resume && !got.stale) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search
        + writePublicFit({ ...got.fit, resume: false }, visitor));
    }
    if (got.fit.resume) setSheet(prev => (prev !== 'none' ? prev : inAppBrowser(window.navigator.userAgent) ? 'elsewhere' : 'login'));
  }, [previewFlow, initialHash, askInfo, visitor]);
  useEffect(() => {
    if (!visitor || !hasPublishedRecord || !returnStep) return;
    const target = document.querySelector('[data-v14-step="' + CSS.escape(returnStep) + '"]');
    if (!target) return;
    const id = requestAnimationFrame(() => target.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(id);
  }, [visitor, hasPublishedRecord, returnStep]);
  // The plan link each event's memo starts with: this Flow's /f address on the site the visitor is on (a published Flow only).
  const [planUrl, setPlanUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    // Codex 5f749037 FIX 1: opened on a version (`?version=`), the memo link opens that version again (and the ask, as an ask).
    if (!hasPublishedRecord) return;
    const path = '/f/' + previewFlow.flowId;
    const local = visitor && window.location.pathname === '/alpha' + path;
    setPlanUrl(window.location.origin + (local ? '/alpha' : '') + path + publicPlaceQuery(window.location.search, !!askInfo));
  }, [hasPublishedRecord, previewFlow.flowId, askInfo, visitor]);

  // Gemini 비평 12/10: in an in-app browser the "다른 브라우저로 열기" help is open from the start (UA string only).
  const [inApp, setInApp] = useState<InAppBrowser | null>(() => inAppBrowser(userAgent));
  useEffect(() => {
    if (userAgent !== undefined) return;
    setInApp(inAppBrowser(window.navigator.userAgent));
    setPc(!phoneUserAgent(window.navigator.userAgent));
  }, [userAgent]);

  // The address with the fit, to move to another browser (not for sharing: [링크 복사] copies the clean one).
  async function handleCopyAddress() {
    const ok = await copyText(window.location.href);
    setStatus(ok ? '주소를 복사했어요. 다른 브라우저에 붙여 넣어 주세요.' : '주소를 복사하지 못했어요. 주소창을 길게 눌러 복사해 주세요.');
  }

  // v1.2: the link for someone else never carries what I fitted (no '#').
  async function handleCopyLink() {
    const ok = await copyText(cleanPublicUrl(window.location.href));
    setStatus(ok ? '링크를 복사했어요. 내가 고른 날짜와 뺀 줄은 들어가지 않아요.' : '링크를 복사하지 못했어요. 주소창을 길게 눌러 복사해 주세요.');
  }

  function fitHashWith(extra: { resume?: boolean } = {}, dates = anchorDates, nextOff = off) {
    return publicV14FitHash(previewFlow, dates, nextOff, { count: returned?.count ?? null, ...extra });
  }

  // F2: sign in in this tab and come back to this page with the same date and lines, the import sheet opening once.
  function rememberReturnHere() {
    if (followEnabled && (followOpts?.count ?? visitor)) {
      rememberFollowCount(followOpts?.storage === undefined ? followTabStore() : followOpts.storage, previewFlow.flowId, previewFlow.versionId,
        countChoice?.owner === null ? counted : null);
    }
    rememberPublicReturnInTab(window.location.pathname + publicPlaceQuery(window.location.search, !!askInfo) + fitHashWith({ resume: true }));
  }

  function setOffAndHash(next: PublicV14Off) {
    setOff(next);
    setStatus(null);
    writeFitHash(previewFlow, anchorDates, next, { count: returned?.count ?? null });
  }
  function toggleStep(id: string) {
    const steps = new Set(off.steps), sections = new Set(off.sections);
    const key = previewFlow.steps.find(st => st.id === id)?.sectionKey;
    if (key && sections.has(key)) {
      // Checking one line back inside an unchecked 단계: the 단계 opens, its other lines stay out.
      sections.delete(key);
      for (const st of previewFlow.steps) if (st.sectionKey === key) steps.add(st.id);
      steps.delete(id);
    } else if (steps.has(id)) steps.delete(id); else steps.add(id);
    setOffAndHash({ steps, sections });
  }
  function toggleSection(key: string) {
    const sections = new Set(off.sections), steps = new Set(off.steps);
    const inSection = previewFlow.steps.filter(st => st.sectionKey === key).map(st => st.id);
    if (sections.has(key)) {
      sections.delete(key);
      for (const id of inSection) steps.delete(id);
    } else {
      sections.add(key);
      for (const id of inSection) steps.add(id);
    }
    setOffAndHash({ steps, sections });
  }

  const view = useMemo(() => buildPublicV14View(previewFlow, anchorDates, today, off, followPlace), [previewFlow, anchorDates, today, off, followPlace]);
  const changedStep = changed && changed.versionId === previewFlow.versionId
    ? view.groups.flatMap(group => group.steps).find(item => item.step.id === changed.stepId) : null;
  // 부탁: one event on the day picked; the sender's 마감 is on the card, not a second event.
  const calendarFlow = useMemo(() => (askInfo ? { ...previewFlow, steps: previewFlow.steps.map(({ dueDate: _due, ...st }) => st) } : previewFlow), [askInfo, previewFlow]);
  const calendar = useMemo(() => buildPublicV14Calendar(calendarFlow, anchorDates, today, { planUrl, off, firstCut: visitor, ...followPlace }), [calendarFlow, anchorDates, today, planUrl, off, followPlace, visitor]);
  const planText = useMemo(() => buildPublicV14PlanText(flow), [flow]);

  const rootMilestones = view.milestones.filter(m => !m.isChained);
  const chainedMilestones = view.milestones.filter(m => m.isChained);
  const anyDateSet = rootMilestones.some(m => m.date !== null);

  function setMilestoneDate(key: string, nextDate: string | null) {
    const next = { ...anchorDates, [key]: nextDate };
    setAnchorDates(next);
    setStatus(null);
    writeFitHash(previewFlow, next, off, { count: returned?.count ?? null });
  }

  function openImport() {
    // F1: in an in-app browser Google sign-in is blocked, so say so at once and hand off to another browser. The
    // address then carries 'i=1' so the other browser continues straight into FlowMe.
    if (!owner && inApp) {
      writeFitHash(previewFlow, anchorDates, off, { count: returned?.count ?? null, resume: true });
      setSheet('elsewhere');
      return;
    }
    const handoff = buildV14ImportHandoff(previewFlow, anchorDates, today, undefined, off, followPlace);
    setImportModel(handoff.model);
    setPendingChoice(handoff.choice);
    setSheet('import');
  }

  function handleDownloadIcs() {
    if (!calendar.eventCount) return;
    try {
      const safeName = (view.draft.title || 'flow').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
      downloadIcs(`${safeName}.ics`, calendar.text, 'text/calendar;charset=utf-8');
      setStatus(`일정 ${calendar.eventCount}개의 캘린더 파일을 요청했어요.`);
    } catch {
      setStatus('달력 파일을 받지 못했어요. 다시 눌러 주세요.');
    }
  }

  async function handleCopyPlanText() {
    if (!view.draft.steps.length) return;
    const ok = await copyText(planText);
    if (ok) {
      setStatus('계획 글을 복사했어요. 카톡이나 메모에 바로 붙여 넣으세요.');
      setSheet('none');
    } else {
      setStatus(null);
      setSheet('copy-fallback');
    }
  }

  const metaParts: string[] = [];
  // (a) on: the maker's name moves to its own line under the title.
  if (view.draft.authorLabel && !creatorOn) metaParts.push(view.draft.authorLabel);
  if (view.summary.anchorCount === 1) metaParts.push(`${view.milestones[0].label} 기준`);
  else if (view.summary.anchorCount > 1) metaParts.push(`기준 날 ${view.summary.anchorCount}`);
  if (view.summary.sectionCount > 0) metaParts.push(`묶음 ${view.summary.sectionCount}`);
  metaParts.push(`할 일 ${view.summary.stepCount}개`);

  const activeChoice = pendingChoice ?? view.choice;

  // v1.2 버튼 순서: the calendar first; FlowMe first when the receiver asked for something only FlowMe does (F7), came
  // back through a memo link (F3), or is on a PC.
  // 부탁: the calendar leads even on a PC (ASK-LINK 3절); asking to write or coming back from sign-in still puts FlowMe first.
  const flowFirst = writeAsked || returned !== null || (pc && !askInfo);
  const allOff = view.summary.stepCount > 0 && view.summary.offCount === view.summary.stepCount;
  const rootKey = rootMilestones.length === 1 ? rootMilestones[0].key : null;
  const rootDate = rootKey ? anchorDates[rootKey] ?? null : null;
  const fitLine = view.summary.offCount > 0
    ? [`할 일 ${view.summary.stepCount}개 중 ${anyDateSet || rootMilestones.length === 0 ? calendar.eventCount : view.summary.stepCount - view.summary.offCount}개를 넣어요`, `${view.summary.offCount}개 뺌`,
      ...(calendar.omittedPast ? [`지난 ${calendar.omittedPast}개 뺌`] : [])].join(' · ')
    : null;
  // 첫 판 1 · 내 날짜로 따라 하기 (FOLLOW_MY_DATE): one button and one sheet. Not on an ask (it has its own page).
  const followOn = (followOpts?.on ?? visitor) && !askInfo && view.draft.steps.length > 0;
  const followCountOn = followOpts?.count ?? visitor;
  // The sheet's one day: the first 기준 날, or the start day of a Flow without one (1d, the implicit first 기준 날).
  const followKey = rootMilestones[0]?.key ?? FLOW_FIRST_ANCHOR;
  const followLabel = rootMilestones[0]?.label ?? null;
  const followSigned = usePageNotesCall(followOn && followCountOn && followOpts?.signed === undefined ? config : null, owner);
  const followSignedCall = followOpts?.signed !== undefined ? followOpts.signed : followSigned;
  const consentRequired = followOn && followCountOn && hasPublishedRecord;
  const counted = countChoice?.owner === owner && countChoice?.flowId === previewFlow.flowId && countChoice?.versionId === previewFlow.versionId
    ? countChoice.counted : null;
  const importCall = useMemo(() => consentRequired
    ? withFollowConsent(call, followSignedCall, previewFlow.flowId, counted, setFollowCountFailed)
    : call, [call, followSignedCall, consentRequired, previewFlow.flowId, counted]);
  function chooseCount(value: boolean) {
    setFollowCountFailed(false);
    setCountChoice({ flowId: previewFlow.flowId, versionId: previewFlow.versionId, owner, counted: value });
  }
  function followStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
    if (followOpts?.storage !== undefined) return followOpts.storage;
    return followDeviceStore();
  }
  useEffect(() => {
    if (followOn && hasPublishedRecord) setTookOn(calendarTookOn(followStore(), previewFlow.flowId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followOn, hasPublishedRecord, previewFlow.flowId]);
  function openFollow() {
    setStatus(null);
    setFollowSheet(initialFollow({ phone: !pc, signedIn: !!owner, returning: returned !== null || tookOn !== null, date: anchorDates[followKey] ?? null }));
  }
  // Auth can finish after the sheet opens. A deliberate calendar selection still wins.
  useEffect(() => {
    if (owner) setFollowSheet(f => f && !f.methodByHand ? { ...f, method: 'app', autoSwitched: false } : f);
  }, [owner]);
  function followDate(date: string) {
    setMilestoneDate(followKey, date);
    setFollowSheet(f => f && pickDate(f, date));
  }
  function followUnknown() {
    setMilestoneDate(followKey, null);
    setFollowSheet(f => f && pickUnknown(f));
  }
  /** The calendar file (1c). The first one on this device is counted once (calendar_take); the file goes even if that fails. */
  function takeCalendarFile(count: boolean): boolean {
    if (!calendar.eventCount) return false;
    try {
      const safeName = (view.draft.title || 'flow').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
      downloadIcs(`${safeName}.ics`, calendar.text, 'text/calendar;charset=utf-8');
    } catch {
      setStatus('달력 파일을 받지 못했어요. 다시 눌러 주세요.');
      return false;
    }
    setStatus(null);
    if (hasPublishedRecord) {
      const first = tookOn === null;
      rememberCalendarTook(followStore(), previewFlow.flowId, today);
      setTookOn(today);
      if (count && first) void (followOpts?.anon ?? anonNotesCall)({ kind: 'calendar', flowId: previewFlow.flowId }).catch(() => null);
    }
    return true;
  }
  function followGo() {
    const f = followSheet;
    if (!f) return;
    if (f.method === 'calendar') {
      if (!f.date || !takeCalendarFile(true)) return;
      setFollowSheet(null);
      setCalendarDone(true);
      return;
    }
    if (consentRequired) chooseCount(f.counted);
    setFollowSheet(null);
    openImport();
  }
  const followLines = followSheet
    ? followSpanLine({ method: followSheet.method, date: followSheet.date, eventCount: calendar.eventCount,
      steps: view.groups.flatMap(g => g.steps.map(it => ({ title: it.step.title, date: it.date, past: it.past, off: it.off }))),
      undated: calendar.omittedUndated, past: calendar.omittedPast })
    : [];
  const iphone = /iPhone|iPad|iPod/.test(userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent));
  const followFoot = (
    <>
      <button type="button" className={`${s.btn} ${s.btnP} ${s.btnW}`} disabled={allOff} data-follow-btn="" onClick={openFollow}>
        {FOLLOW_COPY.button}
      </button>
      {tookOn && (
        <p className={s.followTook} data-follow-took={tookOn}>
          {FOLLOW_COPY.took(tookOn)}
        </p>
      )}
      <div className={s.btnRow}>
        <button type="button" className={s.textBtn} data-v14-copy-btn="" onClick={() => void handleCopyPlanText()}>
          계획 글 복사
        </button>
        {hasPublishedRecord && (
          <button type="button" className={s.textBtn} data-v14-copy-link="" onClick={() => void handleCopyLink()}>
            링크 복사
          </button>
        )}
      </div>
    </>
  );
  const importButton = (
    <button
      type="button"
      className={`${s.btn} ${flowFirst ? s.btnP : s.btnS} ${s.btnW}`}
      disabled={view.draft.steps.length === 0 || allOff}
      data-v14-import-btn=""
      onClick={openImport}
    >
      FlowMe로 가져오기
    </button>
  );
  const calendarButton = (
    <button
      type="button"
      className={`${s.btn} ${flowFirst ? s.btnS : s.btnP} ${s.btnW}`}
      disabled={calendar.eventCount === 0}
      data-v14-ics-btn=""
      onClick={handleDownloadIcs}
    >
      <ActionIcon kind="dl" />
      <span>{calendar.eventCount > 0 ? `내 캘린더에 넣기 · ${calendar.eventCount}개` : '내 캘린더에 넣기'}</span>
    </button>
  );

  return (
    <div className={s.root} data-public-v14="">
      <div className={s.app}>
        <header className={s.top}>
          <span className={s.brand}>FlowMe</span>
          {owner ? (
            <a className={s.topLink} href="/alpha">내 공간으로</a>
          ) : (
            <span className={s.topRight}>로그인 없이 보는 중</span>
          )}
        </header>

        <main className={s.main}>
          {askInfo && rootKey ? (
            <AskReceive ask={askInfo} today={today} day={anchorDates[rootKey] ?? null} onDay={d => setMilestoneDate(rootKey, d)}
              inApp={inApp !== null && !owner} onCopyAddress={() => void handleCopyAddress()} done={askDoneView} />
          ) : (<>
          <OwnerLine loop={loop} />
          <header className={s.hero}>
            <h1 className={s.title}>{view.draft.title}</h1>
            {creatorOn && <CreatorHead draft={previewFlow} />}
            {edition && <p className={s.meta} data-flow-edition="">{edition}</p>}
            {changed && changedStep && <div className={s.noteBox} data-changed-step={changedStep.step.id}>
              <b>이번 판에 달라진 단계</b>
              <p>{[changedStep.dateLabel || changedStep.relativeLabel, changedStep.dueLabel, changedStep.step.title].filter(Boolean).join(' · ')}</p>
              <p>“{changed.note.body}” <small>{noteMonth(changed.note.month)} · 앞 판 기록</small></p>
            </div>}
            {view.draft.summary && <p className={s.summary}>{view.draft.summary}</p>}
            <p className={s.meta} data-v14-summary="">{metaParts.join(' · ')}</p>
            <PeopleAndChip loop={loop} />
            {official ? (
              <p className={s.meta} data-v14-official="">
                <a className={s.sourceLink} href={official} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                  공식 안내 보기{view.draft.source.label && ' · ' + view.draft.source.label} ↗
                </a>
                {isTuDate(flow.page?.checkedOn) && <> · 확인일 <time dateTime={flow.page.checkedOn}>{flow.page.checkedOn}</time></>}
              </p>
            ) : creatorOn && view.draft.source.kind === 'mine' && view.draft.source.url ? null : view.draft.source.url ? (
              <a
                className={s.sourceLink}
                href={view.draft.source.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {view.draft.source.label || '원문'} ↗
              </a>
            ) : view.draft.source.label ? (
              <p className={s.meta}>{view.draft.source.label}</p>
            ) : null}
          </header>

          {returned && (
            <div className={s.noteBox} data-v14-returned="">
              <p>
                {returned.date ? `${formatV14ShortDate(returned.date)} 기준, ` : ''}
                {view.summary.offCount > 0 ? `${view.summary.offCount}개 빼고 ` : ''}
                {`일정 ${returned.count}개를 넣었던 계획이에요.`}
              </p>
              {returned.date && rootDate && rootDate !== returned.date && (
                <p data-v14-returned-moved="">
                  {`캘린더에 있는 ${formatV14ShortDate(returned.date)} 기준 일정 ${returned.count}개는 그대로 있어요. 캘린더로 다시 넣으려면 먼저 지워 주세요. FlowMe로 가져오면 날짜 하나만 고치면 돼요.`}
                </p>
              )}
              {rootKey && (
                <button type="button" className={s.textBtn} data-v14-returned-date="" onClick={() => setEditingAnchor(rootKey)}>
                  날짜 바꾸기
                </button>
              )}
            </div>
          )}

          {view.milestones.length > 0 && (
            <section className={s.msCard} aria-label="기준 날" data-v14-milestones="">
              {rootMilestones.map(ms => {
                const open = editingAnchor === ms.key;
                const children = chainedMilestones.filter(c => c.parentKey === ms.key);
                return (
                  <div key={ms.key} className={s.msBlock} data-v14-milestone={ms.key}>
                    <div className={s.msRow}>
                      <span className={s.msFlag}>
                        <BaseDayTag size={18} />
                      </span>
                      <span className={s.msLabelWrap}>
                        <span className={s.msName}>{ms.label}</span>
                        {ms.isLater && (
                          <span className={s.msLater} data-v14-ms-later={ms.key}>
                            나중에 정하기
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className={`${s.msDateBtn}${ms.date ? '' : ` ${s.msDateBtnEmpty}`}`}
                        aria-expanded={open}
                        aria-label={ms.date ? `${ms.label} 날짜 ${ms.dateButtonLabel} 바꾸기` : `${ms.label} 날짜 넣기`}
                        data-v14-ms-btn={ms.key}
                        onClick={() => setEditingAnchor(open ? null : ms.key)}
                      >
                        <span>{ms.dateButtonLabel}</span>
                        <V14Icon name="down" size={15} />
                      </button>
                    </div>

                    {open && (
                      <div className={s.msPicker} data-v14-ms-picker={ms.key}>
                        <MilestoneDateInput
                          label={ms.label}
                          inputKey={ms.key}
                          value={ms.date}
                          commit={val => {
                            setMilestoneDate(ms.key, val);
                            setEditingAnchor(null);
                          }}
                        />
                        <button
                          type="button"
                          className={`${s.msClearBtn}${ms.isLater ? ` ${s.msClearBtnOn}` : ''}`}
                          aria-pressed={ms.isLater}
                          data-v14-ms-clear={ms.key}
                          onClick={() => {
                            setMilestoneDate(ms.key, null);
                            setEditingAnchor(null);
                          }}
                        >
                          나중에 정하기
                        </button>
                      </div>
                    )}

                    {children.map(child => (
                      <div key={child.key} className={s.msSubRow} data-v14-milestone-chained={child.key}>
                        <BaseDayTag size={15} />
                        <span>
                          {child.label}
                          {child.parentLabel && child.gapText ? ` · ${child.parentLabel} ${child.gapText}` : ''}
                          {child.date ? ` · ${child.dateButtonLabel}` : ' · 나중에 정하기'}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}

              {chainedMilestones
                .filter(c => !rootMilestones.some(r => r.key === c.parentKey))
                .map(child => (
                  <div key={child.key} className={s.msSubRow} data-v14-milestone-chained={child.key}>
                    <BaseDayTag size={15} />
                    <span>
                      {child.label}
                      {child.parentLabel && child.gapText ? ` · ${child.parentLabel} ${child.gapText}` : ''}
                      {child.date ? ` · ${child.dateButtonLabel}` : ' · 나중에 정하기'}
                    </span>
                  </div>
                ))}

              <p className={s.msHint}>
                {anyDateSet
                  ? '넣은 날짜는 나만 보여요 · 누르면 바꿀 수 있어요'
                  : '날짜를 넣으면 이어진 단계 날짜가 바로 계산돼요 · 이 기기에서만 보여요'}
              </p>
            </section>
          )}

          {fitLine ? (
            <p className={s.fitCount} data-v14-fit-count="">
              {fitLine}
            </p>
          ) : calendar.pastNotice && (
            <p className={s.omitNote} data-v14-ics-past="">
              {calendar.pastNotice}
            </p>
          )}
          <section className={s.timeline} aria-label="단계 순서" data-v14-timeline="">
            {view.groups.length === 0 ? (
              <p className={s.empty}>할 일이 아직 없어요.</p>
            ) : (
              view.groups.map(group => (
                <div key={group.key ?? '__unsectioned'} data-v14-section={group.key ?? ''}>
                  {group.label && (
                    <div className={s.secHead} data-v14-section-off={group.off ? '1' : undefined}>
                      {/* v1.3: one check on the 단계 title; unchecking leaves out every line in it, checking brings them back. */}
                      <label className={s.secLabel}>
                        {group.key && (
                          <input
                            type="checkbox"
                            className={s.fitCheck}
                            checked={!group.off}
                            ref={el => { if (el) el.indeterminate = !group.off && group.steps.some(st => st.off); }}
                            aria-label={`${group.label} 단계 넣기`}
                            data-v14-section-check={group.key}
                            onChange={() => toggleSection(group.key!)}
                          />
                        )}
                        <span>{group.label}</span>
                        {group.anchorLabel && <span className={s.secAnchor}>{group.anchorLabel}</span>}
                      </label>
                      <span className={s.secCount}>
                        {group.steps.some(st => st.off)
                          ? `${group.steps.filter(st => !st.off).length}/${group.steps.length}개`
                          : `${group.steps.length}개`}
                      </span>
                    </div>
                  )}
                  <ol className={s.tlList}>
                    {group.steps.map(item => (
                      <li
                        key={item.step.id}
                        className={item.off ? `${s.tlStep} ${s.tlStepFit} ${s.tlStepOff}` : `${s.tlStep} ${s.tlStepFit}`}
                        data-v14-step-off={item.off ? '1' : undefined}
                        data-v14-step={item.step.id}
                        data-v14-step-date={item.date ?? ''}
                        data-v14-step-kind={item.placed.kind}
                      >
                        <span className={s.tlNum} aria-hidden="true">{item.index}</span>
                        {/* v1.3: a check per line, all checked at first; an unchecked line stays here dimmed. */}
                        <label className={s.stepCheck}>
                          <input
                            type="checkbox"
                            className={s.fitCheck}
                            checked={!item.off}
                            aria-label={`${item.step.title} 넣기`}
                            data-v14-step-check={item.step.id}
                            onChange={() => toggleStep(item.step.id)}
                          />
                        </label>
                        <p className={s.tlWhen}>
                          {item.dateLabel ? (
                            <>
                              <span className={s.tlDate}>{item.dateLabel}</span>
                              {item.fixed ? (
                                <span className={s.tlTag} data-v14-fixed-tag="">날짜 고정</span>
                              ) : item.relativeLabel ? (
                                <span>· {item.relativeLabel}</span>
                              ) : null}
                            </>
                          ) : item.relativeLabel ? (
                            <>
                              <span className={s.tlRel}>{item.relativeLabel}</span>
                              {item.waiting && <span className={s.tlTag}>나중에 정하기</span>}
                            </>
                          ) : (
                            <span className={s.tlTag}>날짜 없음</span>
                          )}
                          {item.step.time && <span>· {item.step.time}</span>}
                          {item.past && <span className={`${s.tlTag} ${s.tlTagPast}`}>지남</span>}
                        </p>

                        <h2 className={s.tlTitle}>{item.step.title}</h2>

                        {item.repeatLabel && (
                          <p className={s.tlRepeat} data-v14-step-repeat="">
                            <V14Icon name="rep" size={14} />
                            <span>반복 · {item.repeatLabel}</span>
                          </p>
                        )}
                        {item.dueLabel && <p className={s.tlMeta}>{item.dueLabel}</p>}
                        {item.step.description && <p className={s.tlDesc}>{item.step.description}</p>}
                        {item.step.goal && (
                          <p className={s.tlMeta}>목표: {item.step.goal.target}{item.step.goal.unit}</p>
                        )}
                        {item.step.completion && <p className={s.tlMeta}>완료 기준: {item.step.completion}</p>}
                        {item.step.caution && <p className={s.tlCaution}>주의: {item.step.caution}</p>}
                        {item.step.subchecks.length > 0 && (
                          <ul className={s.tlChecks} data-v14-subchecks="">
                            {item.step.subchecks.map(sub => (
                              <li key={sub.id}>{sub.title}</li>
                            ))}
                          </ul>
                        )}
                        {item.step.sourceUrl && (
                          <a
                            className={s.tlSource}
                            href={item.step.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            referrerPolicy="no-referrer"
                          >
                            단계 원문 ↗
                          </a>
                        )}
                        <StepNotes loop={loop} stepId={item.step.id} onReport={noteId => setLoopSheet({ kind: 'report', noteId })} />
                      </li>
                    ))}
                  </ol>
                </div>
              ))
            )}
          </section>

          {/* F7: writing (더하기, 고쳐 쓰기, 하루 개수) is FlowMe's; these say so and bring FlowMe first. */}
          {view.draft.steps.length > 0 && (
            <div className={s.writeRow} data-v14-write-row="">
              <button type="button" className={s.textBtn} data-v14-write="add" onClick={() => setWriteAsked(true)}>
                + 할 일 더하기
              </button>
              <button type="button" className={s.textBtn} data-v14-write="edit" onClick={() => setWriteAsked(true)}>
                고쳐 쓰기·하루 개수
              </button>
            </div>
          )}
          {writeAsked && (
            <div className={s.noteBox} data-v14-write-note="">
              <p>이건 FlowMe에서 돼요. 지금까지 맞춘 건 그대로 가져가요.</p>
              {inApp && !owner && (
                <p>여기선 구글 로그인이 안 돼요. 메뉴(⋯)에서 다른 브라우저로 열면 로그인할 수 있어요. 맞춘 날짜와 뺀 줄도 주소에 함께 가요.</p>
              )}
              {/* v1.3: the other way — put it in the calendar as fitted now, write later. */}
              <p>지금 맞춘 대로 캘린더에 넣고, 고쳐 쓰기는 나중에 해도 돼요.</p>
              <button
                type="button"
                className={`${s.btn} ${s.btnS} ${s.btnW}`}
                disabled={calendar.eventCount === 0}
                data-v14-write-calendar=""
                onClick={handleDownloadIcs}
              >
                <ActionIcon kind="dl" />
                <span>{calendar.eventCount > 0 ? `지금 맞춘 대로 캘린더에 넣기 · ${calendar.eventCount}개` : '날짜를 넣으면 캘린더에 넣을 수 있어요'}</span>
              </button>
            </div>
          )}
          <LoopFoot loop={loop} onWhat={() => setLoopSheet({ kind: 'what' })} onReportFlow={() => setLoopSheet({ kind: 'report', noteId: null })}
            onReports={() => setLoopSheet({ kind: 'op' })} />
          </>)}
        </main>

        <footer className={s.bottom} data-v14-bottom="">
          {followOn ? followFoot : (<>
          {flowFirst ? importButton : calendarButton}
          {flowFirst ? calendarButton : importButton}
          <div className={s.btnRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnS}`}
              disabled={view.draft.steps.length === 0}
              data-v14-copy-btn=""
              onClick={() => void handleCopyPlanText()}
            >
              <ActionIcon kind="copy" />
              <span>계획 글 복사</span>
            </button>
            {hasPublishedRecord && (
              <button type="button" className={`${s.btn} ${s.btnS}`} data-v14-copy-link="" onClick={() => void handleCopyLink()}>
                <ActionIcon kind="copy" />
                <span>링크 복사</span>
              </button>
            )}
          </div>
          {calendar.omittedNotice && (
            <p className={s.omitNote} data-v14-ics-omitted="">
              {calendar.omittedNotice}
            </p>
          )}
          <details className={s.omitNote} open={inApp !== null} data-v14-open-elsewhere={inApp ?? ''}>
            <summary>캘린더가 열리지 않나요? 다른 브라우저로 열기</summary>
            <p>{openElsewhereHint(inApp)}</p>
            <button type="button" className={`${s.btn} ${s.btnS}`} data-v14-copy-address="" onClick={() => void handleCopyAddress()}>
              <ActionIcon kind="copy" />
              <span>주소 복사</span>
            </button>
          </details>
          </>)}
          {status && (
            <p className={s.statusLine} role="status" data-v14-status="">
              {status}
            </p>
          )}
        </footer>
      </div>

      {loop.on && loopSheet?.kind === 'report' && (
        <ReportSheet key={loopSheet.noteId ?? 'flow'} loop={loop} flowId={previewFlow.flowId} noteId={loopSheet.noteId} close={() => setLoopSheet(null)} />
      )}
      {loop.on && loopSheet?.kind === 'what' && <WhatIsPublicSheet close={() => setLoopSheet(null)} />}
      {loop.on && loop.operator && loopSheet?.kind === 'op' && <OperatorReportsSheet loop={loop} close={() => setLoopSheet(null)} />}
      {followOn && followSheet && (
        <FollowSheet title={view.draft.title} stepCount={view.summary.stepCount - view.summary.offCount} anchorLabel={followLabel} today={today}
          state={followSheet} lines={followLines} eventCount={calendar.eventCount} signedIn={!!owner} countOn={followCountOn && hasPublishedRecord}
          onSafari={inApp && iphone ? copyText : undefined} status={status}
          onDate={followDate} onUnknown={followUnknown} onMethod={m => setFollowSheet(f => f && pickMethod(f, m))}
          onCounted={on => setFollowSheet(f => f && { ...f, counted: on })} onGo={followGo} close={() => setFollowSheet(null)} />
      )}
      {followOn && calendarDone && (
        <CalendarDoneSheet eventCount={calendar.eventCount} inApp={inApp !== null} iphone={iphone} hint={openElsewhereHint(inApp)} status={status}
          onAgain={() => { takeCalendarFile(false); }} onElsewhere={copyText} close={() => setCalendarDone(false)} />
      )}

      {sheet === 'copy-fallback' && (
        <PlanCopyFallback
          text={planText}
          sheetId="public-v14-copy-fallback"
          onClose={() => setSheet('none')}
          onRetry={() => void handleCopyPlanText()}
        />
      )}

      {sheet === 'import' && owner && hasPublishedRecord && (
        <div className={s.modalScrim} data-v4-scrim="" onClick={() => setSheet('none')}>
          <SheetSection
            close={() => setSheet('none')}
            className={s.modalSheet}
            role="dialog"
            aria-modal="true"
            aria-label="FlowMe로 가져오기"
            data-v14-import-modal=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title="FlowMe로 가져오기" close={() => setSheet('none')} />
            {consentRequired && counted === null ? (
              <div className={s.modalBody}>
                <p>이 계정을 따라 하는 사람 수에 더할까요?</p>
                <p>{FOLLOW_COPY.countSub}</p>
                <button type="button" className={`${s.btn} ${s.btnP} ${s.btnW}`} onClick={() => chooseCount(true)}>더하기</button>
                <button type="button" className={`${s.btn} ${s.btnS} ${s.btnW}`} onClick={() => chooseCount(false)}>더하지 않기</button>
              </div>
            ) : <ImportFolder
              key={owner}
              flow={previewFlow}
              owner={owner}
              call={importCall}
              prepareCreate={prepareCreate}
              today={today}
              choice={activeChoice}
              onChange={next => setPendingChoice(next)}
              carried={anyDateSet}
              onDone={() => setFollowCountFailed(false)}
              onBack={() => setSheet('none')}
              followDates={followPlace?.followDates}
            />}
            {followCountFailed && <p className={s.statusLine} role="status" data-follow-count-failed="">{FOLLOW_COUNT_FAILED}</p>}
          </SheetSection>
        </div>
      )}

      {sheet === 'import' && !(owner && hasPublishedRecord) && importModel && (
        <FlowImportSheet
          model={importModel}
          onChange={next => {
            const read = rereadFlowPreview(previewFlow, next, today, followPlace ?? {}, activeChoice);
            setImportModel(read.model);
            setPendingChoice(read.choice);
          }}
          onSubmit={finalModel => {
            const read = rereadFlowPreview(previewFlow, finalModel, today, followPlace ?? {}, activeChoice);
            setImportModel(read.model);
            setPendingChoice(read.choice);
            if (onImport) {
              onImport(read.choice, read.model);
              setSheet('none');
            } else {
              setSheet('login');
            }
          }}
          close={() => setSheet('none')}
          presentation="modal"
        />
      )}

      {sheet === 'elsewhere' && (
        <div className={s.modalScrim} data-v4-scrim="" onClick={() => setSheet('none')}>
          <SheetSection
            close={() => setSheet('none')}
            className={s.modalSheet}
            role="dialog"
            aria-modal="true"
            aria-label="여기선 로그인이 안 돼요"
            data-v14-elsewhere-sheet={inApp ?? ''}
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title="여기선 로그인이 안 돼요" close={() => setSheet('none')} />
            <div className={s.modalBody}>
              <p className={s.modalText}>
                이 앱 안 화면에서는 구글 로그인이 막혀요. 다른 브라우저로 열면 맞춘 날짜와 뺀 줄 그대로 FlowMe로 이어져요.
              </p>
              <p className={s.modalText}>
                {inApp === 'kakaotalk'
                  ? '오른쪽 위 ⋯ → 다른 브라우저로 열기를 눌러 주세요.'
                  : '메뉴(⋯ 또는 ⋮)에서 \'브라우저로 열기\'를 누르거나, 주소를 복사해 Chrome·Safari에 붙여 넣어 주세요.'}
              </p>
              <button
                type="button"
                className={`${s.btn} ${s.btnP} ${s.btnW}`}
                data-v14-elsewhere-copy=""
                onClick={() => void handleCopyAddress()}
              >
                주소 복사
              </button>
              <button
                type="button"
                className={`${s.btn} ${s.btnS} ${s.btnW}`}
                onClick={() => setSheet('none')}
              >
                돌아가기
              </button>
              {status && <p className={s.statusLine} role="status">{status}</p>}
            </div>
          </SheetSection>
        </div>
      )}

      {sheet === 'login' && (
        <div className={s.modalScrim} data-v4-scrim="" onClick={() => setSheet('none')}>
          <SheetSection
            close={() => setSheet('none')}
            className={s.modalSheet}
            role="dialog"
            aria-modal="true"
            aria-label="로그인하고 넣어요"
            data-v14-login-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title="로그인하고 넣어요" close={() => setSheet('none')} />
            <div className={s.modalBody}>
              <p className={s.modalText}>
                로그인하면 이 화면으로 돌아와, 고른 날짜와 뺀 줄 그대로 내 FlowMe 폴더에 넣어요.
              </p>
              <a
                className={s.loginLink}
                href="/alpha/login"
                data-v14-login-link=""
                onClick={rememberReturnHere}
              >
                로그인 · 가입하기
              </a>
              <button
                type="button"
                className={`${s.btn} ${s.btnS} ${s.btnW}`}
                onClick={() => setSheet('none')}
              >
                돌아가기
              </button>
            </div>
          </SheetSection>
        </div>
      )}
    </div>
  );
}
