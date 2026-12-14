'use client';
/**
 * 따라 하기 고리 A on the receiving page (PublicV14Page): (a) the maker's line and caution, (d) the lines under the steps,
 * the people line and the maker's own line, (e) 신고, the operator's 숨기기 and 신고 목록, '무엇이 공개되나'.
 * (d) and (e) come together behind one switch (FLOW_NOTES_PUBLIC): a line by someone else never shows without 신고 beside it.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAlphaBrowserClient } from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type { AlphaAuthConfig } from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {
  CREATOR_CHANNEL_REL, CREATOR_WARN_LEAD, CREATOR_WARN_MAX, FLOW_MAKER_HIDE, FOLDED_NOTE, MAKER_HIDE_COPY, NOTES_CHIP_FROM, REPORT_BODY_MAX, REPORT_REASONS, REPORT_SENT, REPORT_SENT_FOLDED, STEP_NOTES_SHOWN, WHAT_IS_PUBLIC_TITLE,
  appendReviewPage, creatorLine, foldsAtOnce, makerHiddenLine, reportReasonsFor, noteMonth, ownerLine, peopleLine, readMakerHidden, readOwnerStats, readPublicNotes, rememberReport, reportedHere,
  type MakerHiddenNote, type OwnerStats, type PublicNotes, type ReportReason,
} from '../../../../lib/flow/task-unit/flow/loopa';
import type { FlowReply, FlowRequest } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowLinks } from '../flows/FlowContext';
import { defaultCopyText } from '../flows/PlanCopyFallback';
import { isTuPullResult, type TuRequest } from '../../../../lib/flow/task-unit/model/wire';
import { useFirstCut } from '../FirstCut';
import { linkPending } from '../../../../lib/flow/task-unit/flow/link-update';
import type { FlowNotesRequest } from '../../../../lib/flow/task-unit/server/flow-notes-wire';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { createTuEndpointTransport } from '../tu-transport';
import { anonNotesCall, type FlowNotesCall } from './notes-client';
import { WhatIsPublicSheet } from './WhatIsPublic';
import s from './loopa.module.css';

// ───────── (a) ─────────

export function CreatorHead({ draft }: { draft: { authorLabel?: string; source?: { kind?: string; url?: string }; page?: { warn?: string } | null } }) {
  const line = creatorLine(draft);
  // Cut when drawn too (Fable P2-7): the server keeps up to 1000, and an older Flow may hold a longer page.warn.
  const warn = Array.from((draft.page?.warn ?? '').trim()).slice(0, CREATOR_WARN_MAX).join('').trim();
  return <>
    {line && (
      <p className={s.creator} data-loopa-creator="">
        {line.name ? <>만든 사람 <b>{line.name}</b></> : null}
        {line.channel && (<>
          {line.name ? ' · ' : ''}
          <a href={line.channel.url} target="_blank" rel={CREATOR_CHANNEL_REL} referrerPolicy="no-referrer" data-loopa-channel="">
            {line.name ? line.channel.place : '만든 사람의 채널'} ↗
          </a>
        </>)}
      </p>
    )}
    {warn && <p className={s.creatorWarn} data-loopa-warn="">{CREATOR_WARN_LEAD}{warn}</p>}
  </>;
}

// ───────── (d)·(e) state ─────────

type MakerAccount = { config: AlphaAuthConfig; owner: string };
type PageCall = FlowNotesCall & { account?: MakerAccount };

/** The signed-in call on the receiving page (the maker's line, the operator). Null while nobody is signed in. */
export function usePageNotesCall(config: AlphaAuthConfig | null, owner: string | null): PageCall | null {
  return useMemo(() => {
    if (!config || !owner) return null;
    const call: PageCall = async (request: FlowNotesRequest) => {
      const reply = await createTuEndpointTransport<FlowNotesRequest>('/api/alpha/flow-notes', getAlphaBrowserClient(config).auth, owner,
        new AbortController().signal, () => true, fetch, {config})(request);
      return reply && typeof reply === 'object' && typeof (reply as { ok?: unknown }).ok === 'boolean' ? reply as Record<string, unknown> : { ok: false, reason: 'unavailable' };
    };
    call.account = { config, owner };
    return call;
  }, [config, owner]);
}

