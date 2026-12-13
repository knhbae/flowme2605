'use client';
/**
 * Flow 보내기 F2 (FLOW-WRITE-SEND-PLAN-v2 §5-3, §5-4, §5-6; mockup flow-write-send-v2.html).
 * Loaded lazily via React.lazy from FolderV2Detail; folder-to-flow is imported only here (never on first load).
 *
 * PRIVACY CONTRACT (folder-to-flow.ts):
 * - Only `result.draft` and `result.planText` may ever leave this sheet.
 * - `result.rows`, `result.anchors[].date`, and `row.values[].text` are LOCAL display only.
 */
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  folderLinkIds, folderToFlowV14,
  gapWords,
  planTextCheck,
  type FlowSendBasis,
  type FlowSendIssueWhy,
  type FlowSendResult,
  type FlowSendRow,
  type FlowSendValue,
  type FlowSendValueKind,
  type FolderToFlowInput,
  type FolderToFlowOptions,
} from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import {
  taskSendPreviewWords,
  taskToFlowV14,
  TASK_SEND_ANCHOR_LABEL,
  type TaskSendRow,
  type TaskSendTask,
  type TaskToFlowOptions,
} from '../../../../lib/flow/task-unit/flow/task-to-flow';
import { planSendOrigin, planSourceBox } from '../../../../lib/flow/task-unit/authoring/plan-source';
import { isTuDate, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import type { FlowDraftV14, FlowStepV14 } from '../../../../lib/flow/task-unit/flow/types';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { snack } from '../today/preview-context';
import { V14Icon } from '../v14-icons';
import { BaseDayTag } from '../line/BaseDayTag';
import { FlowSendNewFolder, type NewFolderStore } from './FlowSendNewFolder';
import { PlanCopyFallback, defaultCopyText } from './PlanCopyFallback';
import { useFlows, type FlowLink, type FlowLinks } from './FlowContext';
import { useFirstCut } from '../FirstCut';
import { LINK_UPDATE_COPY, lineStepId, linkPending, pasteNumbered, pasteStepId, placeNumbered, resendDraft, sameStepIds, type LinkPending } from '../../../../lib/flow/task-unit/flow/link-update';
import { checkCommand, head } from '../../../../lib/flow/task-unit/actions/commands';
import { LinkUpdateButton, LinkUpdateConfirm } from './LinkUpdateConfirm';
import s from './FlowSend.module.css';
import {
  CREATOR_FIELDS_NOTE, CREATOR_NAME_MAX, CREATOR_WARN_MAX, NO_CREATOR, PII_WARNING, channelUrl, hasPii, lastCreatorFields,
  creatorSuggestions, stripPii, withCreator, type CreatorFields,
} from '../../../../lib/flow/task-unit/flow/loopa';
import { WhatIsPublicSheet } from '../loopa/WhatIsPublic';
import lp from '../loopa/loopa.module.css';

/** 'link': 박힌 날짜 → 이정표에 잇기. 'link-done': the sent link (Flow 링크로 보내기 1단계, only with FlowProvider links). */
export type FlowSendSubSheet = 'none' | 'link' | 'more' | 'copy-fallback' | 'new-folder' | 'link-done';

export type FlowSendSheetProps = {
  /** The folder sent (folder mode), or the task's folder (F6 task mode: '폴더 전체 보내기' from an imported Flow's task). */
  folder?: FolderToFlowInput['folder'] | null;
  tasks: readonly TaskSendTask[];
  repeats?: FolderToFlowInput['repeats'];
  imports?: FolderToFlowInput['imports'];
  sections?: FolderToFlowInput['sections'];
  origin?: FolderToFlowInput['origin'];
  /** 날짜 미정 일정 보관: the repeats counted from an 이정표 go as their rule (without it, the store's are read). */
  series?: FolderToFlowInput['series'];
  /** 예전 길(onExportFlow → FlowManager author-start). F3 전까지 [다른 방법] 맨 아래 작은 글씨로 유지. */
  onLegacyExport?: () => void;
  close: () => void;
  /** Injectable clipboard writer for tests (defaults to navigator.clipboard + textarea fallback). */
  copyText?: (text: string) => Promise<boolean>;
  /** Optional initial options / sub-sheet for deterministic SSR and unit tests. */
  initialOptions?: FolderToFlowOptions;
  initialSubSheet?: FlowSendSubSheet;
  /** Let the sent list dismiss this sheet and show the shared, verified success message. */
  onLinkSent?: (message: string) => void;
  /** F3 '이 Flow로 새 폴더 만들기': the store the new folder goes into (without one, or read only, the choice stays off). */
  store?: NewFolderStore;
  /** The day the new folder's dates count from (the folder screen's today). */
  today?: string;
  /** Opens the new folder once it is in. */
  onOpenFolder?: (folderId: string) => void;
  /**
   * F6 할 일에서 Flow 보내기 (mockup flow-task-send-v2): send this task's 하위 할 일 as the Flow's steps (taskToFlowV14) through
   * the same sheet, buttons and draft path. Unset: the folder send.
   */
  taskId?: string;
  /** F6 mockup ⑤: a task of a folder taken from a Flow asks first — [폴더 전체 보내기] or [이 할 일만 보내기]. */
  askScope?: boolean;
  /** 따라 하기 고리 A (a): the maker's 별명·채널·주의할 점 fields (LOOPA_CREATOR, off by default; tests pass it). */
  creator?: boolean;
  /** Initial task-mode options (tests). */
  initialTaskOptions?: TaskToFlowOptions;
};

const VALUE_KIND_LABEL: Record<FlowSendValueKind, string> = {
  memo: '메모',
  place: '장소',
  cost: '비용',
  links: '링크',
  supplies: '준비물',
  duration: '걸리는 시간',
};

const ISSUE_NOTICE: Partial<Record<FlowSendIssueWhy, string>> = {
  'milestone-limit': '기준 날이 4개 이상이라 4번째부터는 보통 할 일로 나가요.',
  'section-limit': '묶음이 9개 이상이라 9번째부터는 묶음 없이 나가요.',
  'step-limit': '할 일과 하위 할 일이 500개를 넘어 줄을 꺼야 보낼 수 있어요.',
  'text-too-long': '계획 글이 20,000자를 넘어 일부 줄이나 메모를 꺼야 보낼 수 있어요.',
  'period-as-day': '주·달 단위 할 일은 첫날 기준으로 나가요.',
  'series-left': '날짜 기준이 지워진 반복은 이번 링크에 들어가지 않아요.',
};

const LINK_COMING_SOON_LINE = '링크 보내기는 곧 열려요 · 지금은 계획 글 복사로 보낼 수 있어요';
const EMPTY_FOLDER_LINE = '보낼 할 일이 아직 없어요. 폴더에 할 일을 적고 다시 열어 주세요.';

/** Toggle a key in a string list immutably. */
export function toggleKey(list: readonly string[] | undefined, key: string): string[] {
  const cur = list ?? [];
  return cur.includes(key) ? cur.filter(k => k !== key) : [...cur, key];
}

/** Contract gate: the ONLY values that may ever leave this sheet are `draft` and `planText`. */
export function buildSendPayload(result: Pick<FlowSendResult, 'draft' | 'planText'>): { draft: FlowDraftV14; planText: string } {
  return { draft: result.draft, planText: result.planText };
}

/** Copies ONLY `result.planText` via the contract gate (a folder send or, F6, a task send). */
export async function copyPlanText(
  result: Pick<FlowSendResult, 'draft' | 'planText'>,
  copyFn: (text: string) => Promise<boolean> = defaultCopyText,
): Promise<{ ok: boolean; text: string }> {
  const { planText } = buildSendPayload(result);
  const ok = await copyFn(planText);
  return { ok, text: planText };
}

function shortMd(date: string): string {
  const parts = date.slice(-5).split('-');
  return parts.length === 2 ? `${Number(parts[0])}/${Number(parts[1])}` : date;
}

function nearDaysLabel(label: string, days: number): string {
  if (days === 0) return `${label} 당일`;
  if (days === -1) return `${label} 전날`;
  if (days === 1) return `${label} 다음 날`;
  return `${label} ${Math.abs(days)}일 ${days < 0 ? '전' : '뒤'}`;
}

function SendSvg({ kind }: { kind: 'shield' | 'user' | 'alert' | 'copy' }) {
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
      {kind === 'shield' && (
        <>
          <path d="M12 3l7 3v5c0 4.5-3 7.8-7 9.5-4-1.7-7-5-7-9.5V6z" fill="currentColor" opacity="0.16" stroke="none" />
          <path d="M12 3l7 3v5c0 4.5-3 7.8-7 9.5-4-1.7-7-5-7-9.5V6z" />
          <path d="M9 12l2 2 4-4" />
        </>
      )}
      {kind === 'user' && (
        <>
          <circle cx="12" cy="8.5" r="3.5" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </>
      )}
      {kind === 'alert' && (
        <>
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4.5M12 17.5v.2" />
        </>
      )}
      {kind === 'copy' && (
        <>
          <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
          <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
        </>
      )}
    </svg>
  );
}

