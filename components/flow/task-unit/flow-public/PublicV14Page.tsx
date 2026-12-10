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
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { inAppBrowser, openElsewhereHint, type InAppBrowser } from '../../../../lib/flow/task-unit/flow/in-app-browser';
import {
  allowlistedDraftV14,
  buildPublicV14Calendar,
  buildPublicV14PlanText,
  buildPublicV14View,
  buildV14Choice,
  initialAnchorDates,
  publicV14DateHash,
  publicV14HashDate,
  PUBLIC_V14_DATE_HASH,
  type PublicV14Input,
} from '../../../../lib/flow/task-unit/flow/public-v14';
import type { FlowPublicV14, TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import { isPublicKey, isVersionKey } from '../../../../lib/flow/task-unit/server/flow-wire';
import { PlanCopyFallback, defaultCopyText } from '../flows/PlanCopyFallback';
import { FlowImportSheet } from '../import/FlowImportSheet';
import { fromFlowPublic, rereadFlowPreview, type ImportPreviewModel } from '../import/preview-model';
import { downloadText } from '../migration/client';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { V14Icon } from '../v14-icons';
import { useFlowAccess } from './Access';
import { ImportFolder } from './ImportFolder';
import '../import/import-v14.css';
import s from './public-v14.module.css';

export type PublicV14Sheet = 'none' | 'import' | 'login' | 'copy-fallback';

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
};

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
): { flow: FlowPublicV14; choice: TakeChoiceV14; model: ImportPreviewModel } {
  const flow = toPreviewFlow(raw);
  const choice = buildV14Choice(flow, anchorDates);
  const opened = fromFlowPublic(flow, choice, today, { folderName: folderName ?? flow.title });
  const read = rereadFlowPreview(flow, opened, today, {}, choice);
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
  const target = w ?? (typeof window === 'undefined' ? undefined : window);
  if (!target) return;
  const hash = publicV14DateHash(flow, dates), current = target.location.hash;
  if (hash === current || (!hash && !PUBLIC_V14_DATE_HASH.test(current))) return;
  target.history.replaceState(target.history.state, '', target.location.pathname + target.location.search + hash);
}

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
}: PublicV14PageProps) {
  const { owner, call } = useFlowAccess(config);
  const [today, setToday] = useState(() => initialToday || localToday());
  const previewFlow = useMemo(() => toPreviewFlow(flow), [flow]);
  const hasPublishedRecord = isPublicKey(previewFlow.flowId) && isVersionKey(previewFlow.versionId);

  // Device-local milestone dates ONLY: never written to storage or sent to any server.
  const [anchorDates, setAnchorDates] = useState<Record<string, string | null>>(() =>
    initialAnchorDates(previewFlow, initialDates),
  );
  const [editingAnchor, setEditingAnchor] = useState<string | null>(initialEditingAnchor);
  const [sheet, setSheet] = useState<PublicV14Sheet>(initialSheet);
  const [status, setStatus] = useState<string | null>(null);
  const [importModel, setImportModel] = useState<ImportPreviewModel | null>(() =>
    initialSheet === 'import'
      ? buildV14ImportHandoff(
          previewFlow,
          initialAnchorDates(previewFlow, initialDates),
          initialToday || localToday(),
        ).model
      : null,
  );
  const [pendingChoice, setPendingChoice] = useState<TakeChoiceV14 | null>(null);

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

  // If the visitor signed in in another tab while the login sheet was open, continue directly to import.
  useEffect(() => {
    if (owner && sheet === 'login') setSheet('import');
  }, [owner, sheet]);

  // 바깥 연결 1단계 (STAGE1-v1 4절 7번): a calendar memo link brings the receiver back with '#d=YYYY-MM-DD'. The hash
  // never reaches a server; it fills the one 기준 날 here, on this device only, unless a date is already in.
  useEffect(() => {
    const hit = publicV14HashDate(window.location.hash, previewFlow);
    if (hit) setAnchorDates(prev => (prev[hit.key] ? prev : { ...prev, [hit.key]: hit.date }));
  }, [previewFlow]);
  // The plan link each event's memo starts with: this Flow's /f address on the site the visitor is on (a published Flow only).
  const [planUrl, setPlanUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (hasPublishedRecord) setPlanUrl(window.location.origin + '/f/' + previewFlow.flowId);
  }, [hasPublishedRecord, previewFlow.flowId]);

  // Gemini 비평 12/10: in an in-app browser the "다른 브라우저로 열기" help is open from the start (UA string only).
  const [inApp, setInApp] = useState<InAppBrowser | null>(() => inAppBrowser(userAgent));
  useEffect(() => {
    if (userAgent === undefined) setInApp(inAppBrowser(window.navigator.userAgent));
  }, [userAgent]);

  async function handleCopyAddress() {
    const ok = await copyText(window.location.href);
    setStatus(ok ? '주소를 복사했어요. 다른 브라우저에 붙여 넣어 주세요.' : '주소를 복사하지 못했어요. 주소창을 길게 눌러 복사해 주세요.');
  }

  const view = useMemo(() => buildPublicV14View(previewFlow, anchorDates, today), [previewFlow, anchorDates, today]);
  const calendar = useMemo(() => buildPublicV14Calendar(previewFlow, anchorDates, today, { planUrl }), [previewFlow, anchorDates, today, planUrl]);
  const planText = useMemo(() => buildPublicV14PlanText(previewFlow), [previewFlow]);

  const rootMilestones = view.milestones.filter(m => !m.isChained);
  const chainedMilestones = view.milestones.filter(m => m.isChained);
  const anyDateSet = rootMilestones.some(m => m.date !== null);

  function setMilestoneDate(key: string, nextDate: string | null) {
    const next = { ...anchorDates, [key]: nextDate };
    setAnchorDates(next);
    setStatus(null);
    writeDateHash(previewFlow, next);
  }

  function openImport() {
    const handoff = buildV14ImportHandoff(previewFlow, anchorDates, today);
    setImportModel(handoff.model);
    setPendingChoice(handoff.choice);
    setSheet('import');
  }

  function handleDownloadIcs() {
    if (!calendar.eventCount) return;
    try {
      const safeName = (view.draft.title || 'flow').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
      downloadIcs(`${safeName}.ics`, calendar.text, 'text/calendar;charset=utf-8');
      setStatus(`일정 ${calendar.eventCount}개의 달력 파일을 받았어요.`);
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
  if (view.draft.authorLabel) metaParts.push(view.draft.authorLabel);
  if (view.summary.anchorCount === 1) metaParts.push(`${view.milestones[0].label} 기준`);
  else if (view.summary.anchorCount > 1) metaParts.push(`이정표 ${view.summary.anchorCount}`);
  if (view.summary.sectionCount > 0) metaParts.push(`묶음 ${view.summary.sectionCount}`);
  metaParts.push(`할 일 ${view.summary.stepCount}개`);

  const activeChoice = pendingChoice ?? view.choice;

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
          <header className={s.hero}>
            <h1 className={s.title}>{view.draft.title}</h1>
            {view.draft.summary && <p className={s.summary}>{view.draft.summary}</p>}
            <p className={s.meta} data-v14-summary="">{metaParts.join(' · ')}</p>
            {view.draft.source.url ? (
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

          {view.milestones.length > 0 && (
            <section className={s.msCard} aria-label="이정표" data-v14-milestones="">
              {rootMilestones.map(ms => {
                const open = editingAnchor === ms.key;
                const children = chainedMilestones.filter(c => c.parentKey === ms.key);
                return (
                  <div key={ms.key} className={s.msBlock} data-v14-milestone={ms.key}>
                    <div className={s.msRow}>
                      <span className={s.msFlag}>
                        <V14Icon name="flag" size={18} />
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
                        <V14Icon name="flag" size={15} />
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
                    <V14Icon name="flag" size={15} />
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

          {calendar.pastNotice && (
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
                    <div className={s.secHead}>
                      <span className={s.secLabel}>
                        <span>{group.label}</span>
                        {group.anchorLabel && <span className={s.secAnchor}>{group.anchorLabel}</span>}
                      </span>
                      <span className={s.secCount}>{group.steps.length}개</span>
                    </div>
                  )}
                  <ol className={s.tlList}>
                    {group.steps.map(item => (
                      <li
                        key={item.step.id}
                        className={s.tlStep}
                        data-v14-step={item.step.id}
                        data-v14-step-date={item.date ?? ''}
                        data-v14-step-kind={item.placed.kind}
                      >
                        <span className={s.tlNum} aria-hidden="true">{item.index}</span>
                        <p className={s.tlWhen}>
                          {item.dateLabel ? (
                            <>
                              <span className={s.tlDate}>{item.dateLabel}</span>
                              {item.fixed ? (
                                <span className={s.tlTag} data-v14-fixed-tag="">날짜 박힘</span>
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
                      </li>
                    ))}
                  </ol>
                </div>
              ))
            )}
          </section>
        </main>

        <footer className={s.bottom} data-v14-bottom="">
          <button
            type="button"
            className={`${s.btn} ${s.btnP} ${s.btnW}`}
            disabled={view.draft.steps.length === 0}
            data-v14-import-btn=""
            onClick={openImport}
          >
            FlowMe로 가져오기
          </button>
          <div className={s.btnRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnS}`}
              disabled={calendar.eventCount === 0}
              data-v14-ics-btn=""
              onClick={handleDownloadIcs}
            >
              <ActionIcon kind="dl" />
              <span>달력 파일(.ics)</span>
            </button>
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
          {status && (
            <p className={s.statusLine} role="status" data-v14-status="">
              {status}
            </p>
          )}
        </footer>
      </div>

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
            <ImportFolder
              key={owner}
              flow={previewFlow}
              owner={owner}
              call={call}
              today={today}
              choice={activeChoice}
              onChange={next => setPendingChoice(next)}
              carried={anyDateSet}
              onDone={() => {}}
              onBack={() => setSheet('none')}
            />
          </SheetSection>
        </div>
      )}

      {sheet === 'import' && !(owner && hasPublishedRecord) && importModel && (
        <FlowImportSheet
          model={importModel}
          onChange={next => {
            const read = rereadFlowPreview(previewFlow, next, today, {}, activeChoice);
            setImportModel(read.model);
            setPendingChoice(read.choice);
          }}
          onSubmit={finalModel => {
            const read = rereadFlowPreview(previewFlow, finalModel, today, {}, activeChoice);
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
                로그인하면 고른 날짜와 묶음 그대로 내 FlowMe 폴더에 들어갑니다.
              </p>
              <a
                className={s.loginLink}
                href="/alpha/login"
                target="_blank"
                rel="noopener noreferrer"
              >
                로그인 · 가입하기 (새 탭)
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
