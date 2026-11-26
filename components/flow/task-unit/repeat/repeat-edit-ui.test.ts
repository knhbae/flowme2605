import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';

// Node's static React renderer has no CSS module loader.
const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');
const { RepeatDetail } = req('./RepeatDetail') as typeof import('./RepeatDetail');
const { RepeatOccurrenceRow } = req('./RepeatList') as typeof import('./RepeatList');

const TODAY = '2026-11-26';

const mkRepeat = (over: Partial<TuRepeat> = {}): TuRepeat => ({
  id: 'repeat-00000000-0000-4000-8000-000000000001',
  title: '운동 30분',
  memo: '비 오면 실내 자전거.',
  folder_id: 'folder-00000000-0000-4000-8000-000000000001',
  time: '19:00',
  checklist: [
    { id: 'task-00000000-0000-4000-8000-000000000011', title: '스트레칭 5분' },
    { id: 'task-00000000-0000-4000-8000-000000000012', title: '기록 남기기' },
  ],
  rule: { freq: 'weekly', weekdays: [2, 4] },
  start_date: '2026-11-01',
  ends: { kind: 'none' },
  notify_off: false,
  stopped_on: null,
  prev_repeat_id: null,
  seq: 3,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  origin: null,
  ext: {},
  groups: {},
  ...over,
});

const mkOcc = (repeat: TuRepeat, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id: repeat.id,
  day: TODAY,
  status: 'open',
  percent: 0,
  time: repeat.time,
  done_on: null,
  title_snapshot: repeat.title,
  done_item_ids: [],
  detached_task_id: null,
  memo: repeat.memo,
  ext: {},
  at_ms: Date.parse(TODAY + 'T09:00:00Z'),
  device_id: 'device-1',
  seq: 4,
  created_at: TODAY + 'T09:00:00Z',
  updated_at: TODAY + 'T09:00:00Z',
  deleted_at: null,
  ...over,
});

const mkFolder = (id: string, title: string): TuFolder => ({
  id,
  parent_id: null,
  title,
  sort_key: 'J',
  color: null,
  icon: null,
  end_date: null,
  pinned: false,
  closed_on: null,
  source: null,
  seq: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  deleted_at: null,
  delete_batch: null,
  ext: {},
  groups: {},
});

function makeStore(repeats: TuRepeat[], occurrences: TuOccurrence[] = [], folders: TuFolder[] = []): TuStore {
  return {
    deviceId: 'device-1',
    readOnly: false,
    getFolders: () => folders,
    getTasks: () => [],
    getTask: () => undefined,
    getRecordNotes: () => [],
    getDayRecords: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getDayMemos: () => [],
    getConflicts: () => [],
    getHeld: () => [],
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
  } as unknown as TuStore;
}

test('RepeatRowV4: 인라인 제목·메모 편집, 이번만 태그 표시/숨김, 편집 도구(LineBoard)', () => {
  const repeat = mkRepeat({ title: '물 1.5리터 마시기', time: '19:00', memo: null, checklist: [], rule: { freq: 'daily' } });
  const untouchedStore = makeStore([repeat]);

  // 1. Untouched occurrence: inline textarea, "반복" badge, NO "이번만" tag
  const plainHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: untouchedStore,
    repeat,
    day: TODAY,
    today: TODAY,
  }));
  assert.ok(plainHtml.includes('data-v4-repeat-title=""'), 'inline editable textarea');
  assert.ok(plainHtml.includes('>물 1.5리터 마시기</textarea>'));
  assert.ok(plainHtml.includes('data-v4-repeat-badge=""'));
  assert.ok(plainHtml.includes('>반복</span>'));
  assert.ok(!plainHtml.includes('data-v4-once-tag=""'), 'no 이번만 tag when untouched');

  // 2. Occurrence with this-only title & memo: shows "이번만" tag next to "반복" and inline memo textarea
  const editedOcc = mkOcc(repeat, { title_snapshot: '물 2리터 마시기', memo: '오늘은 회의가 많음' });
  const editedStore = makeStore([repeat], [editedOcc]);
  const editedHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: editedOcc,
    today: TODAY,
  }));
  assert.ok(editedHtml.includes('data-v4-repeat-badge="">반복</span><span data-v4-once-tag="">이번만</span>'), '이번만 tag right next to 반복');
  assert.ok(editedHtml.includes('data-v4-repeat-memo=""'));
  assert.ok(editedHtml.includes('>오늘은 회의가 많음</textarea>'));

  // 3. Inline editing board shows 날짜 · 시간 · 메모 · 반복 자세히 · 완료
  const editingHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: untouchedStore,
    repeat,
    day: TODAY,
    today: TODAY,
    initialEditing: true,
  }));
  assert.ok(editingHtml.includes('data-tu-line-board=""'));
  for (const label of ['날짜', '오늘', '시간', '19:00', '메모', '반복', '자세히', '완료']) {
    assert.ok(editingHtml.includes(label), 'editing board includes ' + label);
  }
});

