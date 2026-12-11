// 붙여 넣은 글의 모양 읽기 (rules v2, PASTE-RULES v1 R2·R4·R5, 12/11). Only readPlanText({ rulesV2 }) calls this; with the
// rules off nothing here runs. Two pure steps before the line-by-line read:
//   readShape  — which line is the title, which lines are the preface, which line is a heading whose list becomes its
//                small checks (or the name of the numbered steps under it), which lines are the trailing prose
//   findBases  — the 기준 날 the text leans on without '이정표:' lines: names written before date phrases ('출발 2주 전'),
//                '시작 날' for 주차·Day words, a name from the title for a bare 'D-7' (결정 b, 12/11)
import { normalizeDates, type CleanLine } from './clean-line';
import { nearName } from './near-name';
import { firstWeekWordAt, headRepeatOf, LOOK_BACK_AFTER_RE, nameBefore, readWhen, relativePhrases, sameDayGroup } from './when';
import { READ_LIMITS, type ReadDay, type ReadGap } from './types';

export type ShapeRole = 'title' | 'preface' | 'head-step' | 'phase-head' | 'subtask' | 'prose';
export type Shape = {
  /** Line index (0-based) of the title line, and the title as it will show (marks and a 기준 날 example taken out). */
  title: number | null; titleText: string | null;
  preface: number[];
  role: Map<number, ShapeRole>;
  /** A subtask line → its heading line. */
  headOf: Map<number, number>;
  /** A heading line → the text to read for its date and title ('## 1단계: …' → '1단계: …'). */
  headText: Map<number, string>;
  /** '재료: 김치 1/4포기, 돼지고기 200g, 두부 반 모' → its comma parts as subtasks. */
  commaSubs: Map<number, string[]>;
};

type Line = CleanLine & { lineNo: number; raw: string };

const BULLET_RE = /^\s*(?:[-–—•*·▪◦‣]\s+|[☐☑✅✔□■◆◇]️?\s*|\[\s*[xX✓✔ ]?\s*\]\s*)/u;
const NUMBER_RE = /^\s*(?:\d{1,3}[.)](?!\d)\s*|\(\d{1,3}\)\s*|[①-⑳]\s*)/;
const GRAMMAR_HEAD_RE = /^(?:●\s*|#{2,}\s+)(.+)$/;
const WRAP_RE = /^(?:\[\s*(.+?)\s*\]|【\s*(.+?)\s*】|<\s*(.+?)\s*>|\*\*\s*(.+?)\s*\*\*)$/;
/** A spoken sentence, not a heading or a title-less task list: '제가 정리해 봤어요', '진짜 꿀팁이에요!' (G). */
const SENTENCE_END_RE = /(?:요|다|죠|네|까|니다)[.!?~…\s]*$|[!?]\s*$/;
const PLAN_WORD_RE = /계획|준비|체크\s*리스트|루틴|플랜|챌린지|정리|로드맵|리스트|다이어트|가이드|plan|checklist|routine|challenge|guide/i;
/** R5: a 재료·준비물 heading; the lines under it are its checks even without list marks, and never read for dates. */
// (F 12/12) the whole line is the heading word (with '(2인분)' or ':' at most): '준비물 소개' or '짐 싸기' is a step, not a heading
const MATERIAL_HEAD_RE = /^(?:재료|준비물|필요한\s*것|준비할\s*것|챙길\s*것|짐|양념|소스)(?:\s*\([^)]*\))?\s*(?:[:：].*)?$/;
/** Words that make a line a past story, never a 기준 날 ('2주 전 영상에서 말씀드린', '전날 밤 잠을 설쳤다'). */
const PAST_RE = /했다|했어요|했었|였다|었다|았다|드린|드렸|말씀|봤어요|갔어요|설쳤/;
/** Words for the birth day (or the due day) the old 생후·백일·돌 grammar counts from. */
const BIRTH_DAY_RE = /출생|태어|출산/;
const NOT_A_NAME_RE = /^(?:오늘|내일|모레|어제|그|이|저|그날|이날|당일|전날|하루|이틀|매일|매주|날|일|주|전|후|뒤|및|또는|그리고|시작|최소|최대|약|늦어도|적어도|딱|보통|날짜|기간|작성일|업데이트|수정|마감)$/;