/** Receiver-side live preview built STRICTLY from `result.draft` (never real anchor dates or turned-off values). */
function ReceiverPreview({
  draft,
  whenByStepId,
  unit = '할 일',
}: {
  draft: FlowDraftV14;
  whenByStepId: ReadonlyMap<string, string>;
  /** F6: '단계' for a task send. */
  unit?: string;
}) {
  const anchors = draft.anchors ?? [];
  const sections = draft.sections ?? [];
  const anchorLabelByKey = new Map(anchors.map(a => [a.key, a.label]));
  const knownSections = new Set(sections.map(sec => sec.key));

  if (draft.steps.length === 0) {
    return (
      <div className={s.pvHead} data-flow-send-preview-empty="">
        <p className={s.pvTitle}>{draft.title}</p>
        <p className={s.pvMeta}>보낼 할 일이 없어요. 왼쪽에서 할 일을 켜 주세요.</p>
      </div>
    );
  }

  const groups: { key: string | null; label: string | null; steps: FlowStepV14[] }[] = [
    { key: null, label: null, steps: draft.steps.filter(st => !st.sectionKey || !knownSections.has(st.sectionKey)) },
    ...sections.map(sec => ({
      key: sec.key,
      label: sec.label,
      steps: draft.steps.filter(st => st.sectionKey === sec.key),
    })),
  ].filter(g => g.steps.length > 0);

  let stepIndex = 0;

  return (
    <div data-flow-send-receiver-preview="">
      <div className={s.pvHead}>
        <p className={s.pvTitle}>{draft.title}</p>
        <p className={s.pvMeta}>
          {anchors.length > 0 ? `기준 날 ${anchors.length} · ` : ''}
          {sections.length > 0 ? `묶음 ${sections.length} · ` : ''}
          {unit} <b>{draft.steps.length}개</b>
        </p>
      </div>

      {anchors.length > 0 && (
        <div className={s.pvMs} data-flow-send-preview-anchors="">
          {anchors.map(a => {
            const parentLabel = a.base ? anchorLabelByKey.get(a.base.key) : null;
            const hint =
              a.base && parentLabel
                ? `${parentLabel} ${gapWords({ months: a.base.months, days: a.base.days })}`
                : '가져올 때 정해요';
            return (
              <div key={a.key} className={s.pvMsRow}>
                <span className={s.pvMsName}>
                  <BaseDayTag size={16} />
                  {a.label}
                </span>
                <span className={s.pvMsHint}>{hint}</span>
              </div>
            );
          })}
        </div>
      )}

      {groups.map(group => (
        <div key={group.key ?? '__unsectioned'}>
          {group.label && (
            <div className={s.pvSecHead}>
              <span>{group.label}</span>
              <span>{group.steps.length}개</span>
            </div>
          )}
          {group.steps.map(st => {
            stepIndex += 1;
            const whenText = whenByStepId.get(st.id) ?? '';
            const details: string[] = [];
            if (st.description) details.push(st.description);
            if (st.caution) details.push(`주의: ${st.caution}`);
            if (st.subchecks.length > 0) details.push(`하위 할 일 ${st.subchecks.length}개`);
            if (st.goal) details.push(`목표: ${st.goal.target}${st.goal.unit}`);
            return (
              <div key={st.id} className={s.pvStep} data-flow-send-preview-step={st.id}>
                <span className={s.pvStepNum}>{stepIndex}</span>
                {whenText && <span className={s.pvStepWhen}>{whenText}</span>}
                <span className={s.pvStepTitle}>{st.title}</span>
                {details.length > 0 && <span className={s.pvStepSub}>{details.join('\n')}</span>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ───────── shared by the folder send and the task send (F6): one copy path, one button row, one set of sub-sheets ─────────
type SendCore = Pick<FlowSendResult, 'draft' | 'planText'>;

/** 계획 글 복사: only `planText` through the contract gate; a failed write opens the fallback sheet. */
function useCopyPlan(core: SendCore, canSend: boolean, copyText: (text: string) => Promise<boolean>, setSubSheet: (next: FlowSendSubSheet) => void) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  async function handleCopy() {
    if (!canSend) return;
    const { ok } = await copyPlanText(core, copyText);
    if (ok) {
      setCopyStatus('계획 글을 복사했어요. 카톡이나 메모에 바로 붙여 넣으세요.');
      setSubSheet('none');
      snack({ text: '계획 글을 복사했어요' });
    } else {
      setCopyStatus(null);
      setSubSheet('copy-fallback');
    }
  }
  return { copyStatus, handleCopy };
}

/**
 * Flow 링크로 보내기 1단계 (12/5; PLAN-v2 §5-4, mockup ⑥): the sheet's link while FlowProvider gives `links` (the approved
 * public route or the local fixture). Without it `open` is false and the sheet is exactly as before ('곧 열려요').
 * Only buildSendPayload's `draft` goes out (link.create); the link is fixed as sent, and off is for good.
 */
type SendLink = {
  open: boolean; current: FlowLink | null; fresh: boolean; busy: boolean; error: string | null; status: string | null;
  create: () => void; withdraw: () => void;
  /** 첫 판 2 (links.update set, LINK_SAME_ADDRESS): what the folder changed since the link's 판, and sending it. */
  pending: LinkPending | null; canUpdate: boolean; update: () => void;
  legacy: boolean;
  canSendUpdate: boolean;
};

export { resendDraft };

type UpdateLink = NonNullable<FlowLinks['update']>;
type Published = NonNullable<FlowLink['published']>;
const sendFailed = '보내지 못했어요. 기존 링크는 그대로예요. 다시 시도해 주세요.';

/** Only called by the affirmative action of LinkUpdateConfirm. Recheck the payload before sending. */
export async function sendLinkUpdate(published: Published, draft: FlowDraftV14, update: UpdateLink,
  toast: (message: string) => void = text => snack({ text })) {
  const pending = linkPending(published, draft);
  if (!update || !pending || pending.stepsChanged || pending.unsupportedChange || !Number.isSafeInteger(pending.changed) || pending.changed <= 0) return null;
  try {
    const reply = await update(published.flowId, draft);
    if (!reply.ok) return reply;
    const sent = reply.link.published;
    if (reply.link.flowId !== published.flowId || !sent || sent.flowId !== published.flowId
      || sent.versionId === published.versionId || linkPending(sent, draft)) {
      return { ok: false as const, message: '보낸 결과를 확인하지 못했어요. 링크를 다시 열어 확인해 주세요.' };
    }
    toast(LINK_UPDATE_COPY.toast);
    return reply;
  } catch {
    return { ok: false as const, message: sendFailed };
  }
}

// Remember only exclusions and placement choices, never the plan, private values or permission to include memos.
type Selections = FolderToFlowOptions | TaskToFlowOptions;
function selectionKey(id: string) { return 'flowme:send-options:v1:' + id; }
function rememberSelection(link: FlowLink, options: Selections) {
  if (!link.published || link.ask) return;
  const { basis, rowsOff } = options;
  const { sectionsOff, valuesOff, linkFixed } = options as FolderToFlowOptions;
  try { localStorage.setItem(selectionKey(link.flowId), JSON.stringify({ basis, rowsOff, sectionsOff, valuesOff, linkFixed })); }
  catch { /* Without storage, unmatched steps still block a send. */ }
}
function selection(id?: string): FolderToFlowOptions {
  if (!id) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(selectionKey(id)) ?? '{}');
    const result: FolderToFlowOptions = {};
    for (const k of ['rowsOff', 'sectionsOff', 'valuesOff', 'linkFixed'] as const) {
      if (Array.isArray(saved[k]) && saved[k].every((v: unknown) => typeof v === 'string')) result[k] = saved[k];
    }
    if (['first', 'last', 'none', 'due', 'start'].includes(saved.basis)) result.basis = saved.basis;
    return result;
  } catch { return {}; }
}

function sourceOrigin(folderId: string, deviceId?: string) {
  if (!deviceId || typeof window === 'undefined') return null;
  try { return planSendOrigin(planSourceBox(window.localStorage, deviceId).get(folderId)); }
  catch { return null; }
}

export function currentLinkDraft(published: Published, props: Pick<FlowSendSheetProps,
  'folder' | 'tasks' | 'imports' | 'sections' | 'series' | 'repeats' | 'taskId'>, deviceId?: string) {
  const { folder, tasks, imports, taskId } = props;
  const options = selection(published.flowId);
  const lineIds = folderLinkIds(published);
  const task = taskId && tasks.find(t => t.id === taskId && !t.deleted_at);
  const core = task ? taskToFlowV14({ task, tasks, imports }, { ...options as TaskToFlowOptions, lineIds })
    : folder ? folderToFlowV14({ ...props, folder, origin: sourceOrigin(folder.id, deviceId) }, { ...options, lineIds }) : null;
  if (!core || core.issues.some(i => i.why === 'step-limit' || i.why === 'text-too-long')) return null;
  return resendDraft(published, core.draft);
}

/** Swap only the sent lines' existing slots. Verify the result through the same date/section sort as sending. */
export function sentOrderKeys(published: Published, draft: FlowDraftV14 | null, input: FolderToFlowInput, deviceId?: string) {
  const was = published.steps;
  if (!draft || was.length !== draft.steps.length || sameStepIds(was, draft.steps) || placeNumbered(was) || pasteNumbered(was)) return null;
  const pending = linkPending(published, draft);
  if (!pending?.stepsChanged || pending.changed !== 1 || pending.unsupportedChange) return null;
  const byStep = new Map<string, TaskSendTask>();
  const idFor = folderLinkIds(published).pasted ? pasteStepId : lineStepId;
  for (const row of input.tasks) {
    if (row.deleted_at || row.parent_id || row.folder_id !== input.folder.id) continue;
    const id = idFor(input.folder.id, row.id);
    if (byStep.has(id)) return null;
    byStep.set(id, row);
  }
  const keys = new Map<string, string>();
  for (const [i, step] of was.entries()) {
    if (step.id === draft.steps[i].id) continue;
    const row = byStep.get(step.id), slot = byStep.get(draft.steps[i].id);
    if (!row || !slot || row.do_unit !== slot.do_unit || row.do_date !== slot.do_date) return null;
    if (row.sort_key !== slot.sort_key) keys.set(row.id, slot.sort_key);
  }
  if (!keys.size) return null;
  const tasks = input.tasks.map(t => keys.has(t.id) ? { ...t, sort_key: keys.get(t.id)! } : t);
  const restored = currentLinkDraft(published, { ...input, tasks }, deviceId);
  return restored && !linkPending(published, restored) ? keys : null;
}

type LinkActionsProps = {
  published: Published; draft: FlowDraftV14 | null; path: string; update?: UpdateLink;
  editPath?: string; page?: boolean; restoreOrder?: () => void;
};

/** Folder and public owner line share the same comparison, confirmation and copy path. */
export function LinkChangeActions({ published, draft, path, update, editPath, page = false, restoreOrder }: LinkActionsProps) {
  const pending = useMemo(() => draft && linkPending(published, draft), [published, draft]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!page || !sent) return;
    // The public view (including the previous-version labels) is rendered from the published record.
    const timer = window.setTimeout(() => window.location.reload(), 2400);
    return () => window.clearTimeout(timer);
  }, [page, sent]);
  async function send() {
    if (!draft || !update || busy) return;
    setBusy(true);
    const reply = await sendLinkUpdate(published, draft, update, page ? setStatus : undefined);
    setBusy(false);
    if (!reply) return;
    if (!reply.ok) setStatus(reply.message);
    else setSent(true);
  }
  async function copy() {
    const url = new URL(path, window.location.origin).href;
    setCopied(await defaultCopyText(url) ? '복사했어요' : '주소를 길게 눌러 복사해 주세요. ' + url);
  }
  if (!page && (sent || (!pending && draft))) return null;
  const canSend = !sent && !!pending && !pending.stepsChanged && !pending.unsupportedChange && !!update;
  return <div data-flow-link-actions={page ? 'owner' : 'folder'}
    style={{ overflowWrap: 'anywhere', margin: page ? undefined : '0 16px 8px' }}>
    {!draft && <p>{editPath || !page ? '고친 곳을 비교하지 못했어요. 원본을 다시 확인해 주세요.' : '원본을 찾지 못했어요. 링크는 계속 복사할 수 있어요.'}</p>}
    {!sent && pending && <ChangeSummary pending={pending} restoreOrder={restoreOrder} />}
    {page && (placeNumbered(published.steps) || pasteNumbered(published.steps)) && !pending?.old && <p>{LINK_UPDATE_COPY.stepsChangedOld}</p>}
    {canSend && page && <p style={{ marginTop: 8 }}>새로 여는 사람에게만 고친 계획이 보여요. 이미 담은 사람의 일정은 그대로예요.</p>}
    <div className={lp.chips} style={{ marginTop: canSend ? 8 : 0 }}>
      {canSend && <LinkUpdateButton key={published.versionId} className={lp.primary} style={{ width: page ? '100%' : undefined, flex: page ? undefined : 1 }} disabled={busy}
        data-flow-link-send="" pending={pending} send={send}>{LINK_UPDATE_COPY.send}</LinkUpdateButton>}
      {editPath && <a className={lp.link} style={{ display: 'inline-flex', alignItems: 'center' }}
        data-flow-link-edit="" href={editPath}>계획 고치기</a>}
      <button type="button" className={lp.link} data-flow-link-copy="" onClick={() => void copy()}>링크 복사</button>
      {copied && <span role="status" style={{ alignSelf: 'center' }}>{copied}</span>}
    </div>
    {status && (sent ? <div role="status" data-flow-link-toast="" style={{ position: 'fixed', bottom: '20%', left: '50%',
      transform: 'translateX(-50%)', zIndex: 90, width: 'max-content', padding: '12px 18px', borderRadius: 12,
      color: 'white', background: '#202127' }}>{status}</div> : <p role="alert">{status}</p>)}
  </div>;
}

export function SentFolderNotice({ link, update, store, folder, tasks, repeats, imports, sections, series, onOpenFolder, sheetOpen }:
  Pick<FlowSendSheetProps, 'tasks' | 'repeats' | 'imports' | 'sections' | 'series' | 'onOpenFolder'> & {
    link: FlowLink; update: UpdateLink; store: NewFolderStore; folder: FolderToFlowInput['folder']; sheetOpen: boolean;
  }) {
  const published = link.published!;
  const { draft, canRestore } = useMemo(() => {
    const input = { folder, tasks, repeats, imports, sections, series };
    const draft = currentLinkDraft(published, input, store.deviceId);
    return { draft, canRestore: !store.readOnly && !!sentOrderKeys(published, draft, input, store.deviceId) };
  }, [published, folder, tasks, repeats, imports, sections, series, store.deviceId, store.readOnly]);
  const restoring = useRef(false);
  async function restoreOrder() {
    if (store.readOnly || restoring.current) return;
    const current = store.getFolders().find(f => f.id === folder.id && !f.deleted_at);
    if (!current) return;
    const input = { folder: current, tasks: store.getTasks(), imports, sections, repeats: store.getRepeats(), series: store.getAnchorSeries?.() };
    const now = currentLinkDraft(published, input, store.deviceId);
    const keys = draft && now && !linkPending(draft, now) && sentOrderKeys(published, now, input, store.deviceId);
    if (!keys) return snack({ text: '원본이 달라졌어요. 폴더에서 다시 확인해 주세요.' });
    restoring.current = true;
    try {
      const ops = checkCommand(input.tasks.filter(t => keys.has(t.id)).map(t => ({
        ...head(t.id), kind: 'task.set', group: 'order', base: t.seq, value: { sort_key: keys.get(t.id)! },
      })));
      await store.commitOps(ops);
      snack({ text: '보낸 순서로 되돌렸어요', undo: { firstOpId: ops[0].opId } });
    } catch {
      snack({ text: '순서를 저장하지 못했어요. 다시 시도해 주세요.' });
    } finally { restoring.current = false; }
  }
  // A visit is keyed by source, not by the sheet or the version. Read again after blur commits the last edit.
  const latest = useRef({ published, imports, sections, update, onOpenFolder });
  useEffect(() => { latest.current = { published, imports, sections, update, onOpenFolder }; });
  const visit = useRef(0);
  useEffect(() => {
    const ticket = ++visit.current;
    return () => queueMicrotask(() => {
      if (ticket !== visit.current || store.readOnly) return;
      const { published, imports, sections, update, onOpenFolder } = latest.current;
      const readDraft = () => {
        const current = store.getFolders().find(f => f.id === folder.id && !f.deleted_at);
        return current && currentLinkDraft(published, { folder: current, imports, sections, tasks: store.getTasks(),
          repeats: store.getRepeats(), series: store.getAnchorSeries?.() }, store.deviceId);
      };
      const draft = readDraft();
      const pending = draft && linkPending(published, draft);
      if (!pending) return;
      if (pending.stepsChanged || pending.unsupportedChange) {
        snack({ text: LINK_UPDATE_COPY.pending(pending.changed),
          ...(onOpenFolder && { action: { label: '고친 곳 보기', run: () => onOpenFolder(folder.id) } }) });
      } else {
        snack({ text: '고친 내용을 링크로도 보낼까요?',
          subLink: { prefix: LINK_UPDATE_COPY.pending(pending.changed) + ' · ', label: '나중에', run: () => {} },
          action: { label: '보내기',
            ask: (send, close) => <LinkUpdateConfirm changed={pending.changed} send={send} close={close} />,
            run: async () => {
              const now = readDraft();
              if (store.readOnly || !now || linkPending(draft, now)) {
                snack({ text: '원본이 달라졌어요. 폴더에서 다시 확인해 주세요.' });
                return;
              }
              const result = await sendLinkUpdate(published, draft, update);
              if (result && !result.ok) snack({ text: result.message });
            } } });
      }
    });
  }, [folder.id, store]);
  return sheetOpen ? null : <LinkChangeActions key={published.versionId} published={published} draft={draft} path={link.path} update={update}
    restoreOrder={canRestore ? restoreOrder : undefined} />;
}

function useSendLink(links: FlowLinks | undefined, sourceId: string, core: SendCore, canSend: boolean,
  options: Selections, setSubSheet: Dispatch<SetStateAction<FlowSendSubSheet>>, onLinkSent?: (message: string) => void): SendLink {
  const [made, setMade] = useState<FlowLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const open = !!links;
  // The list says whether this folder or task already has a live link.
  useEffect(() => {
    if (open) links?.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const known = links ? links.find(sourceId) : null;
  const current = made ?? known ?? null;
  // Opened again on a folder or task sent as a link: that link and its [링크 끄기] show once, over the main sheet.
  useEffect(() => {
    if (shown || !known) return;
    setShown(true);
    setSubSheet(prev => (prev === 'none' ? 'link-done' : prev));
  }, [known?.flowId, shown, setSubSheet]); // eslint-disable-line react-hooks/exhaustive-deps
  async function create() {
    if (!links || busy) return;
    if (current) {
      setSubSheet('link-done');
      return;
    }
    if (!canSend) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    const reply = await links.create(sourceId, buildSendPayload(core).draft);
    setBusy(false);
    if (reply.ok) {
      if (links.update) rememberSelection(reply.link, options);
      setMade(reply.link);
      setShown(true);
      setSubSheet('link-done');
    } else setError(reply.message);
  }
  // 첫 판 2: the link's 판 against what the sheet would send now (null: nothing changed, or the switch is off).
  const canUpdate = !!links?.update && !!current && !current.ask && !!current.published;
  const published = canUpdate ? current?.published : undefined;
  const legacy = !!published && (placeNumbered(published.steps) || pasteNumbered(published.steps));
  const payload = useMemo(() => published ? resendDraft(published, core.draft) : null, [published, core.draft]);
  const pending = useMemo(() => published && payload ? linkPending(published, payload) : null, [payload, published]);
  const canSendUpdate = canSend && !!pending && !pending.stepsChanged && !pending.unsupportedChange;
  async function update() {
    if (!links?.update || !published || busy || !canSendUpdate || !payload) return;
    setBusy(true);
    const reply = await sendLinkUpdate(published, payload, links.update, onLinkSent);
    setBusy(false);
    if (!reply) return;
    if (reply.ok) {
      rememberSelection(reply.link, options);
      setError(null);
      setMade(reply.link);
      setStatus(LINK_UPDATE_COPY.sent);
    } else setError(reply.message);
  }
  async function withdraw() {
    if (!links || !current || busy) return;
    setBusy(true);
    setError(null);
    const reply = await links.withdraw(current.flowId);
    setBusy(false);
    if (reply.ok) {
      setMade(null);
      setStatus('링크를 껐어요. 그 주소는 이제 열리지 않아요.');
      setSubSheet('none');
    } else setError(reply.message);
  }
  return { open, current, fresh: !!made && !status, busy, error, status, create: () => void create(), withdraw: () => void withdraw(),
    pending, canUpdate, legacy, canSendUpdate, update: () => void update() };
}

export function ChangeSummary({ pending, restoreOrder }: { pending: LinkPending; restoreOrder?: () => void }) {
  return <div className={s.noticeLine} data-flow-send-link-pending={pending.stepsChanged ? 'steps' : pending.changed}>
    {pending.stepsChanged ? (pending.old ? LINK_UPDATE_COPY.stepsChangedOld : LINK_UPDATE_COPY.stepsChanged)
      : pending.unsupportedChange ? LINK_UPDATE_COPY.unsupportedChange : LINK_UPDATE_COPY.pending(pending.changed)}
    {restoreOrder && <button type="button" className={lp.link} style={{ display: 'block', color: 'inherit' }}
      onClick={restoreOrder}>보낸 순서로 되돌리기</button>}
    <details data-flow-send-link-diff="" style={{ overflowWrap: 'anywhere' }}>
      <summary style={{ cursor: 'pointer', padding: '12px 0', fontWeight: 600 }}>고친 곳 보기</summary>
      {pending.details.map(({ label, before, after }, i) => <div key={i} style={{ marginBottom: 12, whiteSpace: 'pre-wrap' }}>
        <strong>{label}</strong>
        <div>보낸 글 · <del>{before}</del></div>
        <div>고친 글 · <ins>{after}</ins></div>
      </div>)}
    </details>
  </div>;
}

/** Mockup ⑥ 링크 완료 시트: the address + [링크 복사], what the link is, [받는 사람 화면 열기], [링크 끄기] with a confirm step. */
function LinkDoneSheet({ link, unit, task, note, copyText, close }: {
  link: SendLink; unit: string; task: boolean; note: string; copyText: (text: string) => Promise<boolean>; close: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const current = link.current;
  if (!current) return null;
  const url = (typeof window === 'undefined' ? '' : window.location.origin) + current.path;
  async function copy() {
    if (await copyText(url)) {
      setCopied('링크를 복사했어요. 카톡이나 문자에 붙여 넣으세요.');
      snack({ text: '링크를 복사했어요' });
    } else setCopied('복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.');
  }
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.subSheet}
        role="dialog"
        aria-modal="true"
        aria-label="보낸 링크"
        data-flow-send-link-done=""
        data-v4-sheet="flow-send-link-done"
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={link.fresh ? '링크를 만들었어요' : '보낸 링크가 있어요'} close={close} />
        <div className={s.sbody}>
          <div className={s.lnkb}>
            <span className={s.lnkUrl} data-flow-send-link-url="">{url}</span>
            <button type="button" className={`${s.btn} ${s.btnP}`} data-flow-send-link-copy="" onClick={() => void copy()}>
              <SendSvg kind="copy" />
              링크 복사
            </button>
          </div>
          {copied && (
            <p className={s.statusLine} role="status" data-flow-send-link-copied="">
              {copied}
            </p>
          )}
          <div className={s.il}>
            <V14Icon name="view" />
            <span>
              검색에는 안 나와요<small>링크를 아는 사람만 열어 볼 수 있어요.</small>
            </span>
          </div>
          <div className={s.il}>
            <V14Icon name="cal" />
            <span>
              로그인 없이 볼 수 있어요<small>받는 사람은 FlowMe로 가져가거나 달력 파일(.ics)로 받아요.</small>
            </span>
          </div>
          <div className={s.il}>
            <V14Icon name="link" />
            {link.legacy ? <span>이미 보낸 링크는 계속 복사할 수 있어요.</span> : link.canUpdate ? (
              <span data-flow-send-link-same="">
                {LINK_UPDATE_COPY.fixedOn(task ? '내 할 일을' : '내 폴더를')}<small>{LINK_UPDATE_COPY.fixedOnSub}</small>
              </span>
            ) : (
              <span>
                {task ? '내 할 일을' : '내 폴더를'} 고쳐도 이 링크는 그대로예요<small>링크를 껐다가 다시 켜면 새 주소로 만들어요.</small>
              </span>
            )}
          </div>
          {link.pending && <ChangeSummary pending={link.pending} />}
          {link.legacy && !link.pending?.old && <p className={s.noticeLine} data-flow-send-legacy="">{LINK_UPDATE_COPY.stepsChangedOld}</p>}
          {link.status && (
            <p className={s.statusLine} role="status" data-flow-send-link-sent="">
              {link.status}
            </p>
          )}
          <p className={s.note} data-flow-send-link-note="">
            {link.fresh ? `${unit} ${current.steps}개가 나가요 · ${note}` : `${unit} ${current.steps}개를 이 링크로 보냈어요.`}
          </p>
          {link.error && (
            <p className={s.noticeLine} role="alert" data-flow-send-link-error="">
              {link.error}
            </p>
          )}
        </div>
        <div className={s.sfoot}>
          {asking ? (
            <>
              <p className={s.offAsk} data-flow-send-link-off-ask="">
                링크를 끌까요? 이 주소는 다시 열리지 않아요. 이미 가져간 사람의 할 일은 그대로 남아요.
              </p>
              <button
                type="button"
                className={`${s.btn} ${s.btnS} ${s.btnW} ${s.btnDanger}`}
                disabled={link.busy}
                data-flow-send-link-off-confirm=""
                onClick={link.withdraw}
              >
                링크 끄기
              </button>
              <button type="button" className={`${s.btn} ${s.btnTx} ${s.btnW}`} disabled={link.busy} onClick={() => setAsking(false)}>
                취소
              </button>
            </>
          ) : (
            <>
              {link.canSendUpdate && (
                <LinkUpdateButton key={current.published?.versionId} className={`${s.btn} ${s.btnP} ${s.btnW}`} disabled={link.busy}
                  data-flow-send-link-update="" pending={link.pending} send={link.update}>
                  {LINK_UPDATE_COPY.send}
                </LinkUpdateButton>
              )}
              <a
                className={`${s.btn} ${s.btnS} ${s.btnW}`}
                href={current.path}
                target="_blank"
                rel="noopener noreferrer"
                data-flow-send-link-open=""
              >
                받는 사람 화면 열기
              </a>
              <button
                type="button"
                className={`${s.btn} ${s.btnTx} ${s.btnW} ${s.btnDanger}`}
                data-flow-send-link-off=""
                disabled={link.busy}
                onClick={() => setAsking(true)}
              >
                링크 끄기
              </button>
            </>
          )}
        </div>
      </SheetSection>
    </div>
  );
}

/** Two-tier action buttons shared by the mobile footer and the PC right-column footer. */
function SendActions({ unit, steps, canSend, onCopy, onMore, link }: {
  unit: string; steps: number; canSend: boolean; onCopy: () => void; onMore: () => void; link?: SendLink;
}) {
  return (
    <>
      {link?.open ? (
        <>
          <button
            type="button"
            className={`${s.btn} ${s.btnP} ${s.btnW}`}
            disabled={link.busy || (!link.current && !canSend)}
            data-flow-send-link-btn=""
            data-flow-send-link-live={link.current ? '' : undefined}
            onClick={link.create}
          >
            <V14Icon name="link" size={16} />
            {link.current ? '보낸 링크 보기' : link.busy ? '링크를 만들고 있어요' : `링크 만들기 (${unit} ${steps}개 · 검색 비노출)`}
          </button>
          {link.error && (
            <p className={s.linkHint} role="alert" data-flow-send-link-error="">
              {link.error}
            </p>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            className={`${s.btn} ${s.btnP} ${s.btnW}`}
            disabled
            data-flow-send-link-btn=""
          >
            <V14Icon name="link" size={16} />
            링크 만들기 ({unit} {steps}개 · 검색 비노출)
          </button>
          <p className={s.linkHint} data-flow-send-link-hint="">
            {LINK_COMING_SOON_LINE}
          </p>
        </>
      )}
      <div className={s.frow}>
        <button
          type="button"
          className={`${s.btn} ${s.btnS}`}
          disabled={!canSend}
          data-flow-send-copy-btn=""
          onClick={onCopy}
        >
          <SendSvg kind="copy" />
          계획 글 복사
        </button>
        <button
          type="button"
          className={`${s.btn} ${s.btnS}`}
          disabled={!canSend}
          data-flow-send-more-btn=""
          onClick={onMore}
        >
          다른 방법
        </button>
      </div>
    </>
  );
}

/** The sub-sheets both sends share: 이 Flow로 새 폴더 만들기 (F3), 다른 보내기 방법, 계획 글 복사 실패. null: none open. */
function sendSubSheet({ subSheet, setSubSheet, core, unit, steps, excludedNote, canSend, canNewFolder, store, today, close, onOpenFolder, onLegacyExport, onCopy, link, task = false, copyText }: {
  subSheet: FlowSendSubSheet; setSubSheet: (next: FlowSendSubSheet) => void; core: SendCore; unit: string; steps: number;
  excludedNote: string; canSend: boolean; canNewFolder: boolean; store?: NewFolderStore; today?: string; close: () => void;
  onOpenFolder?: (folderId: string) => void; onLegacyExport?: () => void; onCopy: () => void;
  link?: SendLink; task?: boolean; copyText?: (text: string) => Promise<boolean>;
}) {
  // Flow 링크로 보내기 1단계: the sent link (only while links are open and the link is live).
  if (subSheet === 'link-done' && link?.open && link.current) {
    return (
      <LinkDoneSheet
        link={link}
        unit={unit}
        task={task}
        note={excludedNote}
        copyText={copyText ?? defaultCopyText}
        close={() => setSubSheet('none')}
      />
    );
  }

  // 이 Flow로 새 폴더 만들기 (F3) — the import preview over the draft that would be sent.
  if (subSheet === 'new-folder' && canNewFolder && store && today) {
    return (
      <FlowSendNewFolder
        draft={buildSendPayload(core).draft}
        store={store}
        today={today}
        close={() => setSubSheet('more')}
        onCreated={created => {
          close();
          onOpenFolder?.(created.folderId);
        }}
      />
    );
  }

  // 다른 보내기 방법 (3 choices only; 공개 Flow hidden in stage 1; small legacy link at bottom)
  if (subSheet === 'more') {
    return (
      <div className={s.scrim} data-v4-scrim="" onClick={() => setSubSheet('none')}>
        <SheetSection
          close={() => setSubSheet('none')}
          className={s.subSheet}
          role="dialog"
          aria-modal="true"
          aria-label="다른 보내기 방법"
          data-flow-send-more-sheet=""
          data-v4-sheet="flow-send-more"
          onClick={e => e.stopPropagation()}
        >
          <SheetHead title="다른 보내기 방법" close={() => setSubSheet('none')} />
          <p className={s.sub}>
            {core.draft.title} · 보낼 {unit} {steps}개 · {excludedNote}
          </p>
          <div className={s.sbody}>
            {link?.open ? (
              <button
                type="button"
                className={s.mi}
                disabled={link.busy || (!link.current && !canSend)}
                data-flow-send-method="link"
                onClick={link.create}
              >
                <V14Icon name="link" />
                <b>
                  {link.current ? '보낸 링크 보기' : '링크로 보내기'}
                  {!link.current && <span className={`${s.info} ${s.infoAcc}`}>추천</span>}
                </b>
                <span>링크를 아는 사람만 볼 수 있어요 · 검색에는 안 나와요</span>
              </button>
            ) : (
              <button
                type="button"
                className={s.mi}
                disabled
                data-flow-send-method="link"
              >
                <V14Icon name="link" />
                <b>
                  링크로 보내기
                  <span className={`${s.info} ${s.infoAcc}`}>곧 열려요</span>
                </b>
                <span>링크를 아는 사람만 볼 수 있어요 · 검색에는 안 나와요</span>
              </button>
            )}
            <button
              type="button"
              className={s.mi}
              disabled={!canSend}
              data-flow-send-method="copy"
              onClick={onCopy}
            >
              <SendSvg kind="copy" />
              <b>계획 글 복사</b>
              <span>개인정보를 뺀 상대 날짜 글로 복사해요 · 카톡에 바로 붙여 넣기</span>
            </button>
            <div className={s.hr} />
            <button
              type="button"
              className={s.mi}
              disabled={!canNewFolder}
              data-flow-send-method="new-folder"
              onClick={() => setSubSheet('new-folder')}
            >
              <V14Icon name="folder" />
              <b>이 Flow로 새 폴더 만들기</b>
              <span>내 계정에 새 폴더로 다시 써요</span>
            </button>
            {/* 메뉴 3차 O2: '예전 방식으로 만들기' is gone — the same job as 새 링크 보내기, by the old draft. */}
          </div>
        </SheetSection>
      </div>
    );
  }

  // 계획 글 복사 실패 시 선택된 텍스트로 보여 주기 (planText only)
  if (subSheet === 'copy-fallback') {
    const { planText } = buildSendPayload(core);
    return (
      <PlanCopyFallback
        text={planText}
        onClose={() => setSubSheet('none')}
        onRetry={onCopy}
      />
    );
  }
  return null;
}

// ───────── 따라 하기 고리 A (a): 받는 사람에게 보일 것 — 별명·채널 링크·주의할 점 (LOOPA_CREATOR) ─────────
type CreatorState = { fields: CreatorFields; suggestions: CreatorFields; set: (key: keyof CreatorFields, value: string) => void };
function useCreatorFields(on: boolean, flows: Parameters<typeof lastCreatorFields>[0], text = ''): CreatorState {
  const last = useMemo(() => (on ? lastCreatorFields(flows) : NO_CREATOR), [on, flows]);
  const suggestions = useMemo(() => (on ? creatorSuggestions(flows, text) : NO_CREATOR), [on, flows, text]);
  const [typed, setTyped] = useState<CreatorFields | null>(null);
  const fields = typed ?? last;
  return { fields, suggestions, set: (key, value) => setTyped({ ...fields, [key]: value }) };
}

function CreatorFieldsBox({ state }: { state: CreatorState }) {
  const [what, setWhat] = useState(false);
  const [kept, setKept] = useState<{ name: boolean; warn: boolean }>({ name: false, warn: false });
  const { fields, set, suggestions } = state;
  function suggestion(key: 'channel' | 'warn', label: string) {
    const value = suggestions[key];
    if (!value || fields[key]) return null;
    return <div className={s.note} style={{ overflowWrap: 'anywhere' }}>
      {label} · {value}{' '}
      <button type="button" className={lp.link} data-loopa-use={key} aria-label={label + ' 쓰기'} onClick={() => {
        set(key, value);
        if (key === 'warn') setKept(k => ({ ...k, warn: false }));
      }}>쓰기</button>
    </div>;
  }
  const badChannel = fields.channel.trim() !== '' && channelUrl(fields.channel) === null;
  const pii = (key: 'name' | 'warn') => !kept[key] && hasPii(fields[key]) && (
    <p className={s.noticeLine} role="status" data-loopa-pii={key}>{PII_WARNING}{' '}
      <button type="button" className={lp.link} onClick={() => set(key, stripPii(fields[key]))}>그 부분 지우기</button>
      <button type="button" className={lp.link} onClick={() => setKept(k => ({ ...k, [key]: true }))}>그대로 두기</button>
    </p>
  );
  return <div className={lp.body} data-loopa-creator-fields="" style={{ margin: '12px 0' }}>
    <b>받는 사람에게 보일 것</b>
    <input className={lp.field} value={fields.name} maxLength={CREATOR_NAME_MAX} placeholder="채널에서 쓰는 이름 (실명 말고)" aria-label="별명"
      data-loopa-name="" onChange={e => { set('name', e.currentTarget.value); setKept(k => ({ ...k, name: false })); }} />
    {pii('name')}
    <input className={lp.field} value={fields.channel} type="url" inputMode="url" placeholder="채널 링크 하나 (https://…)" aria-label="채널 링크"
      autoComplete="off" data-loopa-channel-input="" onChange={e => set('channel', e.currentTarget.value)} />
    {suggestion('channel', '채널 주소 후보')}
    {badChannel && <p className={s.noticeLine} role="status" data-loopa-channel-bad="">https로 시작하는 주소 하나만 넣을 수 있어요.</p>}
    <input className={lp.field} value={fields.warn} maxLength={CREATOR_WARN_MAX} placeholder="따라 할 사람에게 주의할 점 한 줄" aria-label="주의할 점 한 줄"
      autoComplete="off" data-loopa-warn-input="" onChange={e => { set('warn', e.currentTarget.value); setKept(k => ({ ...k, warn: false })); }} />
    {suggestion('warn', '지난번 주의할 점')}
    {pii('warn')}
    <p className={s.note} data-loopa-fields-note="">{CREATOR_FIELDS_NOTE}{' '}
      <button type="button" className={lp.link} data-loopa-what="" onClick={() => setWhat(true)}>무엇이 공개되나요? ›</button></p>
    {what && <WhatIsPublicSheet close={() => setWhat(false)} />}
  </div>;
}

/**
 * Flow로 보내기: the folder send (F2), or with `taskId` the task send (F6), which a task of a folder taken from a Flow
 * reaches through the scope question (mockup ⑤). Both build their draft lazily here and leave through the same buttons.
 */
export function FlowSendSheet(props: FlowSendSheetProps) {
  if (props.taskId) return <TaskSendEntry {...props} taskId={props.taskId} />;
  if (!props.folder) return null;
  return <FolderSendSheet {...props} folder={props.folder} />;
}

function FolderSendSheet({
  folder,
  tasks,
  repeats,
  imports,
  sections,
  origin,
  series,
  onLegacyExport,
  close,
  copyText = defaultCopyText,
  initialOptions,
  initialSubSheet = 'none',
  onLinkSent,
  store,
  today,
  onOpenFolder,
  creator: givenCreator,
}: FlowSendSheetProps & { folder: FolderToFlowInput['folder'] }) {
  const flowAccess = useFlows();
  const editable = useFirstCut().creator, creator = givenCreator ?? editable;
  const imported = imports?.find(i => !i.undone && i.folderId === folder.id);
  const showCreator = creator && !imported && !flowAccess?.links?.find(folder.id);
  const [options, setOptions] = useState<FolderToFlowOptions>(() => ({
    memo: false,
    extras: false,
    ...(editable && selection(flowAccess?.links?.find(folder.id)?.flowId)),
    ...initialOptions,
  }));
  const [subSheet, setSubSheet] = useState<FlowSendSubSheet>(initialSubSheet);
  const [mobilePreview, setMobilePreview] = useState(false);

  const planSource = useMemo(() => {
    if (origin !== undefined) return null;
    if (!store?.deviceId || typeof window === 'undefined') return null;
    // flow-a1 #5: a plan with no date still lends its steps' 주의 and shared words (planSendOrigin).
    try { return planSourceBox(window.localStorage, store.deviceId).get(folder.id); }
    catch { return null; }
  }, [origin, store?.deviceId, folder.id]);
  const resolvedOrigin = useMemo(() => origin !== undefined ? origin : planSendOrigin(planSource), [origin, planSource]);
  const creatorFields = useCreatorFields(showCreator, flowAccess?.state?.flows, planSource?.text);

  const input = useMemo<FolderToFlowInput>(
    () => ({ folder, tasks, repeats, imports, sections, origin: resolvedOrigin, series: series ?? store?.getAnchorSeries?.() }),
    [folder, tasks, repeats, imports, sections, resolvedOrigin, series, store],
  );

  // Baseline (all sections on) keeps section labels visible even after a user toggles a section off.
  const baseResult = useMemo(() => folderToFlowV14(input, {}), [input]);
  // 첫 판 2 고침 (LINK_SAME_ADDRESS): each step carries its own line's id; the link's live 판 says whether place numbers stay.
  const published = editable ? flowAccess?.links?.find(folder.id)?.published : null;
  const built = useMemo(() => folderToFlowV14(input, editable ? { ...options, lineIds: folderLinkIds(published) } : options),
    [input, options, published, editable]);
  // (a): the three values go in the draft only (authorLabel, source, page.warn); with the switch off it is `built` as is.
  const result = useMemo(() => (showCreator ? { ...built, draft: withCreator(built.draft, creatorFields.fields) } : built), [showCreator, built, creatorFields.fields]);
  const textCheck = useMemo(() => planTextCheck(result.draft, result.planText), [result.draft, result.planText]);

  const blockingIssue = result.issues.some(i => i.why === 'step-limit' || i.why === 'text-too-long');
  const canSend = result.shape !== 'empty' && result.counts.steps > 0 && !blockingIssue;
  // F3: a new folder of my own from the draft as it would go (F1 `draft` only), through the import preview.
  const canNewFolder = canSend && !!store && !store.readOnly && !!today;

  const whenByStepId = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of result.rows) {
      if (r.on && r.stepId) map.set(r.stepId, r.whenText);
    }
    return map;
  }, [result.rows]);

  // Top review list: '내가 쓰거나 고친 일' (added/edited in an imported Flow folder) or '내가 쓴 일' (own folder).
  const hasOriginDiffs = result.counts.mine.all > 0;
  const reviewRows = useMemo<FlowSendRow[]>(() => {
    if (hasOriginDiffs) return result.rows.filter(r => r.mine === 'added' || r.mine === 'edited');
    return result.rows.filter(r => r.mine === 'own');
  }, [result.rows, hasOriginDiffs]);
  // F6 (user 12/4 option A): 끝낸 할 일 go by default as open steps; those not in the list above get their own switch below it.
  const doneRows = useMemo(() => {
    const shown = new Set(reviewRows.map(r => r.key));
    return result.rows.filter(r => r.done && !shown.has(r.key));
  }, [result.rows, reviewRows]);
  const doneAll = result.rows.filter(r => r.done).length;

  // Section switches (using baseline sections so turned-off sections stay toggleable).
  const sectionOffSet = useMemo(() => new Set(options.sectionsOff ?? []), [options.sectionsOff]);
  const allSections = useMemo(() => {
    return baseResult.sections.map(sec => {
      const members = result.rows.filter(r => r.sectionKey === sec.folderKey);
      const onCount = members.filter(r => r.on).length;
      return {
        folderKey: sec.folderKey,
        label: sec.label,
        total: members.length,
        onCount,
        off: sectionOffSet.has(sec.folderKey),
      };
    });
  }, [baseResult.sections, result.rows, sectionOffSet]);

  // Memo & extra values across currently active rows (local display only).
  const memoEntries = useMemo(() => {
    const out: { row: FlowSendRow; value: FlowSendValue }[] = [];
    for (const row of result.rows) {
      if (!row.on) continue;
      for (const value of row.values) {
        if (value.kind === 'memo') out.push({ row, value });
      }
    }
    return out;
  }, [result.rows]);

  const extraEntries = useMemo(() => {
    const out: { row: FlowSendRow; value: FlowSendValue }[] = [];
    for (const row of result.rows) {
      if (!row.on) continue;
      for (const value of row.values) {
        if (value.kind === 'place' || value.kind === 'cost' || value.kind === 'links') out.push({ row, value });
      }
    }
    return out;
  }, [result.rows]);

  const linkableRows = useMemo(
    () => result.rows.filter(r => r.on && (r.linkable || r.linked)),
    [result.rows],
  );
  const nearFixedRows = useMemo(
    () => result.rows.filter(r => r.on && r.kind === 'fixed' && !!r.near),
    [result.rows],
  );
  const linkedFixedCount = useMemo(
    () => result.rows.filter(r => r.on && r.linked).length,
    [result.rows],
  );
  const fixedPreviewSummary = useMemo(() => {
    const fixed = result.rows.filter(r => r.on && r.kind === 'fixed');
    return fixed
      .slice(0, 3)
      .map(r => `${r.whenText} ${r.title}`.trim())
      .join(' · ') + (fixed.length > 3 ? ` 외 ${fixed.length - 3}개` : '');
  }, [result.rows]);

  const datedAnchorsSummary = useMemo(
    () =>
      result.anchors
        .filter((a): a is { key: string; label: string; date: string } => !!a.date)
        .map(a => `실제 ${a.label} (${shortMd(a.date)})`),
    [result.anchors],
  );

  const uniqueIssues = useMemo(() => {
    const seen = new Set<FlowSendIssueWhy>();
    const out: string[] = [];
    for (const i of result.issues) {
      if (seen.has(i.why)) continue;
      seen.add(i.why);
      const msg = ISSUE_NOTICE[i.why];
      if (msg) out.push(msg);
    }
    return out;
  }, [result.issues]);

  const toggleRow = (key: string) =>
    setOptions(prev => ({ ...prev, rowsOff: toggleKey(prev.rowsOff, key) }));

  const toggleSection = (folderKey: string) =>
    setOptions(prev => ({ ...prev, sectionsOff: toggleKey(prev.sectionsOff, folderKey) }));

  const toggleValue = (id: string) =>
    setOptions(prev => ({ ...prev, valuesOff: toggleKey(prev.valuesOff, id) }));

  const toggleLinkFixed = (key: string) =>
    setOptions(prev => ({ ...prev, linkFixed: toggleKey(prev.linkFixed, key) }));

  const setBasis = (basis: FlowSendBasis) =>
    setOptions(prev => ({ ...prev, basis, basisLabel: undefined, basisDate: undefined }));

  const { copyStatus, handleCopy } = useCopyPlan(result, canSend, copyText, setSubSheet);
  const handleCopyPlanText = handleCopy;
  const link = useSendLink(flowAccess?.links, folder.id, result, canSend, options, setSubSheet, onLinkSent);

  // Two-tier action buttons shared by mobile footer and PC right-column footer (the task send uses the same).
  const actionButtons = (
    <SendActions
      unit="할 일"
      steps={result.counts.steps}
      canSend={canSend}
      onCopy={() => void handleCopyPlanText()}
      onMore={() => setSubSheet('more')}
      link={link}
    />
  );

  const shared = sendSubSheet({
    subSheet, setSubSheet, core: result, unit: '할 일', steps: result.counts.steps,
    excludedNote: result.counts.memo.on === 0 && result.counts.extras.on === 0
      ? '메모·장소·비용·링크 제외'
      : `메모 ${result.counts.memo.on} · 장소/비용/링크 ${result.counts.extras.on} 포함`,
    canSend, canNewFolder, store, today, close, onOpenFolder, onLegacyExport, onCopy: () => void handleCopyPlanText(),
    link, copyText,
  });
  if (shared) return shared;

  // Sub-sheet 1: 박힌 날짜 → 이정표에 잇기
  if (subSheet === 'link') {
    const defaultAnchorLabel = result.anchors[0]?.label ?? '기준 날';
    return (
      <div className={s.scrim} data-v4-scrim="" onClick={() => setSubSheet('none')}>
        <SheetSection
          close={() => setSubSheet('none')}
          className={s.subSheet}
          role="dialog"
          aria-modal="true"
          aria-label="고정한 날짜 기준 날에 잇기"
          data-flow-send-link-sheet=""
          data-v4-sheet="flow-send-link"
          onClick={e => e.stopPropagation()}
        >
          <SheetHead title={`고정한 날짜 ${linkableRows.length}개`} close={() => setSubSheet('none')} />
          <p className={s.sub}>기준 날에 이으면 받는 사람의 기준 날에 맞춰 날짜가 정해져요.</p>
          <div className={s.sbody}>
            {nearFixedRows.length > 0 && (
              <div className={s.pinwarn} style={{ marginTop: 0, marginBottom: 10 }}>
                <div className={s.pinwarnTop}>
                  <SendSvg kind="alert" />
                  <span>
                    기준 날 앞뒤 30일 안의 날짜예요
                    <small>그대로 보내면 실제 시기가 드러날 수 있어 기준 날에 잇기를 추천해요.</small>
                  </span>
                </div>
              </div>
            )}
            <div className={s.lns}>
              {linkableRows.map(row => {
                const anchorLabel = row.near?.label ?? defaultAnchorLabel;
                return (
                  <div
                    key={row.key}
                    className={s.ln + (row.linked ? ' ' + s.lnLkd : '')}
                    data-flow-send-link-row={row.key}
                  >
                    <span className={s.lnName}>
                      {row.title}
                      {!row.linked && row.near && (
                        <>
                          {' '}
                          <span className={`${s.info} ${s.infoLate}`}>잇기 추천</span>
                        </>
                      )}
                      <small>
                        {row.linked ? (
                          <>
                            <span className={s.lk}>
                              <V14Icon name="link" size={12} />
                              {row.whenText}
                            </span>{' '}
                            로 나가요
                          </>
                        ) : row.near ? (
                          `${row.whenText} (${nearDaysLabel(row.near.label, row.near.days)} · 앞뒤 30일 안)`
                        ) : (
                          row.whenText
                        )}
                      </small>
                    </span>
                    <button
                      type="button"
                      className={s.lnAct}
                      data-flow-send-link-toggle={row.key}
                      onClick={() => toggleLinkFixed(row.key)}
                    >
                      {row.linked ? '잇기 취소' : `${anchorLabel}에 잇기`}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className={s.note}>이어도 내 폴더의 날짜는 그대로예요. 보낼 판에만 적용돼요.</p>
          </div>
          <div className={s.sfoot}>
            <button
              type="button"
              className={`${s.btn} ${s.btnP} ${s.btnW}`}
              onClick={() => setSubSheet('none')}
            >
              적용하기
            </button>
          </div>
        </SheetSection>
      </div>
    );
  }

  // Main sheet: phone bottom sheet + PC (>=1280px) 2-column live preview
  const dateSummaryFormula =
    result.counts.none > 0
      ? `따라오는 ${result.counts.linked} + 고정 ${result.counts.fixed} + 날짜 없음 ${result.counts.none} = ${result.counts.steps}개`
      : `따라오는 ${result.counts.linked} + 고정 ${result.counts.fixed} = ${result.counts.steps}개`;

  const memoOnCount = result.counts.memo.on;
  const extraOnCount = result.counts.extras.on;

  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Flow로 보내기"
        data-flow-send-sheet=""
        data-flow-send-shape={result.shape}
        data-v4-sheet="flow-send"
        onClick={e => e.stopPropagation()}
      >
        <div className={s.sheetHeadWrap}>
          <SheetHead title="Flow로 보내기" close={close}>
            {result.shape !== 'empty' && (
              <button
                type="button"
                className={s.headAction + (mobilePreview ? ' ' + s.headActionOn : '')}
                aria-pressed={mobilePreview}
                data-flow-send-mobile-preview=""
                onClick={() => setMobilePreview(v => !v)}
              >
                {mobilePreview ? '고르기' : '받는 화면'}
              </button>
            )}
          </SheetHead>
        </div>

        <div className={s.split}>
          {/* Left column (mobile default body) */}
          <div
            className={s.sbody + (mobilePreview ? ' ' + s.mobileHidden : '')}
            data-flow-send-controls=""
          >
            <p className={s.folderName}>{result.draft.title}</p>
            <p className={s.folderMeta}>
              {result.shape === 'milestones' && `기준 날 ${result.counts.anchors} · `}
              {result.shape === 'dates' && '기준 날 없는 내 폴더 · '}
              {result.shape === 'undated' && '날짜 없는 폴더 · '}
              {result.counts.sections > 0 && `묶음 ${result.counts.sections} · `}
              보낼 할 일 <b data-flow-send-total="">{result.counts.steps}개</b>
            </p>
            {showCreator && result.shape !== 'empty' && <CreatorFieldsBox state={creatorFields} />}

            {copyStatus && (
              <p className={s.statusLine} role="status" data-flow-send-copy-status="">
                {copyStatus}
              </p>
            )}
            {link.status && (
              <p className={s.statusLine} role="status" data-flow-send-link-status="">
                {link.status}
              </p>
            )}

            {!textCheck.same && textCheck.differs.length > 0 && (
              <p className={s.noticeLine} role="status" data-flow-send-check-warn="">
                계획 글로 복사할 때 {textCheck.differs.length}개 줄은 날짜·반복 표현이 줄어들 수 있어요.
              </p>
            )}

            {uniqueIssues.map(msg => (
              <p key={msg} className={s.noticeLine} role="status" data-flow-send-issue="">
                {msg}
              </p>
            ))}

            {result.shape === 'empty' ? (
              <div className={s.emptyBox} data-flow-send-empty="">
                {EMPTY_FOLDER_LINE}
              </div>
            ) : (
              <>
                {/* 1. 자동으로 빠지는 것 */}
                <div className={s.safebox} data-flow-send-safebox="">
                  <div className={s.safeHead}>
                    <SendSvg kind="shield" />
                    자동으로 빠지는 것
                  </div>
                  <ul className={s.safeList}>
                    <li>
                      <span>
                        {datedAnchorsSummary.length > 0 && (
                          <>
                            <b>{datedAnchorsSummary.join(' · ')}</b> ·{' '}
                          </>
                        )}
                        끝낸 기록 · 진행률 · 진행 메모
                      </span>
                    </li>
                    <li>
                      {memoOnCount + extraOnCount > 0 ? (
                        <span className={s.safeAccent}>
                          메모 {memoOnCount}건 · 장소/비용/링크 {extraOnCount}건만 아래에서 켰어요
                        </span>
                      ) : (
                        <span>
                          <b>할 일 메모 {memoEntries.length}개</b> · 장소/비용/링크 {extraEntries.length}건 (기본 꺼짐)
                        </span>
                      )}
                    </li>
                    {doneAll > 0 && (
                      <li data-flow-send-done-note="">
                        <span>끝낸 일 {doneAll}개도 안 끝낸 상태로 들어가요 · 줄마다 끌 수 있어요</span>
                      </li>
                    )}
                  </ul>
                </div>

                {/* 2. 맨 위: 내가 쓰거나 고친 일 (1탭 끄기) */}
                {reviewRows.length > 0 && (
                  <div data-flow-send-mine-section="">
                    <div className={s.lab}>
                      {hasOriginDiffs
                        ? `내가 쓰거나 고친 일 ${reviewRows.length}`
                        : `내가 쓴 일 ${reviewRows.length}`}
                      <span>켠 줄만 같이 나가요</span>
                    </div>
                    <div className={s.pvck}>
                      <SendSvg kind="user" />
                      <span>이름·주소·연락처 같은 개인 정보가 있는지 확인해 주세요</span>
                    </div>
                    {reviewRows.map(row => (
                      <button
                        key={row.key}
                        type="button"
                        role="switch"
                        aria-checked={row.on}
                        className={s.tg + (row.on ? '' : ' ' + s.tgOff)}
                        data-flow-send-row={row.key}
                        onClick={() => toggleRow(row.key)}
                      >
                        <span className={s.tgName}>
                          {row.title}
                          {row.mine === 'edited' && <span className={s.tagSm}>제목 고침</span>}
                          {row.mine === 'added' && (
                            <span className={`${s.tagSm} ${s.tagSmSoft}`}>더한 일</span>
                          )}
                          {row.done && <span className={`${s.tagSm} ${s.tagSmSoft}`}>끝냄</span>}
                          <small>{row.whenText || '날짜 없음'}</small>
                        </span>
                        <span className={s.sw + (row.on ? ' ' + s.swOn : '')} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}

                {/* 2-1. F6 (option A): 끝낸 일 (not listed above) go as open steps; one switch each */}
                {doneRows.length > 0 && (
                  <div data-flow-send-done-section="">
                    <div className={s.lab}>
                      끝낸 일 {doneRows.length}
                      <span>안 끝낸 상태로 들어가요 · 줄마다 끄기</span>
                    </div>
                    {doneRows.map(row => (
                      <button
                        key={row.key}
                        type="button"
                        role="switch"
                        aria-checked={row.on}
                        className={s.tg + (row.on ? '' : ' ' + s.tgOff)}
                        data-flow-send-row={row.key}
                        data-flow-send-done=""
                        onClick={() => toggleRow(row.key)}
                      >
                        <span className={s.tgName}>
                          {row.title}
                          <span className={`${s.tagSm} ${s.tagSmSoft}`}>끝냄</span>
                          <small>{row.whenText || '날짜 없음'}</small>
                        </span>
                        <span className={s.sw + (row.on ? ' ' + s.swOn : '')} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}

                {/* 3. 이정표 없는 폴더: 날짜 기준 칩 */}
                {result.shape === 'dates' && (
                  <div data-flow-send-basis-section="">
                    <div className={s.lab}>
                      날짜 기준
                      <span>보낼 판만 바뀌어요</span>
                    </div>
                    <div className={s.cg} role="group" aria-label="날짜 기준">
                      {(
                        [
                          ['first', '첫날 기준'],
                          ['last', '마지막 날 기준'],
                          ['none', '날짜 없이 순서만'],
                        ] as const
                      ).map(([b, label]) => (
                        <button
                          key={b}
                          type="button"
                          className={s.chip + (result.basis === b ? ' ' + s.chipOn : '')}
                          aria-pressed={result.basis === b}
                          data-flow-send-basis={b}
                          onClick={() => setBasis(b)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {(result.basis === 'first' || result.basis === 'last') && (
                      <>
                        <div className={s.lab}>
                          기준 날 이름
                          <span>받는 사람에게 이 이름으로 물어요</span>
                        </div>
                        <input
                          type="text"
                          className={s.inp}
                          maxLength={100}
                          aria-label="기준 날 이름"
                          data-flow-send-basis-label=""
                          value={options.basisLabel ?? result.anchors[0]?.label ?? (result.basis === 'first' ? '첫날' : '마지막 날')}
                          onChange={e =>
                            setOptions(prev => ({ ...prev, basisLabel: e.target.value }))
                          }
                        />
                        <div className={s.lab}>
                          기준 날짜
                          <span>내 기기에서만 계산에 써요</span>
                        </div>
                        <input
                          type="date"
                          className={s.inp}
                          aria-label="기준 날짜"
                          data-flow-send-basis-date=""
                          value={options.basisDate ?? result.anchors[0]?.date ?? ''}
                          onChange={e =>
                            setOptions(prev => ({ ...prev, basisDate: e.target.value || undefined }))
                          }
                        />
                      </>
                    )}
                  </div>
                )}

                {/* 4. 날짜 요약 + ±30일 안 박힌 날짜 [이정표에 잇기] */}
                <div data-flow-send-date-section="">
                  <div className={s.lab}>
                    날짜
                    <span data-flow-send-date-formula="">{dateSummaryFormula}</span>
                  </div>
                  <div className={s.dbox}>
                    {result.counts.linked > 0 && (
                      <div className={s.dln}>
                        <V14Icon name="link" size={18} />
                        <span className={s.dlnTx}>
                          따라오는 할 일 {result.counts.linked}개는 D-N으로 나가요
                          <small>받는 사람의 기준 날에서 세요</small>
                        </span>
                      </div>
                    )}
                    {result.counts.fixed > 0 && (
                      <div className={s.dln}>
                        <V14Icon name="cal" size={18} />
                        <span className={s.dlnTx}>
                          고정한 날짜 {result.counts.fixed}개
                          {fixedPreviewSummary && <small>{fixedPreviewSummary}</small>}
                        </span>
                        {linkableRows.length > 0 && result.counts.near === 0 && (
                          <button
                            type="button"
                            className={`${s.btn} ${s.btnTx}`}
                            data-flow-send-open-link=""
                            onClick={() => setSubSheet('link')}
                          >
                            기준 날에 잇기
                          </button>
                        )}
                      </div>
                    )}
                    {linkedFixedCount > 0 && result.counts.fixed === 0 && (
                      <div className={s.dln}>
                        <V14Icon name="link" size={18} />
                        <span className={s.dlnTx}>
                          고정한 날짜 {linkedFixedCount}개를 기준 날에 이었어요
                          <small>내 폴더 날짜는 그대로예요</small>
                        </span>
                        <button
                          type="button"
                          className={`${s.btn} ${s.btnTx}`}
                          data-flow-send-open-link=""
                          onClick={() => setSubSheet('link')}
                        >
                          바꾸기
                        </button>
                      </div>
                    )}
                    {result.counts.none > 0 && (
                      <div className={s.dln}>
                        <V14Icon name="view" size={18} />
                        <span className={s.dlnTx}>
                          날짜 없는 일 {result.counts.none}개
                          <small>순서대로 나가요</small>
                        </span>
                      </div>
                    )}
                  </div>

                  {result.counts.near > 0 && (
                    <div className={s.pinwarn} data-flow-send-pinwarn="">
                      <div className={s.pinwarnTop}>
                        <SendSvg kind="alert" />
                        <span>
                          고정한 날짜 {result.counts.near}개가 기준 날 앞뒤 30일 안에 있어요
                          <small>
                            {nearFixedRows.map(r => r.whenText).join(' · ')}가 그대로 나가면 실제 시기가 드러날 수 있어요.
                          </small>
                        </span>
                      </div>
                      <button
                        type="button"
                        className={`${s.btn} ${s.pinwarnBtn}`}
                        data-flow-send-open-link=""
                        onClick={() => setSubSheet('link')}
                      >
                        기준 날에 잇기
                      </button>
                    </div>
                  )}
                </div>

                {/* 5. 묶음 통째로 끄기 */}
                {allSections.length > 0 && (
                  <div data-flow-send-sections="">
                    <div className={s.lab}>
                      묶음 {allSections.length}
                      <span>묶음 통째로 끌 수 있어요</span>
                    </div>
                    {allSections.map(sec => {
                      const isOn = !sec.off && sec.onCount > 0;
                      return (
                        <button
                          key={sec.folderKey}
                          type="button"
                          role="switch"
                          aria-checked={!sec.off}
                          className={s.tg + (sec.off ? ' ' + s.tgOff : '')}
                          data-flow-send-section={sec.folderKey}
                          onClick={() => toggleSection(sec.folderKey)}
                        >
                          <span className={s.tgName}>
                            {sec.label}
                            <small>
                              {sec.off
                                ? `${sec.total}개 모두 꺼짐`
                                : `${sec.total}개 중 ${sec.onCount}개 보냄`}
                            </small>
                          </span>
                          <span className={s.sw + (isOn ? ' ' + s.swOn : '')} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 6. 함께 보낼 정보 (기본 꺼짐 · 켜면 줄마다 펼쳐 끄기) */}
                <div data-flow-send-info-section="">
                  <div className={s.lab}>
                    함께 보낼 정보
                    <span>기본 꺼짐 · 켜면 줄마다 끄기</span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!options.memo}
                    disabled={memoEntries.length === 0 && !options.memo}
                    className={s.tg}
                    data-flow-send-memo-master=""
                    onClick={() => setOptions(prev => ({ ...prev, memo: !prev.memo }))}
                  >
                    <span className={s.tgName}>
                      메모도 같이 보내기
                      <small>
                        {memoEntries.length === 0
                          ? '보낼 할 일에 메모가 없어요'
                          : options.memo
                            ? `${memoEntries.length}개 중 ${memoOnCount}개 켜짐 · 아래에서 줄마다 꺼요`
                            : `할 일 메모 ${memoEntries.length}개 · 켜면 값이 든 줄이 펼쳐져요`}
                      </small>
                    </span>
                    <span className={s.sw + (options.memo ? ' ' + s.swOn : '')} aria-hidden="true" />
                  </button>

                  {options.memo && memoEntries.length > 0 && (
                    <div className={s.sublist} data-flow-send-memo-list="">
                      {memoEntries.map(({ row, value }) => (
                        <button
                          key={value.id}
                          type="button"
                          role="switch"
                          aria-checked={value.on}
                          className={s.subtg + (value.on ? '' : ' ' + s.subtgOff)}
                          data-flow-send-value={value.id}
                          onClick={() => toggleValue(value.id)}
                        >
                          <span className={s.subtgName}>
                            {row.title}
                            <small>{value.text}</small>
                          </span>
                          <span className={s.sw + (value.on ? ' ' + s.swOn : '')} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!options.extras}
                    disabled={extraEntries.length === 0 && !options.extras}
                    className={s.tg}
                    data-flow-send-extras-master=""
                    onClick={() => setOptions(prev => ({ ...prev, extras: !prev.extras }))}
                  >
                    <span className={s.tgName}>
                      장소·비용·링크도 보내기
                      <small>
                        {extraEntries.length === 0
                          ? '보낼 할 일에 장소·비용·링크가 없어요'
                          : options.extras
                            ? `${extraEntries.length}건 중 ${extraOnCount}건 켜짐 · 주소·견적만 끌 수 있어요`
                            : `장소·비용·링크 ${extraEntries.length}건 · 켜면 줄마다 골라 꺼요`}
                      </small>
                    </span>
                    <span className={s.sw + (options.extras ? ' ' + s.swOn : '')} aria-hidden="true" />
                  </button>

                  {options.extras && extraEntries.length > 0 && (
                    <div className={s.sublist} data-flow-send-extras-list="">
                      {extraEntries.map(({ row, value }) => (
                        <button
                          key={value.id}
                          type="button"
                          role="switch"
                          aria-checked={value.on}
                          className={s.subtg + (value.on ? '' : ' ' + s.subtgOff)}
                          data-flow-send-value={value.id}
                          onClick={() => toggleValue(value.id)}
                        >
                          <span className={s.subtgName}>
                            {row.title}{' '}
                            <span className={s.info}>{VALUE_KIND_LABEL[value.kind]}</span>
                            <small>{value.text}</small>
                          </span>
                          <span className={s.sw + (value.on ? ' ' + s.swOn : '')} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <p className={s.note}>
                  보내기에서 고쳐도 내 &apos;{folder.title}&apos; 폴더는 바뀌지 않아요.
                </p>
              </>
            )}
          </div>

          {/* Right column on PC (>=1280px), or toggled view on mobile */}
          <div
            className={s.previewPane + (!mobilePreview ? ' ' + s.mobileHidden : '')}
            data-flow-send-preview-pane=""
          >
            <div className={s.previewHead}>
              <span>받는 사람에게 이렇게 보여요</span>
              <span>실시간 미리 보기</span>
            </div>
            <div className={s.previewCard}>
              <ReceiverPreview draft={result.draft} whenByStepId={whenByStepId} />
            </div>
            <div className={s.previewFoot}>{actionButtons}</div>
          </div>
        </div>

        {/* Mobile bottom footer */}
        <div className={s.sfoot} data-flow-send-footer="">
          {actionButtons}
        </div>
      </SheetSection>
    </div>
  );
}

// ───────── F6 할 일에서 Flow 보내기 (mockup style-mockup/flow-task-send-v2.html ②–⑤; user option A 12/4) ─────────
const TASK_ISSUE_NOTICE: Record<string, string> = {
  'step-limit': '하위 할 일이 500개를 넘어 줄을 꺼야 보낼 수 있어요.',
  'text-too-long': '계획 글이 20,000자를 넘어 일부 줄을 꺼야 보낼 수 있어요.',
  'period-as-day': '주·달 단위 하위 할 일은 첫날 기준으로 나가요.',
};
const TASK_EMPTY_LINE = '보낼 하위 할 일이 없어요. 하위 할 일을 적고 다시 열어 주세요.';
const DOW_KO = ['월', '화', '수', '목', '금', '토', '일'];
const EMPTY_CORE: SendCore = {
  draft: { title: '', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', steps: [] },
  planText: '',
};

/** '12/6 토' (LOCAL: the row's own day, never sent). */
function dayWords(date: string): string {
  return isTuDate(date) ? `${shortMd(date)} ${DOW_KO[weekday(date) - 1]}` : shortMd(date);
}

/** The line under a step row (mockup ②③④): its own day, what is left out, and 끝냄 going as open. */
export function taskRowSub(row: TaskSendRow, basis: 'due' | 'start' | 'none'): string {
  if (basis === 'none') {
    if (row.done && row.on) return '안 끝낸 상태로 들어가요';
    if (row.date) return row.time ? `날짜·시각(${row.time}) 빼고 나가요` : '날짜 빼고 나가요';
    if (row.due) return '마감 빼고 나가요';
    return '원래 날짜 없음';
  }
  const parts: string[] = [];
  if (row.date) parts.push(dayWords(row.date));
  if (row.due) parts.push(`마감 ${shortMd(row.due)}`);
  if (!row.date && !row.due) parts.push('날짜 없는 단계로 들어가요');
  if (row.time) parts.push(`시각(${row.time}) 빼고 나가요`);
  if (row.done && row.on) parts.push('안 끝낸 상태로 들어가요');
  return parts.join(' · ');
}

/** '끝낸 하위 1개(집 보기)도 단계로 들어가요'; null when no 끝낸 하위 할 일 goes. */
export function taskDoneLine(rows: readonly TaskSendRow[]): string | null {
  const on = rows.filter(r => r.done && r.on);
  if (!on.length) return null;
  const names = on.slice(0, 2).map(r => r.title).join(', ') + (on.length > 2 ? ` 외 ${on.length - 2}개` : '');
  return `끝낸 하위 ${on.length}개(${names})도 단계로 들어가요`;
}

/** The task send's way in: a task of a folder taken from a Flow asks first (mockup ⑤-가), else the task sheet. */
function TaskSendEntry(props: FlowSendSheetProps & { taskId: string }) {
  const [scope, setScope] = useState<'ask' | 'task' | 'folder'>(props.askScope && props.folder ? 'ask' : 'task');
  if (scope === 'folder' && props.folder) return <FolderSendSheet {...props} folder={props.folder} />;
  if (scope === 'ask' && props.folder) {
    const task = props.tasks.find(t => t.id === props.taskId);
    const run = (props.imports ?? []).find(i => i.folderId === props.folder!.id && !i.undone);
    const subs = props.tasks.filter(t => t.parent_id === props.taskId && !t.deleted_at).length;
    return (
      <FlowSendScopeSheet
        flowTitle={run?.flow.title || props.folder.title}
        taskTitle={task?.title ?? ''}
        subs={subs}
        onFolder={() => setScope('folder')}
        onTask={() => setScope('task')}
        close={props.close}
      />
    );
  }
  return <TaskSendSheet {...props} />;
}

/** Mockup ⑤-가: '‘이사’ Flow에서 가져온 할 일이에요' — [폴더 전체 보내기] [이 할 일만 보내기]. */
export function FlowSendScopeSheet({ flowTitle, taskTitle, subs, onFolder, onTask, close }: {
  flowTitle: string; taskTitle: string; subs: number; onFolder: () => void; onTask: () => void; close: () => void;
}) {
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.subSheet}
        role="dialog"
        aria-modal="true"
        aria-label="보낼 범위 고르기"
        data-flow-send-scope=""
        data-v4-sheet="flow-send-scope"
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title={`‘${flowTitle}’ Flow에서 가져온 할 일이에요`} close={close} />
        <p className={s.sub}>
          원래 가져온 폴더 전체를 보낼지, ‘{taskTitle}’ 할 일의 하위 {subs}개만 따로 보낼지 골라 주세요.
        </p>
        <div className={s.sfoot}>
          <button type="button" className={`${s.btn} ${s.btnP} ${s.btnW}`} data-flow-send-scope-pick="folder" onClick={onFolder}>
            폴더 전체 보내기
          </button>
          <button type="button" className={`${s.btn} ${s.btnS} ${s.btnW}`} data-flow-send-scope-pick="task" onClick={onTask}>
            이 할 일만 보내기
          </button>
        </div>
      </SheetSection>
    </div>
  );
}

function TaskSendSheet({
  taskId,
  tasks,
  imports,
  close,
  copyText = defaultCopyText,
  initialTaskOptions,
  initialSubSheet = 'none',
  onLinkSent,
  store,
  today,
  onOpenFolder,
  creator: givenCreator,
}: FlowSendSheetProps & { taskId: string }) {
  const flowAccess = useFlows();
  const editable = useFirstCut().creator, creator = givenCreator ?? editable;
  const [options, setOptions] = useState<TaskToFlowOptions>(() => ({
    ...(editable && selection(flowAccess?.links?.find(taskId)?.flowId) as TaskToFlowOptions), ...initialTaskOptions,
  }));
  const [subSheet, setSubSheet] = useState<FlowSendSubSheet>(initialSubSheet);
  const [mobilePreview, setMobilePreview] = useState(false);

  const task = useMemo(() => tasks.find(t => t.id === taskId && !t.deleted_at) ?? null, [tasks, taskId]);
  const flowLinks = flowAccess?.links;
  const liveSteps = editable ? flowLinks?.find(taskId)?.published?.steps ?? null : null;
  const built = useMemo(() => (task ? taskToFlowV14({ task, tasks, imports }, editable ? { ...options, lineIds: { was: liveSteps } } : options) : null),
    [task, tasks, imports, options, liveSteps, editable]);
  const showCreator = creator && !built?.origin && !flowLinks?.find(taskId);
  const creatorFields = useCreatorFields(showCreator, flowAccess?.state?.flows);
  const result = useMemo(() => (showCreator && built ? { ...built, draft: withCreator(built.draft, creatorFields.fields) } : built), [showCreator, built, creatorFields.fields]);
  const textCheck = useMemo(() => (result ? planTextCheck(result.draft, result.planText) : null), [result]);
  const whenByStepId = useMemo(() => (result ? taskSendPreviewWords(result) : new Map<string, string>()), [result]);

  const blockingIssue = !!result?.issues.some(i => i.why === 'step-limit' || i.why === 'text-too-long');
  const canSend = !!result && result.shape !== 'empty' && result.counts.steps > 0 && !blockingIssue;
  const canNewFolder = canSend && !!store && !store.readOnly && !!today;
  const { copyStatus, handleCopy } = useCopyPlan(result ?? EMPTY_CORE, canSend, copyText, setSubSheet);
  const link = useSendLink(flowLinks, taskId, result ?? EMPTY_CORE, canSend, options, setSubSheet, onLinkSent);

  if (!result) return null;

  const steps = result.counts.steps;
  const actionButtons = (
    <SendActions unit="단계" steps={steps} canSend={canSend} onCopy={() => void handleCopy()} onMore={() => setSubSheet('more')} link={link} />
  );
  const shared = sendSubSheet({
    subSheet, setSubSheet, core: result, unit: '단계', steps, excludedNote: '날짜·시각·메모 제외',
    canSend, canNewFolder, store, today, close, onOpenFolder, onCopy: () => void handleCopy(),
    link, task: true, copyText,
  });
  if (shared) return shared;

  const toggleRow = (key: string) => setOptions(prev => ({ ...prev, rowsOff: toggleKey(prev.rowsOff, key) }));
  const issues = [...new Set(result.issues.map(i => TASK_ISSUE_NOTICE[i.why]).filter(Boolean))];
  const doneLine = taskDoneLine(result.rows);
  const basis = result.basis;
  const dated = result.rows.filter(r => r.date || r.due);
  const undated = result.rows.filter(r => !r.date && !r.due);

  const stepRow = (row: TaskSendRow) => {
    const badge = basis === 'none'
      ? (row.whenText ? <span className={`${s.tagSm} ${s.tagSmSoft}`}>{row.whenText}</span> : null)
      : row.date || row.due
        ? <span className={s.tagSm}>{row.whenText}</span>
        : <span className={`${s.tagSm} ${s.tagSmSoft}`}>날짜 없음</span>;
    return (
      <button
        key={row.key}
        type="button"
        role="switch"
        aria-checked={row.on}
        className={s.tg + (row.on ? '' : ' ' + s.tgOff)}
        data-flow-send-row={row.key}
        data-flow-send-done={row.done ? '' : undefined}
        onClick={() => toggleRow(row.key)}
      >
        <span className={s.tgName}>
          {row.title}
          {row.done && <span className={`${s.tagSm} ${s.tagSmSoft}`}>끝냄</span>}
          {badge}
          <small>{taskRowSub(row, basis)}</small>
        </span>
        <span className={s.sw + (row.on ? ' ' + s.swOn : '')} aria-hidden="true" />
      </button>
    );
  };

  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection
        close={close}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Flow로 보내기"
        data-flow-send-sheet=""
        data-flow-send-mode="task"
        data-flow-send-shape={result.shape}
        data-v4-sheet="flow-send"
        onClick={e => e.stopPropagation()}
      >
        <div className={s.sheetHeadWrap}>
          <SheetHead title="Flow로 보내기" close={close}>
            {result.shape !== 'empty' && (
              <button
                type="button"
                className={s.headAction + (mobilePreview ? ' ' + s.headActionOn : '')}
                aria-pressed={mobilePreview}
                data-flow-send-mobile-preview=""
                onClick={() => setMobilePreview(v => !v)}
              >
                {mobilePreview ? '고르기' : '받는 화면'}
              </button>
            )}
          </SheetHead>
        </div>

        <div className={s.split}>
          <div className={s.sbody + (mobilePreview ? ' ' + s.mobileHidden : '')} data-flow-send-controls="">
            {result.origin && (
              <p className={s.origin} data-flow-send-origin="">
                <V14Icon name="link" size={13} />‘{result.origin}’ Flow 일부
              </p>
            )}
            <p className={s.folderName}>{result.draft.title}</p>
            <p className={s.folderMeta}>
              할 일에서 만든 Flow · 단계 <b data-flow-send-total="">{steps}개</b>
            </p>
            {showCreator && result.shape !== 'empty' && <CreatorFieldsBox state={creatorFields} />}

            {copyStatus && (
              <p className={s.statusLine} role="status" data-flow-send-copy-status="">
                {copyStatus}
              </p>
            )}
            {link.status && (
              <p className={s.statusLine} role="status" data-flow-send-link-status="">
                {link.status}
              </p>
            )}
            {textCheck && !textCheck.same && textCheck.differs.length > 0 && (
              <p className={s.noticeLine} role="status" data-flow-send-check-warn="">
                계획 글로 복사할 때 {textCheck.differs.length}개 줄은 날짜 표현이 줄어들 수 있어요.
              </p>
            )}
            {issues.map(msg => (
              <p key={msg} className={s.noticeLine} role="status" data-flow-send-issue="">
                {msg}
              </p>
            ))}

            {result.shape === 'empty' ? (
              <div className={s.emptyBox} data-flow-send-empty="">
                {TASK_EMPTY_LINE}
              </div>
            ) : (
              <>
                {/* 자동으로 빠지는 것 (mockup v2: one line, no heading) */}
                <div className={s.safebox} data-flow-send-safebox="">
                  <p className={s.safeLine}>
                    <SendSvg kind="shield" />
                    <span>
                      {result.counts.done.all > 0
                        ? '내 날짜·시각·메모는 빠지고, 끝낸 일은 안 끝낸 상태로 들어가요.'
                        : '내 날짜·시각·메모는 빠져요.'}
                    </span>
                  </p>
                </div>
                {doneLine && (
                  <p className={s.doneLine} data-flow-send-done-line="">
                    {doneLine}
                  </p>
                )}

                {/* 기준 날: 마감 (or 시작 날) · 날짜 없이 */}
                {result.first && (
                  <div data-flow-send-basis-section="">
                    <div className={s.lab}>기준 날</div>
                    <div className={s.cg} role="group" aria-label="기준 날">
                      {(
                        [
                          [result.first.basis, `${TASK_SEND_ANCHOR_LABEL[result.first.basis]} ${shortMd(result.first.date)}`],
                          ['none', '날짜 없이'],
                        ] as const
                      ).map(([b, label]) => (
                        <button
                          key={b}
                          type="button"
                          className={s.chip + (basis === b ? ' ' + s.chipOn : '')}
                          aria-pressed={basis === b}
                          data-flow-send-basis={b}
                          onClick={() => setOptions(prev => ({ ...prev, basis: b }))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {basis === 'none' ? (
                  <div data-flow-send-steps="order">
                    <div className={s.lab}>
                      순서대로 단계 {steps}
                      <span>날짜 없이 순서만 나가요</span>
                    </div>
                    {result.rows.map(stepRow)}
                  </div>
                ) : (
                  <>
                    <div data-flow-send-steps="dated">
                      <div className={s.lab}>
                        날짜 있는 단계 {result.counts.dated}
                        <span>{TASK_SEND_ANCHOR_LABEL[basis]} 기준 · 줄마다 켜고 끄기</span>
                      </div>
                      {dated.map(stepRow)}
                    </div>
                    {undated.length > 0 && (
                      <div data-flow-send-steps="undated">
                        <div className={s.lab}>
                          날짜 없음 {result.counts.undated}
                          <span>맨 아래 구역에 놓여요</span>
                        </div>
                        {undated.map(stepRow)}
                      </div>
                    )}
                  </>
                )}

                <p className={s.note}>내 할 일은 바뀌지 않아요</p>
              </>
            )}
          </div>

          <div className={s.previewPane + (!mobilePreview ? ' ' + s.mobileHidden : '')} data-flow-send-preview-pane="">
            <div className={s.previewHead}>
              <span>받는 사람에게 이렇게 보여요</span>
              <span>실시간 미리 보기</span>
            </div>
            <div className={s.previewCard}>
              <ReceiverPreview draft={result.draft} whenByStepId={whenByStepId} unit="단계" />
            </div>
            <div className={s.previewFoot}>{actionButtons}</div>
          </div>
        </div>

        <div className={s.sfoot} data-flow-send-footer="">
          {actionButtons}
        </div>
      </SheetSection>
    </div>
  );
}

export default FlowSendSheet;
