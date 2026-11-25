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

const SOURCE_WORD: Record<string, string> = { official: '공식 자료', permission: '허락받은 자료', mine: '' };
/** A link the page may show: http(s) only, no user name or password in it. */
function safeLink(url: string): string | null {
  try { const u = new URL(url); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : null; } catch { return null; }
}
/**
 * A published Flow that carries its plan text (20261124100000): the page words from the Flow itself. Who wrote it is the
 * author's name, whatever kind of source they cited (Codex review 11/24 P2: an author may pick 공식 자료 for a document
 * they quote); the cited source goes to 출처와 주의 with its link.
 */
export function flowInfo(flow: { flowId: string; summary: string; authorLabel: string; source: { kind: string; label: string; url: string };
  page?: { check: string; warn: string; where: string; left: string; checkedOn: string | null; cover: { kind: CoverKind; label: string } | null } | null }, tried = 0): PublicInfo {
  const p = flow.page ?? undefined;
  const author = flow.authorLabel.trim();
  const trust = author === 'FlowMe' ? 'FlowMe가 정리' : author ? author + ' 정리' : '작성자 표시 안 함';
  const url = flow.source.kind !== 'mine' && flow.source.url ? safeLink(flow.source.url) : null;
  const cited = flow.source.kind !== 'mine' && (flow.source.label || url) ? { label: [SOURCE_WORD[flow.source.kind], flow.source.label].filter(Boolean).join(' · ') || '원문', url } : null;
  return { id: flow.flowId, tried, line: flow.summary, trust, check: p?.check ?? '', anchorShort: '', cover: p?.cover ?? null,
    source: { warn: p?.warn ?? '', where: p?.where || (cited ? '' : '만든 사람이 정리한 Flow예요.'), left: p?.left ?? '', checked: p?.checkedOn ? '확인 날짜 ' + p.checkedOn : '', cited } };
}

export function exampleInfo(item: { id: string; desc: string }, tried = 0): PublicInfo {
  const own = EXAMPLES[item.id];
  if (own) return { id: item.id, tried, ...own };
  return { id: item.id, tried, line: item.desc, trust: 'FlowMe가 정리', check: '', anchorShort: '', cover: null,
    source: { warn: '', where: 'FlowMe가 정리한 Flow예요.', left: '', checked: '' } };
}
