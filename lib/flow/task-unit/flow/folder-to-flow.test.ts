// Flow 보내기 F1 (FLOW-WRITE-SEND-PLAN-v2 §2-3, §3-2, §5-2, §5-3): folderToFlowV14 and the v1.4 plan text.
import assert from 'node:assert/strict';
import test from 'node:test';
import { validDraftV14 } from '../server/flow-wire';
import {
  folderToFlowV14, gapWords, NEAR_DAYS, planTextCheck, planTextOf,
  type FlowSendOrigin, type FlowSendRepeat, type FlowSendResult, type FlowSendTask, type FolderToFlowInput, type FolderToFlowOptions,
} from './folder-to-flow';
import { placeDraftV14 } from './place-v14';
import { takeV14 } from './take-v14';
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import type { FolderOrigin } from './tasks';

// ───────── fixtures: store rows with every column, layer ① (기획 §2-1) filled in so a leak would show ─────────
const MOVE = 'folder-move-7f3a';
const OTHER = 'folder-other-91bc';
type Row = FlowSendTask & Record<string, unknown>;
type RepeatRow = FlowSendRepeat & Record<string, unknown>;
let order = 0;
test('a supplies field within its 500-character limit reaches the link in full', () => {
  const supplies = '📦'.repeat(499) + '끝';
  const sent = folderToFlowV14({ folder: { id: MOVE, title: '이사' },
    tasks: [task('pack', '포장', { own_values: { supplies } })] });
  assert.ok(validDraftV14(sent.draft));
  assert.equal(sent.draft.steps[0].description, '준비물: ' + supplies);
});

function task(id: string, title: string, extra: Partial<Row> = {}, folder = MOVE): Row {
  order += 1;
  return {
    id, folder_id: folder, parent_id: null, title, memo: null, sort_key: `k${String(order).padStart(4, '0')}`,
    do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null,
    status: 'open', percent: 0, done_on: null, postpone_count: 2, notify_off: true, wait_since: '2026-11-01', first_date: '2026-11-02',
    moved_by_hand: true, groups: { title: { s: 1, t: 1764800000000, d: 'device-d1-secret' } }, ext: { note: 'ext-비밀-값' },
    origin: { flowId: 'flow-origin-secret' }, owner_id: 'owner-u1-secret', seq: 7, created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-02T00:00:00Z', delete_batch: null,
    ...extra,
  };
}
const day = (date: string, extra: Partial<Row> = {}): Partial<Row> => ({ do_unit: 'day', do_date: date, ...extra });
const base = (id: string, months: number, days: number) => ({ id, gap: { months, days } });
function repeat(id: string, title: string, rule: FlowSendRepeat['rule'], start: string, extra: Partial<RepeatRow> = {}, folder = MOVE): RepeatRow {
  return {
    id, folder_id: folder, title, memo: null, time: null, checklist: [], rule, start_date: start, ends: { kind: 'none' },
    stopped_on: null, deleted_at: null, ext: { note: 'ext-비밀-값' }, origin: null, groups: {}, prev_repeat_id: null, notify_off: true,
    owner_id: 'owner-u1-secret', ...extra,
  };
}
const originStep = (id: string, title: string, extra: Partial<FlowSendOrigin['flow']['steps'][number]> = {}) =>
  ({ id, title, description: '', completion: '', sourceUrl: '', caution: '', subchecks: [], ...extra });