const listKind = (l: Line): 'bullet' | 'number' | null => {
  if (BULLET_RE.test(l.raw)) return 'bullet';
  if (NUMBER_RE.test(l.raw) && !l.numberAsDate) return 'number';
  return null;
};
const indentOf = (raw: string) => { const m = /^[ \t　]*/.exec(raw)![0]; return [...m].reduce((n, ch) => n + (ch === '\t' ? 4 : 1), 0); };
/** Whether a line has a date word of its own (a base is not needed to say so). */
function hasDate(text: string, weeks: boolean): boolean {
  if (!text) return false;
  const r = readWhen(text, { milestones: [], sectionMilestoneKey: null, firstMilestoneKey: null, v2: { startKey: null, weeks } });
  return r.when.kind !== 'none' || r.when.noBase !== null || r.due !== null;
}
const titleOf = (raw: string) => {
  let t = raw.replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu, ' ').replace(/^\s*#\s+/, '').replace(/\s+/g, ' ').trim();
  const w = WRAP_RE.exec(t);
  if (w) t = (w[1] ?? w[2] ?? w[3] ?? w[4]).trim();
  return t;
};

export function readShape(raws: readonly string[], cleaned: readonly Line[], { grammar }: { grammar: boolean }): Shape {
  const shape: Shape = { title: null, titleText: null, preface: [], role: new Map(), headOf: new Map(), headText: new Map(), commaSubs: new Map() };
  if (grammar) return shape; // a Flow plan text ('이정표:' / '묶음:'): its own grammar, nothing to guess
  const n = raws.length;
  const blank = (i: number) => i >= n || !raws[i].trim();
  const content = (i: number) => !blank(i) && !cleaned[i].drop && !cleaned[i].note;

  // R4 첫 줄 = Flow 제목
  const f = raws.findIndex(r => r.trim());
  if (f >= 0 && !GRAMMAR_HEAD_RE.test(cleaned[f].text) && !listKind(cleaned[f])) {
    let g = f; while (g < n && !blank(g)) g++;
    const hasMore = raws.slice(g).some(r => r.trim());
    const block = Array.from({ length: g - f }, (_, k) => f + k);
    const t = titleOf(raws[f]);
    let isTitle = /^\s*#\s+\S/.test(raws[f]);
    let preface: number[] = [];
    if (!isTitle && hasMore && t && t.length <= 60) {
      if (block.length === 1) isTitle = true;
      else if (block.length <= 3 && block.slice(1).every(i => !listKind(cleaned[i]) && (headRepeatOf(cleaned[i].text) || SENTENCE_END_RE.test(cleaned[i].text)))) {
        isTitle = true; preface = block.slice(1);
      }
    }
    if (!isTitle && t && t.length <= 60 && !hasDate(cleaned[f].text, true) && (PLAN_WORD_RE.test(t) || /\?\s*$/.test(t))) {
      const rest = raws.map((_, i) => i).filter(i => i > f && content(i));
      if (rest.length && rest.every(i => listKind(cleaned[i]) || hasDate(cleaned[i].text, true))) isTitle = true;
    }
    if (isTitle) {
      shape.title = f; shape.titleText = t;
      shape.role.set(f, 'title');
      for (const i of preface) shape.role.set(i, 'preface');
      shape.preface = preface;
    }
  }

  // R4 묶음 머리 / R5 재료: a heading and the list under it
  for (let i = 0; i < n; i++) {
    if (shape.role.has(i) || !content(i)) continue;
    const c = cleaned[i];
    const kind = listKind(c), ind = indentOf(raws[i]);
    const gh = GRAMMAR_HEAD_RE.exec(c.text);
    const commaList = /^[^:：]{1,12}[:：]\s*(.+)$/.exec(c.text)?.[1].split(/\s*[,，、]\s*/).filter(Boolean) ?? [];
    const material = !kind && MATERIAL_HEAD_RE.test(c.text) && (c.text.length <= 25 || commaList.length >= 3);
    // the list: the lines right under it (one blank line may sit between, G), marked or deeper indented
    let j = i + 1;
    if (blank(j) && !blank(j + 1) && !kind) j++;
    const items: number[] = [];
    for (let k = j; k < n && !blank(k); k++) {
      if (shape.role.has(k)) break;
      if (cleaned[k].drop || cleaned[k].note) { items.push(k); continue; }
      const deeper = indentOf(raws[k]) > ind;
      if (material ? !GRAMMAR_HEAD_RE.test(cleaned[k].text) : (kind ? deeper && !!listKind(cleaned[k]) : (!!listKind(cleaned[k]) || deeper))) items.push(k);
      else break;
    }
    while (items.length && (cleaned[items[items.length - 1]].drop || cleaned[items[items.length - 1]].note)) items.pop();
    const listed = items.filter(k => !cleaned[k].drop && !cleaned[k].note);
    if (material) {
      if (commaList.length >= 3) { shape.role.set(i, 'head-step'); shape.headText.set(i, c.text.slice(0, c.text.search(/[:：]/)).trim()); shape.commaSubs.set(i, commaList); continue; }
      if (!listed.length) continue;
      shape.role.set(i, 'head-step'); shape.headText.set(i, c.text);
      for (const k of listed) { shape.role.set(k, 'subtask'); shape.headOf.set(k, i); }
      i = items[items.length - 1];
      continue;
    }
    if (!listed.length) continue;
    const deeperList = listed.every(k => indentOf(raws[k]) > ind);
    const short = c.text.length <= 25 && (!SENTENCE_END_RE.test(c.text) || /[:：]\s*$/.test(c.text));
    if (kind && !deeperList) continue;
    if (!kind && !gh && !deeperList && !short) continue;
    // '## 이름' over numbered lines stays a 묶음 name; '## 돌잔치 한 달 전' (a date) gives them its date like a phase heading (F 12/12)
    if (gh && !listed.every(k => listKind(cleaned[k]) === 'bullet') && !hasDate(gh[1].trim(), true)) continue;
    const first = listKind(cleaned[listed[0]]);
    const text = gh ? gh[1].trim() : (WRAP_RE.exec(c.text)?.slice(1).find(Boolean)?.trim() ?? c.text);
    // a list line with a date of its own is a step of its own (G); '1주차 동작 다시 해 보고' under 6주차 is not a date
    const own = listed.filter(k => hasDate(cleaned[k].text, false));
    if (first === 'number' && !deeperList || own.length === listed.length) {
      shape.role.set(i, 'phase-head'); shape.headText.set(i, text);
      for (const k of listed) shape.headOf.set(k, i); // they take the heading's date when they have none (plan.ts)
    } else {
      shape.role.set(i, 'head-step'); shape.headText.set(i, text);
      for (const k of listed) if (!own.includes(k)) { shape.role.set(k, 'subtask'); shape.headOf.set(k, i); }
    }
    i = items[items.length - 1];
  }

  // R4 맨 끝 줄글: after the last blank line, a block of only sentences with no date is not tasks
  let last = n - 1;
  while (last >= 0 && blank(last)) last--;
  let b = last;
  while (b >= 0 && !blank(b)) b--;
  const tail = Array.from({ length: last - b }, (_, k) => b + 1 + k);
  if (b > f && tail.length) {
    const prose = tail.filter(i => content(i));
    if (prose.length && prose.every(i => !shape.role.has(i) && !listKind(cleaned[i]) && SENTENCE_END_RE.test(cleaned[i].text) && !hasDate(cleaned[i].text, true)))
      for (const i of prose) shape.role.set(i, 'prose');
  }
  return shape;
}

