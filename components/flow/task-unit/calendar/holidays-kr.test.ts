// S3b 한국 공휴일 표(2026~2028) · 대체공휴일 규칙 · 빨간 날 달력(CalendarV12 / MonthCalendar) · 대비·버튼 크기 테스트
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildKoreanHolidaysForYear,
  HOLIDAY_RANGE_LABEL,
  HOLIDAYS_KR,
  holidayName,
  LUNAR_HOLIDAY_SEEDS,
} from '../../../../lib/flow/task-unit/calendar/holidays-kr';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { resolveLunarDay, setLunarConverter } from '../../../../lib/flow/task-unit/repeat/lunar';
import { loadLunar } from '../../../../lib/flow/task-unit/repeat/lunar-loader';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { CalendarV12 } = req('./CalendarV12') as typeof import('./CalendarV12');
const { MonthCalendar } = req('./MonthCalendar') as typeof import('./MonthCalendar');

const mkTask = (id: string, doDate: string, over: Partial<TuTask> = {}): TuTask => ({
  id,
  parent_id: null,
  folder_id: null,
  title: id,
  sort_key: id,
  groups: {},
  ext: {},
  delete_batch: null,
  do_unit: 'day',
  do_date: doDate,
  do_time: null,
  memo: null,
  status: 'open',
  percent: 0,
  done_on: null,
  due_date: null,
  wait_since: null,
  first_date: null,
  postpone_count: 0,
  moved_by_hand: false,
  notify_off: false,
  repeat_from: null,
  origin: null,
  own_values: null,
  seq: 1,
  created_at: '',
  updated_at: '',
  deleted_at: null,
  ...over,
});