/** '이사 준비': a folder taken from the Flow '이사 체크리스트' and changed (기획 장면 A). 이삿날 12/20, 계약일 = 이삿날 1개월 전. */
function moveFolder(): FolderToFlowInput {
  const tasks: Row[] = [
    task('task-move-day', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
    task('task-contract', '계약일', day('2026-11-20', { own_values: { milestone: true, base: base('task-move-day', -1, 0) } })),
    task('task-pack', '짐 싸기', day('2026-12-06', {
      memo: '현관 비밀번호 1234*', status: 'done', percent: 100, done_on: '2026-12-05',
      own_values: { base: base('task-move-day', 0, -14), section: 'sec-before', supplies: '박스 20개', duration: '이틀' },
    })),
    task('task-pack-books', '책 정리', { parent_id: 'task-pack', status: 'done', done_on: '2026-12-04' }),
    task('task-box', '박스 주문', day('2026-12-03', { own_values: { base: base('task-pack', 0, -3), section: 'sec-before' } })),
    task('task-net', '인터넷 이전 신청', day('2026-12-06', {
      do_time: '10:00', own_values: { section: 'sec-before', place: '서울 서초구 반포대로 123 101동 1502호', cost: '33,000원' },
    })),
    task('task-clean', '입주 청소', day('2026-12-19', {
      memo: '청소 업체 010-1234-5678 김사장',
      own_values: { section: 'sec-before', links: [{ url: 'https://example.com/quote?code=CLEAN-778', label: '청소 견적' }] },
    })),
    task('task-addr', '전입신고 — 서초구 반포동 주민센터', day('2026-12-21', {
      due_date: '2027-01-03', own_values: { base: base('task-move-day', 0, 1), due_base: base('task-move-day', 0, 14), section: 'sec-after' },
    })),
    task('task-fee', '관리비 정산', day('2027-01-20', { own_values: { base: base('task-move-day', 1, 0), section: 'sec-after' } })),
    task('task-balance', '잔금 준비', day('2026-11-27', { own_values: { base: base('task-contract', 0, 7) } })),
    task('task-call', '집주인 연락 010-9876-5432', { memo: '보증금 반환 계좌 국민 123-45-6789' }),
    task('task-cross', '보험 서류', day('2026-12-10', { own_values: { base: base('task-surgery', 0, -3) } })),
    task('task-gone', '지운 일 비밀', { deleted_at: '2026-12-01T00:00:00Z' }),
    // another folder: never read, not even through a link
    task('task-surgery', '수술일 서울병원', day('2026-12-13', { own_values: { milestone: true }, memo: '다른 폴더 메모 비밀' }), OTHER),
    task('task-other', '다른 폴더 비밀 일정', day('2026-12-14'), OTHER),
    task('task-other-child', '다른 폴더 하위 비밀', { parent_id: 'task-other' }, OTHER),
  ];
  const repeats: RepeatRow[] = [
    repeat('rep-plant', '화분 물 주기', { freq: 'weekly', weekdays: [2, 4] }, '2026-12-01', {
      time: '07:30', ends: { kind: 'until', date: '2026-12-19' }, checklist: [{ id: 'ci1', title: '베란다', memo: '열쇠는 화분 밑' }],
      own_values: { section: 'sec-before' },
    }),
    repeat('rep-other', '다른 폴더 반복 비밀', { freq: 'daily' }, '2026-12-01', {}, OTHER),
    repeat('rep-stopped', '멈춘 반복 비밀', { freq: 'daily' }, '2026-11-01', { stopped_on: '2026-11-15' }),
  ];
  const origin: FlowSendOrigin = {
    folderId: MOVE, undone: false,
    flow: {
      title: '이사 체크리스트',
      steps: [
        originStep('s1', '짐 싸기', {
          description: '큰 짐부터 싸요', completion: '박스에 방 이름 쓰기', sourceUrl: 'https://example.org/moving-guide', caution: '깨지는 물건은 따로',
          subchecks: [{ id: 'c1', title: '책 정리' }],
        }),
        originStep('s2', '전입신고'), originStep('s3', '인터넷 이전 신청'), originStep('s4', '입주 청소'), originStep('s5', '이삿날'),
        originStep('s6', '화분 물 주기', { subchecks: [{ id: 'c2', title: '베란다' }] }),
      ],
    },
    items: [
      { id: 'task-move-day', kind: 'task', stepId: 's5', createdSeq: 1 },
      { id: 'task-pack', kind: 'task', stepId: 's1', createdSeq: 2 },
      { id: 'task-pack-books', kind: 'task', stepId: 's1', parentId: 'task-pack', createdSeq: 3 },
      { id: 'task-addr', kind: 'task', stepId: 's2', createdSeq: 4 },
      { id: 'task-net', kind: 'task', stepId: 's3', createdSeq: 5 },
      { id: 'task-clean', kind: 'task', stepId: 's4', createdSeq: 6 },
      { id: 'rep-plant', kind: 'repeat', stepId: 's6', createdSeq: 7 },
    ],
  };
  const input: FolderToFlowInput & Record<string, unknown> = {
    folder: { id: MOVE, title: '이사 준비', ext: { sections: [{ key: 'sec-before', label: '이사 전' }, { key: 'sec-after', label: '이사 후' }] } },
    tasks, repeats, imports: [origin],
    // layer ① lists a store also holds: not in the input type, passed anyway to show they are never read
    dayRecords: [{ task_id: 'task-pack', day: '2026-12-05', memo: '오늘 기록 비밀', percent: 60, device_id: 'device-d1-secret' }],
    recordNotes: [{ task_id: 'task-pack', text: '진행 메모 비밀 너무 힘들었다' }],
    timeBlocks: [{ task_id: 'task-pack', title: '시간 조각 비밀', start: '2026-12-05T09:00' }],
    dayMemos: [{ day: '2026-12-05', text: '하루 메모 비밀' }],
    occurrences: [{ repeat_id: 'rep-plant', day: '2026-12-03', status: 'done', memo: '회차 메모 비밀' }],
  };
  return input;
}

/** '제주 3박 4일': dates only, no 이정표 (기획 §3-2 2). */
function jejuFolder(): FolderToFlowInput {
  const F = 'folder-jeju-22aa';
  return {
    folder: { id: F, title: '제주 3박 4일' },
    tasks: [
      task('task-flight', '항공권 확인', { due_date: '2027-02-20' }, F),
      task('task-arrive', '공항 도착 렌터카', day('2027-03-01', { do_time: '09:00' }), F),
      task('task-hike', '한라산', day('2027-03-02'), F),
      task('task-home', '짐 정리', day('2027-03-04'), F),
      task('task-gift', '기념품', {}, F),
    ],
    repeats: [repeat('rep-walk', '아침 산책', { freq: 'daily' }, '2027-03-01', { time: '07:00', ends: { kind: 'until', date: '2027-03-04' } }, F)],
  };
}

/** '읽을 책': no dates at all (기획 §3-2, 날짜 없음). */
function undatedFolder(): FolderToFlowInput {
  const F = 'folder-books-0c1d';
  return {
    folder: { id: F, title: '읽을 책' },
    tasks: [
      task('task-b1', '사피엔스', {}, F),
      task('task-b2', '코스모스', {}, F),
      task('task-b2-1', '1장 읽기', { parent_id: 'task-b2' }, F),
    ],
    repeats: [repeat('rep-read', '책 읽기', { freq: 'weekdays' }, '2026-12-01', { ends: { kind: 'count', count: 20 } }, F)],
  };
}

/** '시험': 시험일 2027-01-31 and calendar days 29 · 30 · 31 days before and after it (기획 §5-2). */
function examFolder(): FolderToFlowInput {
  const F = 'folder-exam-5e5e';
  return {
    folder: { id: F, title: '시험' },
    tasks: [
      task('task-exam', '시험일', day('2027-01-31', { own_values: { milestone: true } }), F),
      task('d-31', '31일 전', day('2026-12-31'), F),
      task('d-30', '30일 전', day('2027-01-01'), F),
      task('d-29', '29일 전', day('2027-01-02'), F),
      task('d+29', '29일 뒤', day('2027-03-01'), F),
      task('d+30', '30일 뒤', day('2027-03-02'), F),
      task('d+31', '31일 뒤', day('2027-03-03'), F),
      task('due-30', '마감만 30일 전', { due_date: '2027-01-01' }, F),
      task('due-31', '마감만 31일 뒤', { due_date: '2027-03-03' }, F),
    ],
  };
}

/** Repeat rules the plan text has words for, in a folder with dates only. */
function rulesFolder(): FolderToFlowInput {
  const F = 'folder-rules-7a7a';
  return {
    folder: { id: F, title: '반복 모음' },
    tasks: [task('task-start', '시작', day('2027-03-01'), F)],
    repeats: [
      repeat('rep-a', '물 주기', { freq: 'daily', interval: 3, from: 'plan' }, '2027-03-01', {}, F),
      repeat('rep-b', '분기 점검', { freq: 'yearly', months: [3, 6, 9, 12], month_day: 1 }, '2027-03-01', {}, F),
      repeat('rep-c', '산책', { freq: 'weekly', period_only: true }, '2027-03-01', { goal: { target: 3, unit: '회' }, ends: { kind: 'count', count: 4 } }, F),
      repeat('rep-d', '모의고사', { freq: 'monthly', nth: { week: -1, weekday: 5 } }, '2027-03-01', { ends: { kind: 'count', count: 3 } }, F),
      repeat('rep-e', '성묘', { freq: 'yearly', calendar: 'lunar', month: 8, month_day: 15 }, '2027-03-01', {}, F),
      repeat('rep-f', '출근 준비', { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] }, '2027-03-01', { time: '07:10', ends: { kind: 'until', date: '2027-03-31' } }, F),
      repeat('rep-g', '월세', { freq: 'monthly', month_day: 25 }, '2027-03-01', { goal: { target: 1, unit: '번' } }, F),
      repeat('rep-h', '물 마시기', { freq: 'daily' }, '2027-03-01', { goal: { target: 8, unit: '잔' } }, F),
    ],
  };
}

