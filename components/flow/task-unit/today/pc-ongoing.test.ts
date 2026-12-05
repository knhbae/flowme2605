// 5회차 — PC(넓은 화면) 날짜 머리 아래 '하는 중' 접힘/펼침 칸 단위 & 렌더 테스트
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  formatPcOngoingSummary, isPcOngoingNarrow, PC_ONGOING_EXPANDED_LIMIT, PC_ONGOING_NARROW_PX,
  PC_ONGOING_OPEN_KEY, pcOngoingMoreLabel, readPcOngoingOpen, writePcOngoingOpen,
} from '../../../../lib/flow/task-unit/compute/pc-ongoing';
import { buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { isOpenOngoing, todayListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { RenderBlock } from './DayBlock';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key,
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { OngoingSection, PcOngoingSection } = req('./OngoingSection') as typeof import('./OngoingSection');
const { V4Days } = req('./V4Days') as typeof import('./V4Days');

const TODAY = '2026-12-02';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
  ...over,
});

const ogExt = (mode: 'active' | 'paused' = 'active', started = '2026-11-20'): TuTask['ext'] => ({
  ongoing: { mode, started_on: started, active_since: started },
});

const mkStore = (tasks: TuTask[], folders: TuFolder[] = []): TuStore => ({
  deviceId: 'dev-pc', readOnly: false, owner: 'o',
  getFolders: () => folders, getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id),
  getDayRecords: () => [], getRecordNotes: () => [], getRepeats: () => [], getOccurrences: () => [],
  getDayMemos: () => [], getConflicts: () => [], getTimeBlocks: () => [],
  subscribe: () => () => {},
} as unknown as TuStore);

const memStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    m,
  };
};

test('formatPcOngoingSummary: 0개는 null, 일반 폭은 최대 2개 제목, 좁은 폭은 첫 제목 + 외 N', () => {
  assert.equal(formatPcOngoingSummary([]), null);
  assert.equal(formatPcOngoingSummary(['이사 준비'], { totalCount: 0 }), null);

  // 일반 폭
  const w1 = formatPcOngoingSummary(['이사 준비']);
  assert.deepEqual(w1, { count: 1, label: '하는 중 1', preview: '이사 준비', extra: null, text: '하는 중 1 · 이사 준비' });

  const w2 = formatPcOngoingSummary(['이사 준비', '자격증 공부']);
  assert.deepEqual(w2, { count: 2, label: '하는 중 2', preview: '이사 준비 · 자격증 공부', extra: null, text: '하는 중 2 · 이사 준비 · 자격증 공부' });

  const w3 = formatPcOngoingSummary(['이사 준비', '자격증 공부', '운동 루틴']);
  assert.deepEqual(w3, { count: 3, label: '하는 중 3', preview: '이사 준비 · 자격증 공부', extra: null, text: '하는 중 3 · 이사 준비 · 자격증 공부' });

  const w5 = formatPcOngoingSummary(['이사 준비', '자격증 공부', '운동', '독서', '영어']);
  assert.equal(w5?.text, '하는 중 5 · 이사 준비 · 자격증 공부');

  // 좁은 폭 (왼쪽 열 400px대)
  const n3 = formatPcOngoingSummary(['이사 준비', '자격증 공부', '운동 루틴'], { narrow: true });
  assert.deepEqual(n3, { count: 3, label: '하는 중 3', preview: '이사 준비', extra: '외 2', text: '하는 중 3 · 이사 준비 외 2' });

  const n2 = formatPcOngoingSummary(['이사 준비', '자격증 공부'], { widthPx: 440 });
  assert.deepEqual(n2, { count: 2, label: '하는 중 2', preview: '이사 준비', extra: '외 1', text: '하는 중 2 · 이사 준비 외 1' });

  const n1 = formatPcOngoingSummary(['이사 준비'], { narrow: true });
  assert.deepEqual(n1, { count: 1, label: '하는 중 1', preview: '이사 준비', extra: null, text: '하는 중 1 · 이사 준비' });

  // 빈 제목 안전 처리
  const blank = formatPcOngoingSummary(['   ', '자격증 공부']);
  assert.equal(blank?.text, '하는 중 2 · 제목 없음 · 자격증 공부');
});