function lunarDate(year: number, month: number, month_day: number): string {
  const res = resolveLunarDay({ month, month_day }, year);
  assert.equal(res.kind, 'day', `lunar ${year}-${month}-${month_day}`);
  return res.date;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const toLum = (hex: string) => {
    const clean = hex.replace('#', '');
    const rgb = [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16) / 255);
    const lin = rgb.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const l1 = toLum(fgHex);
  const l2 = toLum(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

test('2026~2028 표의 음력 명절 값이 S3a 엔진 계산과 같다 (holidays-kr.ts는 kor-lunar를 끌어오지 않음)', async () => {
  const root = path.resolve(__dirname, '../../../..');
  const holidaysSrc = fs.readFileSync(path.join(root, 'lib/flow/task-unit/calendar/holidays-kr.ts'), 'utf8');
  assert.doesNotMatch(
    holidaysSrc,
    /(?:import|from|require)[^;\n]*(?:kor-lunar|lunar-loader|repeat\/lunar)/,
    'holidays-kr.ts stays static without lunar imports',
  );

  await loadLunar();
  for (const year of [2026, 2027, 2028] as const) {
    const computed = {
      seollal: [lunarDate(year - 1, 12, 30), lunarDate(year, 1, 1), lunarDate(year, 1, 2)] as const,
      buddha: lunarDate(year, 4, 8),
      chuseok: [lunarDate(year, 8, 14), lunarDate(year, 8, 15), lunarDate(year, 8, 16)] as const,
    };
    assert.deepEqual(LUNAR_HOLIDAY_SEEDS[year], computed, `${year} 음력 명절 시드가 S3a 엔진 계산과 같다`);
    assert.ok(holidayName(computed.seollal[0])?.includes('설날 연휴'));
    assert.ok(holidayName(computed.seollal[1])?.includes('설날'));
    assert.ok(holidayName(computed.seollal[2])?.includes('설날 연휴'));
    assert.ok(holidayName(computed.buddha)?.includes('부처님오신날'));
    assert.ok(holidayName(computed.chuseok[0])?.includes('추석 연휴'));
    assert.ok(holidayName(computed.chuseok[1])?.includes('추석'));
    assert.ok(holidayName(computed.chuseok[2])?.includes('추석 연휴'));
  }
});

test('대체공휴일 규칙 순수 함수 및 2026~2028 표 검증', () => {
  // 2026: 삼일절(일)->3/2, 부처님오신날(일)->5/25, 지방선거 6/3, 현충일(토) 대체 없음, 광복절(토)->8/17, 추석 연휴 토요일(9/26) 대체 없음, 개천절(토)->10/5
  assert.equal(holidayName('2026-03-01'), '삼일절');
  assert.equal(holidayName('2026-03-02'), '대체공휴일');
  assert.equal(holidayName('2026-05-24'), '부처님오신날');
  assert.equal(holidayName('2026-05-25'), '대체공휴일');
  assert.equal(holidayName('2026-06-03'), '전국동시지방선거');
  assert.equal(holidayName('2026-06-06'), '현충일');
  assert.equal(holidayName('2026-06-08'), null, '현충일은 대체공휴일 없음');
  assert.equal(holidayName('2026-08-15'), '광복절');
  assert.equal(holidayName('2026-08-17'), '대체공휴일');
  assert.equal(holidayName('2026-09-26'), '추석 연휴');
  assert.equal(holidayName('2026-09-28'), null, '추석 연휴 토요일은 대체공휴일 사유가 아님');
  assert.equal(holidayName('2026-10-03'), '개천절');
  assert.equal(holidayName('2026-10-05'), '대체공휴일');
  assert.equal(holidayName('2026-12-25'), '성탄절');

  // 2027: 설날(일 2/7)->2/9 화, 현충일(일) 대체 없음, 광복절(일)->8/16, 개천절(일)->10/4, 한글날(토)->10/11, 성탄절(토)->12/27
  assert.equal(holidayName('2027-02-07'), '설날');
  assert.equal(holidayName('2027-02-09'), '대체공휴일');
  assert.equal(holidayName('2027-06-06'), '현충일');
  assert.equal(holidayName('2027-06-07'), null, '현충일은 대체공휴일 없음');
  assert.equal(holidayName('2027-08-16'), '대체공휴일');
  assert.equal(holidayName('2027-10-04'), '대체공휴일');
  assert.equal(holidayName('2027-10-11'), '대체공휴일');
  assert.equal(holidayName('2027-12-25'), '성탄절');
  assert.equal(holidayName('2027-12-27'), '대체공휴일', '2027 성탄절은 토요일이라 2027-12-27이 대체공휴일');

  // 2028: 신정(토) 대체 없음, 추석(10/3 화)+개천절(10/3 화) 겹침 -> 10/5(목) 대체공휴일
  assert.equal(holidayName('2028-01-01'), '신정');
  assert.equal(holidayName('2028-01-03'), null, '신정은 대체공휴일 없음');
  assert.equal(holidayName('2028-10-03'), '개천절·추석');
  assert.equal(holidayName('2028-10-05'), '대체공휴일', '추석과 개천절 겹침으로 연휴 뒤 첫 평일 10/5가 대체공휴일');

  // 어린이날 규칙: 다른 공휴일(부처님오신날)과 겹치면 다음 평일 (예: 2025-05-05 월 -> 2025-05-06 화)
  const y2025 = buildKoreanHolidaysForYear(2025, {
    seollal: ['2025-01-28', '2025-01-29', '2025-01-30'],
    buddha: '2025-05-05',
    chuseok: ['2025-10-05', '2025-10-06', '2025-10-07'],
  });
  assert.equal(y2025['2025-05-05'], '어린이날·부처님오신날');
  assert.equal(y2025['2025-05-06'], '대체공휴일');
  assert.equal(y2025['2025-10-08'], '대체공휴일', '2025 추석 연휴 일요일(10/5)로 10/8 대체공휴일');

  // 노동절(5/1)·제헌절(7/17): 2026-05-01 시행 개정령으로 공휴일, 토·일이면 다음 평일 대체
  assert.equal(holidayName('2026-05-01'), '노동절', '2026 노동절(금)');
  assert.equal(holidayName('2026-07-17'), '제헌절', '2026 제헌절(금)');
  assert.equal(holidayName('2026-05-04'), null, '2026 노동절은 평일이라 대체 없음');
  assert.equal(holidayName('2026-07-20'), null, '2026 제헌절은 평일이라 대체 없음');
  assert.equal(holidayName('2027-05-01'), '노동절');
  assert.equal(holidayName('2027-05-03'), '대체공휴일', '2027 노동절(토) -> 5/3(월) 대체');
  assert.equal(holidayName('2027-07-17'), '제헌절');
  assert.equal(holidayName('2027-07-19'), '대체공휴일', '2027 제헌절(토) -> 7/19(월) 대체');
  assert.equal(holidayName('2028-05-01'), '노동절', '2028 노동절(월)');
  assert.equal(holidayName('2028-07-17'), '제헌절', '2028 제헌절(월)');
  assert.equal(holidayName('2028-04-12'), '국회의원선거', '2028 제23대 국회의원 선거일(수)');
  const subs2028 = Object.entries(HOLIDAYS_KR)
    .filter(([d, name]) => d.startsWith('2028-') && name.includes('대체공휴일'))
    .map(([d]) => d);
  assert.deepEqual(subs2028, ['2028-10-05'], '2028 대체공휴일은 10/5 하나뿐');
  const subs2026 = Object.entries(HOLIDAYS_KR)
    .filter(([d, name]) => d.startsWith('2026-') && name.includes('대체공휴일'))
    .map(([d]) => d);
  assert.deepEqual(subs2026, ['2026-03-02', '2026-05-25', '2026-08-17', '2026-10-05'], '2026 대체공휴일은 노동절·제헌절로 늘지 않음');
  const subs2027 = Object.entries(HOLIDAYS_KR)
    .filter(([d, name]) => d.startsWith('2027-') && name.includes('대체공휴일'))
    .map(([d]) => d);
  assert.deepEqual(subs2027, ['2027-02-09', '2027-05-03', '2027-07-19', '2027-08-16', '2027-10-04', '2027-10-11', '2027-12-27']);

  // 2029년 이후 표는 비어 있음
  assert.equal(holidayName('2029-01-01'), null);
  assert.equal(holidayName('2029-12-25'), null);
  assert.ok(Object.keys(HOLIDAYS_KR).every(d => d >= '2026-01-01' && d <= '2028-12-31'));
});

test('CalendarV12: 2026-12-25 칸에 빨간 숫자 · 성탄절 이름 · 할 일 점 2개, 토요일 파랑, 날짜 머리 칩, 출처 문구, 2029년 공휴일 없음', () => {
  const tasks = [
    mkTask('케이크 픽업', '2026-12-25'),
    mkTask('가족 식사', '2026-12-25'),
  ];
  const html = renderToStaticMarkup(
    React.createElement(CalendarV12, {
      day: '2026-12-25',
      today: '2026-12-04',
      select: () => {},
      tasks,
      folders: [],
      blocks: buildTaskBlocks(tasks, []),
      repeats: [],
      occurrences: [],
      store: { getTask: () => undefined } as unknown as TuStore,
      render: (_block, options = {}) =>
        React.createElement('div', { 'data-test-block': '' }, options.v4?.head),
    }),
  );

  const cell25 = html.match(/<button[^>]*data-tu-calendar-date="2026-12-25"[^>]*>.*?<\/button>/)?.[0] ?? '';
  assert.ok(cell25, '2026-12-25 cell rendered');
  assert.ok(cell25.includes('data-day-tone="hol"'), '공휴일 빨간 숫자 톤');
  assert.ok(cell25.includes('data-holiday="true"'));
  assert.ok(cell25.includes('<b>25</b>'));
  assert.ok(cell25.includes('data-v12-holiday-name=""'));
  assert.ok(cell25.includes('>성탄절</span>'));
  // 순서: 숫자 -> 공휴일 이름 -> 할 일 점(별도 줄)
  assert.ok(cell25.indexOf('<b>25</b>') < cell25.indexOf('>성탄절</span>'));
  assert.ok(cell25.indexOf('>성탄절</span>') < cell25.indexOf('class="marks"'));
  const dots25 = cell25.match(/class="dot"/g) ?? [];
  assert.equal(dots25.length, 2, '2026-12-25 칸에 할 일 점 2개가 공휴일 이름과 함께 렌더된다');

  // 토요일(2026-12-26)은 파랑, 일요일(2026-12-27)은 빨강
  const cellSat = html.match(/<button[^>]*data-tu-calendar-date="2026-12-26"[^>]*>.*?<\/button>/)?.[0] ?? '';
  const cellSun = html.match(/<button[^>]*data-tu-calendar-date="2026-12-27"[^>]*>.*?<\/button>/)?.[0] ?? '';
  assert.ok(cellSat.includes('data-day-tone="sat"'), '토요일 칸은 파랑(sat)');
  assert.ok(cellSun.includes('data-day-tone="sun"'), '일요일 칸은 빨강(sun)');

  // 날짜 머리 공휴일 칩 및 달력 하단 출처 문구
  assert.ok(html.includes('data-v12-holiday-chip="">성탄절</span>'));
  assert.ok(html.includes(`data-v12-holiday-foot="">${HOLIDAY_RANGE_LABEL}</p>`));

  // 버튼 크기 클래스 확인 (오늘 · ‹ · ›)
  assert.match(html, /class="today navBtn"[^>]*>오늘<\/button>/);
  assert.match(html, /class="navBtn" aria-label="지난달"/);
  assert.match(html, /class="navBtn" aria-label="다음 달"/);

  // 2029년 이후 달에는 공휴일 색을 칠하지 않고 토·일 색만 남긴다
  const html2029 = renderToStaticMarkup(
    React.createElement(CalendarV12, {
      day: '2029-12-25',
      today: '2029-12-04',
      select: () => {},
      tasks: [],
      folders: [],
      blocks: buildTaskBlocks([], []),
      repeats: [],
      occurrences: [],
      store: { getTask: () => undefined } as unknown as TuStore,
      render: (_block, options = {}) => React.createElement('div', null, options.v4?.head),
    }),
  );
  const cell2029Xmas = html2029.match(/<button[^>]*data-tu-calendar-date="2029-12-25"[^>]*>.*?<\/button>/)?.[0] ?? '';
  const cell2029Sat = html2029.match(/<button[^>]*data-tu-calendar-date="2029-12-29"[^>]*>.*?<\/button>/)?.[0] ?? '';
  const cell2029Sun = html2029.match(/<button[^>]*data-tu-calendar-date="2029-12-30"[^>]*>.*?<\/button>/)?.[0] ?? '';
  assert.ok(!cell2029Xmas.includes('data-holiday'), '2029년 이후 공휴일 표시 없음');
  assert.ok(!cell2029Xmas.includes('성탄절'));
  assert.ok(!cell2029Xmas.includes('data-day-tone="hol"'));
  assert.ok(cell2029Sat.includes('data-day-tone="sat"'), '2029년 토요일 색 유지');
  assert.ok(cell2029Sun.includes('data-day-tone="sun"'), '2029년 일요일 색 유지');
});

test('MonthCalendar(PC·폴더 달력): 2026-12-25 공휴일 · 점 2개 · 토요일 파랑 · 44px 버튼 · 2029년 토·일만 유지', () => {
  const tasks = [
    mkTask('케이크 픽업', '2026-12-25'),
    mkTask('가족 식사', '2026-12-25'),
  ];
  const html = renderToStaticMarkup(
    React.createElement(MonthCalendar, {
      day: '2026-12-25',
      today: '2026-12-04',
      tasks,
      select: () => {},
      v4Dots: true,
    }),
  );
  const cell25 = html.match(/<button[^>]*data-tu-calendar-date="2026-12-25"[^>]*>.*?<\/button>/)?.[0] ?? '';
  assert.ok(cell25.includes('data-day-tone="hol"'));
  assert.ok(cell25.includes('data-holiday="true"'));
  assert.ok(cell25.includes('data-month-holiday-name=""'));
  assert.ok(cell25.includes('>성탄절</span>'));
  assert.equal((cell25.match(/<i><\/i>/g) ?? []).length, 2, 'MonthCalendar 2026-12-25 할 일 점 2개');
  assert.ok(cell25.indexOf('>성탄절</span>') < cell25.indexOf('class="dots"'));

  const cellSat = html.match(/<button[^>]*data-tu-calendar-date="2026-12-26"[^>]*>.*?<\/button>/)?.[0] ?? '';
  assert.ok(cellSat.includes('data-day-tone="sat"'));
  assert.ok(html.includes('class="monthTodayBtn monthNavBtn"'));
  assert.ok(html.includes('class="monthNavBtn" aria-label="지난달"'));
  assert.ok(html.includes('class="monthNavBtn" aria-label="다음 달"'));
  assert.ok(html.includes('data-month-holiday-chip=""'));
  assert.ok(html.includes(`data-month-holiday-foot="">${HOLIDAY_RANGE_LABEL}</p>`));
});

test('CSS 크기 · 색 토큰 · 밝은/어두운 모드 4.5:1 이상 대비 불변식', () => {
  const root = path.resolve(__dirname, '../../../..');
  const calCss = fs.readFileSync(path.join(root, 'components/flow/task-unit/calendar/CalendarV12.module.css'), 'utf8');
  const tuCss = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/TuToday.module.css'), 'utf8');
  const v4Css = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/TuTodayV4.module.css'), 'utf8');

  // 44px 버튼 크기 클래스
  assert.match(calCss, /\.navBtn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  assert.match(calCss, /\.nav\s+\.today\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  assert.match(tuCss, /\.monthNavBtn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);

  // 칸 높이 58px · 공휴일 이름 11px 말줄임 (폰 글자 크기 2단계: 100%에서 58px, 글자를 따라 커짐)
  assert.match(calCss, /\.cells\s+button\s*\{[^}]*height:\s*calc\(1\.6875rem \+ 31px\);/s);
  assert.match(calCss, /\.holidayName\s*\{[^}]*font-size:\s*\.6875rem;[^}]*text-overflow:\s*ellipsis;/s);
  assert.match(tuCss, /\.monthGrid\s*>button\s*\{[^}]*min-height:\s*58px;/s);
  assert.match(tuCss, /\.holidayName\s*\{[^}]*font-size:\s*11px;[^}]*text-overflow:\s*ellipsis;/s);

  // 색 토큰 사용 확인 (위험 토큰 --v4-red, indigo 토큰 --fc-indigo)
  assert.match(calCss, /\[data-day-tone="sat"\]\s*>\s*b\s*\{\s*color:\s*var\(--fc-indigo\);/);
  assert.match(calCss, /\[data-day-tone="hol"\]\s*>\s*b\s*\{\s*color:\s*var\(--v4-red\);/);
  assert.match(tuCss, /\[data-weekday="6"\]\s*\{\s*color:\s*var\(--fc-indigo/);
  assert.match(tuCss, /\[data-holiday="true"\]\s*\{\s*color:\s*var\(--v4-red/);

  // 밝은/어두운 모드 실제 토큰 대비 4.5:1 이상 검증
  const darkIdx = v4Css.indexOf('@media (prefers-color-scheme: dark)');
  const lightBlock = v4Css.slice(0, darkIdx);
  const darkBlock = v4Css.slice(darkIdx, v4Css.indexOf('}', v4Css.indexOf('color-scheme: dark')) + 1);
  const readToken = (block: string, name: string) => {
    const m = block.match(new RegExp(name + ':\\s*(#[0-9a-fA-F]{6})'));
    assert.ok(m, `token ${name} found`);
    return m[1];
  };

  for (const [modeName, block] of [['light', lightBlock], ['dark', darkBlock]] as const) {
    const bg = readToken(block, '--v4-bg');
    const red = readToken(block, '--v4-red');
    const redBg = readToken(block, '--v4-redbg');
    const indigo = readToken(block, '--fc-indigo');
    const sat = readToken(block, '--v4-sat');
    const selBg = readToken(block, '--v4-accbg');
    const ink = readToken(block, '--v4-ink');

    assert.ok(contrastRatio(red, bg) >= 4.5, `${modeName} red on bg >= 4.5 (${contrastRatio(red, bg).toFixed(2)})`);
    assert.ok(contrastRatio(red, selBg) >= 4.5, `${modeName} red on selBg >= 4.5 (${contrastRatio(red, selBg).toFixed(2)})`);
    assert.ok(contrastRatio(red, redBg) >= 4.5, `${modeName} red on redBg >= 4.5 (${contrastRatio(red, redBg).toFixed(2)})`);
    assert.ok(contrastRatio(indigo, bg) >= 4.5, `${modeName} indigo on bg >= 4.5 (${contrastRatio(indigo, bg).toFixed(2)})`);
    assert.ok(contrastRatio(sat, selBg) >= 4.5, `${modeName} sat on selBg >= 4.5 (${contrastRatio(sat, selBg).toFixed(2)})`);
    assert.ok(contrastRatio(ink, bg) >= 4.5, `${modeName} ink on bg >= 4.5 (${contrastRatio(ink, bg).toFixed(2)})`);
  }
});

test('next12 r1 FIX 1: 년 보기 작은 달력도 월간 달력과 같은 색 — 공휴일·일요일 빨강, 토요일 파랑, 이름 없음', () => {
  const { calendarDayTone } = req('./CalendarV12') as typeof import('./CalendarV12');
  const { YearMini } = req('./CalendarYear') as typeof import('./CalendarYear');
  const { yearMonths } = req('../../../../lib/flow/task-unit/compute/calendar-year') as typeof import('../../../../lib/flow/task-unit/compute/calendar-year');
  const tones = (year: string, month: number) => {
    const m = yearMonths(year, [], null, '2026-12-05')[month - 1];
    const html = renderToStaticMarkup(React.createElement(YearMini, { m }));
    const cells = [...html.matchAll(/<i([^>]*)><\/i>/g)].map(x => x[1]);
    assert.equal(cells.length, m.lead + m.days.length);
    return cells.slice(m.lead).map(attrs => /data-day-tone="(\w+)"/.exec(attrs)?.[1] ?? '');
  };
  const may26 = tones('2026', 5);
  assert.deepEqual(may26.slice(0, 5), ['hol', 'sat', 'sun', '', 'hol'], '2026-05-01 노동절, 5/2 토, 5/3 일, 5/4, 5/5 어린이날');
  assert.equal(may26[24], 'hol', '5/25 대체공휴일');
  assert.equal(tones('2026', 7)[16], 'hol', '2026-07-17 제헌절');
  const may27 = tones('2027', 5);
  assert.deepEqual(may27.slice(0, 3), ['hol', 'sun', 'hol'], '2027-05-01(토) 노동절은 공휴일 색이 앞서고, 5/3 대체공휴일');
  assert.equal(tones('2028', 4)[11], 'hol', '2028-04-12 국회의원선거');
  assert.equal(tones('2029', 12)[24], '', '2029년 성탄절은 표 밖: 평일 색');
  // The month grid and the year bars read one rule.
  for (const date of ['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-12-25']) {
    const html = renderToStaticMarkup(React.createElement(CalendarV12, {
      day: date, today: '2026-12-04', select: () => {}, tasks: [], folders: [], blocks: buildTaskBlocks([], []), repeats: [], occurrences: [],
      store: { getTask: () => undefined } as unknown as TuStore, render: () => null,
    }));
    const cell = html.match(new RegExp('<button[^>]*data-tu-calendar-date="' + date + '"[^>]*>'))?.[0] ?? '';
    assert.equal(/data-day-tone="(\w+)"/.exec(cell)?.[1], calendarDayTone(date), date);
  }
  // No holiday names in the tiles; the same tokens as the month grid's numbers.
  const mini = renderToStaticMarkup(React.createElement(YearMini, { m: yearMonths('2026', [], null, '2026-12-05')[4] }));
  assert.ok(!mini.includes('노동절') && !mini.includes('어린이날'));
  const calCss = fs.readFileSync(path.join(__dirname, 'CalendarV12.module.css'), 'utf8');
  assert.match(calCss, /\.mini i\[data-day-tone="sat"\] \{ box-shadow: inset 0 0 0 1px var\(--fc-indigo\); \}/);
  assert.match(calCss, /\.mini i\[data-day-tone="sun"\],\s*\.mini i\[data-day-tone="hol"\] \{ box-shadow: inset 0 0 0 1px var\(--v4-red\); \}/);
  assert.match(fs.readFileSync(path.join(__dirname, 'CalendarYear.tsx'), 'utf8'), /<YearMini m=\{m\} \/>/, '년 보기 tiles use it');
});

test('reset lunar converter for other test files in the same process', () => {
  setLunarConverter(null);
});