// ───────── helpers ─────────
const sent = (r: FlowSendResult) => JSON.stringify(r.draft) + '\n' + r.planText;
function assertAbsent(text: string, words: readonly string[], where: string) {
  for (const w of words) assert.equal(text.includes(w), false, `${where} holds ${JSON.stringify(w)}`);
}
function keysOf(x: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(x)) for (const v of x) keysOf(v, out);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.add(k); keysOf(v, out); }
  return out;
}
/** Every key a sent draft may hold (types.ts FlowDraftV14 and its steps): the allowlist. */
const DRAFT_KEYS = new Set([
  'title', 'summary', 'authorLabel', 'source', 'kind', 'label', 'url', 'anchor', 'steps', 'anchors', 'sections',
  'key', 'base', 'months', 'days', 'anchorKey',
  'id', 'description', 'completion', 'sourceUrl', 'caution', 'when', 'unit', 'offset', 'date', 'time', 'dueOffset', 'dueDate',
  'subchecks', 'repeat', 'goal', 'target', 'sectionKey', 'rule', 'untilOffset', 'count',
  'freq', 'interval', 'weekdays', 'month_day', 'nth', 'week', 'weekday', 'month', 'period_only', 'from', 'calendar', 'leap',
]);
const stepOf = (r: FlowSendResult, key: string) => {
  const row = r.rows.find(x => x.key === key);
  assert.ok(row, `row ${key}`);
  return row.stepId ? r.draft.steps.find(s => s.id === row.stepId) ?? null : null;
};
function assertRoundTrip(r: FlowSendResult, what: string) {
  assert.ok(validDraftV14(r.draft), `${what}: the draft passes the wire check`);
  assert.deepEqual(planTextCheck(r.draft, r.planText), { same: true, differs: [] }, `${what}: the plan text reads back the same\n${r.planText}`);
}

// ───────── 폴더 모양 (기획 §3-2) ─────────
test('이정표 폴더: 이정표 and their chain go without dates, linked rows as gaps, own days as calendar days', () => {
  const r = folderToFlowV14(moveFolder());
  assert.equal(r.shape, 'milestones');
  assert.equal(r.basis, null);
  assert.deepEqual(r.draft.anchors, [
    { key: 'm1', label: '계약일', base: { key: 'm2', months: -1, days: 0 } },
    { key: 'm2', label: '이삿날' },
  ]);
  // local only: the real dates, for '자동으로 빠지는 것: 실제 이삿날(12/20)'
  assert.deepEqual(r.anchors, [{ key: 'm1', label: '계약일', date: '2026-11-20' }, { key: 'm2', label: '이삿날', date: '2026-12-20' }]);
  const when = (key: string) => { const s = stepOf(r, key)!; return { when: s.when, anchorKey: s.anchorKey ?? null, dueOffset: s.dueOffset, dueDate: s.dueDate ?? null }; };
  assert.deepEqual(when('task-pack'), { when: { unit: 'day', offset: -14 }, anchorKey: 'm2', dueOffset: null, dueDate: null });
  // 박스 주문 counts from 짐 싸기 (-3) which counts from 이삿날 (-14): one gap
  assert.deepEqual(when('task-box'), { when: { unit: 'day', offset: -17 }, anchorKey: 'm2', dueOffset: null, dueDate: null });
  assert.deepEqual(when('task-addr'), { when: { unit: 'day', offset: 1 }, anchorKey: 'm2', dueOffset: 14, dueDate: null });
  assert.deepEqual(when('task-fee'), { when: { unit: 'monthday', offset: 1 }, anchorKey: 'm2', dueOffset: null, dueDate: null });
  assert.deepEqual(when('task-balance'), { when: { unit: 'day', offset: 7 }, anchorKey: 'm1', dueOffset: null, dueDate: null });
  assert.deepEqual(when('task-net'), { when: { unit: 'fixed', offset: 0, date: '12-06' }, anchorKey: null, dueOffset: null, dueDate: null });
  assert.deepEqual(when('task-call'), { when: { unit: 'none', offset: 0 }, anchorKey: null, dueOffset: null, dueDate: null });
  assert.equal(stepOf(r, 'task-net')!.time, '10:00');
  // the sheet's numbers (기획 §5-3 완료 기준 1): steps = linked + fixed + none
  assert.equal(r.counts.steps, 10);
  assert.equal(r.counts.steps, r.counts.linked + r.counts.fixed + r.counts.none);
  assert.deepEqual({ linked: r.counts.linked, fixed: r.counts.fixed, none: r.counts.none }, { linked: 5, fixed: 4, none: 1 });
  assert.deepEqual(r.issues, []);
  assertRoundTrip(r, 'move');
});

