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
    store,
  } as Record<string, unknown>,
    options.v4?.head ? React.createElement('h2', null, options.v4.head) : null,
    roots.map(t => React.createElement('div', { key: t }, t)),
    options.showBlank ? React.createElement('textarea', { 'data-tu-blank': 'true' }) : null,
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

test('V4Days 폰 첫 화면: 날짜 머리, "다음 달까지 4개 ›", 7일 빈 칸 "+ 쓰기", 접힌 달 버킷', () => {
  // Exact scenario from mockup ① & ② (today = 2026-11-25)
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

  // Date head & "다음 달까지 4개 ›"
  assert.ok(html.includes('오늘 · 11월 25일 수'), 'date head wording matches mockup');
  assert.ok(html.includes('다음 달까지 4개 ›'), 'counts 12월 남은 날 only (12/01 in 7-day window and 2월 excluded)');

  // Empty "+ 쓰기" rows in the 7-day window
  for (const label of ['27일 금', '29일 일', '30일 월', '2일 수']) {
    assert.ok(html.includes(label), 'empty day row ' + label);
  }
  assert.ok(html.includes('+ 쓰기'));

  // Collapsed buckets: 12월 남은 날 (4개 ›), 1월 (비어 있음), 2월 (1개 ›), and no 3월
  assert.ok(html.includes('12월 남은 날'));
  assert.ok(html.includes('4개 ›'));
  assert.ok(html.includes('1월') && html.includes('비어 있음'));
  assert.ok(html.includes('2월') && html.includes('1개 ›'));
  assert.ok(html.includes('날짜 고르기'));
  assert.ok(!html.includes('data-v4-bucket="2027-03-01"'), 'empty 4th month is omitted');

  // Collapsed 12월 남은 날 hides its inner tasks until expanded
  assert.ok(!html.includes('연말 정산 서류 모으기'));
  assert.ok(!html.includes('치과 예약'));
  assert.ok(!html.includes('+ 12월 안에 쓰기'));
});