test('RepeatRowV4 회차 메뉴 순서·조건부 앞으로 모두에 적용 및 확인 창 문구(시안 ②·미니카드 1)', () => {
  const repeat = mkRepeat({ title: '물 1리터 마시기', time: null, memo: null, checklist: [], rule: { freq: 'daily' } });

  // Without this-only changes: no 앞으로 모두에 적용, no 제목 고치기 / 시간 바꾸기
  const plainMenu = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: makeStore([repeat]),
    repeat,
    day: TODAY,
    today: TODAY,
    initialModal: 'menu',
  }));
  assert.ok(!plainMenu.includes('앞으로 모두에 적용'));
  assert.ok(!plainMenu.includes('제목 고치기'));
  assert.ok(!plainMenu.includes('시간 바꾸기'));

  // With this-only changes: exact order from mockup ②
  const occ = mkOcc(repeat, { title_snapshot: '물 1.5리터 마시기', memo: '오늘은 회의가 많음' });
  const editedStore = makeStore([repeat], [occ]);
  const editedMenu = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: occ,
    today: TODAY,
    initialModal: 'menu',
  }));
  assert.ok(editedMenu.includes('물 1.5리터 마시기 · 매일'));
  const order = [
    '이번은 안 함',
    '옮기기',
    '이번만 · 일반 할 일로 떼어 냄',
    '앞으로 모두에 적용',
    '이번만 바꾼 것: 제목 · 메모',
    '반복 자세히',
    '진행률',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => editedMenu.indexOf(s));
  assert.ok(order.every(i => i >= 0), editedMenu);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'exact menu order');

  // Promote confirm dialog (mockup mini card 1): memo checkbox unchecked by default
  const confirmHtml = renderToStaticMarkup(React.createElement(RepeatRowV4, {
    store: editedStore,
    repeat,
    day: TODAY,
    occurrence: occ,
    today: TODAY,
    initialModal: 'promote',
  }));
  assert.ok(confirmHtml.includes('제목 &quot;물 1.5리터 마시기&quot;를 11/26부터 앞으로 모두에 적용할까요?'));
  assert.ok(confirmHtml.includes('메모 &quot;오늘은 회의가 많음&quot;도 함께'));
  assert.ok(confirmHtml.includes('<input type="checkbox"/>'), 'memo checkbox defaults to unchecked');
  assert.ok(confirmHtml.includes('>취소</button>') && confirmHtml.includes('>적용</button>'));
});

