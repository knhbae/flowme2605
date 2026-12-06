import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from './dates';
import {
  activePhoneBucketMonth, aheadThroughNextMonth, archiveLineContext, BUCKET_SCROLL_MARGIN_TOP, bucketLabel, bucketMonthFoldCount,
  bucketOpenCount, dateFromHeader, dismissRepeatHint, emptyBucketGroupLabel, emptyDayLabel, emptyRunLabel, groupEmptyBuckets, isBucketEmpty, isTaskLine,
  existingTask, inBatches, recommendedSaves, reviewBundles, pastDayMeta, periodFold, pastDoneCount, pastPage, PHONE_TOP_ROW_HEIGHT,
  phoneDateHeadLabel, isSimilarTitle, lineTitle, periodRangeLabel, planV4Rows, readOpenBuckets, readRepeatHintState, recordRepeatHintSeen,
  repeatOnTodayList, REPEAT_HINT_KEY, REPEAT_HINT_MAX_DAYS,
  newlyDone, previewFromAnswer, previewFromSettings, recommendReview, settlingLines, rememberedPreview, rememberPreview,
  shouldFoldDone, shouldShowRepeatHint, similarOpenTask, splitDoneLines, titleKey, writeOpenBuckets,
  type V4Bucket, type V4Row,
} from './today-v4';
import { repeatOnDList } from './today-d4';
import type { TuTaskLine } from './today-window';
import type { TuTask } from '../model/types';

const task = (id: string, status: TuTask['status'] = 'open', extra: Partial<TuTask> = {}) =>
  ({ id, title: id, status, parent_id: null, folder_id: null, deleted_at: null, do_unit: 'day', do_date: '2026-11-21', ...extra }) as TuTask;
const line = (id: string, status: TuTask['status'], depth = 0): TuTaskLine => ({ task: task(id, status), depth });
const brief = (rows: V4Row[]) => rows.map(r => r.kind === 'day' ? 'd' + r.date.slice(8)
  : r.kind === 'month' ? 'm' + r.month.slice(5, 7) : 'p' + r.unit[0] + r.date.slice(5));

test('V4 gate reads only the exact today-v4 value', () => {
  assert.equal(previewFromSettings({ ui_preview: 'today-v4' }), true);
  for (const value of [{}, { ui_preview: 'today-v3' }, { ui_preview: true }, { displayName: 'x' }, null, undefined])
    assert.equal(previewFromSettings(value as never), false);
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  rememberPreview(storage, 'owner-a', true);
  assert.equal(rememberedPreview(storage, 'owner-a'), true);
  assert.equal(rememberedPreview(storage, 'owner-b'), false);
  rememberPreview(storage, 'owner-a', false);
  assert.equal(rememberedPreview(storage, 'owner-a'), false);
  const broken = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); }, removeItem: () => { throw Error('denied'); } };
  rememberPreview(broken, 'owner-a', true);
  assert.equal(rememberedPreview(broken, 'owner-a'), false);
});

test('V4 rows: today and tomorrow always show, later days only with content, month divider between shown days', () => {
  // 2026-11-21 is a Saturday.
  const content = new Set(['2026-11-25', '2026-11-28', '2026-12-01', '2026-12-05']);
  const rows = planV4Rows({ start: '2026-11-21', end: '2026-12-06', today: '2026-11-21', dayHasContent: d => content.has(d),
    periodHasContent: (unit, date) => unit === 'week' && date === '2026-11-23' });
  assert.deepEqual(brief(rows), ['d21', 'd22', 'pw11-23', 'd25', 'd28', 'm12', 'd01', 'd05']);
  const dates = rows.flatMap(r => r.kind === 'day' ? [r.date] : []);
  assert.equal(new Set(dates).size, dates.length, 'each date appears once');
  assert.ok(dates.every(d => d >= '2026-11-21'), 'past days are never listed');
  assert.ok(!rows.some(r => (r.kind as string) === 'empty'), 'no folded empty rows');
  // Nothing anywhere: still today and tomorrow, nothing else.
  assert.deepEqual(brief(planV4Rows({ start: '2026-11-21', end: '2026-12-31', today: '2026-11-21', dayHasContent: () => false, periodHasContent: () => false })), ['d21', 'd22']);
  // Tomorrow in the next month: the divider sits between today and tomorrow.
  assert.deepEqual(brief(planV4Rows({ start: '2026-11-30', end: '2026-12-03', today: '2026-11-30', dayHasContent: () => false, periodHasContent: () => false })), ['d30', 'm12', 'd01']);
  // A month with no shown day gets no divider.
  assert.deepEqual(brief(planV4Rows({ start: '2026-11-21', end: '2027-01-10', today: '2026-11-21', dayHasContent: d => d === '2027-01-05', periodHasContent: () => false })), ['d21', 'd22', 'm01', 'd05']);
  assert.equal(periodRangeLabel('week', '2026-11-23'), '23~29일');
  assert.equal(periodRangeLabel('week', '2026-11-30'), '11월 30일~12월 6일');
});

test('V4 rows: an earlier start day shows; days in between only with content', () => {
  const rows = planV4Rows({ start: '2026-11-15', end: '2026-11-24', today: '2026-11-21', dayHasContent: d => d === '2026-11-18', periodHasContent: () => false });
  assert.deepEqual(brief(rows), ['d15', 'd18', 'd21', 'd22']);
});

