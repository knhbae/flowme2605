// Rules v2 R6 (PASTE-RULES v1, 12/11): a table pasted from Notion or Excel (tab cells) or written in Markdown ('| a | b |').
// A table is 3+ lines in a row with the same number (2+) of cells; a line whose only tabs lead it is an indent, not a row.
// A first row of column words ('주차', '할 일', '시간', '완료' …) is the header: it says what each column is, and is not a task.
// With no header, the column whose cells read as dates is the date, the longest text column the title, the rest memos.
// Each row becomes one line of text the shared reader reads ('1주차 월요일 영단어 30개 외우기'), with its memo, minutes and
// done carried beside it. A blank date cell takes the row above's (Excel merged cells); other blank cells stay blank.
// Not done: a cell broken over lines by Excel's quotes ("…") — a row with an open quote is not a row, so the table ends there.

/** `dateText`: the row's date-column words ('2027.01.04', '1주차 화요일'), '' when none. */
export type TableRow = { text: string; memo: string[]; minutes: number | null; done: boolean; dateText: string };
/** `skipped`: a total row ('합계', '소계') or a cancelled one ('취소' in the status column): not a task (G, 12/12). */
export type TableRead = { header: Set<number>; separator: Set<number>; skipped: Set<number>; rows: Map<number, TableRow> };

type Col = 'date' | 'weekday' | 'clock' | 'title' | 'memo' | 'time' | 'done' | 'number' | 'prefix' | 'skip';

const SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const HEADER_WORDS: [RegExp, Col][] = [
  [/^(?:주차|날짜|일자|언제|기간|날|date|when|week)$/i, 'date'],
  [/^(?:요일|day)$/i, 'weekday'],
  [/^(?:할\s*일|내용|단계|제목|항목|일정|task|todo|to-do|item)$/i, 'title'],
  [/^(?:메모|비고|참고|담당|금액|가격|비용|예산|수량|개수|양|분량|note|notes|memo|price|cost|qty)$/i, 'memo'],
  [/^(?:시간|소요|소요\s*시간|time|duration)$/i, 'time'],
  [/^(?:완료|체크|상태|done|check|status)$/i, 'done'],
];
// (F 12/12) not 'x': in a Korean O/X table X is 'not done'
const DONE_YES = /^(?:yes|y|o|○|v|✓|✔|✔️|☑|☑️|✅|완료|true|done)$/i;
const DONE_ANY = /^(?:yes|no|y|n|o|x|○|v|✓|✔|✔️|☑|☑️|✅|☐|□|완료|미완료|true|false|done)?$/i;
const WEEKDAY_CELL = /^([월화수목금토일])(?:요일)?$/;
const DATE_CELL = /^(?:\d{1,4}[./-]\d{1,2}(?:[./-]\d{1,2})?|\d{1,2}월\s*\d{1,2}일|\d+\s*주\s*차|week\s*\d+|day\s*\d+|\d+\s*일\s*차|D\s*[-+]\s*\d+|D-?day|.*\d+\s*(?:일|주|개월|달)\s*(?:전|뒤|후)(?:까지)?)$/i;
const TIME_CELL = /^(?:약\s*)?\d+(?:\.\d+)?\s*(?:분|시간(?:\s*\d+\s*분)?|시간\s*반|min|h)$/i;
const NUMBER_CELL = /^\d{1,3}[.)]?$/;
const CLOCK_CELL = /^(?:오전|오후)?\s*\d{1,2}:\d{2}(?::\d{2})?$/;
const TOTAL_CELL = /^(?:합계|총계|소계|총합|합|total|sum|subtotal)$/i;
const CANCELLED_CELL = /^(?:취소|취소됨|cancel(?:l?ed)?|삭제)$/i;