test('RepeatDetail(반복 자세히): 일반 자세히 통일 컴포넌트·칸 순서 + 이번 회차 라벨 + 상단 적용 안내', () => {
  const folder = mkFolder('folder-00000000-0000-4000-8000-000000000001', '건강');
  const repeat = mkRepeat();
  const store = makeStore([repeat], [], [folder]);

  const html = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    close: () => {},
  }));
  assert.ok(html.includes('aria-label="반복 자세히"'));
  assert.ok(html.includes('data-v4-detail-page=""'), 'uses same TaskDetail container');
  assert.ok(html.includes('data-v4-repeat-detail=""'));
  assert.ok(!html.includes('role="dialog"'), 'rendered in shared TaskDetail shell, not a separate dialog');
  assert.ok(html.includes('‹ 오늘'), 'phone container keeps same back button as TaskDetail');
  assert.ok(html.includes('제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요'));

  const paneHtml = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    pane: true,
    close: () => {},
  }));
  assert.ok(paneHtml.includes('data-v4-detail-page=""'));
  assert.ok(!paneHtml.includes('‹ 오늘'), 'PC/tablet right-pane omits back button just like TaskDetail');
  assert.ok(paneHtml.includes('제목·목표·언제·어디·메모는 이 회차(11월 26일 목)부터 앞으로 모두에 적용돼요'));

  // Default Step B (REPEAT_EXTRAS_WRITE=true): editable extra rows & chips, no unsupported note
  const fieldOrderEnabled = [
    '>체크<',
    '이번 회차',
    '>오늘 진행 기록<',
    '>제목<',
    'value="운동 30분"',
    '>목표 / 기록 종류<',
    '>날짜·시간<',
    '11월 26일 19:00',
    '>반복 규칙<',
    '매주 화·목',
    '>끝<',
    '없음',
    '>폴더<',
    '건강',
    'data-v4-extra="장소"',
    '>장소<',
    '>하위 할 일<',
    '스트레칭 5분',
    '기록 남기기',
    '+ 하위 할 일',
    '>메모<',
    '회차마다 보여요',
    '비 오면 실내 자전거.',
    '>알림<',
    '켜짐',
    '+ 비용',
    '+ 준비물',
    '+ 걸리는 시간',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => html.indexOf(s));
  assert.ok(!html.includes('아직 지원하지 않아요'), 'unsupported note removed when REPEAT_EXTRAS_WRITE=true');
  assert.ok(!html.includes('data-v4-unsupported='), 'no unsupported rows when REPEAT_EXTRAS_WRITE=true');
  assert.ok(fieldOrderEnabled.every(i => i >= 0), html);
  assert.deepEqual([...fieldOrderEnabled].sort((a, b) => a - b), fieldOrderEnabled, 'enabled field order matches spec when REPEAT_EXTRAS_WRITE=true');

  // Step A fallback (repeatExtrasWrite=false): disabled extra rows + single unsupported note, chips hidden
  const disabledHtml = renderToStaticMarkup(React.createElement(RepeatDetail, {
    store,
    repeatId: repeat.id,
    day: TODAY,
    today: TODAY,
    backLabel: '오늘',
    close: () => {},
    repeatExtrasWrite: false,
  }));
  const fieldOrderDisabled = [
    '>체크<',
    '이번 회차',
    '>오늘 진행 기록<',
    '>제목<',
    'value="운동 30분"',
    '>목표 / 기록 종류<',
    '>날짜·시간<',
    '11월 26일 19:00',
    '>반복 규칙<',
    '매주 화·목',
    '>끝<',
    '없음',
    '>폴더<',
    '건강',
    'data-v4-unsupported="place"',
    '>장소<',
    '>하위 할 일<',
    '스트레칭 5분',
    '기록 남기기',
    '+ 하위 할 일',
    '>메모<',
    '회차마다 보여요',
    '비 오면 실내 자전거.',
    '>알림<',
    '켜짐',
    'data-v4-unsupported="cost"',
    '>비용<',
    'data-v4-unsupported="supplies"',
    '>준비물<',
    'data-v4-unsupported="duration"',
    '>걸리는 시간<',
    '반복 할 일은 아직 지원하지 않아요',
    '반복 그만두기',
    '반복 지우기',
  ].map(s => disabledHtml.indexOf(s));
  assert.ok(!disabledHtml.includes('+ 비용') && !disabledHtml.includes('+ 준비물') && !disabledHtml.includes('+ 걸리는 시간'), 'chips hidden when write gate is false');
  assert.ok(fieldOrderDisabled.every(i => i >= 0), disabledHtml);
  assert.deepEqual([...fieldOrderDisabled].sort((a, b) => a - b), fieldOrderDisabled, 'disabled field order matches spec when write gate is false');
});