test('V4 rows: this week and this month stay out of the list (folded row above today); later buckets before their first day; years stay out', () => {
  const rows = planV4Rows({ start: '2026-11-25', end: '2026-12-02', today: '2026-11-25', dayHasContent: () => false,
    periodHasContent: (unit, date) => (unit === 'week' && (date === '2026-11-23' || date === '2026-11-30')) || (unit === 'month' && date === '2026-11-01') || (unit === 'month' && date === '2026-12-01') });
  assert.deepEqual(brief(rows), ['d25', 'd26', 'pw11-30', 'm12', 'pm12-01']);
  // A week that begins today is this week: in the folded row, not a row before today.
  const monday = planV4Rows({ start: '2026-11-23', end: '2026-11-24', today: '2026-11-23', dayHasContent: () => false, periodHasContent: () => true });
  assert.deepEqual(brief(monday), ['d23', 'd24']);
  // Midnight while writing in "다음 주 안에": Monday's week is now this week, but the row being written stays a row.
  const kept = planV4Rows({ start: '2026-11-30', end: '2026-12-01', today: '2026-11-30', dayHasContent: () => false, periodHasContent: () => true, keep: 'week/2026-11-30' });
  assert.deepEqual(brief(kept), ['pw11-30', 'd30', 'm12', 'pm12-01', 'd01']);
  assert.deepEqual(brief(planV4Rows({ start: '2026-11-30', end: '2026-12-01', today: '2026-11-30', dayHasContent: () => false, periodHasContent: () => true })), ['d30', 'm12', 'pm12-01', 'd01'], 'released once writing ends');
  assert.equal(periodFold(0, 0), null, 'hidden when both are 0');
  assert.deepEqual(periodFold(2, 0), { week: 2, month: 0 });
  assert.deepEqual(periodFold(0, 1), { week: 0, month: 1 });
  // Empty current buckets do not show.
  const none = planV4Rows({ start: '2026-11-23', end: '2026-11-24', today: '2026-11-23', dayHasContent: () => false, periodHasContent: () => false });
  assert.deepEqual(brief(none), ['d23', 'd24']);
  // On 2027-02-01 (a Monday) a later month bucket comes before the week bucket, after the divider.
  const both = planV4Rows({ start: '2027-01-31', end: '2027-02-01', today: '2027-01-31', dayHasContent: () => false, periodHasContent: (u, d) => d === '2027-02-01' });
  assert.deepEqual(brief(both), ['d31', 'm02', 'pm02-01', 'pw02-01', 'd01']);
  const year = planV4Rows({ start: '2026-12-31', end: '2027-01-01', today: '2026-12-31', dayHasContent: () => false, periodHasContent: u => u === 'year' });
  assert.deepEqual(brief(year), ['d31', 'm01', 'd01']);
});

test('V4 rows stay linear for a long window', () => {
  const start = '2026-11-21', end = addDays(start, 400);
  const rows = planV4Rows({ start, end, today: start, dayHasContent: d => d.endsWith('5'), periodHasContent: () => false });
  assert.equal(rows.filter(r => r.kind === 'day').length, 2 + 40);
});