export type FoundBase = { name: string; role: 'start' | 'event'; lineNo: number; example: ReadDay | null; parent: { name: string; gap: ReadGap } | null };

/** Title words → the name of a bare 'D-7' day (3절). */
const TITLE_NAMES: [RegExp, string][] = [
  [/시험/, '시험 날'], [/이사/, '이삿날'], [/출발|여행/, '출발 날'], [/결혼|예식/, '예식 날'],
  [/출산/, '출산 예정일'], [/대회|마라톤/, '대회 날'], [/발표/, '발표 날'],
];
/** 'N박 M일' with both of a pair named: the second is the first + N days (지금 있는 기준 날 사슬). */
const PAIRS: [RegExp, RegExp][] = [[/^(?:출국|출발|출발일|출국일)$/, /^(?:귀국|복귀|귀국일|입국)$/], [/^체크인$/, /^체크아웃$/], [/^입실$/, /^퇴실$/]];
const DATE_IN_TITLE_RE = /(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일|(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/;

/**
 * R2 (결정 b): the 기준 날 of a text with no '이정표:'. Names before relative phrases are counted (a same-day group, a near
 * name are one); a name with a date in the title ('(시험일: 2027년 1월 8일)') is one too, its date kept only as an example,
 * and comes out of the title. Nameless phrases ('D-7', '(8주 전)', '전날') go to the one name there is, else to the most
 * written one, else to a name from the title, else 'D-day'. 주차·Day words add '시작 날'. Three at most (READ_LIMITS).
 */
export function findBases(lines: readonly Line[], titleText: string | null, preface: readonly string[], folder: readonly { key: string; name: string }[]):
  { list: FoundBase[]; defaultName: string | null; title: string | null; noWeeks: boolean } {
  type Cand = { name: string; count: number; lineNo: number; example: ReadDay | null; declared: boolean };
  const cands: Cand[] = [];
  const same = (a: string, b: string) => a === b || !!nearName(a, b) || (sameDayGroup(a) !== null && sameDayGroup(a) === sameDayGroup(b));
  const add = (name: string, lineNo: number, example: ReadDay | null = null, declared = false) => {
    const c = cands.find(x => same(name, x.name));
    if (!c) { cands.push({ name, count: 1, lineNo, example, declared }); return; }
    c.count++;
    if (declared && !c.declared) Object.assign(c, { name, example, declared });
  };
  let title = titleText;
  // a name with a date in the title or preface: '(시험일: 2027년 1월 8일)', '출발 3/15'
  for (const [idx, t0] of [titleText ?? '', ...preface].entries()) {
    const t = normalizeDates(t0, true);
    const m = DATE_IN_TITLE_RE.exec(t);
    if (!m) continue;
    const nb = nameBefore(t.replace(/[:：]/g, ' '), m.index);
    if (!nb || NOT_A_NAME_RE.test(nb.name)) continue;
    const example: ReadDay = m[4] ? { year: null, month: +m[4], day: +m[5], weekday: null } : { year: m[1] ? +m[1] : null, month: +m[2], day: +m[3], weekday: null };
    add(nb.name, 0, example, true);
    if (idx === 0) {
      const open = t.lastIndexOf('(', nb.start);
      const from = open >= 0 && !t.slice(open, nb.start).includes(')') && t.slice(open + 1, nb.start).trim() === '' ? open : nb.start;
      let to = m.index + m[0].length;
      if (from === open) { const close = t.indexOf(')', to); if (close >= 0 && !t.slice(to, close).trim()) to = close + 1; }
      title = (t.slice(0, from) + ' ' + t.slice(to)).replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').replace(/[\s:：,·\-–]+$/, '').trim() || titleText;
    }
  }
  let unnamed = 0, unnamedD = 0, startLine = 0;
  const weekAt: number[] = [];
  // (F 12/12 holdout 2) '돌 3개월 전' in a text that says nothing of the birth day: '돌' is the 기준 날's own name (when.ts then
  // leaves out the old grammar's '돌 = 생후 12개월'); with 출생·출산 in the text or the folder the old grammar stays
  const birthNamed = BIRTH_DAY_RE.test([titleText ?? '', ...preface, ...lines.map(l => l.text ?? '')].join('\n')) || folder.some(m => BIRTH_DAY_RE.test(m.name));
  const inBracket = (s: string, at: number) => s.lastIndexOf('(', at) > s.lastIndexOf(')', at);
  for (const l of lines) {
    if (!l.text || l.note || l.drop || PAST_RE.test(l.text)) continue;
    const at = firstWeekWordAt(l.text);
    if (at >= 0) { weekAt.push(at); if (!startLine) startLine = l.lineNo; }
    const rels = relativePhrases(l.text);
    // a date phrase in brackets beside one outside them is an aside ('돌 3개월 전: 장소 예약 (주말은 7개월 전에 마감)'): no 기준 날
    const outside = rels.some(r => !inBracket(l.text, r.start));
    for (const r of rels) {
      if (outside && inBracket(l.text, r.start)) continue;
      if ((r.form === '백일' || r.form === '돌') && !birthNamed && r.phrase.length > r.form.length) { add(r.form, l.lineNo); continue; }
      if (r.form === 'hours' || ['생후', '백일', '돌'].includes(r.form)) continue;
      if (LOOK_BACK_AFTER_RE.test(l.text.slice(r.end))) continue; // '2주 전에 빌린 책' is a look back (F 12/12)
      if (r.form === 'D') { unnamedD++; continue; }
      const nb = nameBefore(l.text, r.start);
      if (nb && !NOT_A_NAME_RE.test(nb.name) && !folder.some(m => same(nb.name, m.name))) add(nb.name, l.lineNo);
      else if (!nb) unnamed++;
    }
  }
  // (F 12/12) one nameless '2주 전' in a whole text, with no 'D-N' and no name in the title, makes no 'D-day': it stays '기준 날 없음'
  const titleName = TITLE_NAMES.find(([re]) => re.test(`${titleText ?? ''} ${preface.join(' ')}`))?.[1] ?? null;
  if (!cands.length && (unnamedD || unnamed >= 2 || (unnamed && titleName)) && !folder.length) add(titleName ?? 'D-day', lines[0]?.lineNo ?? 1);
  // (F 12/12) a lone 주차·일차 word in the middle of a line ('오늘 3일차 일기') makes no '시작 날', and is not read as one
  const noWeeks = weekAt.length === 1 && weekAt[0] > 0;
  if (noWeeks) startLine = 0;
  const room = READ_LIMITS.milestones - folder.length - (startLine ? 1 : 0);
  const events = [...cands].sort((a, b) => Number(b.declared) - Number(a.declared) || b.count - a.count || a.lineNo - b.lineNo).slice(0, Math.max(0, room));
  const list: FoundBase[] = [];
  if (startLine) list.push({ name: '시작 날', role: 'start', lineNo: startLine, example: null, parent: null });
  for (const e of events) list.push({ name: e.name, role: 'event', lineNo: e.lineNo || startLine || 1, example: e.example, parent: null });
  // 'N박 M일' in the title or preface with both of a pair named: the second is the first + N days
  const nights = /(\d{1,2})\s*박\s*\d{1,2}\s*일/.exec(`${titleText ?? ''} ${preface.join(' ')}`);
  if (nights) for (const [a, b] of PAIRS) {
    const A = list.find(x => a.test(x.name.replace(/\s+/g, ''))), B = list.find(x => b.test(x.name.replace(/\s+/g, '')));
    if (A && B) B.parent = { name: A.name, gap: { months: 0, days: +nights[1] } };
  }
  return { list, defaultName: events[0]?.name ?? null, title, noWeeks };
}