test('V4Days 버킷 펼치기/접기: 펼치면 "N월 안에" → 날짜별 할 일 → "+ N월 안에 쓰기" 순으로 표시', () => {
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
  assert.ok(expanded.includes('4개 ▴'));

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

test('V4Days 빈 버킷 쓰기 대상은 해당 달 블록("month/YYYY-MM-01")이다', () => {
  assert.equal(bucketMonthWriteKey({ month: '2027-01-01' }), 'month/2027-01-01');
  const html = renderV4([]);
  // Empty 1월 bucket button targets month/2027-01-01 directly
  assert.ok(html.includes('data-v4-bucket-toggle="2027-01-01" data-v4-bucket-target="month/2027-01-01"'));
  assert.ok(html.includes('data-v4-bucket-toggle="2027-02-01" data-v4-bucket-target="month/2027-02-01"'));
  // And when n === 0 through next month, "다음 달까지" is hidden
  assert.ok(!html.includes('다음 달까지'), '"다음 달까지 n개 ›" hides when n is 0');
});

test('V4Days "다음 달까지 n개 ›": 2월에만 할 일이 있으면 숨기고, 12월에 생기면 표시한다', () => {
  const onlyFeb = renderV4([mkTask('f1', '건강검진', { do_date: '2027-02-10' })]);
  assert.ok(!onlyFeb.includes('다음 달까지'), '2월 is beyond next month so n = 0 -> hidden');

  const withDecMonthOnly = renderV4([mkTask('m1', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' })]);
  assert.ok(withDecMonthOnly.includes('다음 달까지 1개 ›'));

  // Scrolled into December buckets: date head shows "12월"
  const scrolled = renderV4([mkTask('m1', '연말 정산', { do_unit: 'month', do_date: '2026-12-01' })], { viewDay: '2026-12-03' });
  assert.ok(scrolled.includes('<b>12월</b>'));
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
});

test('게이트 및 44px 터치 영역: 비미리보기 경로 분리, v4Part 지연 로딩, 스타일 최소 높이 확인', () => {
  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuToday.includes("const V4Days = v4Part('V4Days')"), 'V4Days stays behind v4Part lazy gate');
  assert.ok(tuToday.includes('preview && !wide && <div ref={setPhoneHeadHost}'), 'phone head host is preview-only and phone-only');

  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  for (const sel of ['.phoneDateHead', '.aheadBtn', '.empRow', '.bucketPick', '.bucketAdd', '.calHead button', '.calQuick button', '.calDay']) {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, 'missing selector ' + sel);
    const block = css.slice(idx, css.indexOf('}', idx));
    assert.match(block, /min-height:\s*(44|48)px/, sel + ' keeps >= 44px touch target');
  }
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
  assert.ok(!expandedHtml.includes('오늘 · 11월 25일 수'), 'today date head must not remain');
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
  assert.ok(windowHtml.includes('<b>오늘 · 11월 25일 수</b>'));
  assert.ok(windowHtml.includes('다음 달까지 4개 ›'));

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
  assert.ok(dayHeadingHtml(html, '2026-12-01').includes('<span>12월</span><span>1일</span><span data-wd="2">화</span>'));
  assert.equal(dayHeadingText(html, '2026-12-01'), '12월 1일 화 1개');
  assert.ok(!dayHeadingText(html, '2026-12-01').includes('12월 1 화'), 'must include 일');
  assert.equal(dayHeadingText(html, '2026-12-04'), '12월 4일 금 1개');
  assert.equal(dayHeadingText(html, '2026-12-18'), '12월 18일 금 1개');
  assert.equal(dayHeadingText(html, '2027-01-01'), '1월 1일 금 1개');

  // 2. Empty-day rows (including empty 12월 1일 화)
  const emptyHtml = renderV4([mkTask('t1', '주간 회의', { do_date: '2026-11-25' })]);
  assert.ok(emptyHtml.includes('<b>내일 · 26일 목</b>'));
  assert.ok(emptyHtml.includes('<b>27일 금</b>'));
  assert.ok(emptyHtml.includes('<b>12월 1일 화</b>'));
  assert.ok(emptyHtml.includes('<b>2일 수</b>'));

  // 3. Temporary rows (month-start 12/01, bucket 12/20, next-year month-start 01/01)
  const tempDec1 = renderV4([], { initialTempKey: 'day/2026-12-01' });
  assert.equal(dayHeadingText(tempDec1, '2026-12-01'), '12월 1일 화 쓰지 않고 다른 곳을 누르면 사라집니다');

  const tempDec20 = renderV4([], { initialOpenBuckets: ['2026-12-01'], initialTempKey: 'day/2026-12-20' });
  assert.equal(dayHeadingText(tempDec20, '2026-12-20'), '12월 20일 일 쓰지 않고 다른 곳을 누르면 사라집니다');

  const tempJan1 = renderV4([], { initialOpenBuckets: ['2027-01-01'], initialTempKey: 'day/2027-01-01' });
  assert.equal(dayHeadingText(tempJan1, '2027-01-01'), '1월 1일 금 쓰지 않고 다른 곳을 누르면 사라집니다');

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

  // 390x540 viewport model derived from the actual rendered phoneTop DOM:
  // header (52) + phoneTop padding (4) + dateHead (44) + aheadRow (44 if kept in DOM) + bottomNav (54).
  const VIEWPORT_H = 540, HEADER_H = 52, NAV_H = 54, SCROLL_CONTENT_H = 1132;
  const contentNodes = [
    { y: 0, h: 739, dataset: { tuDay: '2026-12-01' } },
    { y: 739, h: 44, dataset: { tuDay: '2026-12-02' } },
    { y: 791, h: 48, dataset: { v4Bucket: '2026-12-01', v4BucketFrom: '2026-12-03' } },
    { y: 847, h: 48, dataset: { v4Bucket: '2027-01-01', v4BucketFrom: '2027-01-01' } },
    { y: 903, h: 229, dataset: { v4Bucket: '2027-02-01', v4BucketFrom: '2027-02-01' } },
  ];
  const measurePhoneTopHeight = (html: string) => {
    assert.ok(html.includes('data-v4-date-head=""'));
    const hasAheadSlot = html.includes('data-v4-ahead-row=');
    return 4 + 44 + (hasAheadSlot ? 44 : 0);
  };

  let viewDay: string | undefined = TODAY;
  let topBucket: string | null = null;
  let scrollTop = 790; // Right at maxScrollTop = 790, placing collapsed 12월 bucket at relativeTop = 1.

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
      maxScroll: 790,
      head: '12월',
      shortcutVisible: false,
      bucket: '2026-12-01',
    }, 'head, shortcut, scrollTop, and maxScroll stay locked with no alternation');
  }
});

