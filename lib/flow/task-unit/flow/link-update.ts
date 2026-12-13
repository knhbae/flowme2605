import { ruleLabel } from '../repeat/engine';
import { FIRST_CUT_QA } from './first-cut-qa';
import { offsetWords } from './projection';
import { SOURCE_KIND_LABEL } from './source';
import { FLOW_V14_LIMITS, type FlowAnchorDef, type FlowDraftV14, type FlowStepV14 } from './types';

/** The switch: [고친 내용 보내기] in the send sheet and the 'link.update' request. Off: the link stays fixed as before. */
export const LINK_SAME_ADDRESS: boolean = FIRST_CUT_QA;

/** A folder or task rebuild has no page metadata. Compare exactly what the sheet will send. */
export function resendDraft(published: FlowDraftV14, draft: FlowDraftV14): FlowDraftV14 {
  const { authorLabel, source, page, summary } = published;
  return { ...draft, authorLabel, source, summary, ...(page !== undefined && { page }) };
}

type Steps = readonly { id: string; title: string }[];

/** The database's rule: the same ids, the same order. */
export function sameStepIds(was: Steps, next: Steps): boolean {
  // Fable P2-3: ids must be strings on both sides (a missing id never equals another missing one), as the database.
  return was.length === next.length && was.every((s, i) => typeof s.id === 'string' && s.id === next[i].id);
}

/** The app's rule: the database's, and no step moved to another place (the same titles, another order). */
export function linkStepsChanged(was: Steps, next: Steps): boolean {
  if (!sameStepIds(was, next)) return true;
  const a = was.map(s => s.title.trim()), b = next.map(s => s.title.trim());
  if (a.every((t, i) => t === b[i])) return false;
  // Every title still there but somewhere else: a reorder (ids by position would move each step's 후기 to another step).
  const moved = a.filter((t, i) => t !== b[i]);
  return moved.length > 1 && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
}

/**
 * 첫 판 2 고침: a line's step id, 'step-' and a number made from the folder (or task) id and the line's own key. The same on
 * every device; the ids it is made from never leave (the number says nothing of them). Never below 1,000,000, so never one
 * of the place numbers a link sent before this carries.
 */
export function lineStepId(scope: string, key: string): string {
  // cyrb53 (public domain), 53 bits.
  const s = scope + '\u0000' + key;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return 'step-' + String(1_000_000 + (n % 8_999_999_000_000_000));
}

/** Pasted plans use the reader's p namespace, with the same stable hash as a folder send. */
export const pasteStepId = (scope: string, key: string) => 'p' + lineStepId(scope, key).slice(5);

/** Resolve only inside the live source. Old ordinal IDs, missing rows and collisions are ambiguous. */
export function reviewSourceLine(scope: string, hash: string, rows: readonly { id: string }[], enabled = FIRST_CUT_QA): string | null {
  if (!enabled || !hash.startsWith('#editStep=')) return null;
  const step = hash.slice('#editStep='.length);
  const matches = rows.filter(row => (step.startsWith('p') ? pasteStepId : lineStepId)(scope, row.id) === step);
  return matches.length === 1 ? matches[0].id : null;
}
export const REVIEW_SOURCE_MISSING = '이 단계에 맞는 줄을 찾지 못해 원본 처음을 열었어요.';

/** Steps sent with place numbers (step-1, step-2, …), as every link was before 첫 판 2 고침. */
export const placeNumbered = (steps: Steps): boolean => steps.length > 0 && steps.every((s, i) => s.id === `step-${i + 1}`);

/** Earlier pasted plans kept the reader's ordinals, including gaps from unchecked steps. */
export const pasteNumbered = (steps: Steps): boolean => steps.length > 0 &&
  steps.every(s => /^p[1-9]\d*$/.test(s.id) && Number(s.id.slice(1)) <= FLOW_V14_LIMITS.steps);

/** Send sheets pass the original row key, including when comparing against a link created before row IDs existed. */
export function lineStepIds(scope: string, lines: readonly { key: string; title: string }[], _was?: Steps | null): string[] {
  const seen = new Set<string>();
  return lines.map(line => {
    let id = lineStepId(scope, line.key);
    for (let k = 2; seen.has(id); k++) id = lineStepId(scope, line.key + '#' + k);
    seen.add(id);
    return id;
  });
}

function stable(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
}

export type LinkChangeDetail = { label: string; before: string; after: string };
export type LinkPending = {
  changed: number; stepsChanged: boolean; unsupportedChange: boolean; old?: true; details: LinkChangeDetail[];
};

const dateUnits = { none: '', day: '일', week: '주', month: '개월', monthday: '개월' };
function whenWords(when: FlowStepV14['when']): string {
  if (when.unit === 'fixed') return when.date;
  if (when.unit === 'none') return '날짜 없음';
  if (when.offset === 0) return '기준 날 (' + (when.unit === 'monthday' ? '매달 같은 날' : dateUnits[when.unit] + ' 단위') + ')';
  return `기준 날 ${Math.abs(when.offset)}${dateUnits[when.unit]} ${when.offset < 0 ? '전' : '후'}${when.unit === 'monthday' ? ' (매달 같은 날)' : ''}`;
}