/** A row's cells. `inTable`: the row continues a table, so a line whose only tabs lead it is a row with blank first cells. */
function cellsOf(raw: string, inTable = false): string[] | null {
  if (/^\s*\|.*\|\s*$/.test(raw)) return raw.trim().slice(1, -1).split('|').map(s => s.trim());
  if (!raw.includes('\t') || (!inTable && !raw.replace(/^\t+/, '').includes('\t'))) return null; // only leading tabs: an indent
  if ((raw.match(/"/g)?.length ?? 0) % 2) return null; // a cell broken over lines (not read yet)
  return raw.split('\t').map(s => s.trim().replace(/^"(.*)"$/s, '$1'));
}

function minutesOf(cell: string): number | null {
  const x = /^(?:약\s*)?(\d+(?:\.\d+)?)\s*(분|min|시간|h)(?:\s*(\d+)\s*분|\s*(반))?$/i.exec(cell.trim());
  if (!x) return null;
  const n = Number(x[1]);
  const m = /^(?:분|min)$/i.test(x[2]) ? n : n * 60 + (x[3] ? Number(x[3]) : x[4] ? 30 : 0);
  return m > 0 && m <= 24 * 60 ? Math.round(m) : null;
}

/** The tables in a text. Only for rules v2; nothing here runs when they are off. */
export function readTables(raws: readonly string[]): TableRead {
  const out: TableRead = { header: new Set(), separator: new Set(), skipped: new Set(), rows: new Map() };
  let i = 0;
  while (i < raws.length) {
    const first = cellsOf(raws[i]);
    if (!first || first.length < 2) { i++; continue; }
    let j = i + 1;
    while (j < raws.length) {
      if (SEPARATOR_RE.test(raws[j])) { j++; continue; }
      const c = cellsOf(raws[j], true);
      if (!c || c.length !== first.length) break;
      j++;
    }
    const idx = [...Array(j - i).keys()].map(k => i + k);
    const body = idx.filter(k => !SEPARATOR_RE.test(raws[k]));
    if (body.length >= 3) readOne(idx, raws, out);
    i = Math.max(j, i + 1);
  }
  return out;
}

function readOne(idx: number[], raws: readonly string[], out: TableRead) {
  for (const k of idx) if (SEPARATOR_RE.test(raws[k])) out.separator.add(k);
  const lines = idx.filter(k => !out.separator.has(k));
  const grid = lines.map(k => cellsOf(raws[k], true)!);
  const width = grid[0].length;
  const head = grid[0].map(h => HEADER_WORDS.find(([re]) => re.test(h.replace(/\s+/g, ' ').trim()))?.[1] ?? null);
  const hasHeader = head.some(Boolean);
  const data = hasHeader ? grid.slice(1) : grid;
  const dataLines = hasHeader ? lines.slice(1) : lines;
  if (hasHeader) out.header.add(lines[0]);
  const column = (c: number) => data.map(r => r[c]).filter(Boolean);
  const all = (c: number, re: RegExp) => column(c).length > 0 && column(c).every(v => re.test(v));
  const cols: Col[] = [];
  for (let c = 0; c < width; c++) {
    const h = head[c];
    if (all(c, NUMBER_CELL) && h !== 'time' && h !== 'done' && h !== 'memo') cols.push('number'); // a row-number column is left out
    // the cells say more than the header word: '시간' holding 09:00 is the time of day, holding 1주차 a date (G)
    else if ((h === 'time' || h === 'date' || !h) && all(c, CLOCK_CELL)) cols.push('clock');
    else if (h === 'time' && all(c, DATE_CELL)) cols.push('date');
    else if (h === 'date' && !column(c).some(v => DATE_CELL.test(v) || WEEKDAY_CELL.test(v))) cols.push('prefix'); // a '날짜' column of words
    else if (h) cols.push(h);
    else if (!column(c).length) cols.push('skip');
    else if (all(c, WEEKDAY_CELL)) cols.push('weekday');
    else if (all(c, DATE_CELL)) cols.push('date');
    else if (all(c, TIME_CELL)) cols.push('time');
    else if (all(c, DONE_ANY) && column(c).some(v => DONE_YES.test(v)) && column(c).every(v => v.length <= 3)) cols.push('done');
    else cols.push(hasHeader ? 'prefix' : 'memo');
  }
  // the title: the header's 할 일 column, else (no header) the first text column ('여권⇥필수⇥유효기간 6개월 이상 확인': 여권, G
  // 12/12 — the longest is usually the note); with a header and no 할 일 word, the first role-less column; two title columns →
  // the second is a memo
  const titles = cols.map((t, c) => t === 'title' ? c : -1).filter(c => c >= 0);
  if (!titles.length) {
    const cand = cols.map((t, c) => (t === 'memo' && !hasHeader) || t === 'prefix' ? c : -1).filter(c => c >= 0);
    if (cand.length) cols[cand[0]] = 'title';
  } else for (const c of titles.slice(1)) cols[c] = 'memo';
  const carry: (string | undefined)[] = [];
  data.forEach((row, r) => {
    // a total row and a cancelled row are not tasks, and their blank date cells take nothing
    if (row.some((v, c) => TOTAL_CELL.test(v) && cols[c] !== 'memo') || row.some((v, c) => cols[c] === 'done' && CANCELLED_CELL.test(v))) {
      out.skipped.add(dataLines[r]);
      return;
    }
    const cell = (c: number) => {
      const v = row[c] ?? '';
      if (v || (cols[c] !== 'date' && cols[c] !== 'weekday')) return v;
      // a merged weekday cell follows its date: a row with a 주차 of its own does not take the row above's 요일 (F 12/12)
      if (cols[c] === 'weekday' && cols.some((t, k) => t === 'date' && row[k])) return '';
      return r > 0 ? carry[c] ?? '' : ''; // a merged date cell comes over blank: it takes the row above's
    };
    row.forEach((_, c) => { if (row[c]) carry[c] = row[c]; });
    const parts = { date: [] as string[], clock: [] as string[], prefix: [] as string[], title: [] as string[], memo: [] as string[] };
    let minutes: number | null = null, done = false;
    for (let c = 0; c < width; c++) {
      const v = cell(c);
      if (!v) continue;
      switch (cols[c]) {
        case 'date': parts.date.push(v); break;
        case 'weekday': { const w = WEEKDAY_CELL.exec(v); parts.date.push(w ? `${w[1]}요일` : v); break; }
        case 'clock': parts.clock.push(v.replace(/^(.*\d{1,2}:\d{2}):00$/, '$1')); break; // Excel's 09:00:00 → 09:00
        case 'title': parts.title.push(v); break;
        case 'prefix': parts.prefix.push(v); break;
        case 'memo': parts.memo.push(v); break;
        case 'time': minutes = minutesOf(v); if (minutes === null) parts.memo.push(v); break;
        case 'done': done = DONE_YES.test(v); break;
        default: break;
      }
    }
    // the clock goes right after the date words, where the shared reader takes it as the time ('12/24 09:00 장보기')
    const text = [...parts.date, ...parts.clock, ...parts.prefix, ...parts.title].join(' ').trim();
    if (!text && !parts.memo.length) return;
    out.rows.set(dataLines[r], { text: text || parts.memo.shift()!, memo: parts.memo, minutes, done, dateText: parts.date.join(' ') });
  });
}