test('이정표 폴더: the plan text, line by line', () => {
  const r = folderToFlowV14(moveFolder());
  assert.equal(r.planText, [
    '● 이사 준비',
    '이정표: 계약일 · 이삿날 1개월 전',
    '이정표: 이삿날',
    '',
    '계약일 1주 뒤 잔금 준비',
    '12/10 보험 서류',
    '집주인 연락 010-9876-5432',
    '',
    '묶음: 이사 전 · 이정표 이삿날',
    '12/1부터 매주 화 목 07:30 화분 물 주기 (6번)',
    '> - 베란다',
    '이삿날 17일 전 박스 주문',
    '이삿날 2주 전 짐 싸기',
    '> 큰 짐부터 싸요',
    '> 준비물: 박스 20개',
    '> 걸리는 시간: 이틀',
    '> - 책 정리',
    '> 완료 기준: 박스에 방 이름 쓰기',
    '※ 깨지는 물건은 따로',
    '> 출처: https://example.org/moving-guide',
    '12/6 10:00 인터넷 이전 신청',
    '12/19 입주 청소',
    '',
    '묶음: 이사 후',
    '이삿날 다음 날부터 이삿날 2주 뒤까지 전입신고 — 서초구 반포동 주민센터',
    '이삿날 1개월 뒤 관리비 정산',
  ].join('\n'));
});

test('날짜만 있는 폴더: 첫날 기준 (default), 마지막 날 기준, 날짜 없이 순서만', () => {
  const first = folderToFlowV14(jejuFolder());
  assert.equal(first.shape, 'dates');
  assert.equal(first.suggestedBasis, 'first');
  assert.equal(first.basis, 'first');
  assert.deepEqual(first.draft.anchors, [{ key: 'm1', label: '첫날' }]);
  assert.equal(first.draft.anchor, 'first');
  assert.deepEqual(stepOf(first, 'task-arrive')!.when, { unit: 'day', offset: 0 });
  assert.equal(stepOf(first, 'task-arrive')!.time, '09:00');
  assert.deepEqual(stepOf(first, 'task-hike')!.when, { unit: 'day', offset: 1 });
  assert.deepEqual(stepOf(first, 'task-home')!.when, { unit: 'day', offset: 3 });
  assert.equal(stepOf(first, 'task-flight')!.dueOffset, -9);
  assert.deepEqual(stepOf(first, 'rep-walk')!.repeat, { rule: { freq: 'daily' }, untilOffset: { months: 0, days: 3 }, count: null });
  assert.deepEqual(stepOf(first, 'task-gift')!.when, { unit: 'none', offset: 0 });
  assertRoundTrip(first, 'jeju first');

  const last = folderToFlowV14(jejuFolder(), { basis: 'last' });
  assert.equal(last.basis, 'last');
  assert.deepEqual(last.draft.anchors, [{ key: 'm1', label: '마지막 날' }]);
  assert.equal(last.draft.anchor, 'last');
  assert.deepEqual(stepOf(last, 'task-arrive')!.when, { unit: 'day', offset: -3 });
  assert.deepEqual(stepOf(last, 'task-home')!.when, { unit: 'day', offset: 0 });
  assert.equal(stepOf(last, 'task-flight')!.dueOffset, -12);
  assertRoundTrip(last, 'jeju last');

  const none = folderToFlowV14(jejuFolder(), { basis: 'none' });
  assert.equal(none.basis, 'none');
  assert.equal(none.draft.anchors, undefined);
  for (const s of none.draft.steps) assert.equal(s.when.unit, 'none');
  assert.equal(stepOf(none, 'task-arrive')!.time, null, 'a time needs a day');
  assert.equal(stepOf(none, 'task-flight')!.dueOffset, null);
  assert.deepEqual(stepOf(none, 'rep-walk')!.repeat, { rule: { freq: 'daily' }, untilOffset: null, count: 4 });
  assert.equal(stepOf(none, 'rep-walk')!.time, '07:00');
  assert.equal(none.counts.none, none.counts.steps);
  assertRoundTrip(none, 'jeju none');
  // a 기준 이름 of the sheet's own
  assert.deepEqual(folderToFlowV14(jejuFolder(), { basisLabel: '도착일' }).draft.anchors, [{ key: 'm1', label: '도착일' }]);
});

test('날짜 없는 폴더: steps in order with their 하위 할 일, no 이정표 (a repeat\'s start day does not make it a dated folder)', () => {
  const r = folderToFlowV14(undatedFolder());
  assert.equal(r.shape, 'undated');
  assert.equal(r.basis, 'none');
  assert.equal(r.draft.anchors, undefined);
  // rows with a day first (by day), then the folder order
  assert.deepEqual(r.draft.steps.map(s => s.title), ['책 읽기', '사피엔스', '코스모스']);
  for (const s of r.draft.steps) assert.equal(s.when.unit, 'none');
  assert.deepEqual(stepOf(r, 'task-b2')!.subchecks, [{ id: 'check-3-1', title: '1장 읽기' }]);
  assert.deepEqual(stepOf(r, 'rep-read')!.repeat, { rule: { freq: 'weekdays' }, untilOffset: null, count: 20 });
  assert.equal(r.rows.every(x => x.mine === 'own'), true, 'a folder of my own: every row is mine');
  assertRoundTrip(r, 'undated');
});

test('빈 폴더: shape empty, nothing to send (an 이정표 alone is not a step)', () => {
  const F = 'folder-empty-1111';
  const empty = folderToFlowV14({ folder: { id: F, title: '빈 폴더' }, tasks: [task('t-del', '지운 일', { deleted_at: '2026-12-01T00:00:00Z' }, F)] });
  assert.equal(empty.shape, 'empty');
  assert.equal(empty.draft.steps.length, 0);
  assert.equal(empty.counts.steps, 0);
  const onlyMilestone = folderToFlowV14({ folder: { id: F, title: '빈 폴더' }, tasks: [task('t-ms', '이삿날', day('2026-12-20', { own_values: { milestone: true } }), F)] });
  assert.equal(onlyMilestone.shape, 'empty');
  assert.equal(onlyMilestone.draft.steps.length, 0);
});