test('isPcOngoingNarrow & pcOngoingMoreLabel: 폭 경계와 최대 3줄 모두 보기 문구', () => {
  assert.equal(isPcOngoingNarrow(null), false);
  assert.equal(isPcOngoingNarrow(undefined), false);
  assert.equal(isPcOngoingNarrow(0), false);
  assert.equal(isPcOngoingNarrow(Number.NaN), false);
  assert.equal(isPcOngoingNarrow(420), true);
  assert.equal(isPcOngoingNarrow(PC_ONGOING_NARROW_PX - 1), true);
  assert.equal(isPcOngoingNarrow(PC_ONGOING_NARROW_PX), false);
  assert.equal(isPcOngoingNarrow(560), false);

  assert.equal(PC_ONGOING_EXPANDED_LIMIT, 3);
  assert.equal(pcOngoingMoreLabel(0), null);
  assert.equal(pcOngoingMoreLabel(3), null);
  assert.equal(pcOngoingMoreLabel(4), '하는 중 4개 모두 보기 ›');
  assert.equal(pcOngoingMoreLabel(7), '하는 중 7개 모두 보기 ›');
});

test('기기별 접힘/펼침 기억: 기본은 접힘, localStorage 저장·복원 및 예외(try/catch) 안전', () => {
  const s = memStorage();
  assert.equal(readPcOngoingOpen(undefined), false);
  assert.equal(readPcOngoingOpen(s), false, '값이 없으면 기본 접힘');

  writePcOngoingOpen(s, true);
  assert.equal(s.m.get(PC_ONGOING_OPEN_KEY), '1');
  assert.equal(readPcOngoingOpen(s), true);

  writePcOngoingOpen(s, false);
  assert.equal(s.m.get(PC_ONGOING_OPEN_KEY), '0');
  assert.equal(readPcOngoingOpen(s), false);

  s.m.set(PC_ONGOING_OPEN_KEY, 'unexpected');
  assert.equal(readPcOngoingOpen(s), false);

  const broken = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
  };
  assert.equal(readPcOngoingOpen(broken), false);
  assert.doesNotThrow(() => writePcOngoingOpen(broken, true));
});

