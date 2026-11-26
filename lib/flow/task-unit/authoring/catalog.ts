/**
 * 계획 만들기 v6.2 examples: the 96 FlowMe-written plans of content/FLOW-CONTENT-v3-20261123.json (11/23: task titles
 * about 20 characters, the cut words kept as "메모:" lines; fact-check notes kept in `check`) plus the mockup's 3 hand-written
 * ones, in catalog-v62.json. Search reads titles, fields, one-liners and the plan text,
 * with everyday words folded together (주 3회 ↔ 일주일에 세 번, 한 달 ↔ 4주, 해마다 ↔ 매년).
 */
export type CatalogItem = {
  id: string;
  cat: string;
  kind: string;
  title: string;
  desc: string;
  /** Non-empty when part of the content still waits for a fact check. */
  check: string;
  text: string;
  /** Official FlowMe example (shown with "공식" badge and "공식 N" filter once verified and added). */
  official?: boolean;
};

/** Total bundled catalog examples (kept in sync with catalog-v62.json so the folder list does not load the JSON). */
export const CATALOG_COUNT = 99;

/** Filter key for official examples in the Flow hub screen. */
export const OFFICIAL_FILTER = '__official__';

export const FEATURED_IDS = ['C-01', 'v6-walk3', 'C-21', 'v6-move'] as const;

export const CATEGORIES = [
  '가족·육아', '운동·건강 습관', '매년 돌아오는 일', '집·생활', '일·공부', '커리어', '돈', '취미·배움', '여행·나들이', '반려동물', '행사', '생활 행정',
] as const;

const NUMBER_WORDS: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7 };

/** Folds everyday wordings of the same plan words into one form so either finds the other. */
export function canonSearch(input: string): string {
  let s = ' ' + input.toLowerCase().replace(/\s+/g, ' ') + ' ';
  s = s.replace(/일주일에\s*(한|두|세|네|다섯|여섯|일곱|\d)\s*(?:번|회)|(?:매주|주)\s*(한|두|세|네|다섯|여섯|일곱)\s*번|(?:매주|주)\s*(\d)\s*(?:번|회)/g,
    (_m, a: string | undefined, b: string | undefined, c: string | undefined) => {
      const w = a ?? b ?? c ?? '';
      const n = /\d/.test(w) ? Number(w) : NUMBER_WORDS[w];
      return n >= 7 ? ' 매일 ' : ' 주' + n + '회 ';
    });
  s = s.replace(/날마다|매일매일|하루도\s*빠짐없이/g, ' 매일 ');
  s = s.replace(/(\d+)\s*주\s*(?:간|동안)/g, ' $1주 ');
  s = s.replace(/(?<![\d가-힣])(?:한|1)\s*(?:달|개월)|(?<!\d)4\s*주(?![가-힣\d])/g, ' 한달 ');
  s = s.replace(/(?<![\d가-힣])(?:두|2)\s*(?:달|개월)|(?<!\d)8\s*주(?![가-힣\d])/g, ' 두달 ');
  s = s.replace(/(?<![\d가-힣])(?:세|석|3)\s*(?:달|개월)|(?<!\d)12\s*주(?![가-힣\d])/g, ' 석달 ');
  s = s.replace(/반\s*년|(?<!\d)6\s*(?:달|개월)/g, ' 반년 ');
  s = s.replace(/해마다|매해|연간|(?:일|1)\s*년\s*마다/g, ' 매년 ');
  return s.replace(/\s+/g, ' ').trim();
}

export type CatalogIndex = { items: readonly CatalogItem[]; head: Map<string, string>; hay: Map<string, string> };

export function indexCatalog(items: readonly CatalogItem[]): CatalogIndex {
  const head = new Map<string, string>(), hay = new Map<string, string>();
  for (const item of items) {
    head.set(item.id, canonSearch(item.title + ' ' + item.desc));
    hay.set(item.id, canonSearch(item.title + ' ' + item.cat + ' ' + item.desc + ' ' + item.text));
  }
  return { items, head, hay };
}

/** Official examples (items explicitly marked `official: true`). */
export function officialItems(items: readonly CatalogItem[]): CatalogItem[] {
  return items.filter((x) => x.official === true);
}

/** Examples matching every word of `query` (title and one-liner matches first), optionally within one field or official set. */
export function searchCatalog(index: CatalogIndex, query: string, cat?: string | null): CatalogItem[] {
  const pool = cat === OFFICIAL_FILTER
    ? index.items.filter((x) => x.official === true)
    : cat ? index.items.filter((x) => x.cat === cat) : index.items;
  const q = canonSearch(query);
  const terms = q.split(' ').filter(Boolean);
  if (!terms.length) return [...pool];
  const scored = pool
    .filter((x) => { const h = index.hay.get(x.id) ?? ''; return terms.every((t) => h.includes(t)); })
    .map((x, order) => {
      const head = index.head.get(x.id) ?? '';
      const title = canonSearch(x.title);
      const score = (terms.every((t) => head.includes(t)) ? 2 : 0) + (title.includes(q) ? 2 : 0);
      return { x, score, order };
    });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.map((s) => s.x);
}

export function featured(items: readonly CatalogItem[]): CatalogItem[] {
  return FEATURED_IDS.map((id) => items.find((x) => x.id === id)).filter((x): x is CatalogItem => !!x);
}

/** Loads the examples on demand, so accounts that never open 계획 만들기 do not download them. */
export async function loadCatalog(): Promise<CatalogItem[]> {
  const mod = await import('./catalog-v62.json');
  return (mod.default ?? mod) as CatalogItem[];
}
