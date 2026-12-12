import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

// Node's static React renderer has no browser stylesheet loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { V4Days, bucketMonthWriteKey } = req('./V4Days') as typeof import('./V4Days');
const { PhoneCalendarSheet, phoneCalendarQuickChips } = req('./PhoneCalendarSheet') as typeof import('./PhoneCalendarSheet');
const { readTopVisible } = req('./scroll-anchor') as typeof import('./scroll-anchor');

const TODAY = '2026-11-25';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0,
  done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null,
  seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

function makeStore(tasks: TuTask[]): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => [],
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [],
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    subscribe: () => () => {},
  } as unknown as TuStore;
}

const makeRender = (store: TuStore): RenderBlock => (block, options = {}) => {
  const roots = block.unfiled.filter(l => !l.depth).map(l => l.task.title);
  return React.createElement('section', {
    'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''),
    'data-tu-day': block.unit === 'day' ? block.date : undefined,
    className: options.v4?.sectionClass,
    store,
  } as Record<string, unknown>,
    options.before,
    options.v4?.head && !options.v4.hideHead ? React.createElement('h2', null, options.v4.head) : null,
    roots.map(t => React.createElement('div', { key: t }, t)),
    options.showBlank ? React.createElement('textarea', { 'data-tu-blank': 'true' }) : null,
    // 머리 3단계 v2: today's period fold row and 하는 중 sit in today's block (beforeDone).
    options.v4?.beforeDone ?? null,
  );
};

function renderV4(tasks: TuTask[], extra: Partial<React.ComponentProps<typeof V4Days>> = {}) {
  const store = makeStore(tasks);
  const blocks = buildTaskBlocks(tasks, [], TODAY);
  return renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY,
    start: TODAY,
    end: '2027-02-28',
    repeatEnd: '2026-12-23',
    blocks,
    render: makeRender(store),
    repeats: [],
    occurrences: [],
    paused: new Set<string>(),
    memoDays: new Set<string>(),
    remainingToday: tasks.filter(t => t.do_unit === 'day' && t.do_date === TODAY && t.status === 'open').length,
    dayOptions: () => ({}),
    phone: true,
    ...extra,
  }));
}

test('V4Days 폰 첫 화면(v1.3 B): 한 줄 상단(44px), "다음 달까지 4 ›", 오늘 머리 제거, B 빈 날 접기, [날짜 고르기] 제거', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-25' }),
    mkTask('t2', '은행 들르기', { do_date: '2026-11-26' }),
    mkTask('t3', '가족 점심', { do_date: '2026-11-28' }),
    mkTask('t4', '보고서 초안 제출', { do_date: '2026-12-01' }),
    // Bucket 12월 남은 날: 1 month task + 3 dated tasks = 4
    mkTask('m1', '연말 정산 서류 모으기', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
    mkTask('d2', '엄마 생신 선물 사기', { do_date: '2026-12-18' }),
    mkTask('d3', '가족 저녁', { do_date: '2026-12-18' }),
    // Bucket 2월: 1 task (must NOT count in "다음 달까지")
    mkTask('f1', '건강검진 예약', { do_date: '2027-02-10' }),
  ];

  const html = renderV4(tasks);

  // today v5 (묶음 4): the date head is the date alone (✓ N and [목록 | 시간표] sit beside it in TuToday);
  // 지난 날 moved into ⋯ and the '다음 달까지 N ›' shortcut left the head.
  assert.ok(!html.includes('📅'), 'no calendar emoji');
  assert.ok(!html.includes('data-v4-cal-icon'), 'no calendar icon in the one-line date head');
  assert.ok(html.includes('<b>11월 25일 (수)</b>'), 'date button omits 오늘 · prefix');
  assert.ok(!html.includes('오늘 · 11월 25일 (수)'), '오늘 is not repeated in date button');
  assert.ok(!html.includes('‹ 지난 날'), '지난 날 is in ⋯, not the head');
  assert.ok(!html.includes('다음 달까지'), 'no 다음 달까지 shortcut in the head');

  // Today section starts directly with tasks (no <h2> inside today block) + fixed spacer + divider
  const todayBlockStart = html.indexOf('data-test-block="day/2026-11-25"');
  const todayBlockEnd = html.indexOf('</section>', todayBlockStart);
  const todayBlock = html.slice(todayBlockStart, todayBlockEnd);
  assert.ok(!todayBlock.includes('<h2>'), 'today drops its separate day head on phone');
  assert.ok(todayBlock.includes('주간 회의'));
  assert.ok(html.includes('data-v4-today-spacer=""'), 'today write target stays above upcoming days');
  // 머리 3단계 v2 (12/5): the level-1 head '다가오는 일' replaces the thin divider before tomorrow.
  assert.ok(html.includes('data-v4-section-head="upcoming"') && !html.includes('data-v4-today-divider'), '다가오는 일 before tomorrow');

  // Empty days: 오늘 화면 정리 3 (12/5) hid the folded run '29~30일 · 비어 있음'; 머리 3단계 v2 r1 hides the single empty
  // days too (11/27, 12/02) on a list with tasks — empty ranges are not shown. No "+ 쓰기".
  assert.ok(!html.includes('<b>27일 (금)</b>') && !html.includes('<b>12월 2일 (수)</b>'));
  assert.ok(!html.includes('data-v4-empty='), 'no empty day rows on a list with tasks');
  assert.ok(!html.includes('29~30일'));
  assert.ok(!html.includes('data-v4-empty-run'));
  assert.ok(!html.includes('+ 쓰기'), 'no + 쓰기 text');

  // Collapsed buckets: 12월 남은 날 (4 ▾), 2월 (1 ▾), no [날짜 고르기], no 3월; the empty 1월 is not shown (12/5)
  // 머리 3단계 v2: a month is a level-3 fold row, '12월 남은 날 · 4 ›' (the number its own lighter span, no ▾).
  assert.ok(html.includes('12월 남은 날'));
  assert.match(html, /12월 남은 날<\/span><span aria-hidden="true">·<\/span><span>4<\/span>/);
  assert.ok(!html.includes('data-v4-bucket="2027-01-01"') && !html.includes('비어 있음'));
  assert.match(html, />2월<\/span><span aria-hidden="true">·<\/span><span>1<\/span>/);
  assert.ok(!html.includes('▾'));
  assert.ok(!html.includes('날짜 고르기'), '날짜 고르기 button removed on phone');
  assert.ok(!html.includes('data-v4-bucket="2027-03-01"'), 'empty 4th month is omitted');

  // Collapsed 12월 남은 날 hides its inner tasks until expanded
  assert.ok(!html.includes('연말 정산 서류 모으기'));
  assert.ok(!html.includes('치과 예약'));
  assert.ok(!html.includes('+ 12월 안에 쓰기'));
});

