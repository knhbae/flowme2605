// S3a 음력 엔진 · KASI 대조 (REPEAT-WIDE-PLAN-v2 §3-3, §4). The real kor-lunar table (loaded through repeat/lunar-loader.ts,
// the only importer) against published dates. Two kinds of expected values, kept apart:
//
// [KASI] — 한국천문연구원 천문우주지식정보 「달력자료」 pages, https://astro.kasi.re.kr/life/post/calendarData?search_year=YYYY for
//          2025, 2026, 2027, 2028 (read 2026-12-04): the solar day of each lunar month's 1st day, 대(30)/소(29), and the
//          부처님오신날·추석 holiday dates. (The page itself says the official text is the 월력요항; the values are KASI's.)
// [CROSS] — years the page does not list (2029~2035, 2050). Expected values were written down beforehand and match BOTH
//          kor-lunar and an independent computation, ICU's dangi (Korean) calendar shipped with Node 24.22.1 (ICU 78.3):
//          every solar day 2025-01-01..2050-12-31 (9,496 days) gives the same lunar month/day/윤달 in both (0 differences).
//          These are cross-checked, not read from a KASI page.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { addDays, daysBetween } from '../compute/dates';
import type { TuRepeat, TuRepeatRule } from '../model/types';
import { lastOccurrence, nextOccurrence, occurrenceCountThrough, occurrencesBetween } from './engine';
import { LUNAR_LAST_DAY, LUNAR_WRITE, lunarAvailable, lunarDaysBetween, resolveLunarDay, setLunarConverter, type LunarRule } from './lunar';
import { hasLunarRepeat, korLunarConverter, loadLunar, onLunarLoaded, type KorLunarModule } from './lunar-loader';

const rule = (month: number, month_day: number, leap = false): LunarRule =>
  ({ freq: 'yearly', calendar: 'lunar', month, month_day, ...(leap ? { leap: true as const } : {}) }) as LunarRule;
function solar(year: number, month: number, day: number, leap = false): string {
  const r = resolveLunarDay(rule(month, day, leap), year);
  assert.equal(r.kind, 'day', `lunar ${year} ${leap ? '윤' : ''}${month}/${day}: ${JSON.stringify(r)}`);
  return (r as { date: string }).date;
}
function series(r: TuRepeatRule, start: string): TuRepeat {
  return { id: 'rep-lunar', title: '음력', rule: r, start_date: start, ends: { kind: 'none' }, stopped_on: null, deleted_at: null, folder_id: null,
    memo: null, time: null, checklist: [], notify_off: false, seq: 1, created_at: '', updated_at: '', ext: {}, delete_batch: null, origin: null,
    groups: {}, prev_repeat_id: null } as TuRepeat;
}