// ───────── 개인정보 완료 기준 (기획 §2-3) ─────────
test('§2-3 1: a default send holds no memo, done record, progress, feel, time block, real 이정표 date or id', () => {
  const input = moveFolder();
  const r = folderToFlowV14(input);
  const out = sent(r);
  // the real dates: no year anywhere, the 이정표 days in every way the plan text could write them
  assertAbsent(out, ['2026', '2027', '12-20', '12/20', '12월 20일', '11-20', '11/20', '11월 20일'], 'sent');
  // layer ②, off by default
  assertAbsent(out, ['1234*', '비밀번호', '010-1234-5678', '김사장', '반포대로', '1502호', '33,000', 'CLEAN-778', 'example.com/quote', '청소 견적', '123-45-6789', '보증금'], 'sent');
  // ids never leave: step ids are step-N
  assertAbsent(out, ['task-', 'rep-', 'folder-', 'sec-before', 'sec-after', 'ci1'], 'sent');
  // only allowlisted keys
  const extra = [...keysOf(r.draft)].filter(k => !DRAFT_KEYS.has(k));
  assert.deepEqual(extra, [], 'keys outside the allowlist');
  // layer ①: never read, so nowhere in the whole result (local part included)
  const all = JSON.stringify(r);
  assertAbsent(all, ['오늘 기록 비밀', '진행 메모 비밀', '시간 조각 비밀', '하루 메모 비밀', '회차 메모 비밀', '열쇠는 화분 밑', '2026-12-05', '2026-12-04',
    'owner-u1-secret', 'device-d1-secret', 'ext-비밀-값', 'flow-origin-secret', 'percent', 'status', 'done_on', 'postpone', 'notify'], 'result');
  // the done task still goes, as a plain step
  assert.equal(stepOf(r, 'task-pack')!.title, '짐 싸기');
});

test('§2-3 2: a step whose title I changed is 제목 고침 among 내가 쓰거나 고친 일, and one switch takes it out', () => {
  const r = folderToFlowV14(moveFolder());
  const mine = r.rows.filter(x => x.mine === 'added' || x.mine === 'edited');
  assert.deepEqual(mine.map(x => [x.key, x.mine]).sort(), [
    ['task-addr', 'edited'], ['task-balance', 'added'], ['task-box', 'added'], ['task-call', 'added'], ['task-cross', 'added'], ['task-fee', 'added'],
  ]);
  assert.deepEqual(r.rows.find(x => x.key === 'task-addr')!.edits, ['title']);
  assert.equal(r.rows.find(x => x.key === 'task-pack')!.mine, null, 'a step as the Flow gave it');
  assert.deepEqual(r.counts.mine, { all: 6, on: 6 });
  assert.ok(sent(r).includes('반포동 주민센터'));

  const off = folderToFlowV14(moveFolder(), { rowsOff: ['task-addr'] });
  const row = off.rows.find(x => x.key === 'task-addr')!;
  assert.equal(row.on, false);
  assert.equal(row.stepId, null);
  assertAbsent(sent(off), ['반포동', '주민센터', '전입신고'], 'sent');
  assert.deepEqual(off.counts.mine, { all: 6, on: 5 });
  assert.equal(off.counts.steps, r.counts.steps - 1);
  assert.equal(off.counts.off, 1);
  assertRoundTrip(off, 'move without the edited row');
});

test('§2-3 3: 메모도 같이 보내기 shows the 3 rows with a memo; one turned off sends 0 characters of it', () => {
  const on = folderToFlowV14(moveFolder(), { memo: true });
  const memoRows = on.rows.filter(x => x.values.some(v => v.kind === 'memo'));
  assert.deepEqual(memoRows.map(x => x.key).sort(), ['task-call', 'task-clean', 'task-pack']);
  assert.deepEqual(on.counts.memo, { all: 3, on: 3 });
  for (const w of ['현관 비밀번호 1234*', '청소 업체 010-1234-5678 김사장', '보증금 반환 계좌 국민 123-45-6789']) assert.ok(sent(on).includes(w), w);

  const one = folderToFlowV14(moveFolder(), { memo: true, valuesOff: ['task-pack#memo'] });
  assert.deepEqual(one.counts.memo, { all: 3, on: 2 });
  assert.equal(one.rows.find(x => x.key === 'task-pack')!.values.find(v => v.kind === 'memo')!.on, false);
  assertAbsent(sent(one), ['비밀번호', '1234*', '현관'], 'sent');
  assert.ok(sent(one).includes('청소 업체 010-1234-5678 김사장'));
  assert.ok(sent(one).includes('보증금 반환 계좌 국민 123-45-6789'));
  // 짐 싸기 keeps the Flow's own words and its 준비물 · 걸리는 시간, nothing of the memo
  assert.equal(stepOf(one, 'task-pack')!.description, '큰 짐부터 싸요\n준비물: 박스 20개\n걸리는 시간: 이틀');
  assertRoundTrip(one, 'move, memo on, one off');
});