test('비미리보기(non-preview) 계정: 기존 RepeatOccurrenceRow 유지, 기존 제목/시간/범위 다이얼로그 및 지연 로딩 게이트 검증', () => {
  const repeat = mkRepeat({ title: '운동 30분', time: '19:00' });
  const editedOcc = mkOcc(repeat, { title_snapshot: '운동 40분' });
  const store = makeStore([repeat], [editedOcc]);

  // Default PreviewContext is false -> renders legacy row (button title, no inline textarea, no 이번만 tag)
  const legacyHtml = renderToStaticMarkup(React.createElement(RepeatOccurrenceRow, {
    store,
    repeat,
    day: TODAY,
    occurrence: editedOcc,
    today: TODAY,
  }));
  assert.ok(!legacyHtml.includes('data-v4-repeat-row=""'), 'non-preview does not render RepeatRowV4');
  assert.ok(!legacyHtml.includes('<textarea'), 'non-preview keeps button title instead of inline textarea');
  assert.ok(!legacyHtml.includes('data-v4-once-tag=""'), 'non-preview shows no 이번만 tag');
  assert.ok(legacyHtml.includes('>운동 40분</button>'), 'non-preview title button opens old dialog');
  assert.ok(legacyHtml.includes('>19:00</button>'), 'non-preview time button opens old dialog');

  // Verify RepeatList.tsx keeps old dialogs for non-preview and lazy-loads RepeatRowV4 via v4Part
  const repeatListSrc = fs.readFileSync(path.join(__dirname, 'RepeatList.tsx'), 'utf8');
  assert.ok(repeatListSrc.includes("const RepeatRowV4 = v4Part('RepeatRowV4')"), 'RepeatRowV4 loaded lazily via v4Part');
  assert.ok(repeatListSrc.includes("['title','제목 고치기']"), 'non-preview menu keeps 제목 고치기');
  assert.ok(repeatListSrc.includes("['time','시간 바꾸기']"), 'non-preview menu keeps 시간 바꾸기');
  assert.ok(repeatListSrc.includes('title="반복 할 일 고치기"'), 'non-preview keeps old scope dialog');
  assert.ok(repeatListSrc.includes('>이번만</button>') && repeatListSrc.includes('>이번부터 앞으로 모두</button>'));

  // Verify TuToday.tsx & v4-parts.ts lazy gating and unified detail container
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.ok(tuTodaySrc.includes("RepeatDetail = v4Part('RepeatDetail')"), 'RepeatDetail loaded lazily via v4Part');
  assert.ok(tuTodaySrc.includes("RepeatDetailHost = v4Part('RepeatDetailHost')"), 'RepeatDetailHost loaded lazily via v4Part');
  assert.ok(tuTodaySrc.includes('{preview && <RepeatDetailHost store={store} today={today}/>}'), 'RepeatDetailHost is preview-only');
  assert.ok(tuTodaySrc.includes('<RepeatDetail key={repeatDetail.repeatId+\'|\'+repeatDetail.day}'), 'RepeatDetail mounts in same phone/PC detail slots as TaskDetail');
  const v4PartsSrc = fs.readFileSync(path.join(__dirname, '../today/v4-parts.ts'), 'utf8');
  assert.ok(v4PartsSrc.includes("export { RepeatRowV4 } from '../repeat/RepeatRowV4'"));
  assert.ok(v4PartsSrc.includes("export { RepeatDetail, RepeatDetailHost } from '../repeat/RepeatDetail'"));

  // Verify scroll-height stability: fixed snackbar and fixed-height nowrap inline badges
  const repeatCss = fs.readFileSync(path.join(__dirname, 'RepeatEdit.module.css'), 'utf8');
  const badgesRule = repeatCss.slice(repeatCss.indexOf('.badges {'), repeatCss.indexOf('}', repeatCss.indexOf('.badges {')) + 1);
  assert.match(badgesRule, /flex-wrap:\s*nowrap/);
  const onceRule = repeatCss.slice(repeatCss.indexOf('.onceBadge {'), repeatCss.indexOf('}', repeatCss.indexOf('.onceBadge {')) + 1);
  assert.match(onceRule, /height:\s*22px/);
  const d4Css = fs.readFileSync(path.join(__dirname, '../today/TodayD4.module.css'), 'utf8');
  const snackRule = d4Css.slice(d4Css.indexOf('.snack {'), d4Css.indexOf('}', d4Css.indexOf('.snack {')) + 1);
  assert.match(snackRule, /position:\s*fixed/);
});
