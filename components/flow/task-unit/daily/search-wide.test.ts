// next12 B (찾기 범위 넓히기): every account finds 하루 메모 · 기록, plus 이번만 메모 (an occurrence's memo), 그날 메모 (a task's
// memo for one day), old 기록 kept in ext, and an occurrence's own title; a 하루 메모 result lands on that memo's line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { RecordNote, TuDayMemo, TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = { highlight: 'highlight' }; };
const { sheetSearch, buildMemoIndex, memoSearch } = req('./memo-search') as typeof import('./memo-search');
const { dailyTargetSelector } = req('./daily-target') as typeof import('./daily-target');
const { progressNotesForText } = req('../../../../lib/flow/task-unit/export/progress-notes') as typeof import('../../../../lib/flow/task-unit/export/progress-notes');

const today = '2026-12-05';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: 'f1', title, sort_key: id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day', do_date: '2026-12-01',
  do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
  moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const repeat = (id: string, title: string, over: Partial<TuRepeat> = {}): TuRepeat => ({
  id, title, memo: null, folder_id: 'f2', time: null, checklist: [], rule: { freq: 'daily' }, start_date: '2026-11-01', ends: { kind: 'none' },
  notify_off: false, stopped_on: null, prev_repeat_id: null, goal: null, seq: 1, created_at: '', updated_at: '', deleted_at: null,
  delete_batch: null, origin: null, ext: {}, groups: {}, ...over,
});
const occ = (repeat_id: string, day: string, over: Partial<TuOccurrence> = {}): TuOccurrence => ({
  repeat_id, day, status: 'open', percent: 0, time: null, done_on: null, title_snapshot: '', done_item_ids: [], detached_task_id: null, memo: null,
  ext: {}, at_ms: 0, device_id: 'd', seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const record = (task_id: string, day: string, over: Partial<TuDayRecord> = {}): TuDayRecord => ({
  task_id, day, percent: null, moved_to: null, moved_unit: null, late_days: null, memo: null, do_time: null, done_subtask_ids: [], source: 'user',
  ext: {}, at_ms: null, device_id: null, created_at: '', updated_at: '', deleted_at: null, seq: 1, ...over,
} as TuDayRecord);
const note = (target_type: 'task' | 'repeat', target_id: string, day: string, fields: Record<string, string>, over: Partial<RecordNote> = {}): RecordNote => ({
  target_type, target_id, day, fields, version: null, device_id: 'd', at_ms: 0, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over,
});
const dayMemo = (id: string, body: string, day: string | null): TuDayMemo => ({
  id, body, day, folder_id: null, sort_key: 'a', ext: {}, delete_batch: null, origin: null, groups: {}, seq: 1, created_at: '', updated_at: '', deleted_at: null,
});

const tasks = [task('t1', '책 읽기'), task('t2', '영수증 정리', { status: 'done', done_on: '2026-12-02' })];
const repeats = [repeat('r1', '아침 운동')];
const occurrences = [
  occ('r1', '2026-12-01', { memo: '무릎 조심 스트레칭' }),
  occ('r1', '2026-12-02', { status: 'done', title_snapshot: '아침 운동' }),
  occ('r1', '2026-12-03', { status: 'done', title_snapshot: '공원 달리기 5km' }),
  occ('r1', '2026-12-04', { status: 'detached', title_snapshot: '공원 달리기 3km', memo: '무릎 아픔' }),
  occ('r1', '2026-11-30', { ext: { rec_values: { note: '공원 두 바퀴' } } }),
];
const dayRecords = [
  record('t1', '2026-12-02', { memo: '도서관 2층 창가' }),
  record('t1', '2026-12-03', { ext: { rec_values: { note: '도서관에서 3장까지' } } }),
  record('t1', '2026-12-04', { memo: '도서관 지운 메모', deleted_at: '2026-12-04T10:00:00Z' }),
  record('t2', '2026-12-01', { ext: { rec_values: { note: '도서관 영수증 옛 기록' } } }),
];
const notes = [
  note('task', 't2', '2026-12-01', { note: '' }, { deleted_at: '2026-12-02T00:00:00Z' }),
  note('task', 't2', '2026-12-02', { note: '공원 앞 문구점 영수증', feel: 'easy' }),
];
const dayMemos = [dayMemo('m1', '도서관 반납일 확인', '2026-12-01'), dayMemo('m2', '공원 산책 메모', '2026-12-03')];
const data = { tasks, folders: [], repeats, occurrences, dayRecords, dayMemos, notes, today };
const find = (query: string) => sheetSearch(query, data).map(h => [h.kind ?? h.target.kind, h.title, h.detail]);

test('찾기 다섯 출처: 하루 메모 · 그날 메모 · 이번만 메모 · 옛 기록 · 회차에서만 바꾼 제목이 찾힌다 (preview 아닌 계정)', () => {
  // 하루 메모 (no preview gate) + 그날 메모 (TuDayRecord.memo) + 옛 기록 (day record ext); a deleted day record is left out.
  assert.deepEqual(find('도서관'), [
    ['day-memo', '도서관 반납일 확인', '하루 메모 · 12월 1일'],
    ['task-day-memo', '도서관 2층 창가', '그날 메모 · 책 읽기 · 12/2'],
    ['record', '도서관에서 3장까지', '기록 · 책 읽기 · 12/3'],
  ]);
  // 이번만 메모 (TuOccurrence.memo), not the detached occurrence's.
  assert.deepEqual(find('무릎'), [['occ-memo', '무릎 조심 스트레칭', '이번만 메모 · 아침 운동 · 12/1']]);
  // 회차에서만 바꾼 제목: the changed title, 반복 · 원래 제목 · M/D · 끝낸 일; the detached one (3km) is not found.
  const renamed = sheetSearch('공원 달리기', data);
  assert.deepEqual(renamed.map(h => [h.kind, h.title, h.detail, h.finished]), [['renamed', '공원 달리기 5km', '반복 · 아침 운동 · 12/3 · 끝낸 일', true]]);
  assert.deepEqual(renamed[0].target, { kind: 'repeat', id: 'r1', day: '2026-12-03', unit: 'day', folderId: 'f2' });
  // 옛 기록 on an occurrence (ext) is found as 기록 on that day.
  const old = sheetSearch('두 바퀴', data);
  assert.deepEqual(old.map(h => [h.kind, h.title, h.detail]), [['record', '공원 두 바퀴', '기록 · 아침 운동 · 11/30']]);
  assert.equal(old[0].target.day, '2026-11-30');
});

test('찾기: 바뀌지 않은 회차 제목은 중복으로 나오지 않고, 지운 기록은 옛 값까지 빠진다', () => {
  // '아침 운동' matches the series once (its own result); the 12/2 occurrence holding the same title adds nothing.
  const hits = sheetSearch('아침', data);
  assert.deepEqual(hits.map(h => [h.kind ?? h.target.kind, h.title]), [['repeat', '아침 운동']]);
  // The deleted record_notes row removes the old ext note of the same day (영수증 옛 기록), as 내보내기 does.
  assert.deepEqual(find('영수증').map(([kind, title]) => [kind, title]), [['task', '영수증 정리'], ['finish', '수월 · 공원 앞 문구점 영수증']]);
  const exported = progressNotesForText({ tasks, folders: [], dayRecords, repeats, occurrences, recordNotes: notes });
  assert.ok(!exported.some(n => n.text.includes('옛 기록')), 'export and search share the merge');
  assert.ok(exported.some(n => n.text === '도서관에서 3장까지'));
});

test('찾기: 메모 색인은 한 번 만들어 글자마다 다시 쓴다 (같은 결과)', () => {
  const index = buildMemoIndex(data);
  for (const query of ['도', '도서', '도서관', '공원', '무릎', '두 바퀴']) {
    const base = sheetSearch(query, data, index);
    assert.deepEqual(base, sheetSearch(query, data), query);
  }
  assert.deepEqual(memoSearch([], '', index), [], 'nothing typed: nothing added');
  assert.equal(index.memos.filter(e => e.hit.kind === 'task-day-memo').length, 1, 'the deleted day record is not indexed');
});

test('r1 FIX 2a·2b: 지운 회차의 기록은 없고, 떼어낸 회차와 옮겨진 할 일이 같은 기록이면 할 일 쪽 하나만 (내보내기는 그대로)', () => {
  const t9 = task('t9', '물 마시기', { do_date: '2026-12-06' });
  const fixData = {
    ...data,
    tasks: [...tasks, t9],
    repeats: [...repeats, repeat('r2', '물 마시기')],
    occurrences: [...occurrences,
      occ('r2', '2026-12-02', { deleted_at: '2026-12-02T09:00:00Z', ext: { rec_values: { note: '유령삭제회차레거시' } } }),
      occ('r2', '2026-12-01', { deleted_at: '2026-12-01T09:00:00Z' }),
      occ('r2', '2026-12-03', { status: 'detached', detached_task_id: 't9', ext: { rec_values: { note: '분리기록중복검증' } } }),
      occ('r2', '2026-11-29', { status: 'detached', detached_task_id: 't9', ext: { rec_values: { note: '분리 뒤 할 일엔 없는 기록' } } }),
    ],
    notes: [...notes,
      note('repeat', 'r2', '2026-12-01', { note: '유령삭제회차새기록' }),
      note('task', 't9', '2026-12-03', { note: '분리기록중복검증' }),
    ],
  };
  const hits = (query: string) => sheetSearch(query, fixData);
  assert.deepEqual(hits('유령삭제'), [], 'a deleted occurrence: neither its old ext note nor its record_notes row');
  const dup = hits('분리기록중복검증');
  assert.deepEqual(dup.map(h => [h.kind, h.title, h.detail]), [['record', '분리기록중복검증', '기록 · 물 마시기 · 12/3']], 'one result');
  assert.deepEqual(dup[0].target, { kind: 'task', id: 't9', day: '2026-12-06', unit: 'day', folderId: 'f1' }, 'the moved task\'s');
  assert.equal(hits('분리 뒤').length, 1, 'a detached occurrence\'s note the task does not carry is still found');
  // 내보내기 keeps every merged note, as before.
  const exported = progressNotesForText({ tasks: fixData.tasks, folders: [], dayRecords, repeats: fixData.repeats, occurrences: fixData.occurrences, recordNotes: fixData.notes });
  assert.equal(exported.filter(n => n.text === '유령삭제회차레거시').length, 1);
  assert.equal(exported.filter(n => n.text === '분리기록중복검증').length, 2);
});

test('r1 FIX 2c: 할 일에 딸린 결과는 그 할 일이 지금 있는 자리로 (날짜는 둘째 줄에 그대로), 하루 메모·회차는 그날', () => {
  const t5 = task('t5', '이사 준비', { do_date: '2026-12-06' });
  const t6 = task('t6', '짐 싸기', { parent_id: 't5', do_date: null, do_unit: 'none' });
  const t7 = task('t7', '언젠가 할 일', { do_date: null, do_unit: 'none', folder_id: 'f3' });
  const t8 = task('t8', '끝난 일', { do_date: '2026-12-01', status: 'done', done_on: '2026-12-03' });
  const placeData = {
    ...data,
    tasks: [t5, t6, t7, t8],
    dayRecords: [record('t5', '2026-12-03', { memo: '그날메모 상자 열 개' }), record('t7', '2026-12-02', { memo: '날짜없는 메모장' }),
      record('t5', '2026-12-02', { ext: { rec_values: { note: '옛기록 테이프' } } })],
    notes: [note('task', 't6', '2026-12-01', { note: '하위기록 책장' }), note('task', 't8', '2026-12-03', { note: '끝한줄 정리 끝' })],
  };
  const one = (query: string) => { const found = sheetSearch(query, placeData); assert.equal(found.length, 1, query); return found[0]; };
  const dayMemoHit = one('그날메모');
  assert.deepEqual(dayMemoHit.target, { kind: 'task', id: 't5', day: '2026-12-06', unit: 'day', folderId: 'f1' }, '그날 메모 → 12/6, not 12/3');
  assert.equal(dayMemoHit.detail, '그날 메모 · 이사 준비 · 12/3', 'the written day stays in the second line');
  assert.equal(one('옛기록').target.day, '2026-12-06', '옛 기록 too');
  assert.deepEqual(one('하위기록').target, { kind: 'task', id: 't6', day: '2026-12-06', unit: 'day', folderId: 'f1' }, 'a sub-task: its top task\'s day');
  assert.deepEqual(one('날짜없는').target, { kind: 'task', id: 't7', day: null, unit: 'none', folderId: 'f3' }, 'no date: as before');
  const finish = one('끝한줄');
  assert.equal(finish.kind, 'finish');
  assert.equal(finish.target.day, '2026-12-01', '끝낼 때 한 줄: the task\'s own day');
  // 하루 메모 and a repeat's occurrence keep their day.
  assert.equal(sheetSearch('반납일', placeData)[0].target.day, '2026-12-01');
  assert.equal(sheetSearch('무릎', placeData)[0].target.day, '2026-12-01');
  assert.equal(sheetSearch('두 바퀴', placeData)[0].target.day, '2026-11-30');
});

test('하루 메모 결과: 대상은 그 메모, 선택자는 그날 줄·지난 날 메모 줄까지 찾는다', () => {
  Object.assign(globalThis, { CSS: { escape: (s: string) => s } });
  const hit = sheetSearch('반납일', data)[0];
  assert.deepEqual(hit.target, { kind: 'task', id: 'm1', day: '2026-12-01', unit: 'day', folderId: null });
  const selector = dailyTargetSelector(hit.target);
  assert.ok(selector.includes('[data-tu-day-memo="m1"]'));
  assert.ok(selector.includes('[data-tu-past-memo="m1"]'));
  assert.ok(selector.includes('[data-tu-line="m1"]'), 'a task result still lands on its line');
  assert.equal(dailyTargetSelector({ kind: 'repeat', id: 'r1', day: '2026-12-03', unit: 'day', folderId: null }), '[data-tu-repeat="r1"][data-tu-occ-day="2026-12-03"]');
  // The highlight keeps its 1.5 s and the lines carry the attributes it looks for.
  const src = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');
  assert.match(src('./daily-target.ts'), /setTimeout\(\(\) => element\.classList\.remove\(styles\.highlight\), 1500\)/);
  assert.match(src('../calendar/DayMemo.tsx'), /data-tu-day-memo=\{row\.id\}/);
  assert.match(src('../today/PastDays.tsx'), /data-tu-past-memo=\{m\.id\}/);
  // No preview gate left on the sheet's search.
  const sheet = src('./DailyScreens.tsx');
  const searchSheet = sheet.slice(sheet.indexOf('export function SearchSheet'), sheet.indexOf('export function CompletedSheet'));
  assert.doesNotMatch(searchSheet, /preview/);
});