/** Compare old generated checklist numbers to the new generated ones for display only. This cannot authorize a write. */
function asOldNumbers(step: FlowStepV14, index: number): FlowStepV14 {
  return {
    ...step, id: `step-${index + 1}`,
    subchecks: step.subchecks.map((c, j) => c.id === `check-${step.id.slice(5)}-${j + 1}`
      ? { ...c, id: `check-${index + 1}-${j + 1}` } : c),
  };
}

const display = (value: unknown): string => value == null || value === '' ? '없음' : String(value);
const urls = (value: string) => value.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
const named = (defs: readonly { key: string; label: string }[] | undefined, key?: string | null) =>
  defs?.find(d => d.key === key)?.label ?? display(key);
const covers = { bag: '가방', walk: '걷기', car: '자동차', box: '상자' };
function baseWords(draft: FlowDraftV14, base: FlowAnchorDef['base']): string {
  return base ? named(draft.anchors, base.key) + ' 기준 ' + offsetWords(base) : '독립된 기준 날';
}
function repeatWords(repeat: FlowStepV14['repeat']): string {
  if (!repeat) return '없음';
  const end = repeat.untilOffset != null ? offsetWords(repeat.untilOffset) + '까지'
    : repeat.count != null ? repeat.count + '회' : '종료일 없음';
  const from = repeat.rule.from === 'plan' ? '정해진 날부터' : '완료한 날부터';
  return [ruleLabel(repeat.rule), end, from].join(' · ');
}