test('§2-3 4: 이정표에 잇기 sends a calendar day as D-N and leaves the folder exactly as it was', () => {
  const input = moveFolder();
  const before = structuredClone(input);
  const plain = folderToFlowV14(input);
  // 기획 §5-2 완료 기준 1: 12/6 and 12/19 are within 30 days of 이삿날
  assert.deepEqual(plain.rows.find(x => x.key === 'task-net')!.near, { anchorKey: 'm2', label: '이삿날', days: -14 });
  assert.deepEqual(plain.rows.find(x => x.key === 'task-clean')!.near, { anchorKey: 'm2', label: '이삿날', days: -1 });
  assert.equal(plain.rows.find(x => x.key === 'task-net')!.linkable, true);

  const linked = folderToFlowV14(input, { linkFixed: ['task-net'] });
  const s = stepOf(linked, 'task-net')!;
  assert.deepEqual([s.when, s.anchorKey, s.time], [{ unit: 'day', offset: -14 }, 'm2', '10:00']);
  assert.equal(linked.rows.find(x => x.key === 'task-net')!.linked, true);
  assert.ok(linked.planText.includes('이삿날 2주 전 10:00 인터넷 이전 신청'));
  assert.equal(linked.planText.includes('12/6'), false);
  // 기획 §5-2 완료 기준 2: 이어진 일 +1, 박힌 날짜 −1, the total the same
  assert.equal(linked.counts.linked, plain.counts.linked + 1);
  assert.equal(linked.counts.fixed, plain.counts.fixed - 1);
  assert.equal(linked.counts.steps, plain.counts.steps);
  // the folder: not one value changed (date and base of every row)
  assert.deepEqual(input, before);
  const net = input.tasks.find(t => t.id === 'task-net')!;
  assert.equal(net.do_date, '2026-12-06');
  assert.equal((net.own_values as Record<string, unknown>).base, undefined);
  assertRoundTrip(linked, 'move, 12/6 linked');
});

test('switches off: a memo, an address, a phone number and a link turned off are nowhere in the sent JSON or plan text', () => {
  const opts: FolderToFlowOptions = {
    memo: true, extras: true,
    valuesOff: ['task-net#place', 'task-clean#memo', 'task-clean#links'],
    rowsOff: ['task-call'],
  };
  const r = folderToFlowV14(moveFolder(), opts);
  const out = sent(r);
  assertAbsent(out, ['반포대로', '1502호', '010-1234-5678', '김사장', 'CLEAN-778', 'example.com/quote', '청소 견적', '010-9876-5432', '집주인', '123-45-6789'], 'sent');
  // the switches are per value: what stayed on goes
  assert.ok(out.includes('비용: 33,000원'));
  assert.ok(out.includes('현관 비밀번호 1234*'));
  assert.deepEqual(r.counts.extras, { all: 3, on: 1 });
  assert.deepEqual(r.counts.memo, { all: 3, on: 1 });
  // 준비물 · 걸리는 시간 go by default and turn off one by one
  const noSupplies = folderToFlowV14(moveFolder(), { valuesOff: ['task-pack#supplies', 'task-pack#duration'] });
  assertAbsent(sent(noSupplies), ['박스 20개', '이틀'], 'sent');
  // the master switches off: nothing of layer ② even with no row turned off
  assertAbsent(sent(folderToFlowV14(moveFolder(), { memo: false, extras: false })), ['반포대로', '010-1234-5678', 'CLEAN-778', '1234*', '33,000'], 'sent');
  // a whole 묶음 off takes its rows' values with it
  const sectionOff = folderToFlowV14(moveFolder(), { memo: true, extras: true, sectionsOff: ['sec-before'] });
  assertAbsent(sent(sectionOff), ['반포대로', '010-1234-5678', 'CLEAN-778', '1234*', '33,000', '이사 전'], 'sent');
  assertRoundTrip(r, 'switches off');
});

test('another folder never goes: not its rows, not through a link to its 이정표, not its repeats', () => {
  const r = folderToFlowV14(moveFolder(), { memo: true, extras: true });
  const out = sent(r);
  assertAbsent(out, ['수술일', '서울병원', '다른 폴더', '멈춘 반복', '지운 일'], 'sent');
  assertAbsent(JSON.stringify(r), ['수술일', '서울병원', '다른 폴더', '멈춘 반복', '지운 일', OTHER, 'task-surgery'], 'result');
  // 보험 서류 counts from another folder's task: it goes with its own day
  const s = stepOf(r, 'task-cross')!;
  assert.deepEqual([s.when, s.anchorKey ?? null], [{ unit: 'fixed', offset: 0, date: '12-10' }, null]);
});

// ───────── ±30일 (기획 §5-2) ─────────
test('±30 days: 29 and 30 days from an 이정표 are near, 31 is not (before and after, a 마감 too)', () => {
  assert.equal(NEAR_DAYS, 30);
  const r = folderToFlowV14(examFolder());
  const near = (key: string) => r.rows.find(x => x.key === key)!.near?.days ?? null;
  assert.deepEqual(['d-31', 'd-30', 'd-29', 'd+29', 'd+30', 'd+31', 'due-30', 'due-31'].map(near), [null, -30, -29, 29, 30, null, -30, null]);
  assert.equal(r.counts.near, 5);
  for (const x of r.rows) assert.equal(x.linkable, true, `${x.key} can still be linked`);
  const linked = folderToFlowV14(examFolder(), { linkFixed: ['d-31', 'd+30', 'due-30'] });
  assert.deepEqual(stepOf(linked, 'd-31')!.when, { unit: 'day', offset: -31 });
  assert.deepEqual(stepOf(linked, 'd+30')!.when, { unit: 'day', offset: 30 });
  assert.equal(stepOf(linked, 'due-30')!.dueOffset, -30);
  assert.equal(stepOf(linked, 'due-30')!.dueDate, undefined);
  assertRoundTrip(r, 'exam');
  assertRoundTrip(linked, 'exam linked');
});