export type PageLoopState = {
  on: boolean;
  flowId?: string;
  more?: (stepId: string, afterNote: string) => Promise<boolean>;
  data: PublicNotes | null;
  stats: OwnerStats | null;
  operator: boolean;
  /** A line reported here for 개인정보·욕설 folds on this page at once (the server folds it for everyone). */
  fold: (noteId: string) => void;
  hide: (noteId: string) => Promise<boolean>;
  anon: FlowNotesCall;
  signed: PageCall | null;
  /** 첫 판 6: the signed-in maker of this Flow, with FLOW_MAKER_HIDE on. */
  maker: boolean;
  sourcePath?: string;
  onSource?: (path?: string) => void;
  /** The 후기 the maker hid here (only the maker reads them, dimmed, with [되살리기]). */
  makerHidden: MakerHiddenNote[];
  makerHide: (noteId: string, hide: boolean) => Promise<boolean>;
};

function clearPreview(d: PublicNotes, id: string) {
  return d.changedStep?.note.id === id ? { changedStep: undefined } : {};
}

export function usePageLoop({ on, flowId, signed, readOwner = true, readOperator = true, anon = anonNotesCall, initial = null, makerOn = FLOW_MAKER_HIDE }: {
  on: boolean; flowId: string; signed: PageCall | null; anon?: FlowNotesCall; initial?: PublicNotes | null; makerOn?: boolean; readOwner?: boolean; readOperator?: boolean;
}): PageLoopState {
  const [data, setData] = useState<PublicNotes | null>(on ? initial : null);
  // Never show the previous account's numbers or moderation controls while the next read is pending.
  const session = useMemo(() => ({ flowId, signed }), [flowId, signed, on, readOwner, readOperator]);
  const [privateRead, setPrivateRead] = useState<{ session: typeof session; stats: OwnerStats | null; operator: boolean } | null>(null);
  const stats = privateRead?.session === session ? privateRead.stats : null;
  const operator = privateRead?.session === session && privateRead.operator;
  const [source, setSource] = useState<{ session: typeof session; path?: string }>();
  const onSource = useCallback((path?: string) => setSource({ session, path }), [session]);
  const [hiddenRead, setHiddenRead] = useState<{ session: typeof session; notes: MakerHiddenNote[] } | null>(null);
  const makerHidden = hiddenRead?.session === session ? hiddenRead.notes : [];
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!on || !flowId) return;
    let live = true;
    void anon({ kind: 'public', flowId }).then(r => { if (live) setData(readPublicNotes(r)); }).catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [on, flowId, anon, reads]);
  // 첫 판 6: stats answer only the maker, so they say whose page this is.
  const maker = on && makerOn && !!signed && stats !== null;
  useEffect(() => {
    if (!maker || !signed) { setHiddenRead(null); return; }
    let live = true;
    void signed({ kind: 'maker.hidden', flowId }).then(r => { if (live) setHiddenRead({ session, notes: readMakerHidden(r) ?? [] }); }).catch(() => null);
    return () => { live = false; };
  }, [maker, signed, flowId, reads, session]);
  useEffect(() => {
    if (!on || !flowId || !signed || !readOwner) return;
    let live = true;
    void signed({ kind: 'stats', flowId }).then(r => {
      const next = readOwnerStats(r);
      if (live && next) setPrivateRead(prev => ({ session, stats: next, operator: prev?.session === session && prev.operator }));
    }).catch(() => null);
    return () => { live = false; };
  }, [on, flowId, signed, session, readOwner, reads]);
  useEffect(() => {
    if (!on || !signed || !flowId || !readOperator) return;
    let live = true;
    void signed({ kind: 'operator' }).then(r => {
      if (live) setPrivateRead(prev => ({ session, stats: prev?.session === session ? prev.stats : null, operator: r.ok === true && r.operator === true }));
    }).catch(() => null);
    return () => { live = false; };
  }, [on, flowId, signed, session, readOperator]);
  const more = useCallback(async (stepId: string, afterNote: string) => {
    if (!on || !data || !data.steps.some(s => s.id === stepId && s.nextAfter === afterNote)) return false;
    const request = { kind: 'public' as const, flowId, stepId, afterNote };
    const raw = await anon(request).catch(() => null);
    const page = raw?.flowId === flowId ? readPublicNotes(raw) : null;
    if (!page || !appendReviewPage(data, stepId, afterNote, page)) {
      if (raw?.reason === 'not-found' || page) setReads(n => n + 1);
      return false;
    }
    setData(d => d && (appendReviewPage(d, stepId, afterNote, page) ?? d));
    return true;
  }, [anon, data, flowId, on]);
  const fold = useCallback((noteId: string) => setData(d => d && ({ ...d, ...clearPreview(d, noteId), steps: d.steps.map(st => ({ ...st,
    notes: st.notes.map(n => (n.id === noteId ? { id: n.id, month: n.month, folded: true as const, mine: true as const } : n)) })) })), []);
  const hide = useCallback(async (noteId: string) => {
    if (!signed) return false;
    const r = await signed({ kind: 'op.act', action: 'hide', note: noteId }).catch(() => null);
    if (r?.ok !== true) return false;
    setData(d => d && ({ ...d, ...clearPreview(d, noteId), steps: d.steps.map(st => ({ ...st, total: Math.max(0, st.total - (st.notes.some(n => n.id === noteId) ? 1 : 0)),
      notes: st.notes.filter(n => n.id !== noteId) })).filter(st => st.notes.length) }));
    setReads(n => n + 1);
    return true;
  }, [signed]);
  const makerHide = useCallback(async (noteId: string, hidden: boolean) => {
    if (!signed || !maker) return false;
    const r = await signed({ kind: 'maker.hide', note: noteId, hide: hidden }).catch(() => null);
    if (r?.ok !== true) return false;
    // Read both again: the page's count and the maker's own list come from the server.
    if (hidden) setData(d => d && ({ ...d, ...clearPreview(d, noteId), steps: d.steps.map(st => (st.notes.some(n => n.id === noteId)
      ? { ...st, total: Math.max(0, st.total - 1), notes: st.notes.filter(n => n.id !== noteId), makerHidden: (st.makerHidden ?? 0) + 1 } : st)) }));
    else setHiddenRead(read => read && ({ ...read, notes: read.notes.filter(n => n.id !== noteId) }));
    setReads(n => n + 1);
    return true;
  }, [signed, maker]);
  const sourcePath = maker && source?.session === session ? source.path : undefined;
  return { on, flowId, sourcePath, onSource, data, more, stats, operator, fold, hide, anon, signed, maker, makerHidden, makerHide };
}