test('past view: newest day first, day tasks and own-dated subtasks before today, paged by days (Rule A)', () => {
  const t = (id: string, date: string, status: TuTask['status'] = 'done', extra: Partial<TuTask> = {}) =>
    task(id, status, { do_date: date, sort_key: id, ...extra });
  const rows = [
    t('a', '2026-11-20'), t('b', '2026-11-20', 'open'), t('c', '2026-11-19'), t('d', '2026-11-18', 'skipped'),
    t('e', '2026-11-16'), t('f', '2026-11-10'), t('g', '2026-11-01'),
    t('today', '2026-11-21'), t('child', '2026-11-20', 'done', { parent_id: 'a' }),
    t('child-none', '2026-11-20', 'done', { parent_id: 'a', do_unit: 'none', do_date: null }),
    t('gone', '2026-11-20', 'done', { deleted_at: 'x' }),
    t('week', '2026-11-16', 'done', { do_unit: 'week' }), t('none', '2026-11-20', 'open', { do_unit: 'none', do_date: null }),
  ];
  const first = pastPage(rows, '2026-11-21', 1, 3);
  assert.deepEqual(first.days.map(d => d.date), ['2026-11-20', '2026-11-19', '2026-11-18']);
  assert.deepEqual(first.days[0].tasks.map(r => r.id), ['a', 'b', 'child']);
  assert.equal(first.more, '2026-11-17', 'the next page starts the day before the oldest shown');
  assert.equal(pastDayMeta(first.days[0]), '3개 중 2개 끝냄');
  assert.equal(pastDayMeta(first.days[1]), '1개 끝냄');
  assert.equal(pastDayMeta(first.days[2]), '1개', 'none done (a skipped task is not done): a plain count');
  const second = pastPage(rows, '2026-11-21', 2, 3);
  assert.deepEqual(second.days.map(d => d.date), ['2026-11-20', '2026-11-19', '2026-11-18', '2026-11-16', '2026-11-10', '2026-11-01']);
  assert.equal(second.more, null, 'nothing left');
  assert.equal(pastPage(rows, '2026-11-21', 3, 3).days.length, 6);
  assert.deepEqual(pastPage([], '2026-11-21', 1).days, []);
  assert.equal(pastDoneCount(rows, '2026-11-21'), 6, 'done day tasks + own-dated subtasks before today (undated sub excluded)');
  // Days with only traces (a moved record, progress, a day memo) are listed too, with no tasks.
  const traced = pastPage(rows, '2026-11-21', 1, 3, ['2026-11-19', '2026-11-17', '2026-11-30', 'not-a-day']);
  assert.deepEqual(traced.days.map(d => [d.date, d.tasks.length]), [['2026-11-20', 3], ['2026-11-19', 1], ['2026-11-18', 1]]);
  assert.deepEqual(pastPage(rows, '2026-11-21', 2, 3, ['2026-11-17']).days.map(d => d.date).slice(3, 5), ['2026-11-17', '2026-11-16']);
  // Exactly one full page: no "more" row.
  assert.equal(pastPage(rows.slice(0, 4), '2026-11-21', 1, 3).more, null);
  // V12-D2: a day picked on the calendar is reached on the first page, with the next earlier day under it.
  assert.deepEqual(pastPage(rows, '2026-11-21', 1, 3, [], '2026-11-16').days.map(d => d.date).slice(-2), ['2026-11-16', '2026-11-10']);
  assert.deepEqual(pastPage(rows, '2026-11-21', 1, 3, [], '2026-11-12').days.map(d => d.date).slice(-2), ['2026-11-16', '2026-11-10'], 'an empty day: the nearest earlier one');
  assert.equal(pastPage(rows, '2026-11-21', 1, 3, [], '2026-11-19').days.length, 3, 'within the first page: unchanged');
  // The next 이전 더 보기 after a jump adds a page beyond what the jump reached (it used to add nothing once).
  const many = Array.from({ length: 30 }, (_, i) => t('m' + i, '2026-10-' + String(i + 1).padStart(2, '0')));
  const jumped = pastPage(many, '2026-11-21', 1, 7, [], '2026-10-10').days.length;
  assert.equal(jumped, 22, 'back to 10/10 and one more day');
  assert.equal(pastPage(many, '2026-11-21', 2, 7, [], '2026-10-10').days.length, 29, 'one click: seven more days');
});

test('done folding: three or more done tasks fold, their subtasks move with them, order is kept', () => {
  const lines = [line('a', 'open'), line('b', 'done'), line('b1', 'open', 1), line('c', 'open'), line('d', 'done'), line('d1', 'done', 1)];
  const split = splitDoneLines(lines);
  assert.deepEqual(split.open.map(l => l.task.id), ['a', 'c']);
  assert.deepEqual(split.done.map(l => l.task.id), ['b', 'b1', 'd', 'd1']);
  assert.equal(shouldFoldDone([lines]), false, 'two done roots stay in place');
  assert.equal(shouldFoldDone([lines, [line('e', 'done')]]), true, 'counted across folder groups');
  assert.equal(shouldFoldDone([[line('x', 'open'), line('x1', 'done', 1), line('x2', 'done', 1), line('x3', 'done', 1)]]), false, 'done subtasks do not count');
  assert.equal(shouldFoldDone([[line('s', 'skipped'), line('t', 'skipped'), line('u', 'skipped')]]), false, 'skipped is not done');
});

test('similar title rule: the agreed cases', () => {
  assert.equal(isSimilarTitle('노션 정리', '노션 정리하기'), true);
  assert.equal(isSimilarTitle('노션 정리하기', '노션으로 업무정리'), true);
  assert.equal(isSimilarTitle('노션 정리', '노션으로 업무정리'), true);
  assert.equal(isSimilarTitle('10 Min 잇(it) (11월)', '10minit! 선정 및 공지'), false);
  assert.equal(isSimilarTitle('노션정리하기로', '노션 정리'), true);
  assert.equal(titleKey('노션 정리하기'), titleKey('노션정리'));
});

test('similar title rule stays conservative', () => {
  for (const [a, b] of [['운동', '운동 30분'], ['장보기', '장보기 목록 정리'], ['회의', '회의 자료 확인'], ['a', 'a'],
    ['주간 보고서 쓰기', '월간 보고서 쓰기'], ['영어 단어', '영어 회화 수업 예약하기'], ['', ''], ['세금계산서 발행', '세금 신고']])
    assert.equal(isSimilarTitle(a, b), false, a + ' / ' + b);
  assert.equal(isSimilarTitle('주간 보고서', '주간보고서'), true);
});

test('similar open task: same folder, open, root, not itself', () => {
  const target = task('t1', 'open', { title: '노션 정리하기', folder_id: 'f1', do_date: '2026-11-20' });
  const rows = [target,
    task('t2', 'open', { title: '노션 정리', folder_id: 'f2', do_date: '2026-11-18' }),
    task('t3', 'done', { title: '노션 정리', folder_id: 'f1', do_date: '2026-11-18' }),
    task('t4', 'open', { title: '노션 정리', folder_id: 'f1', parent_id: 't9', do_date: '2026-11-18' }),
    task('t5', 'open', { title: '노션 정리', folder_id: 'f1', do_date: '2026-11-25' }),
    task('t6', 'open', { title: '노션 정리', folder_id: 'f1', do_date: '2026-11-18' })];
  assert.equal(similarOpenTask(target, rows)?.id, 't6');
  assert.equal(similarOpenTask(target, rows.filter(r => r.id !== 't6' && r.id !== 't5')), null);
});