// ───────── 반복과 묶음 ─────────
test('repeats keep their rule, time, end and 하위 할 일; 묶음 keep their names, order and 이정표', () => {
  const r = folderToFlowV14(moveFolder());
  assert.deepEqual(r.draft.sections, [{ key: 's1', label: '이사 전', anchorKey: 'm2' }, { key: 's2', label: '이사 후', anchorKey: null }]);
  assert.deepEqual(r.sections.map(x => [x.key, x.folderKey, x.rows, x.on]), [['s1', 'sec-before', 5, 5], ['s2', 'sec-after', 2, 2]]);
  const plant = stepOf(r, 'rep-plant')!;
  assert.deepEqual(plant.repeat, { rule: { freq: 'weekly', weekdays: [2, 4] }, untilOffset: null, count: 6 });
  assert.deepEqual([plant.when, plant.time, plant.sectionKey], [{ unit: 'fixed', offset: 0, date: '12-01' }, '07:30', 's1']);
  assert.deepEqual(plant.subchecks, [{ id: plant.id.replace('step', 'check') + '-1', title: '베란다' }]);
  // linked to the nearest 이정표 (12/1 is 계약일 + 11, 이삿날 − 19), its end goes as a gap too
  const linkedRun = folderToFlowV14(moveFolder(), { linkFixed: ['rep-plant'] });
  const linked = stepOf(linkedRun, 'rep-plant')!;
  assert.deepEqual([linked.when, linked.anchorKey, linked.repeat], [{ unit: 'day', offset: 11 }, 'm1', { rule: { freq: 'weekly', weekdays: [2, 4] }, untilOffset: { months: 0, days: 29 }, count: null }]);
  assert.ok(linkedRun.planText.includes('계약일 11일 뒤부터 매주 화 목 07:30 화분 물 주기 (계약일 29일 뒤까지)'));
  // a 묶음 turned off: its rows stay home, the other 묶음 moves up to s1
  const off = folderToFlowV14(moveFolder(), { sectionsOff: ['sec-before'] });
  assert.deepEqual(off.draft.sections, [{ key: 's1', label: '이사 후', anchorKey: null }]);
  assert.equal(off.rows.filter(x => x.sectionKey === 'sec-before').every(x => !x.on), true);
  assertRoundTrip(off, 'move, a 묶음 off');
});

test('repeat rules the plan text has words for read back the same; the rule objects are copied as they are', () => {
  const input = rulesFolder();
  const r = folderToFlowV14(input);
  for (const rep of input.repeats!) assert.deepEqual(stepOf(r, rep.id)!.repeat!.rule, rep.rule, rep.id);
  assert.deepEqual(stepOf(r, 'rep-c')!.goal, { target: 3, unit: '회' });
  assert.equal(stepOf(r, 'rep-c')!.repeat!.count, 4);
  assert.deepEqual(stepOf(r, 'rep-e')!.when, { unit: 'none', offset: 0 }, 'a lunar repeat goes with no day');
  assertRoundTrip(r, 'rules');
  assertRoundTrip(folderToFlowV14(input, { basis: 'none' }), 'rules, none');
});

// ───────── planText 왕복 ─────────
test('plan text round trip: readPlanText gives back the same 이정표, 묶음 and steps', () => {
  const cases: [string, FlowSendResult][] = [
    ['move', folderToFlowV14(moveFolder())],
    ['move, all on and linked', folderToFlowV14(moveFolder(), { memo: true, extras: true, linkFixed: ['task-net', 'task-clean', 'task-cross', 'rep-plant'] })],
    ['jeju', folderToFlowV14(jejuFolder())],
    ['undated', folderToFlowV14(undatedFolder())],
  ];
  for (const [what, r] of cases) {
    assertRoundTrip(r, what);
    const back = planToFlowDraftV14(readPlanText(r.planText), { title: r.draft.title }).draft!;
    assert.deepEqual(back.anchors ?? [], r.draft.anchors ?? [], `${what}: 이정표`);
    assert.deepEqual(back.sections ?? [], r.draft.sections ?? [], `${what}: 묶음`);
    assert.equal(back.steps.length, r.draft.steps.length, `${what}: steps`);
  }
  // the text is written from the draft alone
  const r = cases[1][1];
  assert.equal(planTextOf(r.draft), r.planText);
});

test('plan text check names the steps whose line reads back otherwise (date words in a title, an interval of weeks)', () => {
  const F = 'folder-odd-3c3c';
  const r = folderToFlowV14({
    folder: { id: F, title: '이상한 줄' },
    tasks: [task('t1', '선물 사기', {}, F), task('t2', '12/24 파티', {}, F)],
    repeats: [repeat('r1', '청소', { freq: 'weekly', interval: 2, weekdays: [6] }, '2027-01-02', {}, F)],
  });
  assert.ok(validDraftV14(r.draft));
  const check = planTextCheck(r.draft, r.planText);
  assert.equal(check.same, false);
  assert.deepEqual([...check.differs].sort(), [stepOf(r, 't2')!.id, stepOf(r, 'r1')!.id].sort());
});

test('gap words read back to the same gap', () => {
  assert.deepEqual([{ months: 0, days: 0 }, { months: 0, days: -1 }, { months: 0, days: 1 }, { months: 0, days: -14 }, { months: 0, days: 10 },
    { months: 1, days: 0 }, { months: -12, days: 0 }, { months: 0, days: -1234 }].map(gapWords),
  ['당일', '전날', '다음 날', '2주 전', '10일 뒤', '1개월 뒤', '1년 전', 'D-1234']);
});