test('V4Days 버킷 펼치기/접기: 펼치면 "N월 안에" → 날짜별 할 일 → "+ N월 안에 쓰기"(시트 열기) 순으로 표시', () => {
  const tasks = [
    mkTask('m1', '연말 정산 서류 모으기', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
    mkTask('d2', '엄마 생신 선물 사기', { do_date: '2026-12-18' }),
    mkTask('d3', '가족 저녁', { do_date: '2026-12-18' }),
  ];

  const collapsed = renderV4(tasks, { initialOpenBuckets: [] });
  assert.ok(collapsed.includes('data-v4-bucket="2026-12-01" data-v4-bucket-open="false"'));
  assert.ok(collapsed.includes('aria-expanded="false"'));
  assert.ok(!collapsed.includes('data-v4-bucket-body="2026-12-01"'));

  const expanded = renderV4(tasks, { initialOpenBuckets: ['2026-12-01'] });
  assert.ok(expanded.includes('data-v4-bucket="2026-12-01" data-v4-bucket-open="true"'));
  assert.ok(expanded.includes('aria-expanded="true"'));
  assert.match(expanded, /<span>4<\/span>[^]*?⌄/); // 머리 3단계 v2: ⌄ instead of ▴
  assert.ok(expanded.includes('data-v4-bucket-add="2026-12-01" data-v4-bucket-sheet="2026-12-01"'), '+ 12월 안에 쓰기 opens bucket sheet on phone');

  const order = [
    '12월 안에',
    '연말 정산 서류 모으기',
    '치과 예약',
    '엄마 생신 선물 사기',
    '가족 저녁',
    '+ 12월 안에 쓰기',
  ].map(s => expanded.indexOf(s));
  assert.ok(order.every(i => i >= 0), expanded);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'month tasks first, then dated days, then + N월 안에 쓰기');
});

test('V4Days 빈 달 접기(B) 및 버킷 시트 쓰기 대상("month/YYYY-MM-01" 및 고른 날 "day/YYYY-MM-DD")', () => {
  assert.equal(bucketMonthWriteKey({ month: '2027-01-01' }), 'month/2027-01-01');
  const html = renderV4([]);
  // 오늘 화면 정리 3 (12/5): consecutive empty months ('12월 남은 날~2월 · 비어 있음') are not shown at all; the date head's
  // calendar sheet still writes into any month.
  assert.ok(!html.includes('12월 남은 날~2월'));
  assert.ok(!html.includes('비어 있음'));
  assert.ok(!html.includes('data-v4-bucket-empty-group'));
  assert.ok(!html.includes('data-v4-bucket="'));
  assert.ok(html.includes('data-v4-date-head=""'));
  // And when n === 0 through next month, "다음 달까지" is hidden
  assert.ok(!html.includes('다음 달까지'), '"다음 달까지 n ›" hides when n is 0');
});

