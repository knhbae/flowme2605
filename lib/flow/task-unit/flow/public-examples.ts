/**
 * 공개 Flow v4.2 on FlowMe's own example plans (개발 전용 경로 /alpha/f/example/<id>, 11/24 총괄): the page's own words
 * for the four examples of the mockup (PUB in public-flow-page-v4.2.html). Any other example gets its one-liner and no
 * check, cover or count. 해 본 사람 is not invented here: it is 0 (hidden) unless the dev route is given one to lay out.
 */
import type { CoverKind, PublicInfo } from './public-plan';

type Own = Omit<PublicInfo, 'id' | 'tried'>;
const EXAMPLES: Record<string, Own> = {
  'C-01': {
    line: '입학식 날에 맞춰 석 달 전부터 하나씩 챙겨요', trust: 'FlowMe가 정리', check: '학교별 확인 필요', anchorShort: '입학',
    cover: { kind: 'bag', label: '책가방과 실내화' },
    source: {
      warn: '학교마다 예비소집 날짜와 서류가 달라요. 정확한 기준은 배정 학교와 교육청 공지에서 다시 확인하세요.',
      where: '확인할 곳: 배정 학교 안내문, 교육청 공지, 정부24(취학통지서), 의료기관·보건소(예방접종)',
      left: '남은 확인: 학교별 예비소집 날짜와 건강 서류, 지역별 입학준비금 지원액·접수일, 돌봄 서류',
      checked: '확인 날짜 2026-11-23',
    },
  },
  'v6-walk3': {
    line: '일주일에 세 번, 30분부터 천천히 늘려 가요', trust: 'FlowMe가 정리', check: '', anchorShort: '',
    cover: { kind: 'walk', label: '운동화와 산책길' },
    source: { warn: '몸 상태에 맞게 시간과 속도를 줄여도 돼요. 아프거나 숨이 너무 차면 쉬세요.', where: 'FlowMe가 정리한 일반적인 걷기 습관이에요. 따로 확인할 사실은 없어요.', left: '', checked: '' },
  },
  'C-21': {
    line: '계절 점검과 보험·검사 날짜를 한 해에 모아요', trust: 'FlowMe가 정리', check: '차량별 확인 필요', anchorShort: '',
    cover: { kind: 'car', label: '자동차와 공구' },
    source: {
      warn: '검사 대상과 기간은 차종·차령·지역에 따라 달라요. 한국교통안전공단에서 내 차 기준을 다시 확인하세요.',
      where: '확인할 곳: 한국교통안전공단(검사 대상·기간), 내 자동차 보험사(만기일)', left: '', checked: '확인 날짜 2026-11-23',
    },
  },
  'v6-move': {
    line: '날짜 없이 순서대로, 비용과 주의할 점까지 챙겨요', trust: 'FlowMe가 정리', check: '', anchorShort: '',
    cover: { kind: 'box', label: '이삿짐 상자' },
    source: { warn: '업체마다 견적에 들어가는 항목이 달라요. 계약 전에 견적서에서 다시 확인하세요.', where: 'FlowMe가 정리한 일반적인 이사 순서예요.', left: '', checked: '' },
  },
};

/**
 * PUT CONNECTION (dev route): what 넣기 keeps on this device for the app to put in — the example and the visitor's
 * choices, not the plan text (the app has the same catalog). The app side that reads it is the next change.
 */
export const EXAMPLE_PUT_KEY = 'flowme-public-put/v1';
/** id: the example's catalog id, or a published Flow's flowId (then versionId names the version whose plan text was shown). */
export type ExamplePut = { v: 1; id: string; versionId?: string; anchorDate: string | null; on: string[]; picks: Record<string, string>; folderName: string; at: number };
export function keepExamplePut(storage: Pick<Storage, 'setItem'>, put: { id: string; anchorDate: string | null; selection: { on: readonly string[]; picks: Readonly<Record<string, string>> }; request: { folderName: string } },
  at = Date.now(), versionId?: string): ExamplePut {
  const kept: ExamplePut = { v: 1, id: put.id, ...(versionId ? { versionId } : {}), anchorDate: put.anchorDate, on: [...put.selection.on], picks: { ...put.selection.picks }, folderName: put.request.folderName, at };
  storage.setItem(EXAMPLE_PUT_KEY, JSON.stringify(kept));
  return kept;
}

/** A published Flow that carries its plan text (20261124100000): the page words from the Flow itself. */
export function flowInfo(flow: { flowId: string; summary: string; authorLabel: string; source: { kind: string; label: string; url: string };
  page?: { check: string; warn: string; where: string; left: string; checkedOn: string | null; cover: { kind: CoverKind; label: string } | null } }, tried = 0): PublicInfo {
  const p = flow.page;
  const trust = flow.source.kind === 'official' ? 'FlowMe가 정리' : flow.authorLabel ? flow.authorLabel + ' 정리' : '직접 만든 계획';
  const where = p?.where || (flow.source.label ? '출처: ' + flow.source.label : '');
  return { id: flow.flowId, tried, line: flow.summary, trust, check: p?.check ?? '', anchorShort: '', cover: p?.cover ?? null,
    source: { warn: p?.warn ?? '', where: where || '만든 사람이 정리한 계획이에요.', left: p?.left ?? '', checked: p?.checkedOn ? '확인 날짜 ' + p.checkedOn : '' } };
}

export function exampleInfo(item: { id: string; desc: string }, tried = 0): PublicInfo {
  const own = EXAMPLES[item.id];
  if (own) return { id: item.id, tried, ...own };
  return { id: item.id, tried, line: item.desc, trust: 'FlowMe가 정리', check: '', anchorShort: '', cover: null,
    source: { warn: '', where: 'FlowMe가 정리한 계획이에요.', left: '', checked: '' } };
}