test('확인할 것 context: date header and enclosing folder line, two lines around', () => {
  const doc = { id: 'd', lines: ['[2026-11-09]', '- [ ] 앞 날 일', '[2026-11-10]', '- 업무', '  - [x] 회의실 예약', '  - [ ] 시간표 초안 보내기',
    '  - [ ] 수학과 운영회', '  - [ ] 출장비 정산', '  - [x] 상담 메모 정리', '- [ ] 끝'].map(text => ({ text })) };
  const ledger = [{ doc_id: 'd', line_index: 0, kind: 'date-header', dest_id: null, raw: '[2026-11-09]' },
    { doc_id: 'd', line_index: 2, kind: 'date-header', dest_id: null, raw: '[2026-11-10]' },
    { doc_id: 'd', line_index: 3, kind: 'folder-line', dest_id: 'f-work', raw: '- 업무' }];
  const folders = [{ id: 'f-work', title: '업무' }];
  const ctx = archiveLineContext(doc, ledger, folders, 6, '  - [ ] 수학과 운영회');
  assert.deepEqual(ctx, { date: '2026-11-10', folder: '업무', folderId: 'f-work', before: ['  - [x] 회의실 예약', '  - [ ] 시간표 초안 보내기'],
    after: ['  - [ ] 출장비 정산', '  - [x] 상담 메모 정리'], title: '수학과 운영회' });
  assert.equal(archiveLineContext(doc, ledger, folders, 9, '- [ ] 끝').folder, null, 'a sibling of the folder line is outside it');
  assert.equal(archiveLineContext(doc, ledger, folders, 1, '- [ ] 앞 날 일').date, '2026-11-09');
  const broken = { id: 'd', lines: ['[2026-11-12]', '- [ ] 장보기', '[2026-02-30]', '- [ ] 이상한 줄'].map(text => ({ text })) };
  assert.equal(archiveLineContext(broken, [], folders, 2, '[2026-02-30]').date, null, 'a broken header has no day');
  const unknown = archiveLineContext(undefined, ledger, folders, 3, '- [ ] 기기 글');
  assert.deepEqual(unknown, { date: null, folder: null, folderId: null, before: [], after: [], title: '기기 글' });
  assert.equal(dateFromHeader('[2026-02-30]'), null);
  assert.equal(dateFromHeader('[미정]'), null);
  assert.equal(lineTitle('    * [X]  장보기 목록 정리 '), '장보기 목록 정리');
});

test('확인할 것: existing task match and recommendation', () => {
  const rows = [task('a', 'done', { title: '수학과  운영회', do_date: '2026-11-10' }), task('b', 'open', { title: '장보기', do_date: '2026-11-12', deleted_at: 'x' })];
  assert.equal(existingTask(rows, '수학과 운영회', '2026-11-10')?.id, 'a');
  assert.equal(existingTask(rows, '수학과 운영회', '2026-11-11'), null);
  assert.equal(existingTask(rows, '수학과 운영회', null)?.id, 'a', 'unknown day: the only one with that title in the same (no) folder');
  const twins = [task('x', 'open', { title: '장보기', do_date: '2026-11-01' }), task('y', 'open', { title: '장보기', do_date: '2026-11-08' })];
  assert.equal(existingTask(twins, '장보기', null), null, 'unknown day and two candidates: no claim');
  assert.equal(existingTask(twins, '장보기', '2026-11-08')?.id, 'y');
  assert.equal(existingTask([task('z', 'open', { title: '장보기', folder_id: 'f2' })], '장보기', null, 'f1'), null, 'another folder: no claim');
  assert.equal(existingTask([task('z', 'open', { title: '장보기', folder_id: 'f1' })], '장보기', null, 'f1')?.id, 'z');
  const sameDay = [task('p', 'open', { title: '회의', do_date: '2026-11-10', folder_id: 'f2' })];
  assert.equal(existingTask(sameDay, '회의', '2026-11-10', 'f1'), null, 'same day, another folder: no claim');
  assert.equal(existingTask(sameDay, '회의', '2026-11-10', 'f2')?.id, 'p');
  assert.equal(existingTask([...sameDay, task('q', 'open', { title: '회의', do_date: '2026-11-10', folder_id: 'f3' })], '회의', '2026-11-10', null), null,
    'folder unknown and two on that day: no claim');
  assert.equal(existingTask(rows, '장보기', null), null, 'deleted rows do not count');
  assert.deepEqual(recommendReview(true), { kind: 'keep' });
  assert.equal(recommendReview(false), null, 'no day recommendation: review/day may create a memo, not a task');
  assert.equal(isTaskLine('  - [ ] 장보기 목록 정리'), true);
  assert.equal(isTaskLine('- [x] 끝'), true);
  for (const raw of ['  - 시간: 25:00', '[2026-02-30]', '- 업무', '자유롭게 적어 둔 메모 한 줄', '- [ ] ']) assert.equal(isTaskLine(raw), false, raw);
});