test('today v5: the head has no "다음 달까지" shortcut; scrolled into a month it reads "12월" with "오늘로"', () => {
  const onlyFeb = renderV4([mkTask('f1', '건강검진', { do_date: '2027-02-10' })]);
  assert.ok(!onlyFeb.includes('다음 달까지'));

  const withDecMonthOnly = renderV4([mkTask('m1', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' })]);
  assert.ok(!withDecMonthOnly.includes('다음 달까지'), 'the shortcut left the one-line head (today v5)');
  assert.ok(!withDecMonthOnly.includes('data-v4-today-btn'), 'at today, no 오늘로');

  // Scrolled into December buckets: date head shows "12월" and "‹ 지난 날" switches to "오늘로"
  const scrolled = renderV4([mkTask('m1', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' })], { viewDay: '2026-12-03' });
  assert.ok(scrolled.includes('<b>12월</b>'));
  assert.ok(scrolled.includes('data-v4-today-btn=""'));
  assert.ok(scrolled.includes('>오늘로</button>'));
  assert.ok(!scrolled.includes('‹ 지난 날'), '지난 날 becomes 오늘로 when scrolled into a month');
  assert.ok(!scrolled.includes('다음 달까지'), 'hidden once already scrolled into bucket view');
});

test('PhoneCalendarSheet: 빠른 칩(오늘/다음 주/다음 달/석 달 뒤), 할 일 점, 이동 버튼 문구, 44px 터치 영역', () => {
  const chips = phoneCalendarQuickChips(TODAY);
  assert.deepEqual(chips, [
    { key: 'today', label: '오늘', date: '2026-11-25' },
    { key: 'next-week', label: '다음 주', date: '2026-11-30' },
    { key: 'next-month', label: '다음 달', date: '2026-12-01' },
    { key: 'three-months', label: '석 달 뒤', date: '2027-02-01' },
  ]);

  const dots = new Set(['2026-12-01', '2026-12-04', '2026-12-18']);
  const jumpHtml = renderToStaticMarkup(React.createElement(PhoneCalendarSheet, {
    today: TODAY,
    initial: '2026-12-20',
    mode: 'jump',
    hasDot: d => dots.has(d),
    onConfirm: () => {},
    onClose: () => {},
  }));
  assert.ok(jumpHtml.includes('aria-label="날짜로 가기"'));
  assert.ok(jumpHtml.includes('2026년 12월'));
  for (const label of ['오늘', '다음 주', '다음 달', '석 달 뒤']) assert.ok(jumpHtml.includes(label));
  assert.ok(jumpHtml.includes('data-v4-cal-day="2026-12-04" data-dot="true"'));
  assert.ok(jumpHtml.includes('data-v4-cal-day="2026-12-20" aria-pressed="true"'));
  assert.ok(jumpHtml.includes('12월 20일 일로 가기'), 'exact wording from mockup ③');
  assert.ok(jumpHtml.includes('점은 할 일이 있는 날입니다'));

  const pickHtml = renderToStaticMarkup(React.createElement(PhoneCalendarSheet, {
    today: TODAY,
    initial: '2026-12-03',
    mode: 'pick',
    hasDot: d => dots.has(d),
    onConfirm: () => {},
    onClose: () => {},
  }));
  assert.ok(pickHtml.includes('aria-label="날짜 고르기"'));
  assert.ok(pickHtml.includes('12월 3일 목에 쓰기'));

  // Bucket mode (Today Tidy v1.3): "+ N월 안에 쓰기" + month calendar with ‹ ›
  const bucketHtml = renderToStaticMarkup(React.createElement(PhoneCalendarSheet, {
    today: TODAY,
    initial: '2026-12-04',
    mode: 'bucket',
    hasDot: d => dots.has(d),
    onConfirm: () => {},
    onWriteMonth: () => {},
    onClose: () => {},
  }));
  assert.ok(bucketHtml.includes('data-v4-cal-sheet="bucket"'));
  assert.ok(bucketHtml.includes('aria-label="지난달 보기"'));
  assert.ok(bucketHtml.includes('aria-label="다음 달 보기"'));
  assert.ok(bucketHtml.includes('<span>12월</span>'));
  assert.ok(bucketHtml.includes('data-v4-cal-inmonth="2026-12-01" data-v4-cal-target="month/2026-12-01"'));
  assert.ok(bucketHtml.includes('+ 12월 안에 쓰기'));
  assert.ok(bucketHtml.includes('data-v4-cal-day="2026-12-18" data-v4-cal-target="day/2026-12-18"'));
  assert.ok(!bucketHtml.includes('data-v4-cal-go=""'), 'bucket sheet writes directly on day tap without extra confirm button');
});

test('게이트 및 44px 터치 영역: 비미리보기 경로 분리, v4Part 지연 로딩, 스타일 최소 높이·고정 여백·scroll-margin-top 확인', () => {
  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuToday.includes("const V4Days = v4Part('V4Days')"), 'V4Days stays behind v4Part lazy gate');
  assert.ok(tuToday.includes('<div ref={setPhoneHeadHost} className={v4.phoneHeadHost} data-v4-phone-head-host=""'), 'phone head host sits in the one date head');
  assert.ok(tuToday.includes("{preview && !wide && <div className={v4.ttRow+' '+v4.dhead5} data-v4-tt-row=\"\">"), 'the date head row is preview-only and phone-only');
  assert.ok(tuToday.includes('preview && wide && <button type="button" className={v4.pastRow0}'), 'pastRow0 stays on wide only; phone uses top row');
  assert.ok(tuToday.includes('return props.preview?<PreviewContext.Provider value={true}>'), 'non-preview path returns default tree unchanged');

  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  for (const sel of ['.phoneDateHead', '.phoneTopLink', '.aheadBtn', '.wkFold', '.empRow', '.empRowPhone', '.empCollapse', '.bucketPhone', '.bucketPick', '.bucketAdd', '.calHead button', '.calInMonth', '.calQuick button', '.calDay']) {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, 'missing selector ' + sel);
    const block = css.slice(idx, css.indexOf('}', idx));
    assert.match(block, /min-height:\s*(44|48)px/, sel + ' keeps >= 44px touch target');
  }
  const spacerBlock = css.slice(css.indexOf('.root .todaySpacer'), css.indexOf('}', css.indexOf('.root .todaySpacer')));
  // The write row grows with the title and has a 44px minimum.
  assert.match(spacerBlock, /height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(spacerBlock, /min-height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(spacerBlock, /max-height:\s*calc\(1\.375rem \+ 22px\)/);
  const bucketWrapBlock = css.slice(css.indexOf('.bucketWrap {'), css.indexOf('}', css.indexOf('.bucketWrap {')));
  assert.match(bucketWrapBlock, /scroll-margin-top:\s*52px/, 'sim fix 2: scroll-margin-top = 44 + 8 = 52px');
});

test('P2 회귀(Codex 재현): 2026-11-25 기준 12월 버킷(할 일 4개, 펼침/접힘) 위쪽이 목록 위쪽보다 5px 위일 때 날짜 머리는 "12월"이고 "다음 달까지"는 숨긴다', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-25' }),
    mkTask('t2', '보고서 초안 제출', { do_date: '2026-12-01' }),
    mkTask('m1', '연말 정산 서류 모으기', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
    mkTask('d2', '엄마 생신 선물 사기', { do_date: '2026-12-18' }),
    mkTask('d3', '가족 저녁', { do_date: '2026-12-18' }),
  ];

  // Fake scroll viewport matching the Codex repro geometry (listTop = 120, bucket top 5px above listTop -> 115).
  type FakeNode = { top: number; bottom: number; dataset: Record<string, string | undefined> };
  const makeView = (listTop: number, nodes: FakeNode[]) => ({
    getBoundingClientRect: () => ({ top: listTop }),
    querySelectorAll: () => nodes.map(n => ({
      dataset: n.dataset,
      getBoundingClientRect: () => ({ top: n.top, bottom: n.bottom }),
    })),
  }) as unknown as HTMLElement;

  const listTop = 120;

  // 1. Expanded 12월 bucket with top 5px above listTop (Codex exact repro):
  const expandedView = makeView(listTop, [
    { top: -220, bottom: -140, dataset: { tuDay: '2026-11-25' } },
    { top: -140, bottom: -96, dataset: { tuDay: '2026-11-26' } },
    { top: -40, bottom: 60, dataset: { tuDay: '2026-12-01' } },
    { top: 60, bottom: 107, dataset: { tuDay: '2026-12-02' } },
    { top: listTop - 5, bottom: listTop + 340, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
    { top: listTop + 120, bottom: listTop + 210, dataset: { tuDay: '2026-12-04' } },
    { top: listTop + 210, bottom: listTop + 320, dataset: { tuDay: '2026-12-18' } },
    { top: listTop + 348, bottom: listTop + 396, dataset: { v4Bucket: '2027-01-01', v4BucketFrom: '2027-01-01' } },
  ]);
  const expandedHit = readTopVisible(expandedView, true);
  assert.deepEqual(expandedHit, { day: '2026-12-03', bucket: '2026-12-01' });

  const expandedHtml = renderV4(tasks, {
    initialOpenBuckets: ['2026-12-01'],
    viewDay: expandedHit.day ?? undefined,
    topBucket: expandedHit.bucket,
  });
  assert.ok(expandedHtml.includes('<b>12월</b>'), 'date head must show 12월 when 12월 bucket is at top');
  assert.ok(!expandedHtml.includes('오늘 · 11월 25일 (수)'), 'today date head must not remain');
  assert.ok(!expandedHtml.includes('다음 달까지'), '"다음 달까지 n개 ›" must hide');
  assert.ok(expandedHtml.includes('data-v4-bucket="2026-12-01" data-v4-bucket-open="true" data-v4-bucket-from="2026-12-03"'));

  // 2. Collapsed 12월 bucket with top 5px above listTop (height 48px -> bottom = listTop + 43):
  const collapsedView = makeView(listTop, [
    { top: 60, bottom: 107, dataset: { tuDay: '2026-12-02' } },
    { top: listTop - 5, bottom: listTop + 43, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
    { top: listTop + 51, bottom: listTop + 99, dataset: { v4Bucket: '2027-01-01', v4BucketFrom: '2027-01-01' } },
  ]);
  const collapsedHit = readTopVisible(collapsedView, true);
  assert.deepEqual(collapsedHit, { day: '2026-12-03', bucket: '2026-12-01' });

  const collapsedHtml = renderV4(tasks, {
    initialOpenBuckets: [],
    viewDay: collapsedHit.day ?? undefined,
    topBucket: collapsedHit.bucket,
  });
  assert.ok(collapsedHtml.includes('<b>12월</b>'), 'collapsed 12월 bucket at top also switches head to 12월');
  assert.ok(!collapsedHtml.includes('다음 달까지'), '"다음 달까지 n개 ›" hides for collapsed bucket too');

  // 3. 12월 1일 inside the 7-day window (above the bucket) stays on today's date head and keeps "다음 달까지 4개 ›":
  const windowDec1View = makeView(listTop, [
    { top: listTop - 5, bottom: listTop + 70, dataset: { tuDay: '2026-12-01' } },
    { top: listTop + 70, bottom: listTop + 114, dataset: { tuDay: '2026-12-02' } },
    { top: listTop + 122, bottom: listTop + 170, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
  ]);
  const windowHit = readTopVisible(windowDec1View, true);
  assert.deepEqual(windowHit, { day: '2026-12-01', bucket: null });

  const windowHtml = renderV4(tasks, {
    initialOpenBuckets: ['2026-12-01'],
    viewDay: windowHit.day ?? undefined,
    topBucket: windowHit.bucket,
  });
  assert.ok(windowHtml.includes('<b>11월 25일 (수)</b>'));
  assert.ok(!windowHtml.includes('다음 달까지'), 'today v5: no shortcut in the head');

  // 4. Scrolling further down to 1월 bucket switches head to "1월":
  const janView = makeView(listTop, [
    { top: listTop - 360, bottom: listTop - 10, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
    { top: listTop - 2, bottom: listTop + 46, dataset: { v4Bucket: '2027-01-01', v4BucketFrom: '2027-01-01' } },
  ]);
  const janHit = readTopVisible(janView, true);
  assert.deepEqual(janHit, { day: '2027-01-01', bucket: '2027-01-01' });

  const janHtml = renderV4(tasks, {
    initialOpenBuckets: ['2026-12-01'],
    viewDay: janHit.day ?? undefined,
    topBucket: janHit.bucket,
  });
  assert.ok(janHtml.includes('<b>1월</b>'));
  assert.ok(!janHtml.includes('다음 달까지'));
});

test('P3 날짜 표기: 월 시작일·버킷 날짜·빈 날·임시 줄·달력 시트 버튼 모두 "N월 D일 요일" 규칙을 지킨다', () => {
  const plainText = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const dayHeadingHtml = (html: string, date: string) => {
    const marker = 'data-test-block="day/' + date + '"';
    const start = html.indexOf(marker);
    assert.ok(start >= 0, 'missing day block ' + date);
    const hStart = html.indexOf('<h2>', start);
    const hEnd = html.indexOf('</h2>', hStart);
    return html.slice(hStart, hEnd + 5);
  };
  const dayHeadingText = (html: string, date: string) => plainText(dayHeadingHtml(html, date));

  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-25' }),
    mkTask('t4', '보고서 초안 제출', { do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
    mkTask('d2', '엄마 생신 선물 사기', { do_date: '2026-12-18' }),
    mkTask('j1', '신년 계획', { do_date: '2027-01-01' }),
  ];

  // 1. Month-start day in 7-day window (12월 1일 화) and bucket days (12월 4일 금, 12월 18일 금, 1월 1일 금)
  const html = renderV4(tasks, { initialOpenBuckets: ['2026-12-01', '2027-01-01'] });
  // 오늘 화면 정리 3 (12/5): '7 월' read as July — a day head reads '1일 (화)', another month '12월 1일 (화)'.
  assert.ok(dayHeadingHtml(html, '2026-12-01').includes('<span>12월</span><span>1일</span><span data-wd="2">(화)</span>'));
  // 머리 3단계 v2 (12/5): a date head has no count; '내일' follows the date.
  assert.equal(dayHeadingText(html, '2026-12-01'), '12월 1일 (화)');
  assert.ok(!dayHeadingText(html, '2026-12-01').includes('12월 1 화'), 'must include 일');
  assert.equal(dayHeadingText(html, '2026-12-04'), '12월 4일 (금)');
  assert.equal(dayHeadingText(html, '2026-12-18'), '12월 18일 (금)');
  assert.equal(dayHeadingText(html, '2027-01-01'), '1월 1일 (금)');

  // 2. Empty-day rows (including empty tomorrow never folded, folded runs, and expanded rows).
  // 머리 3단계 v2 r1: they are write rows of an empty list only; a list with a task on today shows none of them.
  const withToday = renderV4([mkTask('t1', '주간 회의', { do_date: '2026-11-25' })]);
  assert.ok(!withToday.includes('data-v4-empty=') && !withToday.includes('· 내일</b>'), 'no empty day rows beside tasks');
  const emptyHtml = renderV4([]);
  assert.ok(!emptyHtml.includes('data-v4-empty=') && emptyHtml.includes('data-wa-start'), 'only the write row in an empty list');
  assert.ok(!emptyHtml.includes('27~30일 · 비어 있음'), 'Nov 27-30: the folded run is not shown (12/5)');
  assert.ok(!emptyHtml.includes('비어 있음'), 'Dec 1-2: not shown either');
  const expandedEmptyHtml = renderV4([], {
    initialExpandedEmpty: ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'],
  });
  assert.ok(expandedEmptyHtml.includes('<b>27일 (금)</b>'));
  assert.ok(expandedEmptyHtml.includes('<b>12월 1일 (화)</b>'));
  assert.ok(expandedEmptyHtml.includes('<b>12월 2일 (수)</b>'));
  assert.ok(expandedEmptyHtml.includes('▴ 접기'));

  // 3. Temporary rows (month-start 12/01, bucket 12/20, next-year month-start 01/01)
  const tempDec1 = renderV4([], { initialTempKey: 'day/2026-12-01' });
  assert.equal(dayHeadingText(tempDec1, '2026-12-01'), '12월 1일 (화) 쓰지 않고 다른 곳을 누르면 사라집니다');

  const tempDec20 = renderV4([], { initialOpenBuckets: ['2026-12-01'], initialTempKey: 'day/2026-12-20' });
  assert.equal(dayHeadingText(tempDec20, '2026-12-20'), '12월 20일 (일) 쓰지 않고 다른 곳을 누르면 사라집니다');

  const tempJan1 = renderV4([], { initialOpenBuckets: ['2027-01-01'], initialTempKey: 'day/2027-01-01' });
  assert.equal(dayHeadingText(tempJan1, '2027-01-01'), '1월 1일 (금) 쓰지 않고 다른 곳을 누르면 사라집니다');

  // 4. Calendar sheet confirm buttons (month-start and regular days, jump and pick modes)
  const sheetJumpDec1 = renderToStaticMarkup(React.createElement(PhoneCalendarSheet, {
    today: TODAY, initial: '2026-12-01', mode: 'jump', hasDot: () => false, onConfirm: () => {}, onClose: () => {},
  }));
  assert.ok(sheetJumpDec1.includes('12월 1일 화로 가기'));

  const sheetPickDec1 = renderToStaticMarkup(React.createElement(PhoneCalendarSheet, {
    today: TODAY, initial: '2026-12-01', mode: 'pick', hasDot: () => false, onConfirm: () => {}, onClose: () => {},
  }));
  assert.ok(sheetPickDec1.includes('12월 1일 화에 쓰기'));
});

test('P2 r3 회귀(Codex 390x540 재현): 목록 끝 근처 접힌 12월 버킷이 맨 위에 있을 때 반복 스크롤 읽기에도 날짜 머리·스크롤 한계가 교대하지 않는다', () => {
  // Codex repro fixture: today 2026-11-25, 4 tasks in collapsed 12월 bucket, 1 task in open 2월 bucket.
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-25' }),
    mkTask('t2', '보고서 초안 제출', { do_date: '2026-12-01' }),
    mkTask('m1', '연말 정산 서류 모으기', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
    mkTask('d2', '엄마 생신 선물 사기', { do_date: '2026-12-18' }),
    mkTask('d3', '가족 저녁', { do_date: '2026-12-18' }),
    mkTask('f1', '2월 합성 일정', { do_date: '2027-02-08' }),
  ];

  // 390x540 viewport model derived from the actual rendered phoneTop DOM (v1.3 single 44px row):
  // header (52) + phoneTop (44, fixed) + bottomNav (54) -> clientHeight = 390; maxScroll = 1180 - 390 = 790.
  const VIEWPORT_H = 540, HEADER_H = 52, NAV_H = 54, SCROLL_CONTENT_H = 1180;
  const contentNodes = [
    { y: 0, h: 739, dataset: { tuDay: '2026-12-01' } },
    { y: 739, h: 44, dataset: { tuDay: '2026-12-02' } },
    { y: 791, h: 48, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
    { y: 847, h: 48, dataset: { v4Bucket: '2027-01-01', v4BucketFrom: '2027-01-01' } },
    { y: 903, h: 229, dataset: { v4Bucket: '2027-02-01', v4BucketFrom: '2027-02-01' } },
  ];
  const measurePhoneTopHeight = (html: string) => {
    assert.ok(html.includes('data-v4-date-head=""'));
    assert.ok(!html.includes('data-v4-ahead-row='), 'today v5: the date head has no shortcut slot');
    return 48;
  };

  let viewDay: string | undefined = TODAY;
  let topBucket: string | null = null;
  let scrollTop = 790; // Places collapsed 12월 bucket at relativeTop = 1.

  const trace: Array<{ scrollTop: number; maxScroll: number; head: string; shortcutVisible: boolean; bucket: string | null }> = [];
  for (let pass = 0; pass < 5; pass++) {
    const html = renderV4(tasks, {
      initialOpenBuckets: ['2027-02-01'],
      viewDay,
      topBucket,
    });
    const listTop = HEADER_H + measurePhoneTopHeight(html);
    const clientHeight = VIEWPORT_H - listTop - NAV_H;
    const maxScroll = Math.max(0, SCROLL_CONTENT_H - clientHeight);
    scrollTop = Math.min(scrollTop, maxScroll);

    const fakeView = {
      getBoundingClientRect: () => ({ top: listTop }),
      querySelectorAll: () => contentNodes.map(n => ({
        dataset: n.dataset,
        getBoundingClientRect: () => ({ top: listTop + n.y - scrollTop, bottom: listTop + n.y + n.h - scrollTop }),
      })),
    } as unknown as HTMLElement;

    const hit = readTopVisible(fakeView, true);
    if (hit.day) viewDay = hit.day;
    if (hit.day || hit.bucket) topBucket = hit.bucket;

    const nextHtml = renderV4(tasks, {
      initialOpenBuckets: ['2027-02-01'],
      viewDay,
      topBucket,
    });
    const headMatch = /data-v4-date-head=""[^>]*><b>([^<]+)<\/b>/.exec(nextHtml);
    assert.ok(headMatch, 'date head markup present');
    trace.push({
      scrollTop,
      maxScroll,
      head: headMatch[1],
      shortcutVisible: nextHtml.includes('data-v4-ahead=""'),
      bucket: hit.bucket,
    });
  }

  for (const step of trace) {
    assert.deepEqual(step, {
      scrollTop: 790,
      // today v5: the date head is 48px (was 44), so the list is 4px shorter: 1180 - (540 - 52 - 48 - 54) = 794.
      maxScroll: 794,
      head: '12월',
      shortcutVisible: false,
      bucket: '2026-12-01',
    }, 'head, shortcut, scrollTop, and maxScroll stay locked with no alternation');
  }
});

test('상단 고정 영역 높이·너비 불변: 바로가기 표시/숨김 및 스크롤 상태에서 레이아웃 공간·비포커스 숨김·폰 헤더 고정을 유지한다', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-25' }),
    mkTask('m1', '연말 정산 서류 모으기', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('d1', '치과 예약', { do_date: '2026-12-04' }),
  ];

  // 1. Visible shortcut (at today with tasks through next month)
  const visibleHtml = renderV4(tasks, { viewDay: TODAY, topBucket: null });
  // 2. Hidden shortcut while scrolled into a bucket
  const hiddenByScrollHtml = renderV4(tasks, { viewDay: '2026-12-03', topBucket: '2026-12-01' });
  // 3. Hidden shortcut when aheadCount === 0
  const hiddenByZeroHtml = renderV4([mkTask('t1', '주간 회의', { do_date: '2026-11-25' })], { viewDay: TODAY, topBucket: null });

  // today v5: the one-line date head is the same in every state — the date button, no shortcut slot that could
  // appear, disappear or change its width; only a far month adds '오늘로'.
  for (const [label, html] of [['today', visibleHtml], ['in-bucket', hiddenByScrollHtml], ['zero-count', hiddenByZeroHtml]] as const) {
    assert.ok(html.includes('data-v4-date-head=""'), label + ' keeps the date button');
    assert.ok(!html.includes('data-v4-ahead'), label + ' has no shortcut slot');
    assert.ok(!html.includes('다음 달까지'), label);
  }
  assert.ok(hiddenByScrollHtml.includes('data-v4-today-btn=""'), 'a far month offers 오늘로');
  assert.ok(!visibleHtml.includes('data-v4-today-btn=""'));

  // CSS rules guarantee identical 44px height & slot width (visibility: hidden, never display: none) and single-line top row.
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const rule = (sel: string) => {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, 'missing CSS rule ' + sel);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };
  assert.match(rule('.phoneTop5 {'), /height: auto; min-height: 48px; max-height: none/);
  assert.match(rule('.root .phoneDateHead {'), /flex-wrap:\s*nowrap/);
  assert.match(rule('.phoneDateHead b {'), /white-space:\s*nowrap/);

  // TuToday fixed header never compacts or toggles .r2 while scrolling on phone (!wide).
  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(/if\(preview && wide[^)]*querySelector\('\[data-plus-dragging\]'\)\)setCompact\(/.test(tuToday), 'phone scroll must not compact header');
  assert.ok(tuToday.includes("const compactTop=preview && wide && compact && tab==='today';"), 'compactTop is wide-only');
  assert.ok(tuToday.includes("data-v4-top={compactTop?'compact':'full'}"), 'phone header stays full height');
});

test('Today Tidy v1.3: 고른 날에 쓰는 동안 📅 버튼에 고른 날이 표시되고(sim 8), 이번 주 안에가 오늘 아래에 온다', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-26' }),
    mkTask('w1', '운동 세 번 하기', { do_unit: 'week', do_date: '2026-11-23' }),
    mkTask('t2', '은행 들르기', { do_date: '2026-11-27' }),
  ];
  const html = renderV4(tasks, { today: '2026-11-26', start: '2026-11-26', initialChosenDay: '2026-12-18' });

  // Sim finding 8: chosen date shown in calendar button while writing (inline SVG, no emoji)
  assert.ok(!html.includes('📅'));
  assert.ok(html.includes('<b>12월 18일 (금)</b>'));

  // Order on phone: today tasks -> "이번 주 안에" fold row -> fixed spacer -> 다가오는 일 (머리 3단계 v2) -> tomorrow
  const order = [
    '주간 회의',
    'data-v4-row="periods"',
    'data-v4-today-spacer=""',
    'data-v4-section-head="upcoming"',
    '은행 들르기',
  ].map(s => html.indexOf(s));
  assert.ok(order.every(i => i >= 0), 'all sections present in order');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'today tasks -> 이번 주 안에 -> spacer -> 다가오는 일 -> tomorrow');
  assert.ok(html.includes('이번 주 안에'));
});

test('오늘 화면 정리 3 (12/5): 매달 1일에 "N월 안에"가 있어도 빈 "N월 남은 날"·"1월~3월" 줄은 보이지 않고, 접힌 줄이 그 일을 든다', () => {
  const dec1 = '2026-12-01';
  const tasks = [
    mkTask('t1', '아침 회의', { do_date: dec1 }),
    mkTask('m1', '연말 정산 서류', { do_unit: 'month', do_date: '2026-12-01' }),
    mkTask('m2', '겨울 옷 정리', { do_unit: 'month', do_date: '2026-12-01' }),
  ];
  const html = renderV4(tasks, { today: dec1, start: dec1, end: '2027-03-31' });

  // Fold row holds the two "12월 안에" tasks (today v5: the phone box names the month)
  assert.ok(html.includes('12월 안에'));
  // No '12월 남은 날 · 위에 2개 ↑', no '1월~3월 · 비어 있음'.
  assert.ok(!html.includes('data-v4-bucket="'));
  assert.ok(!html.includes('위에 2개'));
  assert.ok(!html.includes('비어 있음'));
});

test('태블릿/PC(phone: false) 및 비미리보기 렌더링 유지: v1.3 폰 변경이 태블릿/PC에 영향을 주지 않는다', () => {
  const tasks = [
    mkTask('t1', '주간 회의', { do_date: '2026-11-26' }),
    mkTask('w1', '운동 세 번 하기', { do_unit: 'week', do_date: '2026-11-23' }),
  ];
  const wideHtml = renderV4(tasks, { today: '2026-11-26', start: '2026-11-26', phone: false });

  // No phone top bar, no phone spacer
  assert.ok(!wideHtml.includes('data-v4-phone-top=""'));
  assert.ok(!wideHtml.includes('data-v4-today-spacer=""'));
  // Today keeps its own heading and tomorrow bar on wide
  assert.ok(wideHtml.includes('오늘'));
  assert.ok(wideHtml.includes('data-v4-row="tomorrow-bar"'));
  // 머리 3단계 v2 (장면 ③): the period fold row sits under today's lines on wide too (it was above today)
  assert.ok(wideHtml.indexOf('data-v4-row="periods"') > wideHtml.indexOf('data-test-block="day/2026-11-26"'));
  // Empty days are not B-folded on wide. PC 오늘 맞춤 (11/27): like the phone, no "+ 쓰기" text (the whole row writes)
  // and no [날짜 고르기] on month buckets (an empty month's row opens the calendar with '그달 안에 쓰기').
  assert.ok(!wideHtml.includes('+ 쓰기'));
  // An empty list now leaves only today's write row.
  assert.ok(!wideHtml.includes('data-v4-empty='), 'no empty day rows beside tasks');
  const wideEmpty = renderV4([], { today: '2026-11-26', start: '2026-11-26', phone: false });
  assert.ok(!wideEmpty.includes('data-v4-empty=') && wideEmpty.includes('data-wa-start'));
  assert.ok(!wideEmpty.includes('data-v4-row="tomorrow-bar"'), 'a fresh PC list has no zero-count tomorrow link');
  assert.ok(!wideHtml.includes('28~29일 · 비어 있음') && !wideEmpty.includes('28~29일 · 비어 있음'));
  assert.ok(!wideHtml.includes('날짜 고르기') && !wideHtml.includes('data-v4-bucket-pick'));
  // 오늘 화면 정리 3 (12/5): an empty month row is not shown on PC either.
  assert.ok(!wideHtml.includes('data-v4-bucket-toggle="2027-01-01"'), 'no empty month row');
  assert.ok(!wideHtml.includes('12월 남은 날~2월'));

  // Non-preview gate & expanded empty runs re-folding on tab leave (component state only, unmounted when tab !== 'today')
  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuToday.includes("{tab==='today' && !(preview && past) &&"), 'V4Days unmounts when leaving the today tab so expanded empty runs re-fold');
  assert.ok(tuToday.includes("heading:date===today?shortDayWithWeekday(date)+' · 오늘 · 남은 일 '+remainingToday+'개':shortDayWithWeekday(date)"), 'non-preview day list render is unchanged');
  const v4Src = fs.readFileSync(path.join(__dirname, 'V4Days.tsx'), 'utf8');
  assert.ok(!v4Src.includes('expandedEmpty') || !v4Src.includes('localStorage.setItem') && !v4Src.includes('writeExpandedEmpty'), 'expandedEmpty stays in component state only');
  assert.ok(v4Src.includes('target.getBoundingClientRect().top - view.getBoundingClientRect().top - 8'), 'sim fix 2: scrolling to a row stops with 8px clearance');
});

test('다듬기 A1–A4: 선 아이콘(이모지 없음), 머리/화살표/숫자 통일, 반복 안내 닫기 유지, 입력 영역 최소 높이와 미래 줄 구분', () => {
  const tasks = [
    mkTask('t1', '오늘 할 일', { do_date: '2026-11-26' }),
    mkTask('w1', '이번 주 할 일', { do_unit: 'week', do_date: '2026-11-23' }),
    mkTask('t2', '내일 할 일', { do_date: '2026-11-27' }),
    mkTask('w2', '다음 주 할 일', { do_unit: 'week', do_date: '2026-11-30' }),
    mkTask('d1', '12월 할 일', { do_date: '2026-12-10' }),
  ];
  const dailyRepeat = {
    id: 'repeat-00000000-0000-4000-8000-000000000001',
    title: '물 마시기',
    memo: null,
    folder_id: null,
    time: null,
    checklist: [],
    rule: { freq: 'daily' as const },
    start_date: '2026-11-01',
    ends: { kind: 'none' as const },
    notify_off: false,
    stopped_on: null,
    prev_repeat_id: null,
    seq: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    delete_batch: null,
    origin: null,
    ext: {},
    groups: {},
  };

  // A1: no 📅 emoji, inline SVG with currentColor, space-between top bar stays 44px, lighter pill background
  const mem = new Map<string, string>();
  const hintStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };
  const html = renderV4(tasks, {
    today: '2026-11-26',
    start: '2026-11-26',
    repeats: [dailyRepeat],
    repeatHintStorage: hintStorage,
  });
  assert.ok(!html.includes('📅'), 'A1: no colour calendar emoji');
  assert.ok(!html.includes('data-v4-cal-icon'), 'A1 (today v5): the date head is the date alone');
  assert.ok(!html.includes('data-v4-past-btn='), 'A1 (today v5): 지난 날 is in ⋯');

  // A2 (머리 3단계 v2): one fold mark at the right end (› / ⌄), bare numbers everywhere, no ▾ after folder names
  assert.ok(/이번 주 안에 · <span>1<\/span><\/span>[^]*?›/.test(html), 'A2: 이번 주 안에 · 1 ›');
  assert.ok(html.includes('다음 주 안에') && !html.includes('>1개<'), 'A2: 다음 주 안에 uses bare count without 개');
  assert.ok(/12월 남은 날<\/span><span aria-hidden="true">·<\/span><span>1<\/span>/.test(html), 'A2: collapsed bucket · 1 ›');
  assert.ok(!html.includes('▾'), 'A2: no ▾ left');
  const dayBlockSrc = fs.readFileSync(path.join(__dirname, 'DayBlock.tsx'), 'utf8');
  assert.ok(!dayBlockSrc.includes('<span className={d4.caret} aria-hidden="true">▾</span>'), 'A2: trailing ▾ removed after folder names');

  // A3: repeat notice appears with × button; once dismissed in storage, next render omits it completely
  assert.ok(html.includes('이후 반복은 숨김 · 날짜를 누르면 보여요'), 'A3: repeat notice shown initially');
  assert.ok(html.includes('data-v4-repeat-hint="visible"') && html.includes('data-v4-repeat-hint-close=""'), 'A3: dismiss × button rendered');
  const { dismissRepeatHint } = req('../../../../lib/flow/task-unit/compute/today-v4') as typeof import('../../../../lib/flow/task-unit/compute/today-v4');
  dismissRepeatHint(hintStorage);
  const afterDismiss = renderV4(tasks, {
    today: '2026-11-26',
    start: '2026-11-26',
    repeats: [dailyRepeat],
    repeatHintStorage: hintStorage,
  });
  assert.ok(!afterDismiss.includes('이후 반복은 숨김 · 날짜를 누르면 보여요'), 'A3: dismissed notice stays hidden on next render');
  assert.ok(!afterDismiss.includes('data-v4-repeat-hint='), 'A3: dismissed notice takes no space on next render');

  // A4: write spacer + 1px line, future rows marked (today unmarked)
  const todayWrap = html.slice(html.indexOf('data-tu-v4-block="day/2026-11-26"'), html.indexOf('data-test-block="day/2026-11-26"'));
  assert.ok(!todayWrap.includes('data-v4-future=""'), 'A4: today block is not marked as future');
  const tomorrowWrap = html.slice(html.indexOf('data-tu-v4-block="day/2026-11-27"'), html.indexOf('data-test-block="day/2026-11-27"'));
  assert.ok(tomorrowWrap.includes('data-v4-future=""'), 'A4: tomorrow block is marked as future');
  // 머리 3단계 v2: the next-week period is a folded level-3 row ('다음 주 안에 · 1 ›'); its block shows once opened.
  assert.ok(html.includes('data-v4-period-fold="week/2026-11-30" aria-expanded="false"'), 'A4: next-week period folds to one row');
  assert.ok(!html.includes('data-test-block="week/2026-11-30"'), 'A4: its lines wait behind the row');

  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const rule = (sel: string) => {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, 'missing CSS rule ' + sel);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };
  assert.match(rule('.phoneTop {'), /justify-content:\s*space-between/);
  assert.match(rule('.phoneTop5 {'), /height: auto; min-height: 48px; max-height: none/);
  assert.match(rule('.root .phoneDateHead {'), /background:\s*var\(--v4-pill\)/);
  assert.match(rule('.lb {'), /font-size:\s*\.8125rem/); // parts rules v1.3: 14 → 13 (t4); 13px in rem since text-scale 1b
  assert.match(rule('.lb {'), /font-weight:\s*600/);
  assert.match(rule('.wkTitle {'), /font-size:\s*13px/);
  assert.match(rule('.wkTitle {'), /font-weight:\s*600/);
  assert.match(rule('.rg {'), /font-size:\s*\.75rem/);
  assert.match(rule('.wkRange {'), /font-size:\s*12px/);
  assert.match(rule('.root .todaySpacer {'), /height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(rule('.root .todaySpacer {'), /min-height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(rule('.root .todaySpacer {'), /max-height:\s*calc\(1\.375rem \+ 22px\)/);
  assert.match(rule('.todayDivider {'), /height:\s*1px/);
  assert.match(rule('.root .futureSection :global([data-tu-line] textarea) {'), /color:\s*var\(--v4-ink\)/);
  assert.match(rule('.root .futureSection :global([data-tu-line] textarea) {'), /padding-block:\s*8px/); // parts rules v1.3: 4px steps
  assert.match(rule('.root .futureSection :global([data-tu-line] textarea) {'), /min-height:\s*42px/);

  // next14c #4 (Gemini 6b): upcoming title uses primary text color, folder/time metadata above uses secondary muted color and 12px font.
  assert.match(rule('.timeAbove {'), /font-size:\s*\.75rem/); // 12px at 100%
  assert.match(rule('.timeAbove {'), /color:\s*var\(--v4-ink2\)/);
  assert.match(rule('.root .timeAbove > button {'), /color:\s*var\(--v4-ink2\)/);
  assert.match(rule('.root .futureSection :global([data-tu-line] [data-v4-skipped] textarea) {'), /color:\s*var\(--v4-ink3\)/);
  const lineSrc = fs.readFileSync(path.join(__dirname, '../line/TuLine.tsx'), 'utf8');
  assert.match(lineSrc, /data-v4-skipped=\{preview && row\?\.status === 'skipped' \? '' : undefined\}/);

  const d4Css = fs.readFileSync(path.join(__dirname, 'TodayD4.module.css'), 'utf8');
  const d4Rule = (sel: string) => {
    const idx = d4Css.indexOf(sel);
    assert.ok(idx >= 0, 'missing D4 CSS rule ' + sel);
    return d4Css.slice(idx, d4Css.indexOf('}', idx) + 1);
  };
  assert.match(d4Rule('.repeatHint {'), /height:\s*44px/);
  assert.match(d4Rule('.repeatHintHidden {'), /visibility:\s*hidden/);
  assert.doesNotMatch(d4Rule('.repeatHintHidden {'), /display:\s*none/);
});