test('next14 #5: F4 month spans from origin keep calendar months on 11/27, 1/31, leap/common Feb, round-trip planText, and never guess edited or day-unit dates', () => {
  const F = 'folder-f4-baby-0001';
  const blankWords = { description: '', completion: '', sourceUrl: '', caution: '' };
  const origin: FolderOrigin = {
    anchor: 'first',
    date: '2026-12-29',
    byTitle: new Map([
      ['1차 접종 2가지', [{ ...blankWords, when: { unit: 'monthday', offset: 0 }, dueOffset: { months: 1, days: 0 } }]],
      ['출생신고', [{ ...blankWords, when: { unit: 'monthday', offset: 0 }, dueOffset: { months: 1, days: 0 } }]],
      ['정해진 접종 2~3가지', [
        { ...blankWords, when: { unit: 'monthday', offset: 2 }, dueOffset: { months: 3, days: -1 } },
        { ...blankWords, when: { unit: 'monthday', offset: 4 }, dueOffset: { months: 5, days: -1 } },
        { ...blankWords, when: { unit: 'monthday', offset: 6 }, dueOffset: { months: 7, days: -1 } },
      ]],
      ['이유식 시작 준비', [{ ...blankWords, when: { unit: 'monthday', offset: 4 }, dueOffset: { months: 7, days: -1 } }]],
      ['28일 뒤 체크', [{ ...blankWords, when: { unit: 'day', offset: 28 }, dueOffset: null }]],
    ]),
  };
  const f4Tasks = [
    task('t-shot1', '1차 접종 2가지', day('2026-12-29', { due_date: '2027-01-29' }), F),
    task('t-reg', '출생신고', day('2026-12-29', { due_date: '2027-01-29' }), F),
    task('t-day28', '28일 뒤 체크', day('2027-01-26'), F),
    task('t-m2', '정해진 접종 2~3가지', day('2027-02-28', { due_date: '2027-03-28' }), F),
    task('t-m4', '정해진 접종 2~3가지', day('2027-04-29', { due_date: '2027-05-28' }), F),
    task('t-m6', '정해진 접종 2~3가지', day('2027-06-29', { due_date: '2027-07-28' }), F),
    task('t-food', '이유식 시작 준비', day('2027-04-29', { due_date: '2027-07-28' }), F),
  ];

  const sent = folderToFlowV14({ folder: { id: F, title: '아기 맞이' }, tasks: f4Tasks, origin });
  assert.ok(validDraftV14(sent.draft));
  assert.deepEqual(stepOf(sent, 't-shot1')!.dueOffset, { months: 1, days: 0 });
  assert.deepEqual(stepOf(sent, 't-day28')!.when, { unit: 'day', offset: 28 }, 'explicit day-unit plan stays days');
  assert.deepEqual([stepOf(sent, 't-m2')!.when, stepOf(sent, 't-m2')!.dueOffset], [{ unit: 'monthday', offset: 2 }, { months: 3, days: -1 }]);
  assert.deepEqual([stepOf(sent, 't-m4')!.when, stepOf(sent, 't-m4')!.dueOffset], [{ unit: 'monthday', offset: 4 }, { months: 5, days: -1 }]);
  assert.deepEqual([stepOf(sent, 't-m6')!.when, stepOf(sent, 't-m6')!.dueOffset], [{ unit: 'monthday', offset: 6 }, { months: 7, days: -1 }]);
  assert.deepEqual([stepOf(sent, 't-food')!.when, stepOf(sent, 't-food')!.dueOffset], [{ unit: 'monthday', offset: 4 }, { months: 7, days: -1 }]);

  // Taken on 2026-11-27: calendar same-day placement
  const spansFor = (draft: typeof sent.draft, anchor: string, today = anchor) => {
    const taken = takeV14(draft, { anchor, anchors: { m1: anchor }, selected: draft.steps.map(s => s.id), past: {} }, today);
    return taken.rows
      .filter((r): r is Extract<typeof r, { kind: 'task' }> => r.kind === 'task' && !r.milestone)
      .map(r => [r.title, r.do_date, r.due_date]);
  };
  assert.deepEqual(spansFor(sent.draft, '2026-11-27'), [
    ['1차 접종 2가지', '2026-11-27', '2026-12-27'],
    ['출생신고', '2026-11-27', '2026-12-27'],
    ['28일 뒤 체크', '2026-12-25', null],
    ['정해진 접종 2~3가지', '2027-01-27', '2027-02-26'],
    ['정해진 접종 2~3가지', '2027-03-27', '2027-04-26'],
    ['이유식 시작 준비', '2027-03-27', '2027-06-26'],
    ['정해진 접종 2~3가지', '2027-05-27', '2027-06-26'],
  ]);

  // 1/31 common year (2027-02-28) & leap year (2028-02-29) clamping
  const common = placeDraftV14(sent.draft, { anchor: '2027-01-31', anchors: { m1: '2027-01-31' } }, '2027-01-31');
  assert.deepEqual(common.slice(0, 4).map(p => [p.date, p.dueDate]), [
    ['2027-01-31', '2027-02-28'],
    ['2027-01-31', '2027-02-28'],
    ['2027-02-28', null],
    ['2027-03-31', '2027-04-29'],
  ]);
  const leap = placeDraftV14(sent.draft, { anchor: '2028-01-31', anchors: { m1: '2028-01-31' } }, '2028-01-31');
  assert.deepEqual(leap.slice(0, 4).map(p => [p.date, p.dueDate]), [
    ['2028-01-31', '2028-02-29'],
    ['2028-01-31', '2028-02-29'],
    ['2028-02-28', null],
    ['2028-03-31', '2028-04-29'],
  ]);

  // Pasted planText round-trip preserves exact calendar-month dates
  assertRoundTrip(sent, 'F4 month spans');
  const pasted = planToFlowDraftV14(readPlanText(sent.planText), { title: sent.draft.title }).draft!;
  assert.deepEqual(spansFor(pasted, '2026-11-27'), spansFor(sent.draft, '2026-11-27'));

  // Deleting the 2-month duplicate still matches 4-month and 6-month steps; editing a date drops month guessing
  const editedTasks = [
    f4Tasks[0],
    f4Tasks[4], // 4-month kept
    task('t-m6-edited', '정해진 접종 2~3가지', day('2027-07-05', { due_date: '2027-07-30' }), F), // sender changed dates
  ];
  const editedSent = folderToFlowV14({ folder: { id: F, title: '아기 맞이' }, tasks: editedTasks, origin });
  assert.deepEqual([stepOf(editedSent, 't-m4')!.when, stepOf(editedSent, 't-m4')!.dueOffset],
    [{ unit: 'monthday', offset: 4 }, { months: 5, days: -1 }]);
  assert.deepEqual([stepOf(editedSent, 't-m6-edited')!.when, stepOf(editedSent, 't-m6-edited')!.dueOffset],
    [{ unit: 'day', offset: 188 }, 213], 'edited dates fall back to exact daysBetween without guessing months');

  // Without origin, plain dated folder never guesses months
  const noOrigin = folderToFlowV14({ folder: { id: F, title: '아기 맞이' }, tasks: f4Tasks });
  assert.deepEqual(stepOf(noOrigin, 't-m4')!.when, { unit: 'day', offset: 121 });
});
