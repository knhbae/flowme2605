import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from './dates';
import {
  archiveLineContext, dateFromHeader, isTaskLine, existingTask, inBatches, recommendedSaves, reviewBundles, pastDayMeta, periodFold, pastDoneCount, pastPage, isSimilarTitle, lineTitle, periodRangeLabel, planV4Rows,
  newlyDone, previewFromAnswer, previewFromSettings, recommendReview, settlingLines, rememberedPreview, rememberPreview, shouldFoldDone, similarOpenTask, splitDoneLines, titleKey,
  type V4Row,
} from './today-v4';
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

test('past view: newest day first, top-level day tasks before today, paged by days', () => {
  const t = (id: string, date: string, status: TuTask['status'] = 'done', extra: Partial<TuTask> = {}) =>
    task(id, status, { do_date: date, sort_key: id, ...extra });
  const rows = [
    t('a', '2026-11-20'), t('b', '2026-11-20', 'open'), t('c', '2026-11-19'), t('d', '2026-11-18', 'skipped'),
    t('e', '2026-11-16'), t('f', '2026-11-10'), t('g', '2026-11-01'),
    t('today', '2026-11-21'), t('child', '2026-11-20', 'done', { parent_id: 'a' }), t('gone', '2026-11-20', 'done', { deleted_at: 'x' }),
    t('week', '2026-11-16', 'done', { do_unit: 'week' }), t('none', '2026-11-20', 'open', { do_unit: 'none', do_date: null }),
  ];
  const first = pastPage(rows, '2026-11-21', 1, 3);
  assert.deepEqual(first.days.map(d => d.date), ['2026-11-20', '2026-11-19', '2026-11-18']);
  assert.deepEqual(first.days[0].tasks.map(r => r.id), ['a', 'b']);
  assert.equal(first.more, '2026-11-17', 'the next page starts the day before the oldest shown');
  assert.equal(pastDayMeta(first.days[0]), '2개 중 1개 끝냄');
  assert.equal(pastDayMeta(first.days[1]), '1개 끝냄');
  assert.equal(pastDayMeta(first.days[2]), '1개', 'none done (a skipped task is not done): a plain count');
  const second = pastPage(rows, '2026-11-21', 2, 3);
  assert.deepEqual(second.days.map(d => d.date), ['2026-11-20', '2026-11-19', '2026-11-18', '2026-11-16', '2026-11-10', '2026-11-01']);
  assert.equal(second.more, null, 'nothing left');
  assert.equal(pastPage(rows, '2026-11-21', 3, 3).days.length, 6);
  assert.deepEqual(pastPage([], '2026-11-21', 1).days, []);
  assert.equal(pastDoneCount(rows, '2026-11-21'), 5, 'done, top-level, day tasks before today');
  // Days with only traces (a moved record, progress, a day memo) are listed too, with no tasks.
  const traced = pastPage(rows, '2026-11-21', 1, 3, ['2026-11-19', '2026-11-17', '2026-11-30', 'not-a-day']);
  assert.deepEqual(traced.days.map(d => [d.date, d.tasks.length]), [['2026-11-20', 2], ['2026-11-19', 1], ['2026-11-18', 1]]);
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