test('gate: the server answer wins online; the remembered copy serves only when unreachable', () => {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'settings', settings: { ui_preview: 'today-v4' } }, true), true);
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'offline' }, true), true, 'an offline 오늘 screen keeps the last answer');
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'offline' }, false), false, 'the review page never uses the copy');
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'unsure' }, true), false, '503, 422 or a malformed reply: the old screen');
  assert.equal(rememberedPreview(storage, 'o'), true, 'an unsure answer leaves the copy alone');
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'settings', settings: {} }, true), false, 'the server removed the flag');
  assert.equal(rememberedPreview(storage, 'o'), false, 'and the copy is cleared');
  assert.equal(previewFromAnswer(storage, 'o', { kind: 'offline' }, true), false);
});

test('done folding waits: a line just marked done counts as open until the day settles', () => {
  const lines = [line('a', 'done'), line('b', 'done'), line('c', 'done'), line('d', 'open')];
  assert.equal(shouldFoldDone(settlingLines([lines], new Set(['c']))), false, 'the third done line keeps the day unfolded');
  assert.deepEqual(splitDoneLines(settlingLines([lines], new Set(['c']))[0]).open.map(l => l.task.id), ['c', 'd'], 'it stays in place');
  assert.equal(shouldFoldDone(settlingLines([lines], new Set())), true, 'after settling the day folds');
  const undone = [line('a', 'done'), line('b', 'done'), line('c', 'open')];
  assert.equal(shouldFoldDone(settlingLines([undone], new Set(['c']))), false, 'undone within the wait: nothing folds');
  assert.deepEqual(newlyDone(new Map([['a', 'done'], ['b', 'open'], ['c', 'open']]), [line('a', 'done'), line('b', 'done'), line('c', 'open'), line('x', 'done')]), ['b'],
    'only open to done counts; a line first seen done does not settle');
});

