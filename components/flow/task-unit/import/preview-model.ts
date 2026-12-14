/**
 * v1.4 가져오기·붙여 넣기 미리 보기 화면의 데이터 계약, 한도 판정, 버튼 조건, 알림 문구, 어댑터.
 * 근거: BATCH-PLAN-v1.4.md §1(P5), §7, §9~§12, TECH-DESIGN.md §1 D4'·§1-5·§2-1,
 *       style-mockup/batch-v1.3-m123.html(M3 ①~⑩), style-mockup/batch-v1.4-adds.html(A ①②, C ⑦~⑩).
 */
import { addDays, daysBetween, isTuDate, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { TASK_CHECK_WORDS, type TaskCheck } from '../../../../lib/flow/task-unit/model/task-base';
import { canPickPast, draftMilestoneDates, earlyDraft, fixedDay, FLOW_FIRST_ANCHOR, placeDraftV14, startUnclearSteps } from '../../../../lib/flow/task-unit/flow/place-v14';
import { buildPreview } from '../../../../lib/flow/task-unit/flow/read/preview';
import { readPlanText } from '../../../../lib/flow/task-unit/flow/read/plan';
import type { ReadDropWhy } from '../../../../lib/flow/task-unit/flow/read/types';
import type {
  FlowAnchorDef, FlowPublic, FlowPublicV14, FlowStepV14, PastChoice, TakeChoice, TakeChoiceV14,
} from '../../../../lib/flow/task-unit/flow/types';
import { planAnchorName } from '../../../../lib/flow/task-unit/flow/anchor-fixed';
import { relative } from '../flow-public/choices';
import { suggestedAnchorName } from '../flow-public/anchor-name';
import { formatGapLabel } from '../v14-view';

/** TECH-DESIGN.md §1-5: own_values.checks에 허용되는 10개 낱말 (한 목록: model/task-base TASK_CHECK_WORDS). */
export const CHECK_CODES = TASK_CHECK_WORDS;

export type CheckCode = TaskCheck;

/** PARTS-RULES v1.3 폴더 8색 토큰 (FolderIcon.tsx와 같은 CSS 변수). */
export const IMPORT_FOLDER_COLORS: Record<string, string> = {
  indigo: 'var(--fc-indigo, #0f78b5)',
  teal: 'var(--fc-teal, #13807a)',
  green: 'var(--fc-green, #3d8a2f)',
  amber: 'var(--fc-amber, #946700)',
  orange: 'var(--fc-orange, #c0560f)',
  pink: 'var(--fc-pink, #c23a6e)',
  purple: 'var(--fc-purple, #7a46c9)',
  slate: 'var(--fc-slate, #5f6470)',
};

export function importFolderColor(color?: string | null): string {
  return IMPORT_FOLDER_COLORS[color ?? 'slate'] ?? IMPORT_FOLDER_COLORS.slate;
}

/** BATCH-PLAN-v1.4.md §10 e3 / TECH-DESIGN.md §1 D4' 상한. */
export const IMPORT_LIMITS = {
  MAX_MILESTONES: 3,
  MAX_SECTIONS: 8,
  MAX_LINES: 500,
  YEAR_FAR_DAYS: 183,
} as const;

export type PreviewCheck = {
  code: CheckCode;
  /** 이유 글 (예: "'젼'을 '전'으로 읽음", "기준을 못 찾았어요", "기말고사와 8개월 떨어져 있어요"). */
  reason: string;
  /** 목록 꼬리표 짧은 글 (비면 '확인' 또는 코드별 기본 글). */
  pillLabel?: string;
  /** ampm 확인일 때 시각 숫자 (예: 3 → 오전 3시 / 오후 3시). */
  hour?: number;
  /** duplicate 확인일 때 원래 있던 할 일 제목·메타. */
  existingTitle?: string;
  existingMeta?: string;
  /** no-base 등에서 사용자가 쓴 원래 표현(예: '전날'). */
  rawExpr?: string;
};

export type PreviewMilestone = {
  key: string;
  label: string;
  /** YYYY-MM-DD 또는 null('나중에 정하기'). */
  date: string | null;
  /** 기대는 줄 수. */
  dependentCount: number;
  /** 이 이정표 기준으로 계산했을 때 오늘보다 앞선(이미 지난) 줄 수. */
  pastCount?: number;
  /** 사슬 이정표일 때 부모 이정표 참조. */
  base?: { key: string; label: string; months: number; days: number } | null;
};

export type PreviewSection = {
  key: string;
  label: string;
  lineCount: number;
  anchorKey?: string | null;
  /** 9번째 묶음부터는 머리줄로 낮춰 넣음(차단 아님, 정보 줄로 안내). */
  demotedToHeading?: boolean;
  /** 500줄 넘을 때 묶음 ✕로 뺀 상태. */
  removed?: boolean;
};

export type PreviewFixedDate = {
  lineId: string;
  title: string;
  /** 원문 날짜 표기 (예: '5/31', '12/24', '3/5'). */
  rawDate: string;
  year: number;
  month: number;
  day: number;
  /** 계산된 YYYY-MM-DD. */
  date: string;
  /** 이정표와 반년 넘게 떨어졌을 때의 이유 글 (null/undefined면 정상). */
  yearFarReason?: string | null;
  /** 선택 가능한 연도 후보 (비면 [year - 1, year, year + 1]). */
  yearOptions?: number[];
  /** 시트에서 연도를 직접 골랐다 (Codex next1 r1 FIX 3): 저장할 때 TakeChoiceV14.years로 간다. 안 골랐으면 규칙 '라'가 정한다. */
  chosen?: boolean;
};

export type PreviewLine = {
  id: string;
  title: string;
  /** YYYY-MM-DD 또는 null(날짜 없음). */
  date: string | null;
  /** 읽은 시각 (예: '3시', '14:00'). */
  time?: string | null;
  /** 마감 YYYY-MM-DD 또는 null. */
  dueDate: string | null;
  /** 이어짐 꼬리표 글 (예: '이사 전날', '출산 예정일 40일 전'). */
  linkTag: string | null;
  anchorKey?: string | null;
  sectionKey?: string | null;
  /** 확인 꼬리표 목록. */
  checks: PreviewCheck[];
  /** 이 할 일에 붙은 메모 수. */
  memoCount: number;
  /** ✔ / [x] 표시가 붙은 줄인지. */
  checked: boolean;
  /** 가져올 때 이미 지난 날짜인지 (기본은 오늘로 미완료; 직접 '끝낸 걸로'를 고른 줄만 done). */
  wasPast?: boolean;
  /** 지난 일에서 '원래 날짜로'를 고를 때 복원할 원래 계산 날짜 (YYYY-MM-DD). */
  originalDate?: string | null;
  /** 시작 기간이 지나서 가져올 때 처리 방법을 직접 고를 수 있다. 마감은 남아 있을 수 있다. */
  canPickPast?: boolean;
  /** 지난 줄에 대해 직접 고른 처리 ('done' | 'today' | 'date' | 'omit'). 비면 기본값(오늘로, 미완료). */
  pastChoice?: PastChoice;
  /** 기간 시작이 지나 오늘로 당겨졌을 때의 안내 (예: '시작 11/20이 지나서 오늘로 넣어요'). */
  pulledToTodayNote?: string | null;
  /** 줄마다 ✕로 뺀 상태. */
  removed?: boolean;
};

export type SkippedLine = {
  id: string;
  /** 원문 줄 글. */
  raw: string;
  /** 안 넣은 이유 (예: '시간 표시', '구독 안내', '해시태그', '끝의 ※ 문의'). */
  reason: string;
  /** [넣기]를 눌러 할 일로 되살렸는지. */
  restored?: boolean;
};

export type MemoAttachedLine = {
  id: string;
  /** 원문 줄 글. */
  raw: string;
  /** 붙은 할 일 id. */
  targetLineId: string;
  /** 붙은 할 일 제목. */
  targetTitle: string;
  /** 링크만 있는 줄인지 (→ '...의 메모(링크)'). */
  isLink?: boolean;
  /** [할 일로]를 눌러 할 일로 올렸는지. */
  promoted?: boolean;
};

export type FolderOption = {
  id: string | null;
  name: string;
  color?: 'indigo' | 'teal' | 'green' | 'amber' | 'orange' | 'pink' | 'purple' | 'slate';
  isNew?: boolean;
};

export type LimitResolution =
  | { kind: 'none' }
  | { kind: 'drop-milestone'; milestoneKey: string }
  | { kind: 'split-two' };

export type SplitFolderCard = {
  index: 1 | 2;
  name: string;
  milestones: PreviewMilestone[];
  sectionKeys: string[];
  sectionLabels: string[];
  lineCount: number;
  /** BATCH-PLAN §12: 두 폴더는 서로 잇지 않는다. */
  linkedToFirst: false;
};

export type SplitFolderPlan = {
  reason: 'milestones' | 'lines';
  folders: [SplitFolderCard, SplitFolderCard];
  note: string;
};

export type LimitState = {
  milestoneCount: number;
  milestoneExceeded: boolean;
  sectionCount: number;
  sectionExceeded: boolean;
  demotedSections: PreviewSection[];
  activeLineCount: number;
  lineLimitExceeded: boolean;
  /** 넣기 버튼을 막는 미해결 한도 사유. */
  blocking: 'milestones' | 'lines' | null;
  resolution: LimitResolution;
  splitPlan: SplitFolderPlan | null;
};

export type ImportPreviewModel = {
  mode: 'flow' | 'paste';
  sourceTitle: string;
  /** 붙여 넣은 총 줄 수 (예: 11 → '11줄을 붙였어요'). */
  rawLineCount: number;
  /** 붙여 넣기 글이 Flow 모양으로 읽혔는지 ('Flow 모양이라 이정표와 묶음으로 읽었어요.'). */
  flowShapeDetected?: boolean;
  today: string;
  folder: FolderOption;
  folderOptions?: FolderOption[];
  milestones: PreviewMilestone[];
  sections: PreviewSection[];
  fixedDates: PreviewFixedDate[];
  lines: PreviewLine[];
  skippedLines: SkippedLine[];
  memoLines: MemoAttachedLine[];
  /** ✔ 줄 '끝낸 걸로 넣기 ☐' (기본 false). */
  importCheckedAsDone: boolean;
  limit: LimitState;
  /** FLOW-A2-SPEC 2-2 시작 날 묻기: the lines with only a 마감 after their 기준 날 (start unclear); none: nothing is asked. */
  startUnclear?: string[];
  /** Where those lines start: 'anchor' on their 기준 날; 'today' (or none) from the day taken, as before a2. */
  early?: 'anchor' | 'today';
};

/** TECH-DESIGN.md §1 D4': 확장된 TakeChoice (lib/flow/task-unit/flow/types.ts). */
export type { TakeChoiceV14 };

export type PostImportSummary = {
  insertedCount: number;
  checkCount: number;
  undatedCount: number;
  folderName?: string;
};

export type PostImportNotice = {
  /** 첫 줄: '9개를 넣었어요 · 확인할 것 2' 또는 '9개를 넣었어요'. */
  primary: string;
  /** 둘째 줄: '날짜 없는 4개' 또는 null. */
  secondary: string | null;
  showCheckAction: boolean;
  showUndoAction: boolean;
};

export type PostImportCheckItem = {
  taskId: string;
  title: string;
  date: string | null;
  time?: string | null;
  check: PreviewCheck;
};

export type PostImportUndatedItem = {
  taskId: string;
  title: string;
};

const WEEKDAYS_KO = ['월', '화', '수', '목', '금', '토', '일'] as const;

export function hasBatchim(word: string): boolean {
  const trimmed = word.trim();
  if (!trimmed) return false;
  const code = trimmed.charCodeAt(trimmed.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

export function withEulReul(word: string): string {
  return word + (hasBatchim(word) ? '을' : '를');
}

export function withWaGwa(word: string): string {
  return word + (hasBatchim(word) ? '과' : '와');
}

/** '2026-12-24' → '12/24 목' */
export function formatShortDateKo(date: string): string {
  if (!isTuDate(date)) return date;
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const wd = WEEKDAYS_KO[weekday(date) - 1] ?? '';
  return `${month}/${day} ${wd}`;
}

export type DatePreviewResult = {
  rows: Array<{ id: string; title: string; dateLabel: string }>;
  moreCount: number;
};

/** Compact per-line date preview (max `limit` rows, then '외 N개') from the dates already computed in the model. */
export function datePreviewRows(model: ImportPreviewModel, limit = 6): DatePreviewResult {
  const dated = activeLinesOf(model).filter((l) => !!(l.date || l.dueDate));
  const rows = dated.slice(0, limit).map((l) => ({
    id: l.id,
    title: l.title,
    dateLabel: l.date ? formatShortDateKo(l.date) : `~${formatShortDateKo(l.dueDate!)}`,
  }));
  return { rows, moreCount: Math.max(0, dated.length - rows.length) };
}

/** '2026-12-24' → '12월 24일' */
export function formatMonthDayKo(date: string): string {
  if (!isTuDate(date)) return date;
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
}

/** '2026-12-03', today='2026-12-03' → '오늘 12/3' / 그 외 '12/5 토' */
export function formatLineDateKo(date: string | null, today: string): string {
  if (!date) return '날짜 없음';
  if (date === today) {
    return `오늘 ${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  }
  return formatShortDateKo(date);
}

/** 연도 바꾸기 시 월/일 말일 보정 (예: 윤년 2/29 → 평년 2/28). */
export function buildDateWithYear(year: number, month: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clamped = Math.min(Math.max(1, day), lastDay);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

/** 이정표와 반년(183일) 넘게 떨어져 있는지 판정 (BATCH-PLAN §10 규칙 '라'). */
export function evaluateYearFar(
  date: string,
  milestones: readonly PreviewMilestone[],
): { far: boolean; milestoneLabel: string; monthsAway: number; reason: string } | null {
  if (!isTuDate(date)) return null;
  const dated = milestones.filter((m): m is PreviewMilestone & { date: string } => !!m.date && isTuDate(m.date));
  if (!dated.length) return null;

  let nearest = dated[0];
  let bestDays = Math.abs(daysBetween(nearest.date, date));
  for (let i = 1; i < dated.length; i++) {
    const dist = Math.abs(daysBetween(dated[i].date, date));
    if (dist < bestDays) {
      bestDays = dist;
      nearest = dated[i];
    }
  }
  if (bestDays <= IMPORT_LIMITS.YEAR_FAR_DAYS) return null;
  const monthsAway = Math.max(6, Math.round(bestDays / 30.4375));
  return {
    far: true,
    milestoneLabel: nearest.label,
    monthsAway,
    reason: `${withWaGwa(nearest.label)} ${monthsAway}개월 떨어져 있어요`,
  };
}

/** 묶음 9개 이상 안내 문구 (M3 ⑧). */
export function formatDemotedSectionsNotice(demoted: readonly PreviewSection[], totalActiveSections: number): string | null {
  if (!demoted.length) return null;
  if (demoted.length === 1) {
    return `묶음이 ${totalActiveSections}개예요. '${demoted[0].label}'는 머리줄로 넣어요.`;
  }
  const names = demoted.map((s) => `'${s.label}'`).join('·');
  return `묶음이 ${totalActiveSections}개예요. ${names} ${demoted.length}개는 머리줄로 넣어요.`;
}

/** 묶음·줄 ✕로 빼지 않은 줄 목록 ('빼고 넣기'를 고른 지난 일도 선택 변경용으로 포함). */
export function unremovedLinesOf(model: Pick<ImportPreviewModel, 'lines' | 'sections'>): PreviewLine[] {
  const removedSections = new Set(model.sections.filter((s) => s.removed).map((s) => s.key));
  return model.lines.filter((line) => !line.removed && (!line.sectionKey || !removedSections.has(line.sectionKey)));
}

/** 현재 활성(빼지 않고, 지난 일 '빼고 넣기'도 아닌) 줄 목록. */
export function activeLinesOf(model: Pick<ImportPreviewModel, 'lines' | 'sections'>): PreviewLine[] {
  return unremovedLinesOf(model).filter((line) => line.pastChoice?.action !== 'omit');
}

/** 활성 줄 수 계산 (줄 목록이 축약된 큰 판에서는 묶음 줄 수 합을 대체로 사용). */
export function countActiveLines(model: Pick<ImportPreviewModel, 'lines' | 'sections'>): number {
  const activeLines = activeLinesOf(model);
  if (model.lines.length > 0) return activeLines.length;
  return model.sections.filter((s) => !s.removed).reduce((sum, s) => sum + s.lineCount, 0);
}

/** 둘로 나누기 계획 계산 (BATCH-PLAN §12: 구간 사이에서 끊고 폴더마다 자기 이정표, 서로 잇지 않음). */
export function buildSplitTwoPlan(
  model: Pick<ImportPreviewModel, 'folder' | 'sourceTitle' | 'milestones' | 'sections' | 'lines'>,
): SplitFolderPlan {
  const baseName = model.folder.name.trim() || model.sourceTitle.trim() || '가져온 폴더';
  const activeSections = model.sections.filter((s) => !s.removed);
  const activeLines = activeLinesOf(model);
  const totalLines = countActiveLines(model);

  // 경우 1: 이정표 4개 이상 → 넷째 이정표부터 ②로
  if (model.milestones.length > IMPORT_LIMITS.MAX_MILESTONES) {
    const firstMs = model.milestones.slice(0, IMPORT_LIMITS.MAX_MILESTONES);
    const secondMs = model.milestones.slice(IMPORT_LIMITS.MAX_MILESTONES);
    const secondKeys = new Set(secondMs.map((m) => m.key));

    let secondLineCount: number;
    let firstLineCount: number;
    if (activeLines.length > 0) {
      secondLineCount = activeLines.filter((l) => l.anchorKey && secondKeys.has(l.anchorKey)).length;
      firstLineCount = activeLines.length - secondLineCount;
    } else {
      secondLineCount = secondMs.reduce((sum, m) => sum + m.dependentCount, 0);
      firstLineCount = Math.max(0, totalLines - secondLineCount);
    }

    const firstSections = activeSections.filter((s) => !s.anchorKey || !secondKeys.has(s.anchorKey));
    const secondSections = activeSections.filter((s) => !!s.anchorKey && secondKeys.has(s.anchorKey));
    const fourth = secondMs[0];
    const secondName = fourth ? `${baseName} ${fourth.label.replace(/식$|일$|날$/, '') || fourth.label}`.trim() : `${baseName} 2`;

    return {
      reason: 'milestones',
      folders: [
        {
          index: 1,
          name: baseName,
          milestones: firstMs,
          sectionKeys: firstSections.map((s) => s.key),
          sectionLabels: firstSections.map((s) => s.label),
          lineCount: firstLineCount,
          linkedToFirst: false,
        },
        {
          index: 2,
          name: secondName,
          milestones: secondMs,
          sectionKeys: secondSections.map((s) => s.key),
          sectionLabels: secondSections.map((s) => s.label),
          lineCount: secondLineCount,
          linkedToFirst: false,
        },
      ],
      note: `넷째 이정표 '${fourth?.label ?? ''}'부터 아래 줄은 ②로 가요. 폴더 이름은 넣은 뒤에도 바꿀 수 있어요.`,
    };
  }

  // 경우 2: 500줄 넘음 → 묶음 사이에서 균형 있게 끊음. ②에 이정표가 없으면 ①의 이정표를 같은 날짜로 복사(서로 잇지 않음).
  let splitIdx = 0;
  let firstSections: PreviewSection[] = [];
  let secondSections: PreviewSection[] = [];
  let firstCount = 0;
  let secondCount = 0;

  if (activeSections.length >= 2) {
    const target = totalLines / 2;
    let bestDiff = Infinity;
    let running = 0;
    for (let i = 0; i < activeSections.length - 1; i++) {
      running += activeSections[i].lineCount;
      const rest = totalLines - running;
      const bothFit = running <= IMPORT_LIMITS.MAX_LINES && rest <= IMPORT_LIMITS.MAX_LINES;
      const diff = Math.abs(running - target) + (bothFit ? 0 : 10000);
      if (diff < bestDiff) {
        bestDiff = diff;
        splitIdx = i + 1;
      }
    }
    firstSections = activeSections.slice(0, splitIdx);
    secondSections = activeSections.slice(splitIdx);
    firstCount = firstSections.reduce((sum, s) => sum + s.lineCount, 0);
    secondCount = secondSections.reduce((sum, s) => sum + s.lineCount, 0);
  } else {
    firstCount = Math.min(IMPORT_LIMITS.MAX_LINES, Math.ceil(totalLines / 2));
    secondCount = Math.max(0, totalLines - firstCount);
  }

  const firstSecAnchorKeys = new Set(firstSections.map((s) => s.anchorKey).filter((k): k is string => !!k));
  const secondSecAnchorKeys = new Set(secondSections.map((s) => s.anchorKey).filter((k): k is string => !!k));

  const firstMs =
    firstSecAnchorKeys.size > 0
      ? model.milestones.filter((m) => firstSecAnchorKeys.has(m.key))
      : model.milestones.slice(0, IMPORT_LIMITS.MAX_MILESTONES);
  const ownSecondMs =
    secondSecAnchorKeys.size > 0
      ? model.milestones.filter((m) => secondSecAnchorKeys.has(m.key))
      : [];
  // §12: ②에 이정표가 없으면 ①의 이정표를 같은 날짜로 하나 더 넣되 서로 잇지 않는다.
  const copiedFromFirst = ownSecondMs.length === 0 && firstMs.length > 0;
  const secondMs = copiedFromFirst
    ? firstMs.map((m) => ({ ...m, dependentCount: secondCount, base: null }))
    : ownSecondMs;

  const firstLabels = firstSections.map((s) => s.label).join('·');
  const secondLabels = secondSections.map((s) => s.label).join('·');
  const splitDesc =
    firstLabels && secondLabels ? `묶음 사이에서 나눠요(${firstLabels} / ${secondLabels}). ` : '절반씩 나눠요. ';
  const msDesc = copiedFromFirst && firstMs[0]
    ? `②에도 '${firstMs[0].label}'을 같은 날짜로 넣어요. 두 폴더는 서로 잇지 않아서, 날짜를 옮기면 각 폴더에서 따로 옮겨요.`
    : '두 폴더는 서로 잇지 않아서, 날짜를 옮기면 각 폴더에서 따로 옮겨요.';

  return {
    reason: 'lines',
    folders: [
      {
        index: 1,
        name: baseName,
        milestones: firstMs,
        sectionKeys: firstSections.map((s) => s.key),
        sectionLabels: firstSections.map((s) => s.label),
        lineCount: firstCount,
        linkedToFirst: false,
      },
      {
        index: 2,
        name: `${baseName} 2`,
        milestones: secondMs,
        sectionKeys: secondSections.map((s) => s.key),
        sectionLabels: secondSections.map((s) => s.label),
        lineCount: secondCount,
        linkedToFirst: false,
      },
    ],
    note: splitDesc + msDesc,
  };
}

/** 한도 판정 (이정표 4+, 묶음 9+, 500줄 넘음). */
export function evaluateLimits(
  input: Pick<ImportPreviewModel, 'folder' | 'sourceTitle' | 'milestones' | 'sections' | 'lines'>,
  resolution: LimitResolution = { kind: 'none' },
): LimitState {
  const activeSections = input.sections.filter((s) => !s.removed);
  const demotedSections = activeSections.slice(IMPORT_LIMITS.MAX_SECTIONS).map((s) => ({
    ...s,
    demotedToHeading: true,
  }));

  const effectiveMilestones =
    resolution.kind === 'drop-milestone'
      ? input.milestones.filter((m) => m.key !== resolution.milestoneKey)
      : input.milestones;

  const milestoneCount = input.milestones.length;
  const milestoneExceeded = milestoneCount > IMPORT_LIMITS.MAX_MILESTONES;
  const milestoneResolved =
    !milestoneExceeded ||
    (resolution.kind === 'drop-milestone' && effectiveMilestones.length <= IMPORT_LIMITS.MAX_MILESTONES) ||
    resolution.kind === 'split-two';

  const activeLineCount = countActiveLines(input);
  const lineLimitExceeded = activeLineCount > IMPORT_LIMITS.MAX_LINES;
  const splitPlan = resolution.kind === 'split-two' || milestoneExceeded || lineLimitExceeded ? buildSplitTwoPlan(input) : null;
  const splitFitsLineLimit =
    splitPlan !== null &&
    splitPlan.folders[0].lineCount <= IMPORT_LIMITS.MAX_LINES &&
    splitPlan.folders[1].lineCount <= IMPORT_LIMITS.MAX_LINES;
  const linesResolved = !lineLimitExceeded || (resolution.kind === 'split-two' && splitFitsLineLimit);

  let blocking: LimitState['blocking'] = null;
  if (!milestoneResolved) blocking = 'milestones';
  else if (!linesResolved) blocking = 'lines';

  return {
    milestoneCount,
    milestoneExceeded,
    sectionCount: activeSections.length,
    sectionExceeded: activeSections.length > IMPORT_LIMITS.MAX_SECTIONS,
    demotedSections,
    activeLineCount,
    lineLimitExceeded,
    blocking,
    resolution,
    splitPlan: resolution.kind === 'split-two' ? splitPlan : null,
  };
}

/** 모델의 limit 필드를 최신 상태로 동기화. */
export function refreshPreviewModel(model: ImportPreviewModel, nextResolution?: LimitResolution): ImportPreviewModel {
  const resolution = nextResolution ?? model.limit.resolution;
  const active = activeLinesOf(model);
  const hasSectionedLines = model.lines.some((l) => l.sectionKey != null);
  let activeSecIndex = 0;
  const sections = model.sections.map((sec) => {
    const lineCount = hasSectionedLines && !sec.removed
      ? active.filter((l) => l.sectionKey === sec.key).length
      : sec.lineCount;
    if (sec.removed) return { ...sec, demotedToHeading: false };
    const demotedToHeading = activeSecIndex >= IMPORT_LIMITS.MAX_SECTIONS;
    activeSecIndex++;
    return { ...sec, lineCount, demotedToHeading };
  });
  const limit = evaluateLimits({ ...model, sections }, resolution);
  return { ...model, sections, limit };
}

/** 넣기 버튼 켜짐 조건과 문구. */
export function canSubmitImport(model: ImportPreviewModel): {
  enabled: boolean;
  reason: string | null;
  primaryLabel: string;
} {
  const { limit, folder } = model;
  const count = limit.activeLineCount;

  if (limit.blocking === 'milestones') {
    return {
      enabled: false,
      reason: `이정표 ${limit.milestoneCount}개를 어떻게 할지 고르면 넣을 수 있어요.`,
      primaryLabel: count > 0 ? `${count}개 넣기` : '넣기',
    };
  }
  if (limit.blocking === 'lines') {
    return {
      enabled: false,
      reason: '500줄 아래로 줄이거나 둘로 나누면 넣을 수 있어요.',
      primaryLabel: '넣기',
    };
  }
  if (count <= 0) {
    return {
      enabled: false,
      reason: '넣을 할 일이 없어요.',
      primaryLabel: '넣기',
    };
  }
  if (!folder.name.trim()) {
    return {
      enabled: false,
      reason: '넣을 폴더 이름을 정해 주세요.',
      primaryLabel: `${count}개 넣기`,
    };
  }
  if (limit.resolution.kind === 'split-two') {
    return {
      enabled: true,
      reason: null,
      primaryLabel: `${count}개 넣기 · 폴더 2개`,
    };
  }
  return {
    enabled: true,
    reason: null,
    primaryLabel: `${count}개 넣기`,
  };
}

/**
 * §12 규칙 하나: 이정표 하나를 뺄 때 기대던 줄은 지금 센 날짜로 박아 넣는다.
 * 이정표에 날짜가 없었으면 날짜 없음 + '확인'('no-base').
 */
export function applyDropMilestone(model: ImportPreviewModel, milestoneKey: string): ImportPreviewModel {
  const dropped = model.milestones.find((m) => m.key === milestoneKey);
  if (!dropped) return model;
  const hadDate = !!dropped.date;

  const lines = model.lines.map((line) => {
    if (line.anchorKey !== milestoneKey) return line;
    if (hadDate) {
      return {
        ...line,
        anchorKey: null,
        linkTag: null,
      };
    }
    const alreadyNoBase = line.checks.some((c) => c.code === 'no-base');
    return {
      ...line,
      date: null,
      anchorKey: null,
      linkTag: null,
      checks: alreadyNoBase
        ? line.checks
        : [...line.checks, { code: 'no-base' as const, reason: '기준을 못 찾았어요' }],
    };
  });

  const milestones = model.milestones.filter((m) => m.key !== milestoneKey);
  return refreshPreviewModel({ ...model, milestones, lines }, { kind: 'none' });
}

/** 박힌 날짜 연도 바꾸기 + 반년 넘게 떨어졌는지 다시 확인. */
export function applyFixedYearChange(model: ImportPreviewModel, lineId: string, newYear: number): ImportPreviewModel {
  let updatedDate: string | null = null;
  let farInfo: ReturnType<typeof evaluateYearFar> = null;

  const fixedDates = model.fixedDates.map((fd) => {
    if (fd.lineId !== lineId) return fd;
    const date = buildDateWithYear(newYear, fd.month, fd.day);
    updatedDate = date;
    farInfo = evaluateYearFar(date, model.milestones);
    return {
      ...fd,
      year: newYear,
      date,
      yearFarReason: farInfo?.reason ?? null,
      chosen: true,
    };
  });

  if (!updatedDate) return model;

  const lines = model.lines.map((line) => {
    if (line.id !== lineId) return line;
    const withoutYearFar = line.checks.filter((c) => c.code !== 'year-far');
    const checks = farInfo
      ? [...withoutYearFar, { code: 'year-far' as const, reason: farInfo.reason }]
      : withoutYearFar;
    return { ...line, date: updatedDate, checks };
  });

  return { ...model, fixedDates, lines };
}

/** 이정표 날짜 바꾸기 (null = '나중에 정하기'). */
export function updateMilestoneDate(
  model: ImportPreviewModel,
  milestoneKey: string,
  nextDate: string | null,
): ImportPreviewModel {
  const milestones = model.milestones.map((m) =>
    m.key === milestoneKey ? { ...m, date: nextDate } : m,
  );
  const fixedDates = model.fixedDates.map((fd) => {
    const far = evaluateYearFar(fd.date, milestones);
    return { ...fd, yearFarReason: far?.reason ?? null };
  });
  return refreshPreviewModel({ ...model, milestones, fixedDates });
}

/** 줄 하나 ✕로 빼기 / 되돌리기. */
export function toggleLineRemoved(model: ImportPreviewModel, lineId: string): ImportPreviewModel {
  const lines = model.lines.map((line) =>
    line.id === lineId ? { ...line, removed: !line.removed } : line,
  );
  return refreshPreviewModel({ ...model, lines });
}

/** 500줄 넘음에서 묶음 ✕로 빼기 / 되돌리기. */
export function toggleSectionRemoved(model: ImportPreviewModel, sectionKey: string): ImportPreviewModel {
  const sections = model.sections.map((sec) =>
    sec.key === sectionKey ? { ...sec, removed: !sec.removed } : sec,
  );
  return refreshPreviewModel({ ...model, sections });
}

/** [보기] 시트: 안 넣은 줄 [넣기] → 할 일 목록에 추가. */
export function restoreSkippedLine(model: ImportPreviewModel, skippedId: string): ImportPreviewModel {
  const target = model.skippedLines.find((s) => s.id === skippedId && !s.restored);
  if (!target) return model;

  const skippedLines = model.skippedLines.map((s) =>
    s.id === skippedId ? { ...s, restored: true } : s,
  );
  const restoredTask: PreviewLine = {
    id: `restored-${target.id}`,
    title: target.raw,
    date: null,
    dueDate: null,
    linkTag: null,
    checks: [],
    memoCount: 0,
    checked: false,
  };
  return refreshPreviewModel({
    ...model,
    skippedLines,
    lines: [...model.lines, restoredTask],
  });
}

/** [보기] 시트: 메모로 붙인 줄 [할 일로] → 할 일 목록에 올리고 원래 할 일 메모 수 1 감소. */
export function promoteMemoLine(model: ImportPreviewModel, memoId: string): ImportPreviewModel {
  const target = model.memoLines.find((m) => m.id === memoId && !m.promoted);
  if (!target) return model;

  const memoLines = model.memoLines.map((m) =>
    m.id === memoId ? { ...m, promoted: true } : m,
  );
  const lines = model.lines.map((line) =>
    line.id === target.targetLineId
      ? { ...line, memoCount: Math.max(0, line.memoCount - 1) }
      : line,
  );
  const promotedTask: PreviewLine = {
    id: `promoted-${target.id}`,
    title: target.raw.replace(/^※\s*/, '').trim() || target.raw,
    date: null,
    dueDate: null,
    linkTag: null,
    checks: [],
    memoCount: 0,
    checked: false,
  };
  return refreshPreviewModel({
    ...model,
    memoLines,
    lines: [...lines, promotedTask],
  });
}

/** 넣은 뒤 알림 두 줄 문구 만들기 (M3 ④). */
export function buildPostImportNotice(summary: PostImportSummary): PostImportNotice {
  const primary =
    summary.checkCount > 0
      ? `${summary.insertedCount}개를 넣었어요 · 확인할 것 ${summary.checkCount}`
      : `${summary.insertedCount}개를 넣었어요`;
  const secondary = summary.undatedCount > 0 ? `날짜 없는 ${summary.undatedCount}개` : null;
  return {
    primary,
    secondary,
    showCheckAction: summary.checkCount > 0 || summary.undatedCount > 0,
    showUndoAction: true,
  };
}

/**
 * 모델에서 확장 TakeChoiceV14 생성 (TECH-DESIGN.md §1 D4'; server/flow-wire choiceFitsDraft).
 * - `anchors`는 판이 이정표를 가진 Flow일 때만, 뿌리 이정표만 싣는다 (사슬 이정표는 부모에서 셈하므로 주지 않음).
 *   이정표 키가 없는 Flow는 지금 가져오기와 같은 TakeChoice {anchor, selected, past}만 보낸다.
 * - 첫 이정표를 '나중에 정하기'로 두면 anchor도 null (원래 고른 기준일로 돌아가지 않음).
 * - 가져올 때 기간이 전부 지난 줄(wasPast)의 기본값은 미완료('오늘로')이며, 직접 고른 처리(pastChoice/baseChoice.past)가
 *   있을 때만 그 선택(예: 'done')을 보낸다. 미리 보기에 보인 날짜 그대로 저장된다.
 */
export function buildTakeChoiceV14(model: ImportPreviewModel, baseChoice?: TakeChoice): TakeChoiceV14 {
  const unremoved = unremovedLinesOf(model);
  const active = activeLinesOf(model);
  const named = model.milestones.some((ms) => ms.key !== FLOW_FIRST_ANCHOR);
  const anchors: Record<string, string | null> = {};
  for (const ms of model.milestones) if (!ms.base) anchors[ms.key] = ms.date;
  const droppedSections = model.sections.filter((s) => s.removed).map((s) => s.key);
  const firstAnchor = model.milestones.length ? model.milestones[0].date : baseChoice?.anchor ?? null;
  const past: TakeChoice['past'] = {};
  for (const line of unremoved) {
    const pick = line.pastChoice ?? (line.wasPast ? baseChoice?.past?.[line.id] : undefined);
    if (pick) past[line.id] = pick;
  }
  // Codex next1 r1 FIX 3: a year picked on a 박힌 날짜 goes with the choice, so the save places it where the sheet shows it.
  const taken = new Set(active.map((l) => l.id));
  const years = Object.fromEntries(model.fixedDates.filter((fd) => fd.chosen && taken.has(fd.lineId)).map((fd) => [fd.lineId, fd.year]));
  return {
    anchor: firstAnchor,
    selected: unremoved.map((l) => l.id),
    past,
    ...(named ? { anchors } : {}),
    ...(droppedSections.length ? { sections: droppedSections } : {}),
    ...(Object.keys(years).length ? { years } : {}),
    // 2-2: only the receiver's pick of the 기준 날 goes; 'today' is what a choice without it means (old apps send none).
    ...(model.early === 'anchor' && (model.startUnclear ?? []).some((id) => taken.has(id)) ? { early: 'anchor' as const } : {}),
  };
}

export function rereadFlowPreview(
  flow: FlowPublic | FlowPublicV14,
  next: ImportPreviewModel,
  today: string,
  options: { anchorName?: string; followDates?: boolean } = {},
  baseChoice?: TakeChoice,
): { model: ImportPreviewModel; choice: TakeChoiceV14 } {
  const keepOriginalIds = new Set(
    next.lines
      .filter((l) => l.pastChoice?.action === 'date' && !!l.originalDate && l.pastChoice.day === l.originalDate)
      .map((l) => l.id),
  );
  const nextChoice = buildTakeChoiceV14(next, baseChoice);
  let read = fromFlowPublic(flow, nextChoice, today, {
    ...options, folderName: next.folder.name, folderColor: next.folder.color, folderOptions: next.folderOptions,
  });
  const taken = new Map(next.lines.map((l) => [l.id, !!l.removed]));
  read = {
    ...read,
    folder: next.folder,
    importCheckedAsDone: next.importCheckedAsDone,
    lines: read.lines.map((l) => {
      let updated = taken.has(l.id) ? { ...l, removed: taken.get(l.id) } : l;
      if (keepOriginalIds.has(l.id)) {
        if ((l.wasPast || !!l.pulledToTodayNote) && l.originalDate) {
          updated = { ...updated, date: l.originalDate, pastChoice: { action: 'date', day: l.originalDate } };
        } else {
          updated = { ...updated, pastChoice: undefined };
        }
      }
      return updated;
    }),
  };
  for (const ms of read.milestones) if (!next.milestones.some((m) => m.key === ms.key)) read = applyDropMilestone(read, ms.key);
  // A picked year is in the choice (years) and placed by the read; one not picked follows rule '라' with the new dates.
  for (const fd of next.fixedDates) {
    const now = read.fixedDates.find((f) => f.lineId === fd.lineId);
    if (fd.chosen && now && now.year !== fd.year) read = applyFixedYearChange(read, fd.lineId, fd.year);
  }
  const model = refreshPreviewModel(read, next.limit.resolution);
  return { model, choice: buildTakeChoiceV14(model, baseChoice) };
}

/** 확인 꼬리표의 기본 이유 글 (파서가 단 낱말마다; 화면이 더 자세히 쓰면 그쪽이 우선). */
export const CHECK_REASONS: Record<CheckCode, string> = {
  'no-base': '기준을 못 찾았어요',
  'near-name': '비슷한 이름의 이정표로 읽었어요',
  ampm: '오전인지 오후인지 확인해 주세요',
  unreadable: '날짜로 못 읽었어요',
  'multiple-dates': '날짜가 여럿이라 첫 날짜로 읽었어요',
  duplicate: '같은 줄이 또 있어요',
  checkmark: '✔ 표시가 있는 줄이에요',
  'year-far': '이정표와 반년 넘게 떨어져 있어요',
  typo: '오타를 고쳐 읽었어요',
  'weekday-mismatch': '요일이 날짜와 안 맞아요',
};

/** 안 넣은 줄 이유 (flow/read ReadDropWhy). */
const DROP_REASONS: Record<ReadDropWhy, string> = {
  emoji: '그림 글자만 있는 줄',
  hashtag: '해시태그',
  timestamp: '시간 표시',
  promo: '구독 안내',
  'table-separator': '표 구분선',
  'closing-note': '끝의 ※ 안내',
  'no-task-above': '위에 할 일이 없는 줄',
  'trailing-prose': '끝의 안내 문장',
  'table-header': '표의 머리 줄',
  'table-skip': '표의 합계·취소 줄',
};

const checkOf = (code: CheckCode, reason?: string): PreviewCheck => ({ code, reason: reason ?? CHECK_REASONS[code] });
const MOVED_NOTE = (from: string) => `시작일(${Number(from.slice(5, 7))}/${Number(from.slice(8, 10))})이 지나서 오늘로 넣어요`;

/** Flow 단계 하나의 이어짐 꼬리표 ('이사 전날', '이사 2주 전', '이사가 있는 주'). */
export function flowLinkTag(label: string, when: FlowStepV14['when']): string | null {
  if (when.unit === 'fixed' || when.unit === 'none') return null;
  if (when.unit === 'day') return formatGapLabel(label, { months: 0, days: when.offset });
  if (when.unit === 'monthday') return formatGapLabel(label, { months: when.offset, days: 0 });
  const rel = relative(when);
  return rel.includes('기준일') ? rel.replace('기준일', label) : `${label} ${rel}`;
}

/**
 * 공개 Flow(v1.4 키 anchors·sections·anchorKey·sectionKey·when 'fixed'·dueDate가 있든 없든)와 TakeChoiceV14로 미리 보기 모델을 만든다.
 * 날짜는 가져오기와 같은 규칙(lib/flow/task-unit/flow/place-v14 placeDraftV14: 이정표마다 그 날짜, 사슬은 부모에서 셈, 박힌 'MM-DD'는 규칙 '라').
 */
export function fromFlowPublic(
  flow: FlowPublic | FlowPublicV14,
  choice: TakeChoiceV14,
  today: string,
  options: {
    folderName?: string;
    anchorName?: string;
    folderColor?: FolderOption['color'];
    folderOptions?: FolderOption[];
    followDates?: boolean;
  } = {},
): ImportPreviewModel {
  const draft = flow as FlowPublicV14;
  const folderName = options.folderName ?? flow.title;
  const fallbackAnchorName =
    options.anchorName || planAnchorName(flow.planText) || suggestedAnchorName({ anchor: flow.anchor, steps: flow.steps.filter((s) => s.when.unit !== 'fixed') as FlowPublic['steps'] });
  const anchorDefs: FlowAnchorDef[] = draft.anchors?.length ? draft.anchors : [{ key: FLOW_FIRST_ANCHOR, label: fallbackAnchorName }];
  const labelOf = (key: string | null) => anchorDefs.find((a) => a.key === key)?.label ?? fallbackAnchorName;
  const dates = draftMilestoneDates(draft, choice);
  const placed = placeDraftV14(draft, choice, today, { followDates: options.followDates });
  const unclear = startUnclearSteps(draft).map((s) => s.id);
  const started = earlyDraft(draft, choice.early);

  const milestones: PreviewMilestone[] = anchorDefs.map((a) => ({
    key: a.key,
    label: a.label,
    date: dates[a.key] ?? null,
    dependentCount: placed.filter((p) => p.anchorKey === a.key).length,
    pastCount: placed.filter((p) => p.anchorKey === a.key && p.past).length,
    base: a.base ? { key: a.base.key, label: labelOf(a.base.key), months: a.base.months, days: a.base.days } : null,
  }));

  const selectedSet = new Set(choice.selected.length ? choice.selected : flow.steps.map((s) => s.id));
  const fixedDates: PreviewFixedDate[] = [];
  const lines: PreviewLine[] = draft.steps.map((step, i) => {
    const p = placed[i];
    const checks: PreviewCheck[] = [];
    if (p.unreadable) checks.push(checkOf('unreadable'));
    if (p.yearFar && p.date) checks.push(checkOf('year-far', evaluateYearFar(p.date, milestones)?.reason));
    if (p.kind === 'fixed' && p.date && step.when.unit === 'fixed') {
      const day = fixedDay(step.when.date);
      fixedDates.push({
        lineId: step.id,
        title: step.title,
        rawDate: day ? `${day.month}/${day.day}` : step.when.date,
        year: Number(p.date.slice(0, 4)),
        month: Number(p.date.slice(5, 7)),
        day: Number(p.date.slice(8, 10)),
        date: p.date,
        yearFarReason: p.yearFar ? checks.find((c) => c.code === 'year-far')?.reason ?? null : null,
        ...(choice.years && Object.hasOwn(choice.years, step.id) ? { chosen: true } : {}),
      });
    }
    const stepAnchorKey = step.anchorKey ?? anchorDefs[0].key;
    const eligible = canPickPast(started.steps[i], p, dates[stepAnchorKey] ?? null, today);
    const origDate = p.movedFrom ?? p.date;
    const pick = eligible ? choice.past[step.id] : undefined;
    const displayDate = p.past || pick
      ? (pick?.action === 'done' ? origDate : pick?.action === 'date' && pick.day ? pick.day : today)
      : p.date;
    return {
      id: step.id,
      title: step.title,
      date: displayDate,
      time: step.time,
      dueDate: p.dueDate,
      linkTag: p.kind === 'linked' ? flowLinkTag(labelOf(p.anchorKey), step.when) : null,
      anchorKey: p.anchorKey,
      sectionKey: step.sectionKey ?? null,
      checks,
      memoCount: step.description ? 1 : 0,
      checked: false,
      wasPast: p.past,
      originalDate: origDate,
      canPickPast: eligible,
      ...(pick ? { pastChoice: pick } : {}),
      pulledToTodayNote: p.movedFrom ? MOVED_NOTE(p.movedFrom) : null,
      removed: !selectedSet.has(step.id),
    };
  });

  const droppedSet = new Set(choice.sections ?? []);
  const sections: PreviewSection[] = (draft.sections ?? []).map((s, idx) => ({
    key: s.key,
    label: s.label,
    lineCount: draft.steps.filter((st) => st.sectionKey === s.key).length,
    anchorKey: s.anchorKey ?? null,
    demotedToHeading: idx >= IMPORT_LIMITS.MAX_SECTIONS,
    removed: droppedSet.has(s.key),
  }));

  const baseModel: ImportPreviewModel = {
    mode: 'flow',
    sourceTitle: flow.title,
    rawLineCount: flow.steps.length,
    today,
    folder: {
      id: null,
      name: folderName,
      color: options.folderColor ?? 'slate',
      isNew: true,
    },
    folderOptions: options.folderOptions,
    milestones,
    sections,
    fixedDates,
    lines,
    skippedLines: [],
    memoLines: [],
    importCheckedAsDone: false,
    limit: evaluateLimits({
      folder: { id: null, name: folderName, isNew: true },
      sourceTitle: flow.title,
      milestones,
      sections,
      lines,
    }),
    ...(unclear.length ? { startUnclear: unclear, early: choice.early === 'anchor' ? 'anchor' as const : 'today' as const } : {}),
  };

  return refreshPreviewModel(baseModel);
}

/**
 * 붙여 넣은 글을 파서(lib/flow/task-unit/flow/read readPlanText → buildPreview)로 읽어 미리 보기 모델을 만든다.
 * 폴더 이정표(folderMilestones)에 기대는 줄은 그 이정표에 잇고, 글 안 이정표의 날짜는 milestoneDates로 준다(없으면 '나중에 정하기').
 */
export function fromPastedText(
  text: string,
  options: {
    today: string;
    folder: FolderOption;
    folderOptions?: FolderOption[];
    /** 넣을 폴더에 이미 있는 이정표 (key·이름·날짜). */
    folderMilestones?: readonly { key: string; label: string; date: string | null }[];
    /** 글 안 뿌리 이정표의 날짜 (key → 날짜, null = 나중에 정하기). */
    milestoneDates?: Record<string, string | null>;
    /** '끝낸 걸로 넣기' (기본 끔). */
    asDone?: boolean;
    /**
     * 붙여 넣기 규칙 v2 (기본 끔, 끄면 예전과 같다). 켜면 today로 '내일'·'다음 주 화요일'을 날짜로 읽고, 자기 폴더에 넣는 글이라
     * 그 날짜를 그대로 둔다(buildPreview는 Flow 초안의 keepTodayDates처럼 빼지 않는다).
     */
    rulesV2?: boolean;
  },
): ImportPreviewModel {
  const folderMs = options.folderMilestones ?? [];
  const named = folderMs.map((m) => ({ key: m.key, name: m.label }));
  const plan = readPlanText(text, { milestones: named }, options.rulesV2 ? { rulesV2: true, today: options.today } : {});
  const given: Record<string, string | null> = {
    ...Object.fromEntries(folderMs.map((m) => [m.key, m.date])),
    ...(options.milestoneDates ?? {}),
  };
  const preview = buildPreview(plan, { today: options.today, milestoneDates: given, folderMilestones: named, asDone: !!options.asDone });
  const nameOf = (key: string) => preview.milestones.find((m) => m.key === key)?.name ?? key;
  const titleOf = (key: string) => preview.steps.find((s) => s.key === key)?.title ?? '';

  const milestones: PreviewMilestone[] = preview.milestones.map((m) => {
    const chain = plan.milestones.find((x) => x.key === m.key)?.chain ?? null;
    return {
      key: m.key,
      label: m.name,
      date: m.date,
      dependentCount: m.leaning,
      pastCount: preview.steps.filter((s) => s.past && s.base?.id === m.key).length,
      base: chain ? { key: chain.parentKey, label: nameOf(chain.parentKey), months: chain.gap.months, days: chain.gap.days } : null,
    };
  });
  const sections: PreviewSection[] = [
    ...preview.sections.map((s) => ({ key: s.key, label: s.name, lineCount: s.steps, anchorKey: s.milestoneKey })),
    // 9번째 묶음부터는 파서가 머리줄로 읽었다: 안내 줄('…는 머리줄로 넣어요')에만 남긴다.
    ...preview.demotedSections.map((d) => ({ key: `heading-${d.lineNo}`, label: d.name, lineCount: 0, anchorKey: null })),
  ];
  const stepsByKey = new Map(plan.steps.map((s) => [s.key, s]));
  const fixedDates: PreviewFixedDate[] = [];
  const lines: PreviewLine[] = preview.steps.map((s) => {
    const read = stepsByKey.get(s.key);
    const date = s.kind === 'repeat' ? s.repeat?.start ?? null : s.date;
    const checks = s.checks.map((code) => checkOf(code, code === 'year-far' && date ? evaluateYearFar(date, milestones)?.reason : undefined));
    if (s.kind === 'fixed' && s.date && read?.when.kind === 'fixed') {
      fixedDates.push({
        lineId: s.key,
        title: s.title,
        rawDate: `${read.when.day.month}/${read.when.day.day}`,
        year: Number(s.date.slice(0, 4)),
        month: Number(s.date.slice(5, 7)),
        day: Number(s.date.slice(8, 10)),
        date: s.date,
        yearFarReason: checks.find((c) => c.code === 'year-far')?.reason ?? null,
      });
    }
    return {
      id: s.key,
      title: s.title,
      date,
      time: s.time,
      dueDate: s.due,
      linkTag: s.base ? formatGapLabel(nameOf(s.base.id), s.base.gap) : null,
      anchorKey: s.base?.id ?? s.dueBase?.id ?? null,
      sectionKey: s.sectionKey,
      checks,
      memoCount: s.memo.length,
      checked: s.writtenDone,
      wasPast: s.past,
      pulledToTodayNote: s.startMoved ? '시작일이 지나서 오늘로 넣어요' : null,
    };
  });
  const skippedLines: SkippedLine[] = preview.droppedLines.map((d) => ({ id: `drop-${d.lineNo}`, raw: d.raw, reason: DROP_REASONS[d.why] }));
  const memoLines: MemoAttachedLine[] = preview.memoLines.map((m) => ({
    id: `memo-${m.lineNo}`,
    raw: m.raw,
    targetLineId: m.stepKey,
    targetTitle: titleOf(m.stepKey),
    isLink: m.memoKind === 'link',
  }));

  const baseModel: ImportPreviewModel = {
    mode: 'paste',
    sourceTitle: options.folder.name,
    rawLineCount: text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim()).length,
    flowShapeDetected: plan.milestones.length > 0 || plan.sections.length > 0,
    today: options.today,
    folder: options.folder,
    folderOptions: options.folderOptions,
    milestones,
    sections,
    fixedDates,
    lines,
    skippedLines,
    memoLines,
    importCheckedAsDone: !!options.asDone,
    limit: evaluateLimits({
      folder: options.folder,
      sourceTitle: options.folder.name,
      milestones,
      sections,
      lines,
    }),
  };

  return refreshPreviewModel(baseModel);
}

/**
 * PasteImportSheet에서 이정표 날짜·폴더·제외 줄·연도·끝낸 걸로 넣기 등을 바꿀 때마다 원문을 다시 읽어
 * 이어진 날짜와 확인 꼬리표를 최신 상태로 맞춘다 (rereadFlowPreview의 붙여 넣기 짝).
 */
export function rereadPastePreview(
  text: string,
  next: ImportPreviewModel,
  today: string,
  options: { rulesV2?: boolean } = {},
): ImportPreviewModel {
  const milestoneDates: Record<string, string | null> = {};
  for (const ms of next.milestones) if (!ms.base) milestoneDates[ms.key] = ms.date;
  let read = fromPastedText(text, {
    today,
    folder: next.folder,
    folderOptions: next.folderOptions,
    milestoneDates,
    asDone: next.importCheckedAsDone,
    rulesV2: options.rulesV2,
  });
  for (const ms of read.milestones) {
    if (!next.milestones.some((m) => m.key === ms.key)) read = applyDropMilestone(read, ms.key);
  }
  for (const sk of next.skippedLines) {
    if (sk.restored) read = restoreSkippedLine(read, sk.id);
  }
  for (const mm of next.memoLines) {
    if (mm.promoted) read = promoteMemoLine(read, mm.id);
  }
  const removedLines = new Set(next.lines.filter((l) => l.removed).map((l) => l.id));
  const removedSections = new Set(next.sections.filter((s) => s.removed).map((s) => s.key));
  read = {
    ...read,
    lines: read.lines.map((l) => (removedLines.has(l.id) ? { ...l, removed: true } : l)),
    sections: read.sections.map((s) => (removedSections.has(s.key) ? { ...s, removed: true } : s)),
  };
  for (const fd of next.fixedDates) {
    const now = read.fixedDates.find((f) => f.lineId === fd.lineId);
    if (fd.chosen && now && now.year !== fd.year) read = applyFixedYearChange(read, fd.lineId, fd.year);
  }
  return refreshPreviewModel(read, next.limit.resolution);
}

/** 날짜 없는 일에 오늘 날짜를 일괄 적용할 때 쓰는 보조 함수. */
export function moveAllUndatedToToday(
  items: readonly PostImportUndatedItem[],
  today: string,
): { taskId: string; date: string }[] {
  return items.map((item) => ({ taskId: item.taskId, date: today }));
}

/** 간단한 날짜 이동 보조 (테스트/어댑터용). */
export function shiftDateDays(date: string, delta: number): string {
  return addDays(date, delta);
}
