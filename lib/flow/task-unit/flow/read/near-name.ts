// 비슷한 이름 (BATCH-PLAN §11; TECH-DESIGN §2-1 `near-name`). Only three differences match a milestone name:
// spacing ('출산예정일' = '출산 예정일', counted as the same name), the final consonant ('이사' ~ '이삿날'), and a '일·날'
// tail ('시험' ~ '시험일'). A different syllable ('귀국' / '출국일') or a first word ('출산' / '출산 예정일') never matches
// (the simulator's 'syllable' and 'first-word' were dropped on purpose).

export type NearHow = 'space' | 'tail' | 'final';

const isSyl = (c: number) => c >= 0xac00 && c <= 0xd7a3;
const noFinal = (ch: string) => { const c = ch.charCodeAt(0); return isSyl(c) ? String.fromCharCode(c - ((c - 0xac00) % 28)) : ch; };
const sylls = (s: string) => [...s];
/** Name without a '일'/'날' tail, when at least two syllables stay. */
const stem = (s: string) => { const t = s.replace(/[일날]$/, ''); return sylls(t).length >= 2 ? t : s; };
/** Same length; exactly one syllable differs and only by its final consonant. */
function finalOnly(a: string, b: string): boolean {
  const A = sylls(a), B = sylls(b);
  if (A.length !== B.length) return false;
  const diff = A.map((_, i) => i).filter(i => A[i] !== B[i]);
  return diff.length === 1 && noFinal(A[diff[0]]) === noFinal(B[diff[0]]);
}
/** The word as written before a date phrase, without a particle or an opening bracket. */
export function nameToken(token: string): string {
  return (token || '').replace(/^[(\[{'"“‘]+/, '').replace(/(의|에서|부터|까지|에|은|는|이|가|을|를)$/, '');
}

export function nearName(token: string, name: string): NearHow | null {
  const tok = nameToken(token).replace(/\s+/g, '');
  const nm = (name || '').replace(/\s+/g, '');
  if (sylls(tok).length < 2 || sylls(nm).length < 2) return null;
  if (tok === nm) return 'space';
  const ts = stem(tok), ns = stem(nm);
  if (ts === ns || tok === ns || ts === nm) return 'tail';
  if (finalOnly(tok, nm) || finalOnly(ts, ns) || finalOnly(tok, ns) || finalOnly(ts, nm)) return 'final';
  return null;
}

/** The first milestone the token matches, exact (spacing) first, then tail, then final consonant. */
export function nearMilestone<M extends { name: string }>(token: string, list: readonly M[]): { m: M; how: NearHow } | null {
  for (const how of ['space', 'tail', 'final'] as const) {
    const m = list.find(x => nearName(token, x.name) === how);
    if (m) return { m, how };
  }
  return null;
}