test('PcOngoingSection: 0개면 숨김, 기본 접힘 한 줄 요약(일반/좁은 폭), 펼침 시 최대 3줄 + 모두 보기 + [data-tu-drag] 유지', () => {
  const items = [
    mkTask('a', '이사 준비', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
    mkTask('b', '자격증 공부', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
    mkTask('c', '운동 루틴', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
    mkTask('d', '영어 회화', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
    mkTask('e', '독서 기록', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
  ];

  // 0개 -> 빈 문자열(칸 자체 숨김)
  assert.equal(renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore([]), tasks: [], folders: [], today: TODAY, storage: memStorage(),
  })), '');

  // 기본 접힘(일반 폭)
  const closed3 = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore(items.slice(0, 3)), tasks: items.slice(0, 3), folders: [], today: TODAY, storage: memStorage(), initialWidth: 540,
  }));
  assert.match(closed3, /data-v4-pc-ongoing="closed"/);
  assert.match(closed3, /<button type="button"[^>]*aria-expanded="false"[^>]*data-v4-pc-ongoing-toggle=""/);
  assert.match(closed3, /하는 중 <b>3<\/b>/);
  assert.match(closed3, /data-v4-pc-ongoing-preview="">이사 준비 · 자격증 공부<\/span>/);
  assert.doesNotMatch(closed3, /data-v4-pc-ongoing-extra/);
  assert.doesNotMatch(closed3, /data-v4-pc-ongoing-panel/);

  // 좁은 왼쪽 열(440px): '하는 중 3 · 이사 준비 외 2 ›'
  const narrow3 = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore(items.slice(0, 3)), tasks: items.slice(0, 3), folders: [], today: TODAY, storage: memStorage(), initialWidth: 440,
  }));
  assert.match(narrow3, /data-v4-pc-ongoing-narrow="true"/);
  assert.match(narrow3, /data-v4-pc-ongoing-preview="">이사 준비<\/span>/);
  assert.match(narrow3, /data-v4-pc-ongoing-extra="">외 2<\/span>/);

  // 저장소 기억으로 펼친 상태: 최대 3줄 + '하는 중 5개 모두 보기 ›' + 끌기 속성([data-tu-drag], [data-tu-grip])
  const openStore = memStorage();
  writePcOngoingOpen(openStore, true);
  const open5 = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore(items), tasks: items, folders: [], today: TODAY, storage: openStore, initialWidth: 540,
  }));
  assert.match(open5, /data-v4-pc-ongoing="open"/);
  assert.match(open5, /aria-expanded="true"[^>]*aria-controls="[^"]+"/);
  assert.match(open5, /접기 ▴/);
  assert.match(open5, /data-v4-pc-ongoing-panel=""/);
  assert.equal((open5.match(/data-v4-ongoing="/g) ?? []).length, 3, '펼쳐도 최대 3줄');
  assert.equal((open5.match(/data-tu-drag="/g) ?? []).length, 3, '펼친 각 줄에 data-tu-drag 유지');
  assert.equal((open5.match(/data-tu-grip=""/g) ?? []).length, 3, 'PC ⋮⋮ grip 유지');
  assert.match(open5, /data-v4-ongoing-more="" aria-expanded="false">하는 중 5개 모두 보기 ›</);

  // 3개 이하면 '모두 보기' 버튼 없음
  const open3 = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore(items.slice(0, 3)), tasks: items.slice(0, 3), folders: [], today: TODAY, initialOpen: true,
  }));
  assert.equal((open3.match(/data-v4-ongoing="/g) ?? []).length, 3);
  assert.doesNotMatch(open3, /모두 보기/);

  // 잠시 멈춘 일만 있어도 요약에 표시(숨기지 않음)
  const pausedOnly = [mkTask('p1', '잠시 쉰 프로젝트', { do_unit: 'none', do_date: null, ext: ogExt('paused') })];
  const pausedHtml = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: mkStore(pausedOnly), tasks: pausedOnly, folders: [], today: TODAY, storage: memStorage(),
  }));
  assert.match(pausedHtml, /하는 중 <b>1<\/b>/);
  assert.match(pausedHtml, /잠시 쉰 프로젝트/);
});

test('V4Days 배치 (머리 3단계 v2): PC와 폰 모두 오늘 할 일 아래 하는 중, 그 아래 끝낸 일', () => {
  const todayTask = mkTask('t1', '오늘 회의 자료');
  const ogTasks = [
    mkTask('og1', '이사 준비', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
    mkTask('og2', '자격증 공부', { do_unit: 'none', do_date: null, ext: ogExt('active') }),
  ];
  const store = mkStore([todayTask, ...ogTasks]);
  const render: RenderBlock = (block, options = {}) => React.createElement(
    'section',
    { 'data-test-block': (block.unit ?? 'day') + '/' + (block.date ?? ''), store } as Record<string, unknown>,
    options.v4?.head && !options.v4.hideHead ? React.createElement('h2', { 'data-test-head': block.date ?? '' }, options.v4.head) : null,
    options.before ?? null,
    block.unfiled.filter(l => !l.depth).map(l => React.createElement('div', { key: l.task.id, 'data-test-task': l.task.id }, l.task.title)),
    // 오늘 화면 정리 3 (12/5): on the phone 하는 중 sits in today's block, above its done fold.
    options.v4?.beforeDone ?? null,
    React.createElement('div', { 'data-test-done-fold': '' }),
  );
  const ongoingProp = {
    count: ogTasks.length,
    body: React.createElement(OngoingSection, { store, tasks: ogTasks, folders: [], today: TODAY, limit: 3 }),
    pc: React.createElement(PcOngoingSection, { store, tasks: ogTasks, folders: [], today: TODAY, storage: memStorage(), initialWidth: 540 }),
  };

  // 머리 3단계 v2 (12/5, 장면 ③): PC는 폰과 같다 — 오늘 날짜 머리 없음, 오늘 할 일 → 1단계 '하는 중' 구역(열린 목록) → 끝낸 일.
  // (예전: 날짜 머리 아래 PcOngoingSection 접힘 바)
  const pcHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks([todayTask], [], TODAY), render, repeats: [], occurrences: [],
    paused: new Set<string>(), memoDays: new Set<string>(), remainingToday: 1,
    dayOptions: () => ({}), phone: false, ongoing: ongoingProp,
  }));
  assert.ok(!pcHtml.includes('data-test-head="2026-12-02"'), 'PC: no today head (the top line names the day)');
  const taskAt = pcHtml.indexOf('data-test-task="t1"');
  const pcOgAt = pcHtml.indexOf('data-v4-row="ongoing"');
  const pcDoneAt = pcHtml.indexOf('data-test-done-fold=""', pcHtml.indexOf('data-test-block="day/' + TODAY + '"'));
  assert.ok(taskAt >= 0 && pcOgAt > taskAt && pcDoneAt > pcOgAt, 'PC: 오늘 할 일 → 하는 중 → 끝낸 일');
  assert.doesNotMatch(pcHtml, /data-v4-pc-ongoing/, 'PC: 접힘 요약 바는 오늘 목록에 쓰지 않음');

  // PC에서 0개면 칸 자체 숨김
  const pcEmpty = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks([todayTask], [], TODAY), render, repeats: [], occurrences: [],
    paused: new Set<string>(), memoDays: new Set<string>(), remainingToday: 1,
    dayOptions: () => ({}), phone: false, ongoing: null,
  }));
  assert.doesNotMatch(pcEmpty, /data-v4-pc-ongoing/);
  assert.doesNotMatch(pcEmpty, /data-v4-ongoing-group/);

  // 폰(phone=true): 오늘 할 일 아래 그대로 유지
  const phoneHtml = renderToStaticMarkup(React.createElement(V4Days, {
    today: TODAY, start: TODAY, end: '2027-01-31', repeatEnd: '2026-12-30',
    blocks: buildTaskBlocks([todayTask], [], TODAY), render, repeats: [], occurrences: [],
    paused: new Set<string>(), memoDays: new Set<string>(), remainingToday: 1,
    dayOptions: () => ({}), phone: true, ongoing: ongoingProp,
  }));
  const phoneTaskAt = phoneHtml.indexOf('data-test-task="t1"');
  const phoneOgAt = phoneHtml.indexOf('data-v4-row="ongoing"');
  assert.ok(phoneTaskAt >= 0 && phoneOgAt > phoneTaskAt, '폰: 오늘 할 일 아래에 기존 하는 중 섹션 유지');
  // 오늘 화면 정리 3: 오늘 남은 일 → 하는 중 → 끝낸 일 (the done fold comes after 하는 중 on the phone).
  const phoneDoneAt = phoneHtml.indexOf('data-test-done-fold=""', phoneHtml.indexOf('data-test-block="day/' + TODAY + '"'));
  assert.ok(phoneDoneAt > phoneOgAt, '폰: 끝낸 일 접기는 하는 중 아래');
  assert.doesNotMatch(phoneHtml, /data-v4-pc-ongoing/, '폰에서는 PC 요약 바를 쓰지 않음');
});