// [KASI] lunar month → solar day of its 1st, and 대/소. 'L6' = 윤6월.
const KASI_MONTHS: Record<number, [string, string, '대' | '소'][]> = {
  2025: [['1', '2025-01-29', '대'], ['2', '2025-02-28', '소'], ['3', '2025-03-29', '대'], ['4', '2025-04-28', '소'], ['5', '2025-05-27', '소'],
    ['6', '2025-06-25', '대'], ['L6', '2025-07-25', '소'], ['7', '2025-08-23', '대'], ['8', '2025-09-22', '소'], ['9', '2025-10-21', '대'],
    ['10', '2025-11-20', '대'], ['11', '2025-12-20', '대'], ['12', '2026-01-19', '소']],
  2026: [['1', '2026-02-17', '대'], ['2', '2026-03-19', '소'], ['3', '2026-04-17', '대'], ['4', '2026-05-17', '소'], ['5', '2026-06-15', '소'],
    ['6', '2026-07-14', '대'], ['7', '2026-08-13', '소'], ['8', '2026-09-11', '대'], ['9', '2026-10-11', '소'], ['10', '2026-11-09', '대'],
    ['11', '2026-12-09', '대'], ['12', '2027-01-08', '대']],
  2027: [['1', '2027-02-07', '소'], ['2', '2027-03-08', '대'], ['3', '2027-04-07', '소'], ['4', '2027-05-06', '대'], ['5', '2027-06-05', '소'],
    ['6', '2027-07-04', '소'], ['7', '2027-08-02', '대'], ['8', '2027-09-01', '소'], ['9', '2027-09-30', '소'], ['10', '2027-10-29', '대'],
    ['11', '2027-11-28', '대'], ['12', '2027-12-28', '대']],
  2028: [['1', '2028-01-27', '소'], ['2', '2028-02-25', '대'], ['3', '2028-03-26', '대'], ['4', '2028-04-25', '소'], ['5', '2028-05-24', '대'],
    ['L5', '2028-06-23', '소'], ['6', '2028-07-22', '소'], ['7', '2028-08-20', '대'], ['8', '2028-09-19', '소'], ['9', '2028-10-18', '소'],
    ['10', '2028-11-16', '대'], ['11', '2028-12-16', '대'], ['12', '2029-01-15', '소']],
};
// [KASI] 2025~2028 and [CROSS] 2029~2035: 설날 (1/1), 부처님오신날 (4/8), 추석 (8/15).
const HOLIDAYS: [number, string, string, string, 'KASI' | 'CROSS'][] = [
  [2025, '2025-01-29', '2025-05-05', '2025-10-06', 'KASI'],
  [2026, '2026-02-17', '2026-05-24', '2026-09-25', 'KASI'],
  [2027, '2027-02-07', '2027-05-13', '2027-09-15', 'KASI'],
  [2028, '2028-01-27', '2028-05-02', '2028-10-03', 'KASI'],
  [2029, '2029-02-13', '2029-05-20', '2029-09-22', 'CROSS'],
  [2030, '2030-02-03', '2030-05-09', '2030-09-12', 'CROSS'],
  [2031, '2031-01-23', '2031-05-28', '2031-10-01', 'CROSS'],
  [2032, '2032-02-11', '2032-05-16', '2032-09-19', 'CROSS'],
  [2033, '2033-01-31', '2033-05-06', '2033-09-08', 'CROSS'],
  [2034, '2034-02-19', '2034-05-25', '2034-09-27', 'CROSS'],
  [2035, '2035-02-08', '2035-05-15', '2035-09-16', 'CROSS'],
];

let cases = 0;
const tally = { KASI: 0, CROSS: 0 };
const count = (kind: 'KASI' | 'CROSS', n = 1) => { tally[kind] += n; cases += n; };

test('before the table loads: no day, no throw, and the engine asks the loader to load', async () => {
  assert.equal(lunarAvailable(), false);
  const birthday = series(rule(3, 5), '2026-12-04');
  assert.deepEqual(occurrencesBetween(birthday, '2026-12-04', '2030-12-31'), [], 'shows nothing rather than a guessed day');
  assert.equal(nextOccurrence(birthday, '2026-12-04'), null);
  assert.deepEqual(resolveLunarDay(rule(3, 5), 2027), { kind: 'not-loaded' });
  // The engine's request started the load (lunar-loader registered itself); wait for it.
  // No explicit loadLunar() here: the load must come from the engine's request alone.
  const loaded = new Promise<void>(resolve => { const off = onLunarLoaded(() => { off(); resolve(); }); });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([loaded, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('engine did not start the load')), 10_000); })]);
  clearTimeout(timer);
  await loadLunar();
  assert.equal(lunarAvailable(), true);
});

test('[KASI] every lunar month 2025~2028: 1st day and 대/소 (30th, or the 29th for a 30 in a 29-day month)', () => {
  for (const [year, months] of Object.entries(KASI_MONTHS)) {
    const y = Number(year);
    months.forEach(([m, first, size], i) => {
      const leap = m.startsWith('L'), month = Number(m.replace('L', ''));
      assert.equal(solar(y, month, 1, leap), first, `${y} ${m}/1`);
      // The published 대/소 agrees with the next month's published 1st day (the table is self-consistent)…
      const next = months[i + 1]?.[1] ?? KASI_MONTHS[y + 1]?.[0][1];
      if (next) assert.equal(daysBetween(first, next), size === '대' ? 30 : 29, `${y} ${m} length`);
      // …and the engine's 30th: the real 30th in a 대 month, the 29th in a 소 month.
      const r = resolveLunarDay(rule(month, 30, leap), y);
      assert.deepEqual(r, { kind: 'day', date: addDays(first, size === '대' ? 29 : 28), leap, day: size === '대' ? 30 : 29 }, `${y} ${m}/30`);
      count('KASI', 2);
    });
  }
});