/** Count changed places; a single step can have multiple field-level before/after details. */
export function linkPending(was: FlowDraftV14, next: FlowDraftV14): LinkPending | null {
  const details: LinkChangeDetail[] = [];
  const places = new Set<string>();
  let unsupportedChange = false;
  function difference(place: string, label: string, before: unknown, after: unknown, editable: boolean,
    beforeWords?: string, afterWords?: string) {
    if (before === after || stable(before) === stable(after)) return;
    places.add(place);
    details.push({ label, before: beforeWords ?? display(before), after: afterWords ?? display(after) });
    if (!editable || typeof before === 'string' && typeof after === 'string' && stable(urls(before)) !== stable(urls(after))) unsupportedChange = true;
  }
  difference('title', '계획 이름', was.title, next.title, true);
  difference('summary', '한 줄 소개', was.summary, next.summary, true);
  difference('author', '만든 사람 이름', was.authorLabel, next.authorLabel, true);
  difference('source', '출처 종류', was.source.kind, next.source.kind, false, SOURCE_KIND_LABEL[was.source.kind], SOURCE_KIND_LABEL[next.source.kind]);
  difference('source', '출처 이름', was.source.label, next.source.label, false);
  difference('source', '출처 주소', was.source.url, next.source.url, false);
  difference('anchors', '기준 날', was.anchor, next.anchor, false,
    was.anchor === 'first' ? '첫날' : '마지막 날', next.anchor === 'first' ? '첫날' : '마지막 날');
  // planText is executable input for placement and imports, not a page caption.
  difference('plan', '계획 원문', was.planText, next.planText, false);
  for (const [key, label] of [['check', '확인 안내'], ['warn', '주의할 점'], ['where', '확인할 곳'], ['left', '남은 확인']] as const) {
    difference('page', label, was.page?.[key] ?? '', next.page?.[key] ?? '', true);
  }
  difference('page', '확인 날짜', was.page?.checkedOn, next.page?.checkedOn, false);
  difference('page', '표지 그림', was.page?.cover?.kind, next.page?.cover?.kind, false,
    was.page?.cover ? covers[was.page.cover.kind] : '없음', next.page?.cover ? covers[next.page.cover.kind] : '없음');
  difference('page', '표지 설명', was.page?.cover?.label ?? '', next.page?.cover?.label ?? '', true);
  for (const [key, name] of [['anchors', '이정표'], ['sections', '묶음']] as const) {
    const a = was[key] ?? [], b = next[key] ?? [];
    difference(key, name + ' 구성', a.map(d => d.key), b.map(d => d.key), false,
      a.map(d => d.label).join(' → ') || '없음', b.map(d => d.label).join(' → ') || '없음');
    for (const old of a) {
      const row = b.find(d => d.key === old.key);
      if (!row) continue;
      difference(key, name + ' 이름', old.label, row.label, true);
      if ('anchorKey' in old && 'anchorKey' in row) {
        difference(key, name + ' 기준', old.anchorKey, row.anchorKey, false, named(was.anchors, old.anchorKey), named(next.anchors, row.anchorKey));
      } else if (!('anchorKey' in old) && !('anchorKey' in row)) {
        difference(key, name + ' 기준', old.base, row.base, false, baseWords(was, old.base), baseWords(next, row.base));
      }
    }
  }
  const oldFolder = placeNumbered(was.steps) && !placeNumbered(next.steps);
  const steps = oldFolder ? next.steps.map(asOldNumbers) : next.steps;
  // Ordinals alone cannot prove that a rename is the same task. This also covers a direct write reusing old IDs.
  const old = oldFolder || ((placeNumbered(was.steps) || pasteNumbered(was.steps)) &&
    was.steps.some((s, i) => s.title !== steps[i]?.title));
  const stepsChanged = linkStepsChanged(was.steps, steps);
  const indices = new Map(steps.map((s, i) => [s.id, i]));
  const original = new Set(was.steps.map(s => s.id));
  // Moving a step shifts other indices too. Show the complete order once, only if common steps changed relative order.
  const oldOrder = was.steps.filter(s => indices.has(s.id)), newOrder = steps.filter(s => original.has(s.id));
  difference('order', '단계 순서', oldOrder.map(s => s.id), newOrder.map(s => s.id), true,
    oldOrder.map(s => s.title).join(' → '), newOrder.map(s => s.title).join(' → '));
  for (const [index, old] of was.steps.entries()) {
    const i = indices.get(old.id), step = i === undefined ? undefined : steps[i];
    const place = 'step/' + old.id, label = `${index + 1}단계`;
    if (!step) {
      difference(place, label + ' 삭제', old.title, '', true);
      continue;
    }
    for (const [k, name] of [['title', '이름'], ['description', '설명'], ['completion', '완료 기준'], ['caution', '주의할 점']] as const) {
      difference(place, label + ' ' + name, old[k], step[k], true);
    }
    // Only the step's dates. Changing a clock time, repeat, reference or anchor definition still needs a new link.
    difference(place, label + ' 날짜', old.when, step.when, true, whenWords(old.when), whenWords(step.when));
    difference(place, label + ' 마감 날짜', old.dueDate, step.dueDate, true);
    difference(place, label + ' 마감까지 기간', old.dueOffset, step.dueOffset, true,
      old.dueOffset != null ? offsetWords(old.dueOffset) : '없음', step.dueOffset != null ? offsetWords(step.dueOffset) : '없음');
    difference(place, label + ' 출처 주소', old.sourceUrl, step.sourceUrl, false);
    difference(place, label + ' 시각', old.time, step.time, false);
    difference(place, label + ' 기준 이정표', old.anchorKey, step.anchorKey, false, named(was.anchors, old.anchorKey), named(next.anchors, step.anchorKey));
    difference(place, label + ' 묶음', old.sectionKey, step.sectionKey, false, named(was.sections, old.sectionKey), named(next.sections, step.sectionKey));
    difference(place, label + ' 반복', old.repeat, step.repeat, false, repeatWords(old.repeat), repeatWords(step.repeat));
    difference(place, label + ' 목표', old.goal, step.goal, false,
      old.goal ? old.goal.target + old.goal.unit : '없음', step.goal ? step.goal.target + step.goal.unit : '없음');
    if (linkStepsChanged(old.subchecks, step.subchecks)) unsupportedChange = true;
    difference(place, label + ' 하위 할 일 구성', old.subchecks.map(c => c.id), step.subchecks.map(c => c.id), false,
      old.subchecks.map(c => c.title).join(' → ') || '없음', step.subchecks.map(c => c.title).join(' → ') || '없음');
    const checks = new Map(step.subchecks.map(c => [c.id, c.title]));
    old.subchecks.forEach((c, j) => {
      if (checks.has(c.id)) difference(place, `${label} 하위 할 일 ${j + 1}`, c.title, checks.get(c.id), true);
    });
  }
  steps.forEach((s, i) => {
    if (!original.has(s.id)) difference('step/' + s.id, `${i + 1}단계 추가`, '', s.title, true);
  });
  if (!details.length) return null;
  return { changed: places.size, stepsChanged: stepsChanged || old, unsupportedChange, details, ...(old && { old: true as const }) };
}

export function linkChangeCount(was: FlowDraftV14, next: FlowDraftV14): number {
  return linkPending(was, next)?.changed ?? 0;
}

export const LINK_UPDATE_COPY = {
  pending: (n: number) => `고친 곳 ${n}개를 아직 링크로 안 보냈어요`,
  send: '고친 내용 보내기',
  confirm: (n: number) => `고친 곳 ${n}개를 같은 주소에 반영할까요?`,
  toast: '같은 주소로 보냈어요',
  sent: '고친 내용을 같은 주소로 보냈어요. 이미 가져간 사람의 일정은 그대로예요.',
  stepsChanged: '단계를 추가하거나 빼거나 다른 단계로 바꾸거나 순서를 옮기면 새 링크로 보내야 해요.',
  stepsChangedOld: '전에 만든 링크는 순서로만 단계를 구분해요. 후기가 다른 단계에 붙을 수 있어 단계 이름을 바꿀 수 없어요. 기존 링크는 그대로 열려요.',
  unsupportedChange: '같은 주소로는 글과 단계 날짜만 고쳐 보낼 수 있어요. 다른 변경은 새 링크로 보내 주세요.',
  fixedOn: (what: string) => `${what} 고친 뒤 [고친 내용 보내기]를 누르면 같은 주소로 나가요`,
  fixedOnSub: '이미 가져간 사람의 일정은 그대로예요. 남긴 후기도 그 단계에 그대로 있어요.',
} as const;