test('중복 확인(규칙 유지): 오늘 날짜가 있는 열린 하는 중 할 일은 todayListTasks에서 제외되어 오늘 목록에 중복되지 않는다', () => {
  const datedOngoing = mkTask('og-today', '오늘 날짜 있는 하는 중', { do_unit: 'day', do_date: TODAY, do_time: '14:00:00', ext: ogExt('active') });
  const normalToday = mkTask('n1', '일반 오늘 할 일');
  const doneOngoingToday = mkTask('og-done', '오늘 끝낸 하는 중', { status: 'done', done_on: TODAY, ext: ogExt('active') });
  const all = [datedOngoing, normalToday, doneOngoingToday];

  const openOg = all.filter(isOpenOngoing);
  const listed = todayListTasks(all, TODAY);
  assert.deepEqual(openOg.map(t => t.id), ['og-today']);
  assert.deepEqual(listed.map(t => t.id), ['n1', 'og-done'], '열린 하는 중은 오늘 날짜가 있어도 오늘 목록에서 제외');
});

test('스타일·연결 확인: 한 줄 고정·줄임표 CSS, v4-parts 지연 청크, write-anywhere 충돌 방지', () => {
  const css = fs.readFileSync(path.join(__dirname, 'Ongoing.module.css'), 'utf8');
  assert.match(css, /\.pcBar\s*\{[^}]*height:\s*40px[^}]*overflow:\s*hidden[^}]*white-space:\s*nowrap/s);
  assert.match(css, /\.pcPreview\s*\{[^}]*min-width:\s*0[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);

  const tuToday = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  assert.match(tuToday, /PcOngoingSection\s*=\s*v4Part\('PcOngoingSection'\)/);
  assert.match(tuToday, /pc:<PcOngoingSection\s+store=\{store\}\s+tasks=\{openOngoing\}\s+folders=\{folders\}\s+today=\{today\}\/>/);

  const wa = fs.readFileSync(path.join(__dirname, 'write-anywhere.tsx'), 'utf8');
  assert.match(wa, /WA_SKIP_SELECTOR\s*=.*\[data-v4-ongoing-group\]/);
});