test('설날 · 부처님오신날 · 추석 2025~2035 (33): [KASI] 2025~2028, [CROSS] 2029~2035', () => {
  for (const [y, seollal, buddha, chuseok, src] of HOLIDAYS) {
    assert.equal(solar(y, 1, 1), seollal, `${y} 설날`);
    assert.equal(solar(y, 4, 8), buddha, `${y} 부처님오신날`);
    assert.equal(solar(y, 8, 15), chuseok, `${y} 추석`);
    count(src, 3);
  }
  // The engine lists the same days for a yearly lunar series (설날 rule, 2026~2035).
  assert.deepEqual(occurrencesBetween(series(rule(1, 1), '2026-01-01'), '2026-01-01', '2035-12-31'), HOLIDAYS.slice(1).map(h => h[1]));
});

test('윤달: 2025 윤6월, 2028 윤5월 [KASI]; 2031 윤3월, 2033 윤11월 [CROSS]; a 윤달 date in a year without it falls back to the ordinary month', () => {
  // [KASI] a leap rule uses the 윤달 when the year has it.
  assert.deepEqual(resolveLunarDay(rule(6, 1, true), 2025), { kind: 'day', date: '2025-07-25', leap: true, day: 1 });
  assert.deepEqual(resolveLunarDay(rule(5, 1, true), 2028), { kind: 'day', date: '2028-06-23', leap: true, day: 1 });
  // [KASI] leap 30th in a 29-day 윤달 → its 29th (2025 윤6월 소, 2028 윤5월 소).
  assert.deepEqual(resolveLunarDay(rule(6, 30, true), 2025), { kind: 'day', date: '2025-08-22', leap: true, day: 29 });
  assert.deepEqual(resolveLunarDay(rule(5, 30, true), 2028), { kind: 'day', date: '2028-07-21', leap: true, day: 29 });
  // [KASI] normal-month fallback: 2026 and 2027 have no 윤달 → the ordinary month's same day.
  assert.deepEqual(resolveLunarDay(rule(6, 1, true), 2026), { kind: 'day', date: '2026-07-14', leap: false, day: 1 });
  assert.deepEqual(resolveLunarDay(rule(5, 1, true), 2027), { kind: 'day', date: '2027-06-05', leap: false, day: 1 });
  // [KASI] a 윤6월 rule in 2028 (윤5월 year) → ordinary 6월.
  assert.deepEqual(resolveLunarDay(rule(6, 1, true), 2028), { kind: 'day', date: '2028-07-22', leap: false, day: 1 });
  count('KASI', 7);
  // [CROSS] 2031 윤3월 (29 days) and 2033 윤11월 (29 days).
  assert.equal(solar(2031, 3, 1), '2031-03-23');
  assert.equal(solar(2031, 3, 1, true), '2031-04-22');
  assert.equal(solar(2031, 4, 1), '2031-05-21');
  assert.deepEqual(resolveLunarDay(rule(3, 30, true), 2031), { kind: 'day', date: '2031-05-20', leap: true, day: 29 });
  assert.equal(solar(2033, 11, 1), '2033-11-22');
  assert.equal(solar(2033, 11, 1, true), '2033-12-22');
  assert.equal(solar(2033, 12, 1), '2034-01-20');
  // A 윤11월 day that lands in the next solar year, and its clamped 30th.
  assert.equal(solar(2033, 11, 15, true), '2034-01-05');
  assert.deepEqual(resolveLunarDay(rule(11, 30, true), 2033), { kind: 'day', date: '2034-01-19', leap: true, day: 29 });
  // [CROSS] fallback in the years around them.
  assert.deepEqual(resolveLunarDay(rule(3, 1, true), 2032), { kind: 'day', date: solar(2032, 3, 1), leap: false, day: 1 });
  assert.deepEqual(resolveLunarDay(rule(11, 1, true), 2034), { kind: 'day', date: solar(2034, 11, 1), leap: false, day: 1 });
  count('CROSS', 11);
  // A leap series over the years: 윤달 only where it exists (2025 윤6), else the ordinary 6월.
  assert.deepEqual(occurrencesBetween(series(rule(6, 1, true), '2025-01-01'), '2025-01-01', '2027-12-31'),
    ['2025-07-25', '2026-07-14', '2027-07-04']);
});