// ───────── (d) pieces ─────────

const MakerActions = lazy(() => import('../flows/FlowSendSheet').then(m => ({ default: m.LinkChangeActions })));

/** The public route has no workspace provider. Resolve the private source only after owner stats succeeded.
 * Read a detached snapshot, filling missing pages without ever starting a second sender or writing the cache. */
async function readMakerLink(account: MakerAccount, flowId: string, signal: AbortSignal) {
  const { config, owner } = account;
  const auth = getAlphaBrowserClient(config).auth;
  const flows = createTuEndpointTransport<FlowRequest>('/api/alpha/flows', auth, owner, signal, () => !signal.aborted);
  const reply = await flows({ kind: 'list' }) as FlowReply;
  if (!reply.ok) throw Error('list');
  const { epoch, cursor, imports } = reply.value;
  const head = reply.value.flows.find(f => f.id === flowId && f.link && !f.ask && !f.archived);
  if (!head?.published || head.published.flowId !== flowId) return null;
  const { published, folderId: source, seq } = head;
  const [{ openTuDb, emptySnapshot }, { MemoryRows, rebuild }, { currentLinkDraft }] = await Promise.all([
    import('../../../../lib/flow/task-unit/store/idb'), import('../../../../lib/flow/task-unit/store/memory-store'),
    import('../flows/FlowSendSheet'),
  ]);
  const db = typeof indexedDB !== 'undefined' ? await openTuDb(owner, indexedDB).catch(() => null) : null;
  const cached = db ? await db.read().finally(() => db.close()) : emptySnapshot();
  const snapshot = cached.meta.epoch === epoch ? cached : emptySnapshot();
  const pull = createTuEndpointTransport<TuRequest>('/api/alpha/tasks', auth, owner, signal, () => !signal.aborted);
  let from = snapshot.meta.cursor;
  while (from < cursor) {
    const result = await pull({ kind: 'pull', cursor: from, max: 500 });
    if (!isTuPullResult(result) || !result.ok || result.value.epoch !== epoch || result.value.state !== 'moved') throw Error('pull');
    const page = result.value;
    if (from > 0 && from < page.purgeFloor) {
      snapshot.rows.clear();
      from = 0;
      continue;
    }
    if (page.next <= from) throw Error('cursor');
    rebuild(snapshot, page.rows, page.conflicts, Date.now());
    from = page.next;
    if (page.done) break;
  }
  const rows = new MemoryRows();
  rows.replace(snapshot, false);
  const tasks = rows.getTasks();
  const folder = rows.getFolders().find(f => f.id === source && !f.deleted_at);
  const taskId = !folder && tasks.some(t => t.id === source && !t.deleted_at) ? source : undefined;
  const editPath = folder ? '/alpha?folderId=' + encodeURIComponent(source) : taskId ? '/alpha?task=' + encodeURIComponent(taskId) : undefined;
  const draft = currentLinkDraft(published, { folder, taskId, tasks, imports, repeats: rows.getRepeats(),
    series: rows.getAnchorSeries() }, snapshot.meta.deviceId);
  const ready = !!db && !snapshot.outbox.size && !snapshot.held.size && !snapshot.meta.stop && !rows.getConflicts().length;
  return { published, draft, editPath, epoch, seq, ready, flows };
}