test('확인할 것 bundles: no-place lines and device lines already in the new screen become two cards; the rest stay single', () => {
  const r = (id: string, reason: string, source: 'device' | 'migration' = 'migration') => ({ id, reason, source });
  const rows = [r('n1', 'no-place-text'), r('n2', 'no-place-text'), r('n3', 'no-place-text'),
    r('d1', 'device-leftover', 'device'), r('d2', 'device-leftover', 'device'), r('d3', 'device-leftover', 'device'),
    r('s1', 'bad-date-header'), r('s2', 'scope-mismatch'), r('nd', 'no-place-text', 'device')];
  const exists = new Set(['d1', 'd2', 's1']);
  const b = reviewBundles(rows, x => exists.has(x.id));
  assert.deepEqual(b.noPlace.map(x => x.id), ['n1', 'n2', 'n3', 'nd']);
  assert.deepEqual(b.deviceExisting.map(x => x.id), ['d1', 'd2']);
  assert.deepEqual(b.singles.map(x => x.id), ['d3', 's1', 's2']);
  assert.equal(b.bundleCount, 2);
  assert.equal(reviewBundles([r('s', 'bad-property')], () => true).bundleCount, 0);
  // 추천대로 모두 저장: only keep decisions, never a memo or a day/folder move.
  const saves = recommendedSaves(b, x => x.id === 's1' ? recommendReview(true) : recommendReview(false));
  assert.deepEqual(saves.map(x => x.row.id), ['n1', 'n2', 'n3', 'nd', 'd1', 'd2', 's1']);
  assert.ok(saves.every(x => x.decision.kind === 'keep'), 'no memo, no day, no folder');
  assert.deepEqual(inBatches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(inBatches([], 20), []);
});

// ---------- Future View v1.2 (phone stage 1) ----------
const bucketsOf = (rows: readonly V4Row[]) => rows.filter((r): r is V4Bucket => r.kind === 'bucket');

test('Future View v1.2: 7 empty days from tomorrow through +7, one row per day', () => {
  const today = '2026-11-25';
  const rows = planV4Rows({
    start: today, end: '2026-12-31', today,
    dayHasContent: () => false,
    periodHasContent: () => false,
    buckets: true,
  });
  assert.equal(rows[0].kind, 'day');
  assert.equal((rows[0] as { date: string }).date, today);
  const empties = rows.filter(r => r.kind === 'empty');
  assert.equal(empties.length, 7, 'tomorrow through +7 days each get one empty row');
  assert.deepEqual(empties.map(r => (r as { dates: string[] }).dates), [
    ['2026-11-26'], ['2026-11-27'], ['2026-11-28'], ['2026-11-29'], ['2026-11-30'], ['2026-12-01'], ['2026-12-02'],
  ]);
  // 오늘 화면 정리 3 (12/5): the same words as a day head — '27일 (금)', another month '12월 2일 (수)'.
  assert.equal(emptyDayLabel('2026-11-26', today), '26일 (목) · 내일') // 머리 3단계 v2: '내일' after the date;
  assert.equal(emptyDayLabel('2026-11-27', today), '27일 (금)');
  assert.equal(emptyDayLabel('2026-12-01', today), '12월 1일 (화)');
  assert.equal(emptyDayLabel('2026-12-02', today), '12월 2일 (수)');
});

test('Future View v1.2: a day exactly 8 days ahead goes into a bucket, while +7 stays in the daily list', () => {
  const today = '2026-11-25';
  const day7 = addDays(today, 7); // 2026-12-02
  const day8 = addDays(today, 8); // 2026-12-03
  assert.equal(day7, '2026-12-02');
  assert.equal(day8, '2026-12-03');
  const content = new Set([day7, day8]);
  const rows = planV4Rows({
    start: today, end: '2026-12-31', today,
    dayHasContent: d => content.has(d),
    periodHasContent: () => false,
    buckets: true,
  });
  assert.ok(rows.some(r => r.kind === 'day' && r.date === day7), '+7 day is a daily row');
  assert.ok(!rows.some(r => r.kind === 'day' && r.date === day8), '+8 day is not a top-level daily row');
  const dec = bucketsOf(rows).find(b => b.month === '2026-12-01');
  assert.ok(dec);
  assert.equal(dec.partial, true);
  assert.equal(dec.from, day8);
  assert.equal(bucketLabel(dec, today), '12월 남은 날');
  assert.deepEqual(dec.days, [day8]);
});

test('Future View v1.2: a month with only "N월 안에" tasks appears as a bucket with monthHasContent', () => {
  const today = '2026-11-25';
  const rows = planV4Rows({
    start: today, end: '2027-05-31', today,
    dayHasContent: () => false,
    periodHasContent: (unit, date) => unit === 'month' && (date === '2026-12-01' || date === '2027-04-01'),
    buckets: true,
  });
  // "12월 안에" must sit inside the 12월 남은 날 bucket, not as a standalone period row in the 7-day list.
  assert.ok(!rows.some(r => r.kind === 'period' && r.unit === 'month'));
  const buckets = bucketsOf(rows);
  assert.deepEqual(buckets.map(b => b.month), ['2026-12-01', '2027-01-01', '2027-02-01', '2027-04-01']);
  const dec = buckets[0];
  assert.equal(dec.monthHasContent, true);
  assert.deepEqual(dec.days, []);
  const apr = buckets[3];
  assert.equal(apr.monthHasContent, true);
  assert.deepEqual(apr.days, []);
  assert.equal(bucketLabel(apr, today), '4월');
  assert.equal(bucketOpenCount(apr, () => 0, (u, d) => (u === 'month' && d === '2027-04-01' ? 2 : 0)), 2);
});

test('Future View v1.2: year boundary (12월 → 1월) across both the 7-day window and buckets', () => {
  // Case 1: today 11/25 -> buckets cross 2026-12 -> 2027-01 -> 2027-02
  const nov = planV4Rows({
    start: '2026-11-25', end: '2027-02-28', today: '2026-11-25',
    dayHasContent: () => false, periodHasContent: () => false, buckets: true,
  });
  assert.deepEqual(bucketsOf(nov).map(b => [b.month, bucketLabel(b, '2026-11-25')]), [
    ['2026-12-01', '12월 남은 날'],
    ['2027-01-01', '1월'],
    ['2027-02-01', '2월'],
  ]);

  // Case 2: today 12/28 -> 7-day window crosses Dec 29..Jan 4, bucket starts Jan 5 ("1월 남은 날")
  const dec = planV4Rows({
    start: '2026-12-28', end: '2027-04-30', today: '2026-12-28',
    dayHasContent: d => d === '2027-01-01' || d === '2027-01-05',
    periodHasContent: (u, d) => u === 'month' && d === '2027-01-01',
    buckets: true,
  });
  assert.ok(dec.some(r => r.kind === 'day' && r.date === '2027-01-01'), 'Jan 1 (+4 days) is in the 7-day window');
  const decBuckets = bucketsOf(dec);
  assert.deepEqual(decBuckets.map(b => [b.month, b.from, bucketLabel(b, '2026-12-28')]), [
    ['2027-01-01', '2027-01-05', '1월 남은 날'],
    ['2027-02-01', '2027-02-01', '2월'],
    ['2027-03-01', '2027-03-01', '3월'],
  ]);
  assert.deepEqual(decBuckets[0].days, ['2027-01-05']);
  assert.equal(decBuckets[0].monthHasContent, true);
});

test('Future View v1.2: empty months up to three months ahead, nothing empty beyond that', () => {
  const today = '2026-11-25';
  const rows = planV4Rows({
    start: today, end: '2027-08-31', today,
    dayHasContent: d => d === '2027-06-15',
    periodHasContent: () => false,
    buckets: true,
  });
  // Empty buckets: 2026-12, 2027-01, 2027-02. 2027-03..05 and 2027-07..08 are empty and omitted. 2027-06 has a task so it shows.
  assert.deepEqual(bucketsOf(rows).map(b => b.month), ['2026-12-01', '2027-01-01', '2027-02-01', '2027-06-01']);
  // Far future (>= 12 months ahead) gets a year prefix to avoid colliding with this year's month name.
  assert.equal(bucketLabel({ month: '2027-11-01', partial: false }, today), '2027년 11월');
});

test('Future View v1.2: repeat occurrences stay listed by existing rules (today only for day repeats, current period for week/month)', () => {
  const today = '2026-11-25';
  assert.equal(repeatOnDList('2026-11-25', today, 'day'), true);
  assert.equal(repeatOnDList('2026-11-26', today, 'day'), false);
  assert.equal(repeatOnDList('2026-12-03', today, 'day'), false);
  assert.equal(repeatOnDList('2026-11-23', today, 'week'), true);
  assert.equal(repeatOnDList('2026-11-30', today, 'week'), false);
  assert.equal(repeatOnDList('2026-11-01', today, 'month'), true);
  assert.equal(repeatOnDList('2026-12-01', today, 'month'), false);
  assert.equal(repeatOnTodayList('2026-11-29', today), true);
  assert.equal(repeatOnTodayList('2026-11-30', today), false);
});

test('Future View v1.2: aheadThroughNextMonth, phoneDateHeadLabel, and localStorage bucket persistence', () => {
  const today = '2026-11-25';
  const dated = new Map<string, number>([['2026-12-01', 1], ['2026-12-04', 1], ['2026-12-18', 2], ['2027-02-10', 1]]);
  const rows = planV4Rows({
    start: today, end: '2027-02-28', today,
    dayHasContent: d => (dated.get(d) ?? 0) > 0,
    periodHasContent: (u, d) => u === 'month' && d === '2026-12-01',
    buckets: true,
  });
  const countOf = (b: V4Bucket) => bucketOpenCount(
    b,
    d => dated.get(d) ?? 0,
    (u, d) => (u === 'month' && d === '2026-12-01' ? 1 : 0),
  );
  // 12월 남은 날 has 1 ("12월 안에") + 1 (12/04) + 2 (12/18) = 4; 12/01 is in the 7-day window and 2/10 is after next month.
  assert.equal(aheadThroughNextMonth(rows, today, countOf), 4);
  assert.equal(phoneDateHeadLabel(today), '11월 25일 (수)');
  assert.equal(phoneDateHeadLabel(today, '2026-11-28'), '11월 25일 (수)');
  assert.equal(phoneDateHeadLabel(today, '2026-12-01', null), '11월 25일 (수)', 'Dec 1 in 7-day window stays on today head');
  assert.equal(phoneDateHeadLabel(today, '2026-12-01', '2026-12-01'), '12월', '12월 bucket at top switches head to 12월');
  assert.equal(phoneDateHeadLabel(today, '2026-12-03'), '12월');
  assert.equal(phoneDateHeadLabel(today, '2027-01-01'), '1월');
  assert.equal(phoneDateHeadLabel(today, '2026-12-01', '2026-12-01', '2026-12-18'), '12월 18일 (금)', 'chosen write day overrides top date label');
  assert.equal(phoneDateHeadLabel('2026-11-10', '2026-11-18', '2026-11-01'), '11월', 'mid-month 11월 남은 날 bucket at top shows 11월');
  assert.equal(PHONE_TOP_ROW_HEIGHT, 44);
  assert.equal(BUCKET_SCROLL_MARGIN_TOP, 52);
  assert.equal(activePhoneBucketMonth(today, '2026-12-01', '2026-12-01'), '2026-12-01');
  assert.equal(activePhoneBucketMonth(today, '2026-12-01', null), null);
  assert.equal(emptyDayLabel('2026-12-01', '2026-11-30'), '12월 1일 (화) · 내일');

  // localStorage persistence (including safe fallback when storage throws)
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  writeOpenBuckets(store, new Set(['2026-12-01', '2027-02-01']));
  assert.deepEqual([...readOpenBuckets(store)].sort(), ['2026-12-01', '2027-02-01']);
  const broken = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
  writeOpenBuckets(broken, new Set(['2026-12-01']));
  assert.deepEqual([...readOpenBuckets(broken)], []);

  // Mid-month today (11/10): 11월 남은 날 (11/18..30) keeps 이번 달 안에 in the fold row (hasMonthBlock = false),
  // and aheadThroughNextMonth sums both 11월 남은 날 and 12월.
  const mid = planV4Rows({
    start: '2026-11-10', end: '2027-03-31', today: '2026-11-10',
    dayHasContent: d => d === '2026-11-20' || d === '2026-12-05',
    periodHasContent: (u, d) => u === 'month' && (d === '2026-11-01' || d === '2026-12-01'),
    buckets: true,
  });
  const midBuckets = bucketsOf(mid);
  assert.deepEqual(midBuckets.map(b => [b.month, bucketLabel(b, '2026-11-10'), b.hasMonthBlock]), [
    ['2026-11-01', '11월 남은 날', false],
    ['2026-12-01', '12월', true],
    ['2027-01-01', '1월', true],
    ['2027-02-01', '2월', true],
  ]);
  assert.equal(aheadThroughNextMonth(mid, '2026-11-10', b => bucketOpenCount(
    b,
    d => (d === '2026-11-20' || d === '2026-12-05' ? 1 : 0),
    (u, d) => (u === 'month' && (d === '2026-11-01' || d === '2026-12-01') ? 1 : 0),
  )), 3, '11/20 (1) + 12월 안에 (1) + 12/05 (1) = 3; 이번 달 안에 stays in fold row');
});

test('Today Tidy v1.3 (B): empty-day folding, today/tomorrow never folding, month label on 1st, empty-month grouping, sim fix 3', () => {
  // 1. Mockup B scenario (today = 2026-11-26): tasks on 11/26, 11/27, 11/30; empty 28-29 and Dec 1-3; all months empty.
  const today = '2026-11-26';
  const rows = planV4Rows({
    start: today, end: '2027-02-28', today,
    dayHasContent: d => d === '2026-11-26' || d === '2026-11-27' || d === '2026-11-30',
    periodHasContent: () => false,
    buckets: true,
    foldEmpty: true,
  });
  assert.ok(!rows.some(r => r.kind === 'month'), 'no separate month divider row');
  const empties = rows.filter(r => r.kind === 'empty') as Extract<V4Row, { kind: 'empty' }>[];
  assert.deepEqual(empties.map(e => e.dates), [
    ['2026-11-28', '2026-11-29'],
    ['2026-12-01', '2026-12-02', '2026-12-03'],
  ]);
  assert.equal(emptyRunLabel(empties[0].dates, today), '28~29일 · 비어 있음');
  assert.equal(emptyRunLabel(empties[1].dates, today), '12월 1~3일 · 비어 있음');

  // Consecutive empty months fold into "12월 남은 날~2월"
  const grouped = groupEmptyBuckets(rows);
  const bg = grouped.find(r => r.kind === 'bucket-group');
  assert.ok(bg && bg.kind === 'bucket-group');
  assert.equal(bg.buckets.length, 3);
  assert.equal(emptyBucketGroupLabel(bg.buckets, today), '12월 남은 날~2월');

  // 2. Today and tomorrow are NEVER folded even when all 7 days are empty; runs split at month boundary.
  const allEmpty = planV4Rows({
    start: today, end: '2027-02-28', today,
    dayHasContent: () => false,
    periodHasContent: () => false,
    buckets: true,
    foldEmpty: true,
  });
  assert.equal(allEmpty[0].kind, 'day');
  assert.equal((allEmpty[0] as { date: string }).date, today);
  const allEmptyRuns = allEmpty.filter(r => r.kind === 'empty') as Extract<V4Row, { kind: 'empty' }>[];
  assert.deepEqual(allEmptyRuns.map(e => e.dates), [
    ['2026-11-27'], // tomorrow: never folded
    ['2026-11-28', '2026-11-29', '2026-11-30'], // Nov run
    ['2026-12-01', '2026-12-02', '2026-12-03'], // Dec run starting with 12월 1일
  ]);
  assert.equal(emptyRunLabel(allEmptyRuns[0].dates, today), '27일 (금) · 내일');
  assert.equal(emptyRunLabel(allEmptyRuns[1].dates, today), '28~30일 · 비어 있음');
  assert.equal(emptyRunLabel(allEmptyRuns[2].dates, today), '12월 1~3일 · 비어 있음');

  // 3. Sim fix (3): on 12/01 with "12월 안에" tasks in the fold row, 12월 남은 날 is NOT empty and is NOT absorbed into 1월~2월.
  const dec1 = '2026-12-01';
  const dec1Rows = planV4Rows({
    start: dec1, end: '2027-03-31', today: dec1,
    dayHasContent: () => false,
    periodHasContent: (u, d) => u === 'month' && d === '2026-12-01',
    buckets: true,
    foldEmpty: true,
  });
  const dec1Buckets = bucketsOf(dec1Rows);
  assert.equal(dec1Buckets[0].month, '2026-12-01');
  assert.equal(dec1Buckets[0].hasMonthBlock, false);
  assert.equal(dec1Buckets[0].monthFoldHasContent, true);
  assert.equal(isBucketEmpty(dec1Buckets[0]), false, '12월 남은 날 must not be treated as empty when 12월 안에 tasks exist');
  assert.equal(bucketMonthFoldCount(dec1Buckets[0], (u, d) => (u === 'month' && d === '2026-12-01' ? 2 : 0)), 2);

  const dec1Grouped = groupEmptyBuckets(dec1Rows);
  assert.ok(dec1Grouped.some(r => r.kind === 'bucket' && r.month === '2026-12-01'), '12월 남은 날 stays standalone');
  const tailGroup = dec1Grouped.find(r => r.kind === 'bucket-group');
  assert.ok(tailGroup && tailGroup.kind === 'bucket-group');
  assert.equal(emptyBucketGroupLabel(tailGroup.buckets, dec1), '1월~3월');
});

test('A3 반복 안내 표시/숨김: 처음 3일 동안만 보이고, ×로 닫으면 기기 저장소에 유지되며 저장소 오류에도 안전하다', () => {
  assert.equal(REPEAT_HINT_MAX_DAYS, 3);
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
  };

  // Fresh device: visible on day 1, records firstSeen
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-26'), true);
  recordRepeatHintSeen(storage, '2026-11-26');
  assert.equal(readRepeatHintState(storage).firstSeen, '2026-11-26');
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-26'), true, 'day 1');
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-27'), true, 'day 2');
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-28'), true, 'day 3');
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-29'), false, 'hidden from day 4');

  // Calling recordRepeatHintSeen on a later day never pushes firstSeen forward
  recordRepeatHintSeen(storage, '2026-11-28');
  assert.equal(readRepeatHintState(storage).firstSeen, '2026-11-26');

  // Dismissing once persists immediately even on day 1
  dismissRepeatHint(storage);
  assert.equal(readRepeatHintState(storage).dismissed, true);
  assert.equal(shouldShowRepeatHint(readRepeatHintState(storage), '2026-11-26'), false);
  assert.ok(mem.has(REPEAT_HINT_KEY));

  // Throwing storage never crashes
  const broken = {
    getItem: () => { throw new Error('quota'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.deepEqual(readRepeatHintState(broken), { dismissed: false, firstSeen: null });
  recordRepeatHintSeen(broken, '2026-11-26');
  dismissRepeatHint(broken);
});