test('음력 12월 말일: the day lands in the next solar year and shows there [KASI]', () => {
  // 2025 12월 소 (from 2026-01-19): a 30 shows on the 29th = the day before 설날 2026.
  assert.deepEqual(resolveLunarDay(rule(12, 30), 2025), { kind: 'day', date: '2026-02-16', leap: false, day: 29 });
  // 2026 12월 대 (from 2027-01-08): the real 30th = the day before 설날 2027.
  assert.deepEqual(resolveLunarDay(rule(12, 30), 2026), { kind: 'day', date: '2027-02-06', leap: false, day: 30 });
  // 2027 12월 대 (from 2027-12-28): its 30th is in 2028.
  assert.deepEqual(resolveLunarDay(rule(12, 30), 2027), { kind: 'day', date: '2028-01-26', leap: false, day: 30 });
  // 2028 12월 소 (from 2029-01-15): 29th = 2029-02-12.
  assert.deepEqual(resolveLunarDay(rule(12, 30), 2028), { kind: 'day', date: '2029-02-12', leap: false, day: 29 });
  count('KASI', 4);
  // The engine: solar 2026 holds lunar 2025's 12월 그믐 (Feb) and nothing of lunar 2026's 12월 (it is in 2027).
  const eve = series(rule(12, 30), '2026-01-01');
  assert.deepEqual(occurrencesBetween(eve, '2026-01-01', '2026-12-31'), ['2026-02-16']);
  assert.deepEqual(occurrencesBetween(eve, '2026-01-01', '2029-12-31'), ['2026-02-16', '2027-02-06', '2028-01-26', '2029-02-12']);
  assert.equal(nextOccurrence(eve, '2026-02-17'), '2027-02-06');
  assert.equal(lastOccurrence(eve, '2027-12-31'), '2027-02-06');
  assert.equal(occurrenceCountThrough(eve, '2029-12-31'), 4);
});

test('2050 end / 2051 refusal: the last day the table holds, then "unsupported" — never a wrong day [CROSS]', () => {
  assert.deepEqual(LUNAR_LAST_DAY, { year: 2050, month: 11, day: 18 });
  assert.equal(solar(2050, 11, 18), '2050-12-31');
  assert.equal(solar(2050, 1, 1), '2050-01-23');
  assert.equal(solar(2049, 12, 1), '2049-12-25');
  assert.equal(solar(2050, 3, 1, true), '2050-04-21', '2050 윤3월');
  for (const [y, m, d, leap] of [[2050, 11, 19, false], [2050, 11, 30, false], [2050, 12, 1, false], [2050, 12, 30, false],
    [2051, 1, 1, false], [2051, 8, 15, false], [2060, 3, 5, true], [1889, 1, 1, false]] as const)
    assert.deepEqual(resolveLunarDay(rule(m, d, leap), y), { kind: 'unsupported' }, `${y} ${m}/${d}`);
  count('CROSS', 12);
  // The engine stops at the table's end: a 12월 series shows lunar 2049's 12월 (Jan 2050) and nothing after.
  const winter = series(rule(12, 20), '2049-01-01');
  assert.deepEqual(occurrencesBetween(winter, '2049-01-01', '2052-12-31'), [solar(2048, 12, 20), solar(2049, 12, 20)].filter(d => d >= '2049-01-01'));
  assert.equal(nextOccurrence(winter, addDays(solar(2049, 12, 20), 1)), null);
  const last = series(rule(11, 18), '2049-01-01');
  assert.deepEqual(occurrencesBetween(last, '2049-01-01', '2052-12-31'),
    [solar(2048, 11, 18), solar(2049, 11, 18), '2050-12-31'].filter(d => d >= '2049-01-01'));
  assert.equal(nextOccurrence(last, '2051-01-01'), null);
  assert.deepEqual(lunarDaysBetween(rule(1, 1), '2051-01-01', '2060-12-31'), []);
});