test('상단 고정 영역 높이 불변: 바로가기 표시/숨김 및 스크롤 상태에서 레이아웃 공간·비포커스 숨김·폰 헤더 고정을 유지한다', () => {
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

  const aheadSlot = (html: string) => {
    const start = html.indexOf('data-v4-ahead-row=');
    assert.ok(start >= 0, 'aheadRow slot must always remain mounted');
    const divEnd = html.indexOf('</div>', start);
    return html.slice(start, divEnd + 6);
  };

  const visSlot = aheadSlot(visibleHtml);
  assert.ok(visSlot.includes('data-v4-ahead-row="visible"'));
  assert.ok(visSlot.includes('data-v4-ahead=""'));
  assert.ok(visSlot.includes('다음 달까지 2개 ›'));
  assert.ok(!visSlot.includes('aria-hidden="true"'));
  assert.ok(!visSlot.includes('tabindex="-1"'));
  assert.ok(!visSlot.includes('disabled'));

  for (const [label, html] of [['in-bucket', hiddenByScrollHtml], ['zero-count', hiddenByZeroHtml]] as const) {
    const hidSlot = aheadSlot(html);
    assert.ok(hidSlot.includes('data-v4-ahead-row="hidden"'), label + ' keeps aheadRow slot');
    assert.ok(hidSlot.includes('<button type="button"'), label + ' keeps button element for identical height');
    assert.ok(hidSlot.includes('data-v4-ahead-hidden="true"'), label + ' marks button hidden');
    assert.ok(hidSlot.includes('aria-hidden="true"'), label + ' hides from assistive tech');
    assert.ok(hidSlot.includes('tabindex="-1"'), label + ' removes from tab order');
    assert.ok(hidSlot.includes('disabled=""'), label + ' disables hidden button');
    assert.ok(!hidSlot.includes('data-v4-ahead=""'), label + ' omits active shortcut marker');
    assert.ok(!hidSlot.includes('다음 달까지'), label + ' hides shortcut text');
  }

  // CSS rules guarantee identical offset and height (visibility: hidden, never display: none) and single-line date head.
  const css = fs.readFileSync(path.join(__dirname, 'TuTodayV4.module.css'), 'utf8');
  const rule = (sel: string) => {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, 'missing CSS rule ' + sel);
    return css.slice(idx, css.indexOf('}', idx) + 1);
  };
  assert.match(rule('.aheadRow {'), /min-height:\s*44px/);
  assert.match(rule('.root .aheadBtn {'), /min-height:\s*44px/);
  assert.match(rule('.root .aheadBtn {'), /white-space:\s*nowrap/);
  const hiddenRule = rule('.root .aheadBtnHidden');
  assert.match(hiddenRule, /visibility:\s*hidden/);
  assert.match(hiddenRule, /pointer-events:\s*none/);
  assert.doesNotMatch(hiddenRule, /display:\s*none/);
  assert.match(rule('.root .phoneDateHead {'), /flex-wrap:\s*nowrap/);
  assert.match(rule('.phoneDateHead b {'), /white-space:\s*nowrap/);

  // TuToday fixed header never compacts or toggles .r2 while scrolling on phone (!wide).
  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.ok(tuToday.includes('if(preview && wide)setCompact('), 'phone scroll must not compact header');
  assert.ok(tuToday.includes("const compactTop=preview && wide && compact && tab==='today';"), 'compactTop is wide-only');
  assert.ok(tuToday.includes("data-v4-top={compactTop?'compact':'full'}"), 'phone header stays full height');
});
