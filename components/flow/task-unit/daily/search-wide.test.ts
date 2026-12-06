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

test('next14 #11: 따로 정한 하위 할 일은 제목·기본 메모·그날 메모·기록·끝낼 때 한 줄 모두 하위 자신의 날짜·단위로 이동한다', () => {
  const parent = task('p1', '이사 준비', { folder_id: 'f1', do_unit: 'day', do_date: '2026-12-07' });
  const subDec = task('s1', '수도 계량기 확인', {
    parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2026-12-10', memo: '관리실 열쇠 챙기기',
  });
  const subFar = task('s2', '보증금 정산 서류', {
    parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2027-03-15', status: 'done', done_on: '2027-03-15', memo: '이체 확인증 보관',
  });
  const subSame = task('s3', '이사 박스 테이프', {
    parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2026-12-07',
  });
  const subFollow = task('s4', '현관 번호 변경', {
    parent_id: 'p1', folder_id: null, do_unit: 'none', do_date: null,
  });
  const subWeek = task('s5', '인터넷 이전 신청', {
    parent_id: 'p1', folder_id: null, do_unit: 'week', do_date: '2026-12-07',
  });
  const subMonth = task('s6', '주소 이전 일괄', {
    parent_id: 'p1', folder_id: null, do_unit: 'month', do_date: '2027-03-01',
  });
  const undatedRoot = task('p2', '집 정리 메모', { folder_id: 'f3', do_unit: 'none', do_date: null });
  const subUndatedFollow = task('s7', '분리수거함 알아보기', {
    parent_id: 'p2', folder_id: null, do_unit: 'none', do_date: null,
  });
  const deadRoot = task('p3', '지운 위 일', { folder_id: 'f1', do_unit: 'day', do_date: '2026-12-07', deleted_at: '2026-12-05T00:00:00Z' });
  const subOrphan = task('s8', '유령 하위 일정', {
    parent_id: 'p3', folder_id: null, do_unit: 'day', do_date: '2026-12-10',
  });

  const subData = {
    tasks: [parent, subDec, subFar, subSame, subFollow, subWeek, subMonth, undatedRoot, subUndatedFollow, deadRoot, subOrphan],
    folders: [],
    repeats,
    occurrences,
    dayMemos,
    dayRecords: [
      record('s1', '2026-12-06', { memo: '계량기 사진 먼저 찍기' }),
      record('s2', '2026-12-08', { memo: '보증금 영수증 스캔' }),
      record('s1', '2026-12-07', { ext: { rec_values: { note: '계량기 옛진행기록' } } }),
    ],
    notes: [
      note('task', 's1', '2026-12-08', { note: '계량기 방문 예약 완료' }),
      note('task', 's2', '2027-03-15', { note: '보증금 전액 입금 확인', feel: 'easy' }),
      note('task', 's4', '2026-12-06', { note: '현관 비밀번호 메모' }),
    ],
    today,
  };
  const one = (q: string) => { const hits = sheetSearch(q, subData); assert.equal(hits.length, 1, q); return hits[0]; };

  // 12/7 parent -> 12/10 own-dated subtask: title, default memo, day memo, legacy/new record all land on 12/10 with sub id & root folder.
  assert.deepEqual(one('수도 계량기').target, { kind: 'task', id: 's1', day: '2026-12-10', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('관리실 열쇠').target, { kind: 'task', id: 's1', day: '2026-12-10', unit: 'day', folderId: 'f1' });
  const dm = one('계량기 사진');
  assert.deepEqual(dm.target, { kind: 'task', id: 's1', day: '2026-12-10', unit: 'day', folderId: 'f1' });
  assert.equal(dm.detail, '그날 메모 · 수도 계량기 확인 · 12/6', 'written day stays in detail');
  const legacyRec = one('옛진행기록');
  assert.deepEqual(legacyRec.target, { kind: 'task', id: 's1', day: '2026-12-10', unit: 'day', folderId: 'f1' });
  assert.equal(legacyRec.detail, '기록 · 수도 계량기 확인 · 12/7');
  const rec = one('방문 예약');
  assert.deepEqual(rec.target, { kind: 'task', id: 's1', day: '2026-12-10', unit: 'day', folderId: 'f1' });
  assert.equal(rec.detail, '기록 · 수도 계량기 확인 · 12/8');

  // Next-year 2027-03-15 own-dated subtask: title, memo, day memo, finish note.
  assert.deepEqual(one('보증금 정산').target, { kind: 'task', id: 's2', day: '2027-03-15', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('이체 확인증').target, { kind: 'task', id: 's2', day: '2027-03-15', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('보증금 영수증').target, { kind: 'task', id: 's2', day: '2027-03-15', unit: 'day', folderId: 'f1' });
  const fin = one('전액 입금');
  assert.equal(fin.kind, 'finish');
  assert.deepEqual(fin.target, { kind: 'task', id: 's2', day: '2027-03-15', unit: 'day', folderId: 'f1' });

  // Same-day subtask, follows-parent subtask, week/month unit, undated, deleted ancestor.
  assert.deepEqual(one('박스 테이프').target, { kind: 'task', id: 's3', day: '2026-12-07', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('현관 번호').target, { kind: 'task', id: 's4', day: '2026-12-07', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('비밀번호 메모').target, { kind: 'task', id: 's4', day: '2026-12-07', unit: 'day', folderId: 'f1' });
  assert.deepEqual(one('인터넷 이전').target, { kind: 'task', id: 's5', day: '2026-12-07', unit: 'week', folderId: 'f1' });
  assert.deepEqual(one('주소 이전').target, { kind: 'task', id: 's6', day: '2027-03-01', unit: 'month', folderId: 'f1' });
  assert.deepEqual(one('분리수거함').target, { kind: 'task', id: 's7', day: null, unit: 'none', folderId: 'f3' });
  assert.deepEqual(sheetSearch('유령 하위', subData), [], 'subtask under deleted ancestor is excluded');

  // Repeat occurrence & day memo keep their own targets.
  assert.equal(one('반납일').target.day, '2026-12-01');
  assert.equal(one('무릎').target.day, '2026-12-01');
});

test('next14 #11: 일반·미리보기 DayBlock 모두 다른 날 하위 줄을 한 번만 렌더하고, 같은 날 하위는 들여쓰기 한 번만 유지하며, 접힌 묶음/완료 접힘을 펼쳐 강조한다', async () => {
  const React = req('react') as typeof import('react');
  const { renderToStaticMarkup } = req('react-dom/server') as typeof import('react-dom/server');
  Object.assign(globalThis, { React });
  const { loadV4Parts, PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
  await loadV4Parts();
  const { DayBlock } = req('../today/DayBlock') as typeof import('../today/DayBlock');
  const { V4Days } = req('../today/V4Days') as typeof import('../today/V4Days');
  const { buildTaskBlocks } = req('../../../../lib/flow/task-unit/compute/today-window') as typeof import('../../../../lib/flow/task-unit/compute/today-window');
  const { getBlock } = req('../../../../lib/flow/task-unit/compute/workspace') as typeof import('../../../../lib/flow/task-unit/compute/workspace');
  const { highlightDailyTarget } = req('./daily-target') as typeof import('./daily-target');

  const parent = task('p1', '이사 준비', { folder_id: null, do_unit: 'day', do_date: '2026-12-07' });
  const subDec = task('s1', '수도 계량기 확인', { parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2026-12-10' });
  const subSame = task('s3', '이사 박스 테이프', { parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2026-12-07' });
  const subFar = task('s2', '보증금 정산 서류', { parent_id: 'p1', folder_id: null, do_unit: 'day', do_date: '2027-03-15' });
  const grandchild = task('grandchild', '계량기 사진', { parent_id: subDec.id, folder_id: null, do_unit: 'day', do_date: parent.do_date });
  const allTasks = [parent, subDec, subSame, subFar, grandchild];
  const blocks = buildTaskBlocks(allTasks, [], today);
  const byId = new Map(allTasks.map(t => [t.id, t]));
  const fakeStore = {
    owner: 'u1', deviceId: 'd1', readOnly: false,
    subscribe: () => () => {}, subscribeStatus: () => () => {},
    getTasks: () => allTasks, getTask: (id: string) => byId.get(id),
    getFolders: () => [], getRepeats: () => [], getOccurrences: () => [],
    getDayRecords: () => [], getDayMemos: () => [], getRecordNotes: () => [],
    getTimeBlocks: () => [], getConflicts: () => [], getHeld: () => [],
    getSyncNotice: () => null, getHasUnsent: () => false, getDayMemoDrafts: () => [],
    getSettings: () => ({ displayName: 't' }),
  } as unknown as import('../../../../lib/flow/task-unit/model/store-port').TuStore;

  const blockProps = {
    today, store: fakeStore, menu: () => {}, menuBlock: null, childOf: null, memoId: null,
    onMemoClose: () => {}, editing: () => {}, heldIds: new Set<string>(), conflicts: new Map(),
    showHeld: () => {}, choose: () => {}, moveGroup: () => {},
  };
  const countAttr = (html: string, id: string) => (html.match(new RegExp(`data-tu-line="${id}"`, 'g')) ?? []).length;

  for (const preview of [false, true]) {
    const wrap = (node: React.ReactElement) =>
      preview ? React.createElement(PreviewContext.Provider, { value: true }, node) : node;
    const dec10 = renderToStaticMarkup(wrap(React.createElement(DayBlock, { ...blockProps, block: getBlock(blocks, 'day', '2026-12-10') })));
    assert.equal(countAttr(dec10, 's1'), 1, `preview=${preview}: 12/10 renders standalone own-dated subtask once`);
    assert.ok(dec10.includes('수도 계량기 확인'), `preview=${preview}: subtask title visible on 12/10`);

    const dec07 = renderToStaticMarkup(wrap(React.createElement(DayBlock, { ...blockProps, block: getBlock(blocks, 'day', '2026-12-07') })));
    assert.equal(countAttr(dec07, grandchild.id), 1, `preview=${preview}: same-day grandchild below a parent on 12/10 appears once on 12/7`);
    assert.ok(dec07.includes('data-v4-subday-row="grandchild"'));
    assert.equal(countAttr(dec10, grandchild.id), 0);
    assert.equal(countAttr(dec07, 's3'), 1, `preview=${preview}: same-day subtask rendered once (indented, not duplicated)`);
    assert.equal(countAttr(dec07, 's1'), 0, `preview=${preview}: other-day subtask folded out of parent block`);
  }

  // Preview V4Days with reveal={{ day: '2027-03-15', n: 1 }} expands collapsed 2027-03 bucket and renders s2 once.
  const v4Html = renderToStaticMarkup(
    React.createElement(PreviewContext.Provider, { value: true },
      React.createElement(V4Days, {
        today, start: today, end: '2027-03-15', repeatEnd: '2027-01-02', blocks,
        render: (b, opts) => React.createElement(DayBlock, { ...blockProps, ...opts, block: b }),
        repeats: [], occurrences: [], paused: new Set<string>(), memoDays: new Set<string>(),
        subDays: new Set(['day/2026-12-10', 'day/2027-03-15']), remainingToday: 0,
        dayOptions: () => ({}), pinned: '2027-03-15', reveal: { day: '2027-03-15', n: 1 },
        initialOpenBuckets: [],
      }),
    ),
  );
  assert.ok(v4Html.includes('data-v4-bucket="2027-03-01" data-v4-bucket-open="true"'), 'reveal opens collapsed future month bucket');
  assert.equal(countAttr(v4Html, 's2'), 1, 'next-year 2027-03-15 subtask renders once inside opened bucket');

  // highlightDailyTarget expands collapsed bucket & done fold, scrolls into view, and applies highlight class.
  Object.assign(globalThis, { CSS: { escape: (s: string) => s } });
  let bucketOpen = false, doneOpen = false, scrolled = false;
  const classes = new Set<string>();
  const targetEl = {
    getClientRects: () => (bucketOpen && doneOpen ? [{}] : []),
    closest: (sel: string) => sel === '[data-tu-day]' ? { getAttribute: () => '2027-03-15' } : null,
    scrollIntoView: () => { scrolled = true; },
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
  };
  const bucketBtn = { getClientRects: () => [{}], click: () => { bucketOpen = true; } };
  const doneBtn = { getClientRects: () => [{}], click: () => { doneOpen = true; } };
  const daySec = {
    querySelector: (sel: string) => (sel.includes('data-v4-day-done-toggle') && !doneOpen ? doneBtn : null),
  };
  const mockRoot = {
    querySelectorAll: (sel: string) => (sel.includes('data-tu-line="s2"') || sel.includes('data-v4-done-item="s2"') ? [targetEl] : []),
    querySelector: (sel: string) => {
      if (sel.includes('data-v4-bucket-toggle="2027-03-01"') && !bucketOpen) return bucketBtn;
      if (sel === '[data-tu-day="2027-03-15"]' && bucketOpen) return daySec;
      return null;
    },
  };
  const queue: (() => void)[] = [];
  highlightDailyTarget(
    { kind: 'task', id: 's2', day: '2027-03-15', unit: 'day', folderId: 'f1' },
    { querySelector: () => mockRoot, body: mockRoot } as unknown as Document,
    cb => queue.push(cb),
  );
  while (queue.length) queue.shift()!();
  assert.equal(bucketOpen, true, 'collapsed month bucket toggle clicked');
  assert.equal(doneOpen, true, 'collapsed day done fold toggle clicked');
  assert.equal(scrolled, true, 'target element scrolled into view');
  assert.equal(classes.has('highlight'), true, 'target element highlighted');

  // Today's folded done task uses bare id in data-v4-done-item="<id>" (not only "task:<id>").
  let todayDoneOpen = false;
  const doneClasses = new Set<string>();
  const doneEl = {
    getClientRects: () => (todayDoneOpen ? [{}] : []),
    closest: (sel: string) => sel === '[data-tu-day]' ? { getAttribute: () => today } : null,
    scrollIntoView: () => {},
    classList: { add: (c: string) => doneClasses.add(c), remove: (c: string) => doneClasses.delete(c) },
  };
  const todayDoneBtn = { getClientRects: () => [{}], click: () => { todayDoneOpen = true; } };
  const todaySec = { querySelector: (sel: string) => (sel.includes('data-v4-today-done-toggle') && !todayDoneOpen ? todayDoneBtn : null) };
  const todayRoot = {
    querySelectorAll: (sel: string) => (sel.includes('[data-v4-done-item="t-done"]') ? [doneEl] : []),
    querySelector: (sel: string) => (sel === `[data-tu-day="${today}"]` ? todaySec : null),
  };
  const q2: (() => void)[] = [];
  highlightDailyTarget(
    { kind: 'task', id: 't-done', day: today, unit: 'day', folderId: null },
    { querySelector: () => todayRoot, body: todayRoot } as unknown as Document,
    cb => q2.push(cb),
  );
  while (q2.length) q2.shift()!();
  assert.equal(todayDoneOpen, true, 'today done fold opened');
  assert.equal(doneClasses.has('highlight'), true, 'bare-id done item highlighted');

  // TuToday.go switches phone timetable back to list and opens collapsed future buckets via reveal.
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, '../today/TuToday.tsx'), 'utf8');
  assert.match(tuTodaySrc, /function go\(target:DailyTarget\)\{[\s\S]*?setPhoneView\('list'\)/, 'go() switches phone timetable back to list');
  assert.match(tuTodaySrc, /if\(inBucket\)setReveal\(/, 'jump() opens collapsed future month bucket via reveal');
});

test('next14c #6: PC 찾기 완료 메모 도착 행(DayBlock · TodayDoneFold · RepeatRowV4 · PastDays · FolderV2Detail)은 완료 행 제목 아래 그날 완료 메모 한 줄을 함께 보여 준다', async () => {
  const React = req('react') as typeof import('react');
  const { renderToStaticMarkup } = req('react-dom/server') as typeof import('react-dom/server');
  Object.assign(globalThis, { React });
  const { loadV4Parts, PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
  await loadV4Parts();
  const { DayBlock } = req('../today/DayBlock') as typeof import('../today/DayBlock');
  const { TodayDoneFold } = req('../today/TodayDoneFold') as typeof import('../today/TodayDoneFold');
  const { PastDays } = req('../today/PastDays') as typeof import('../today/PastDays');
  const { RepeatRowV4 } = req('../repeat/RepeatRowV4') as typeof import('../repeat/RepeatRowV4');
  const { buildTaskBlocks } = req('../../../../lib/flow/task-unit/compute/today-window') as typeof import('../../../../lib/flow/task-unit/compute/today-window');
  const { getBlock } = req('../../../../lib/flow/task-unit/compute/workspace') as typeof import('../../../../lib/flow/task-unit/compute/workspace');
  const { highlightDailyTarget } = req('./daily-target') as typeof import('./daily-target');

  const donePast = task('d-past', '가스 자가 검침', { do_date: '2026-12-03', status: 'done', done_on: '2026-12-03' });
  const doneSameTitle = task('d-same', '가스 자가 검침', { do_date: '2026-12-03', status: 'done', done_on: '2026-12-03' });
  const doneOtherDay = task('d-other', '분리수거', { do_date: '2026-12-03', status: 'done', done_on: '2026-12-03' });
  const doneToday = task('d-today', '영수증 정리', { do_date: today, status: 'done', done_on: today });
  const rep = repeat('r-done', '저녁 산책');
  const repOccPast = occ('r-done', '2026-12-03', { status: 'done', done_on: '2026-12-03', title_snapshot: '저녁 산책' });
  const repOccToday = occ('r-done', today, { status: 'done', done_on: today, title_snapshot: '저녁 산책' });
  const allTasks = [donePast, doneSameTitle, doneOtherDay, doneToday];
  const allNotes: RecordNote[] = [
    note('task', 'd-past', '2026-12-03', { note: '계량기 숫자 1482 입력 완료' }),
    note('task', 'd-other', '2026-12-01', { note: '다른 날 중간 진행 메모' }),
    note('task', 'd-today', today, { feel: 'easy', note: '공원 앞 문구점 영수증' }),
    note('repeat', 'r-done', '2026-12-03', { note: '한강 공원 30분 걷기' }),
    note('repeat', 'r-done', today, { note: '동네 한 바퀴 완료' }),
  ];
  const byId = new Map(allTasks.map(t => [t.id, t]));
  const fakeStore = {
    owner: 'u1', deviceId: 'd1', readOnly: false,
    subscribe: () => () => {}, subscribeStatus: () => () => {},
    getTasks: () => allTasks, getTask: (id: string) => byId.get(id),
    getFolders: () => [], getRepeats: () => [rep], getOccurrences: () => [repOccPast, repOccToday],
    getDayRecords: () => [], getDayMemos: () => [], getRecordNotes: () => allNotes,
    getSavedNote: (target: 'task' | 'repeat', id: string, day: string) => {
      const found = allNotes.find(n => n.target_type === target && n.target_id === id && n.day === day && !n.deleted_at);
      return { expected: found?.version ?? null, text: found?.fields.note ?? '' };
    },
    getTimeBlocks: () => [], getConflicts: () => [], getHeld: () => [],
    getSyncNotice: () => null, getHasUnsent: () => false, getDayMemoDrafts: () => [],
    getSettings: () => ({ displayName: 't' }),
  } as unknown as import('../../../../lib/flow/task-unit/model/store-port').TuStore;

  // 1. Search finds the completion memo and targets the completed task's day.
  const hit = sheetSearch('1482', { tasks: allTasks, folders: [], repeats: [rep], occurrences: [repOccPast], dayMemos: [], notes: allNotes, today })[0];
  assert.equal(hit.kind, 'finish');
  assert.equal(hit.target.id, 'd-past');
  assert.equal(hit.target.day, '2026-12-03');

  // 2. DayBlock (past day arrival) renders completion memo below d-past only (not d-same or other-day note d-other).
  const blocks = buildTaskBlocks(allTasks, [], today);
  const pastHtml = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(DayBlock, {
      block: getBlock(blocks, 'day', '2026-12-03'), today, store: fakeStore,
      menu: () => {}, menuBlock: null, childOf: null, memoId: null, onMemoClose: () => {},
      editing: () => {}, heldIds: new Set<string>(), conflicts: new Map(), showHeld: () => {}, choose: () => {}, moveGroup: () => {},
    })));
  assert.ok(pastHtml.includes('data-v4-done-note="d-past">계량기 숫자 1482 입력 완료<'), pastHtml);
  assert.ok(!pastHtml.includes('data-v4-done-note="d-same"'), 'same-title task without note stays clean');
  assert.ok(!pastHtml.includes('다른 날 중간 진행 메모'), 'other-day note is not attached to done_on');

  // 3. TodayDoneFold (today arrival) renders completion memo below both done task and done repeat titles.
  const todayFoldHtml = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(TodayDoneFold, {
      store: fakeStore, today, hasAnyFolder: false, open: true, onToggle: () => {},
      entries: [
        { kind: 'task', key: 'd-today', task: doneToday, folderTitle: null, time: null },
        {
          kind: 'repeat', key: 'rep|r-done|' + today, folderTitle: null, time: null,
          entry: { repeat: rep, day: today, occurrence: repOccToday, title: '저녁 산책', time: null, status: 'done', percent: 100, unit: 'day', doneIds: [] },
        },
      ],
    })));
  assert.ok(todayFoldHtml.includes('영수증 정리'));
  assert.ok(todayFoldHtml.includes('data-v4-done-note="d-today">수월 · 공원 앞 문구점 영수증<'), todayFoldHtml);
  assert.ok(todayFoldHtml.includes('data-v4-done-note="rep|r-done|' + today + '">동네 한 바퀴 완료<'), todayFoldHtml);

  // 4. RepeatRowV4 (past repeat arrival) renders completion memo below the completed repeat row.
  const repHtml = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(RepeatRowV4, {
      store: fakeStore, repeat: rep, day: '2026-12-03', occurrence: repOccPast, today,
      projected: { repeat: rep, day: '2026-12-03', occurrence: repOccPast, title: '저녁 산책', time: null, status: 'done', percent: 100, unit: 'day', doneIds: [] },
    })));
  assert.ok(repHtml.includes('data-v4-done-note="rep|r-done|2026-12-03">한강 공원 30분 걷기<'), repHtml);

  // 5. PastDays ([끝낸 것만] & [모두]) renders completion memo under completed row title.
  const pastDaysDoneHtml = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(PastDays, {
      store: fakeStore, tasks: allTasks, today, overdue: 0, openOverdue: () => {},
      history: new Map(), memos: new Map(), percentOn: () => null, initialMode: 'done',
    })));
  assert.ok(pastDaysDoneHtml.includes('data-v4-done-note="d-past">계량기 숫자 1482 입력 완료<'), pastDaysDoneHtml);

  // 6. highlightDailyTarget expands collapsed FolderV2Detail 지난 일 ([data-v14-past-fold]) and highlights [data-v14-task].
  Object.assign(globalThis, { CSS: { escape: (s: string) => s } });
  let pastFoldOpen = false;
  const cls = new Set<string>();
  const folderTaskEl = {
    getClientRects: () => (pastFoldOpen ? [{}] : []),
    closest: () => null,
    scrollIntoView: () => {},
    classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c) },
  };
  const pastFoldBtn = { getClientRects: () => [{}], click: () => { pastFoldOpen = true; } };
  const folderRoot = {
    querySelectorAll: (sel: string) => (sel.includes('[data-v14-task="d-undated"]') ? [folderTaskEl] : []),
    querySelector: (sel: string) => (sel.includes('data-v14-past-fold') && !pastFoldOpen ? pastFoldBtn : null),
  };
  const q: (() => void)[] = [];
  highlightDailyTarget(
    { kind: 'task', id: 'd-undated', day: null, unit: 'none', folderId: 'f1' },
    { querySelector: () => folderRoot, body: folderRoot } as unknown as Document,
    cb => q.push(cb),
  );
  while (q.length) q.shift()!();
  assert.equal(pastFoldOpen, true, 'collapsed folder 지난 일 opened');
  assert.equal(cls.has('highlight'), true, 'folder past task highlighted');
});