test('adapter: kor-lunar validity is respected (no 31st, no leap month the year lacks, no out-of-range day)', () => {
  const calls: unknown[] = [];
  const fake: KorLunarModule = {
    LunarCalendar: { isValid: (y, m, d, l) => { calls.push([y, m, d, l]); return d <= 29 && !l; } },
    toSolar: (y, m, d) => ({ year: y, month: m, day: d }),
  };
  const conv = korLunarConverter(fake);
  assert.equal(conv(2027, 3, 5, false), '2027-03-05');
  assert.equal(conv(2027, 3, 30, false), null);
  assert.equal(conv(2027, 3, 5, true), null);
  assert.equal(hasLunarRepeat([{ rule: rule(3, 5), deleted_at: null }]), true);
  assert.equal(hasLunarRepeat([{ rule: rule(3, 5), deleted_at: '2026-12-01T00:00:00Z' }, { rule: { freq: 'yearly', month: 3, month_day: 5 }, deleted_at: null }]), false);
});

test(`KASI 대조 total ≥ 50 with 0 differences; LUNAR_WRITE on`, () => {
  assert.ok(cases >= 50, `cases ${cases}`);
  assert.ok(tally.KASI >= 50, `KASI-verified ${tally.KASI}`);
  console.log(`lunar KASI 대조: ${cases} cases — [KASI] ${tally.KASI}, [CROSS] ${tally.CROSS}`);
  assert.equal(LUNAR_WRITE, true);
});

test('G-02: kor-lunar stays out of the first load — only lunar-loader imports it, and only with import()', () => {
  const root = path.resolve(__dirname, '../../../..');
  const walkStatic = (entry: string) => {
    const seen = new Set<string>(), bare = new Map<string, string>();
    const resolve = (from: string, spec: string) => {
      const base = path.resolve(path.dirname(from), spec);
      for (const c of [base, base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')])
        if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
      return null;
    };
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
        if (/\.css$/.test(m[1])) continue;
        if (!m[1].startsWith('.')) { bare.set(m[1], file); continue; }
        const next = resolve(file, m[1]);
        if (next) walk(next);
      }
    };
    walk(entry);
    return { files: [...seen].map(f => path.relative(root, f).split(path.sep).join('/')), bare };
  };
  for (const entry of ['components/flow/task-unit/TuApp.tsx', 'components/flow/task-unit/today/v4-parts.ts']) {
    const { files, bare } = walkStatic(path.join(root, entry));
    assert.ok(files.length > 20, `${entry} graph walked (${files.length} files)`);
    assert.equal(bare.has('kor-lunar'), false, `${entry} must not statically import kor-lunar (${bare.get('kor-lunar')})`);
    for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /from\s+['"]kor-lunar['"]|require\(\s*['"]kor-lunar['"]\s*\)/, f);
  }
  // Across the app's sources, the one reference to the package is lunar-loader's import().
  const hits: string[] = [];
  const scan = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) scan(p); }
      else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && /['"]kor-lunar['"]/.test(fs.readFileSync(p, 'utf8')))
        hits.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  for (const dir of ['app', 'components', 'lib']) scan(path.join(root, dir));
  assert.deepEqual(hits, ['lib/flow/task-unit/repeat/lunar-loader.ts']);
  const loader = fs.readFileSync(path.join(root, 'lib/flow/task-unit/repeat/lunar-loader.ts'), 'utf8');
  assert.equal([...loader.matchAll(/['"]kor-lunar['"]/g)].length, 1);
  assert.match(loader, /import\(\s*'kor-lunar'\s*\)/);
});

test('reset for other files in the same process', () => { setLunarConverter(null); });