function MakerLink({ account, flowId, onSource }: { account: MakerAccount; flowId: string; onSource: PageLoopState['onSource'] }) {
  const [read, setRead] = useState<Awaited<ReturnType<typeof readMakerLink>>>();
  const [failed, setFailed] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const [attempt, setAttempt] = useState(0);
  const currentRead = useRef<AbortController | null>(null);
  useEffect(() => {
    const control = new AbortController();
    currentRead.current = control;
    const { signal } = control;
    const again = () => setAttempt(v => v + 1);
    setFailed(false);
    onSource?.();
    void readMakerLink(account, flowId, signal).then(value => {
      if (!signal.aborted) { setRead(value); onSource?.(value?.editPath); }
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    const refresh = (event: PageTransitionEvent) => { if (event.persisted) again(); };
    window.addEventListener('pageshow', refresh);
    const visible = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      control.abort();
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [account, flowId, attempt, onSource]);
  const retry = failed && <p role="alert">고친 곳을 확인하지 못했어요. <button type="button" className={s.link}
    onClick={() => setAttempt(v => v + 1)}>다시 확인</button></p>;
  if (!read) return <>{retry}<button type="button" className={s.link} data-flow-link-copy="" onClick={async () => {
    const url = window.location.origin + window.location.pathname;
    setCopyStatus(await defaultCopyText(url) ? '복사했어요' : url);
  }}>링크 복사</button>{copyStatus && <span role="status">{copyStatus}</span>}</>;
  const path = window.location.pathname;
  const update: NonNullable<FlowLinks['update']> = async (id, draft) => {
    const control = currentRead.current;
    if (!control) throw Error('session-changed');
    const current = await readMakerLink(account, flowId, control.signal);
    if (id !== flowId || !current?.ready || current.seq !== read.seq || current.epoch !== read.epoch
      || !current.draft || linkPending(current.draft, draft)) {
      return { ok: false, message: '원본이 달라졌거나 저장 중이에요. 폴더에서 확인한 뒤 다시 열어 주세요.' };
    }
    const reply = await current.flows({ kind: 'link.update', flowId, draft, epoch: read.epoch, base: read.seq,
      requestId: crypto.randomUUID() }) as FlowReply;
    const published = reply.ok && reply.value.flows.find(f => f.id === flowId && f.link && !f.archived)?.published;
    if (!published) return { ok: false, message: '보내지 못했어요. 연결 상태와 고친 내용을 다시 확인해 주세요.' };
    return { ok: true, link: { flowId, published, path, title: published.title, steps: published.steps.length } };
  };
  return <Suspense fallback={null}>
    {retry}
    <MakerActions key={read.published.versionId} published={read.published} draft={read.draft} update={update}
      path={path} editPath={read.editPath} page />
  </Suspense>;
}

/** The maker's own line (나만 보여요) at the top of the page, with the 판 note (REQ v1.2.1). */
export function OwnerLine({ loop }: { loop: PageLoopState }) {
  const { visitor } = useFirstCut();
  if (!loop.on || !loop.stats) return null;
  return <div className={s.owner} data-loopa-owner="">
    <p>{ownerLine(loop.stats)}</p>
    {visitor ? loop.flowId && loop.signed?.account &&
      <MakerLink key={loop.flowId + loop.signed.account.owner} account={loop.signed.account} flowId={loop.flowId} onSource={loop.onSource} />
      : <p>고친 판은 새로 보내면 돼요. 이미 담은 사람의 일정은 그대로예요.</p>}
  </div>;
}

/** The people line (6명부터) and, over 3 lines, the chip that goes to the first step with a line. */
export function PeopleAndChip({ loop }: { loop: PageLoopState }) {
  const jumped = useRef<string | null>(null);
  useEffect(() => {
    if (!loop.on || !loop.data || !loop.flowId || jumped.current === loop.flowId || location.hash !== '#reviews') return;
    const first = document.querySelector('[data-loopa-notes-head]') ?? document.querySelector('[data-loopa-step-notes]');
    if (first) {
      first.scrollIntoView({ block: 'center' });
      jumped.current = loop.flowId;
    }
  }, [loop.on, loop.data, loop.flowId]);
  if (!loop.on || !loop.data) return null;
  const line = peopleLine(loop.data.people);
  const first = loop.data.steps[0]?.id;
  return <>
    {line && <p className={s.people} data-loopa-people="">{line}</p>}
    {loop.data.notes >= NOTES_CHIP_FROM && first && (
      <button type="button" className={s.notesChip} data-loopa-notes-chip=""
        onClick={() => document.querySelector(`[data-loopa-step-notes="${CSS.escape(first)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
        막힌 곳·바꾼 점 {loop.data.notes}개 보기
      </button>
    )}
  </>;
}

/** The lines under one step ('따라 한 사람 후기 N'): the newest open; "후기 N개 모두 보기" shows up to 3, then "더 보기" the rest. Each with 신고. */
export function StepNotes({ loop, stepId, onReport }: { loop: PageLoopState; stepId: string; onReport: (noteId: string) => void }) {
  const [shown, setShown] = useState(1);
  const [loading, setLoading] = useState<'idle' | 'busy' | 'failed'>('idle');
  const step = loop.on ? loop.data?.steps.find(st => st.id === stepId) : undefined;
  // Gemini 12/12: a line folded by someone's report is left out for everyone else (no trace, no month); only this
  // browser, which reported it, sees '가렸어요'.
  const visible = step?.notes.filter(n => !n.folded || n.mine) ?? [];
  // 첫 판 6: '만든 사람이 숨긴 후기 N개' for everyone; the maker also sees those 후기 dimmed, with [되살리기].
  const edit = useFirstCut().visitor && loop.maker && loop.sourcePath && (
    <a className={s.link} style={{ display: 'flex', alignItems: 'center' }} data-review-edit-step={stepId}
      href={loop.sourcePath + '#editStep=' + encodeURIComponent(stepId)}>이 단계 고치기</a>
  );
  const byMaker = step?.makerHidden ?? 0;
  const mineHidden = loop.on && loop.maker ? loop.makerHidden.filter(n => n.stepId === stepId) : [];
  if (!visible.length && !byMaker && !mineHidden.length) return null;
  const total = step ? Math.max(visible.length, step.total - (step.notes.length - visible.length)) : 0;
  const list = visible.slice(0, shown);
  const makerPart = (byMaker > 0 || mineHidden.length > 0) && <>
    {mineHidden.length > 0 && <ul className={s.notes} aria-label={MAKER_HIDE_COPY.dimmed}>
      {mineHidden.map(n => (
        <li key={n.id} className={`${s.note} ${s.noteDim}`} data-loopa-maker-hidden-note={n.id}>
          <span className={s.noteText}>{n.body}<small>{noteMonth(n.month)} · {MAKER_HIDE_COPY.dimmed}</small>{edit}</span>
          <button type="button" className={s.link} data-loopa-maker-restore={n.id} onClick={() => void loop.makerHide(n.id, false)}>{MAKER_HIDE_COPY.restore}</button>
        </li>
      ))}
    </ul>}
    {byMaker > 0 && <p className={s.text} data-loopa-maker-hidden={stepId}>{makerHiddenLine(byMaker)}</p>}
  </>;
  if (!visible.length) return <div data-loopa-step-notes={stepId}>{makerPart}</div>;
  return <div data-loopa-step-notes={stepId}>
    <p className={s.notesHead} data-loopa-notes-head="">따라 한 사람 후기 {total}</p>
    <ul className={s.notes}>
      {list.map(n => (
        <li key={n.id} className={s.note} data-loopa-note={n.id}>
          <span className={s.noteText}>
            {n.folded ? <span className={s.noteFolded}>{FOLDED_NOTE}</span> : n.body}
            {!n.folded && <small>{noteMonth(n.month)}{n.earlierVersion && ' · 앞 판 기록'}</small>}
            {!n.folded && edit}
          </span>
          {loop.operator && !n.folded && (
            <button type="button" className={s.opHide} data-loopa-op-hide={n.id} onClick={() => void loop.hide(n.id)}>숨기기</button>
          )}
          {!n.folded && (
            <button type="button" className={s.more} aria-label="이 후기 신고하기" data-loopa-report={n.id} onClick={() => onReport(n.id)}>⋯</button>
          )}
        </li>
      ))}
    </ul>
    {(visible.length > shown || (step?.nextAfter && loop.more)) && (
      <button type="button" className={s.link} data-loopa-more={stepId} disabled={loading === 'busy'}
        onClick={async () => {
          if (shown < visible.length) {
            setShown(shown === 1 ? STEP_NOTES_SHOWN : visible.length);
          } else if (step?.nextAfter && loop.more) {
            setLoading('busy');
            const ok = await loop.more(stepId, step.nextAfter);
            if (ok) setShown(Infinity);
            setLoading(ok ? 'idle' : 'failed');
          }
        }}>
        {loading === 'busy' ? '읽는 중…' : shown === 1 ? `후기 ${total}개 모두 보기` : '더 보기'}
      </button>
    )}
    {loading === 'failed' && step?.nextAfter && <p className={s.text} role="status">후기를 더 읽지 못했어요. 다시 눌러 주세요.</p>}
    {makerPart}
  </div>;
}

/** Keep the plan and review reports distinct. Both review entry points use the same note id and duplicate guard. */
export function LoopFoot({ loop, onWhat, onReportFlow, onReports }: { loop: PageLoopState; onWhat: () => void; onReportFlow: () => void; onReports: () => void }) {
  const [target, setTarget] = useState<{ flowId: string; noteId: string | null } | null>(null);
  if (!loop.on) return null;
  const visible = loop.data?.steps.flatMap(st => st.notes.filter(n => !n.folded && n.body)) ?? [];
  const close = () => setTarget(null);
  return <div className={s.foot} data-loopa-foot="">
    <button type="button" className={s.link} data-loopa-what="" onClick={onWhat}>{WHAT_IS_PUBLIC_TITLE}</button>
    <button type="button" className={s.link} data-loopa-report-flow="" onClick={onReportFlow}>이 Flow 신고</button>
    {loop.operator && <button type="button" className={s.link} data-loopa-op-list="" onClick={onReports}>신고 목록</button>}
    {visible.length > 0 && <button type="button" className={s.link} data-loopa-report-review="" style={{ flexBasis: '100%', textAlign: 'left' }}
      onClick={() => loop.flowId && setTarget({ flowId: loop.flowId, noteId: null })}>문제 있는 후기 알리기</button>}
    {target && target.flowId === loop.flowId && (target.noteId
      ? <ReportSheet loop={loop} flowId={target.flowId} noteId={target.noteId} close={close} />
      : <div className={s.scrim} data-v4-scrim="" onClick={close}>
          <SheetSection className={s.sheet} role="dialog" aria-modal="true" aria-label="문제 있는 후기 알리기" close={close}
            onClick={e => e.stopPropagation()}>
            <SheetHead title="문제 있는 후기 알리기" close={close} />
            <div className={s.body}>
              <p className={s.text}>{visible.length ? '알릴 후기를 골라 주세요.' : '지금 공개된 후기가 없어요.'}</p>
              {visible.map(n => <button type="button" className={s.secondary} key={n.id} data-loopa-pick-review={n.id}
                style={{ overflowWrap: 'anywhere', textAlign: 'left', padding: '10px 12px' }}
                onClick={() => setTarget({ ...target, noteId: n.id })}>{n.body} <small>· {noteMonth(n.month)}{n.earlierVersion && ' · 앞 판 기록'}</small></button>)}
              {loop.data?.steps.some(st => st.nextAfter) && <p className={s.text}>찾는 후기가 없으면 해당 단계에서 [더 보기]를 눌러 주세요.</p>}
            </div>
          </SheetSection>
        </div>)}
  </div>;
}

// ───────── (e) sheets ─────────

export function ReportSheet({ loop, flowId, noteId, close, storage }: {
  loop: PageLoopState; flowId: string; noteId: string | null; close: () => void; storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}) {
  const store = storage === undefined ? (typeof window === 'undefined' ? null : safeStorage()) : storage;
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [words, setWords] = useState('');
  const [foldedNow, setFoldedNow] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>(() => (reportedHere(store, flowId, noteId) ? 'sent' : 'idle'));
  const [hiding, setHiding] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function makerHide() {
    if (!noteId || hiding === 'busy') return;
    setHiding('busy');
    if (await loop.makerHide(noteId, true)) close(); else setHiding('failed');
  }
  async function send() {
    if (!reason || state === 'busy') return;
    setState('busy');
    const body = words.trim().slice(0, REPORT_BODY_MAX) || null;
    const r = await loop.anon({ kind: 'report', flowId, noteId, reason, body }).catch(() => null);
    if (r?.ok === true) {
      rememberReport(store, flowId, noteId);
      if (noteId && foldsAtOnce(reason)) { loop.fold(noteId); setFoldedNow(true); }
      setState('sent');
    } else setState('failed');
  }
  const title = noteId ? '이 후기 신고' : '이 Flow 신고';
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={s.sheet} role="dialog" aria-modal="true" aria-label={title} data-loopa-report-sheet={noteId ?? 'flow'}
        onClick={e => e.stopPropagation()}>
        <SheetHead title={title} close={close} />
        <div className={s.body}>
          {loop.maker && noteId && state !== 'sent' && (
            <div data-loopa-maker-hide-part="">
              <button type="button" className={s.secondary} disabled={hiding === 'busy'} data-loopa-maker-hide={noteId} onClick={() => void makerHide()}>{MAKER_HIDE_COPY.hide}</button>
              <p className={s.text}>{MAKER_HIDE_COPY.hideWhat}</p>
              {hiding === 'failed' && <p className={s.status} role="alert">{MAKER_HIDE_COPY.failed}</p>}
            </div>
          )}
          {state === 'sent' ? (<>
            <p className={s.status} role="status" data-loopa-report-sent="">{foldedNow ? REPORT_SENT_FOLDED : REPORT_SENT}</p>
            <button type="button" className={s.secondary} onClick={close}>닫기</button>
          </>) : (<>
            <div className={s.chips} role="group" aria-label="이유">
              {reportReasonsFor(noteId).map(r => (
                <button key={r.key} type="button" className={s.chip} aria-pressed={reason === r.key} data-loopa-reason={r.key} onClick={() => setReason(r.key)}>{r.label}</button>
              ))}
            </div>
            <input className={s.field} value={words} maxLength={REPORT_BODY_MAX} placeholder="더 알려 줄 것 (선택)" aria-label="더 알려 줄 것"
              onChange={e => setWords(e.currentTarget.value)} />
            <p className={s.text}>신고한 사람의 이름·기기·주소는 남기지 않아요. 신고 시각과 이유만 운영자에게 가요.</p>
            {state === 'failed' && <p className={s.status} role="alert">보내지 못했어요. 잠시 뒤 다시 눌러 주세요.</p>}
            <button type="button" className={s.primary} disabled={!reason || state === 'busy'} data-loopa-report-send="" onClick={() => void send()}>
              {state === 'busy' ? '보내는 중…' : '신고 보내기'}
            </button>
          </>)}
        </div>
      </SheetSection>
    </div>
  );
}

type OpReport = { id: string; reason: string; body: string | null; kind: 'flow' | 'note'; title: string | null; hits: number;
  note: { id: string; body: string; hidden: boolean } | null };
function readReports(raw: Record<string, unknown>): OpReport[] | null {
  if (raw.ok !== true || !Array.isArray(raw.reports)) return null;
  return (raw.reports as Record<string, unknown>[]).flatMap(r => typeof r?.id === 'string' && typeof r.reason === 'string' ? [{
    id: r.id, reason: r.reason, body: typeof r.body === 'string' ? r.body : null, kind: r.kind === 'flow' ? 'flow' as const : 'note' as const,
    title: typeof r.title === 'string' ? r.title : null, hits: typeof r.hits === 'number' ? r.hits : 1,
    note: r.note && typeof r.note === 'object' && typeof (r.note as { id?: unknown }).id === 'string'
      ? { id: (r.note as { id: string }).id, body: String((r.note as { body?: unknown }).body ?? ''), hidden: (r.note as { hidden?: unknown }).hidden === true } : null,
  }] : []);
}
const reasonLabel = (key: string) => (key === 'auto' ? '자동 경고(전화번호·주소 모양)' : REPORT_REASONS.find(r => r.key === key)?.label ?? key);

/** The operator's 신고 목록, the smallest form: recent open reports, the line, [숨기기] [그대로 두기]. The database checks the operator. */
export function OperatorReportsSheet({ loop, close }: { loop: PageLoopState; close: () => void }) {
  const [list, setList] = useState<OpReport[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    if (!loop.signed) return;
    const r = await loop.signed({ kind: 'op.reports', before: null }).catch(() => null);
    const read = r ? readReports(r) : null;
    setError(!read); setList(read ?? []);
  }, [loop]);
  useEffect(() => { void load(); }, [load]);
  async function act(action: 'hide' | 'keep', note: string) {
    if (!loop.signed) return;
    const r = await loop.signed({ kind: 'op.act', action, note }).catch(() => null);
    if (r?.ok === true) { if (action === 'hide') void loop.hide(note); void load(); } else setError(true);
  }
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={s.sheet} role="dialog" aria-modal="true" aria-label="신고 목록" data-loopa-op-sheet="" onClick={e => e.stopPropagation()}>
        <SheetHead title="신고 목록" close={close} />
        <div className={s.body}>
          {error && <p className={s.status} role="alert">신고 목록을 읽지 못했어요.</p>}
          {list === null ? <p className={s.text}>읽는 중…</p> : list.length === 0 ? <p className={s.text}>열린 신고가 없어요.</p> : list.map(r => (
            <div key={r.id} className={s.report} data-loopa-op-report={r.id}>
              <p><b>{reasonLabel(r.reason)}</b>{r.hits > 1 ? ` · ${r.hits}번` : ''} · {r.kind === 'flow' ? 'Flow' : '후기'}{r.title ? ` · ${r.title}` : ''}</p>
              {r.note && <p>“{r.note.body}”{r.note.hidden ? ' (숨김)' : ''}</p>}
              {r.body && <p className={s.text}>{r.body}</p>}
              {r.note && !r.note.hidden && <div className={s.reportRow}>
                <button type="button" className={s.secondary} data-loopa-op-act="hide" onClick={() => void act('hide', r.note!.id)}>숨기기</button>
                <button type="button" className={s.secondary} data-loopa-op-act="keep" onClick={() => void act('keep', r.note!.id)}>그대로 두기</button>
              </div>}
            </div>
          ))}
        </div>
      </SheetSection>
    </div>
  );
}

export { WhatIsPublicSheet };

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
