// Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 1·3번): what a Flow looks like to someone else, worked out from its draft (or its
// published version), for the 내 Flow 미리보기 and 공개 전 확인. Pure; the screens are in FlowPublishScreens.tsx.
import { parsePlan, planKindOf, setKind } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { planAnchorName } from '../../../../lib/flow/task-unit/flow/anchor-fixed';
import { phaseRows, publicPlan, publicTimeline, summaryLine } from '../../../../lib/flow/task-unit/flow/public-plan';
import { cleanSource } from '../../../../lib/flow/task-unit/flow/source';
import { isV14Draft, type FlowDraft, type FlowDraftV14 } from '../../../../lib/flow/task-unit/flow/types';
import { suggestedAnchorName } from '../flow-public/anchor-name';
import { flowLinkTag } from '../import/preview-model';
import { relative } from '../flow-public/choices';

export type PreviewRow = { key: string; when: string; title: string; count: number };
export type PublishLink = { label: string; url: string };
export type PublishModel = {
  title: string;
  summary: string;
  /** "8주 · 할 일 14개" under the title, as the public page says it. */
  meta: string;
  /** Who it shows as written by; '' when no name is shown. */
  author: string;
  /** The anchor's own name, which a reader is asked for ("대회 날이 언제인가요?"); '' for a plan without dates. */
  anchorName: string;
  /** The plan text has a 기준 날 line whose name can be changed in place. */
  anchorEditable: boolean;
  rows: PreviewRow[];
  stepCount: number;
  taskCount: number;
  repeatCount: number;
  /** The links the author chose to show (the Flow's source and the steps' own links), nothing else. */
  links: PublishLink[];
};

function host(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
function safeUrl(url: string): string | null {
  const v = url.trim();
  return /^https?:\/\//i.test(v) ? v : null;
}

/** The links that go public: the source the author picked (공식 자료 · 허락받은 자료) and each step's own link, once each. */
export function publishLinks(draft: Pick<FlowDraftV14, 'source' | 'steps'>): PublishLink[] {
  const out: PublishLink[] = [];
  const seen = new Set<string>();
  const add = (url: string | null, label: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ label: label.trim() || host(url), url });
  };
  const source = cleanSource(draft.source);
  add(safeUrl(source.url), source.label);
  for (const step of draft.steps) add(safeUrl(step.sourceUrl ?? ''), '');
  return out;
}

/** The link is the plan, without the maker's chosen dates or private folder rows. */
export function publishModel(draft: FlowDraftV14, today: string): PublishModel {
  const repeatCount = draft.steps.filter((st) => !!st.repeat).length;
  const author = draft.authorLabel.trim();
  const links = publishLinks(draft);
  if (isV14Draft(draft)) {
    const anchors = draft.anchors ?? [];
    const rows = draft.steps.map(st => {
      const label = anchors.find(a => a.key === st.anchorKey)?.label ?? anchors[0]?.label ?? '기준일';
      const when = st.when.unit === 'fixed' ? st.when.date : flowLinkTag(label, st.when) ?? '날짜 없음';
      return { key: st.id, when, title: st.title, count: 1 + st.subchecks.length };
    });
    return {
      title: draft.title, summary: draft.summary, author, links, rows, repeatCount,
      meta: '할 일 ' + rows.length + '개', stepCount: rows.length, taskCount: rows.length,
      anchorName: anchors.filter(a => !a.base).map(a => a.label).join(' · '), anchorEditable: false,
    };
  }
  const text = typeof draft.planText === 'string' && draft.planText.trim() ? draft.planText : null;
  if (text) {
    try {
      const plan = publicPlan(text, { today, anchorDate: null, on: [], picks: {} });
      const timeline = publicTimeline(plan, false, today);
      const bodies = phaseRows(plan, false, '');
      const kind = planKindOf(parsePlan(text));
      const named = planAnchorName(text);
      const anchorName = kind === 'date' || kind === 'repeat' ? named ?? (kind === 'repeat' ? '시작하는 날' : plan.view.anchorLabel) : '';
      const rows = timeline.rows.map((r, i) => ({
        key: 'p' + (r.phaseIndex ?? 'loose') + ':' + i,
        when: r.when || r.rel,
        title: r.name,
        count: bodies.find((b) => b.phaseIndex === r.phaseIndex)?.tasks.length ?? 0,
      }));
      return {
        title: plan.view.title || draft.title, summary: draft.summary, meta: summaryLine(plan, 0), author, anchorName,
        anchorEditable: kind === 'date', rows,
        stepCount: rows.length, taskCount: plan.model.taskCount, repeatCount, links,
      };
    } catch { /* a text the engine cannot read is shown from its steps */ }
  }
  const anchorName = draft.steps.some((st) => st.when.unit !== 'none') ? suggestedAnchorName(draft as FlowDraft) : '';
  const rows = draft.steps.map((st) => ({
    key: st.id,
    when: st.when.unit === 'fixed' ? st.when.date : anchorName ? relative(st.when).replace(/기준일/g, anchorName) : '',
    title: st.title,
    count: 1 + st.subchecks.length,
  }));
  return {
    title: draft.title, summary: draft.summary, meta: '할 일 ' + draft.steps.length + '개', author, anchorName, anchorEditable: false, rows,
    stepCount: rows.length, taskCount: draft.steps.length, repeatCount, links,
  };
}

/** The plan text with its 기준 날 renamed (기준 날: 첫날 → 기준 날: 대회 날); null when the name is empty, unchanged, or
 *  would change what kind of plan it is (only a 정해진 날 plan is renamed here). */
export function renamedAnchorText(planText: string, name: string): string | null {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!clean || clean === planAnchorName(planText)) return null;
  const kind = planKindOf(parsePlan(planText));
  if (kind !== 'date') return null;
  const next = setKind(planText, kind, clean);
  // A name with 시작 in it would turn the plan into a repeat one; such a name is refused.
  return planKindOf(parsePlan(next)) === kind ? next : null;
}

/** Public pages closed (a draft-only account, or FLOWME_ALPHA_TU_PUBLIC_LISTING off): shown under a disabled [공개하기]. */
export const PUBLISH_CLOSED_LINE = '공개는 아직 열려 있지 않아요. 초안만 만들고 고칠 수 있어요.';

/** "확인하고 공개하기" needs a draft to send, and public pages (or link publishing) open for this account. */
export function publishBlock(input: { hasDraft: boolean; publishing: boolean; readOnly: boolean; canUseFlows: boolean; canLink?: boolean }): string | null {
  if (input.readOnly) return '지금은 읽기 전용이라 공개할 수 없어요.';
  if (!input.canUseFlows) return '지금은 공개할 수 없어요. 앱을 다시 열어 주세요.';
  if (!input.publishing && !input.canLink) return PUBLISH_CLOSED_LINE;
  if (!input.hasDraft) return '공개할 초안이 없어요. 고치기에서 초안을 저장해 주세요.';
  return null;
}
