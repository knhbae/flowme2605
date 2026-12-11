// Codex sim-loopa 12/11 P0 2: a Flow taken from a link with its 첫날 on 12/11, every step and the 마무리 done. The folder
// said '다 끝냈어요', yet the folder list said '밀린 일 1' and 오늘 said '밀린 일: 12월 11일 금 첫날'. The 기준 날 line (an
// 이정표, own_values.milestone) has no check: the rule is noCheck (model/event-read), which overdueList and folderFinish
// already follow. isLate read only isEventRow, which steps aside for a 기준 날 since 기준 날 합치기, and the Flow hint on 오늘
// (upcomingFlows) read every open row.
import assert from 'node:assert/strict';
import test from 'node:test';
import { upcomingFlows } from '../../../../components/flow/task-unit/flows/run-model';
import { folderFinish } from './folder-finish';
import { folderJourneyList } from './folder-journey';
import { overdueList } from './overdue';
import { isLate } from './workspace';
import type { TuFolder, TuTask } from '../model/types';

const TODAY = '2027-01-29';
const FOLDER = 'folder-10k';

function folder(): TuFolder {
  return {
    id: FOLDER, parent_id: null, title: '태오의 10km 대회 8주 준비', sort_key: 'a', groups: {}, ext: {}, delete_batch: null, color: null,
    icon: null, end_date: null, pinned: false, closed_on: null, source: { import_id: 'imp-10k', anchor_date: '2026-12-11' }, seq: 1,
    created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', deleted_at: null,
  };
}
function task(id: string, title: string, over: Partial<TuTask> = {}): TuTask {
  return {
    id, parent_id: null, folder_id: FOLDER, title, sort_key: id, groups: {}, ext: {}, delete_batch: null, do_unit: 'day', do_date: '2026-12-11',
    do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null, wait_since: null, first_date: null, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, seq: 1, created_at: '2026-12-11T00:00:00Z',
    updated_at: '2026-12-11T00:00:00Z', deleted_at: null, ...over,
  };
}

/** The base-date line as the import writes it: an 이정표, still open (it has no check), and the 기준 날 merge marker too. */
const baseDay = task('t-first', '첫날', { own_values: { milestone: true } });
const baseDayMerged = task('t-first-merged', '첫날', { own_values: { milestone: true }, ext: { event: { v: 1 } } });
const steps = [
  task('t-a', '가볍게 3km', { do_date: '2026-12-14', status: 'done', done_on: '2026-12-14', percent: 100 }),
  task('t-b', '5km 연습', { do_date: '2027-01-04', status: 'done', done_on: '2027-01-04', percent: 100 }),
  task('t-end', '10km 달리기 마무리', { do_date: '2027-01-29', status: 'done', done_on: '2027-01-29', percent: 100 }),
];

test('loopa P0 2: a past 기준 날 line is never late (isLate), merged marker or not', () => {
  assert.equal(isLate(baseDay, TODAY), false);
  assert.equal(isLate(baseDayMerged, TODAY), false);
  // An ordinary step on the same past day still is.
  assert.equal(isLate(task('t-open', '못 한 단계'), TODAY), true);
  // The existing rule agrees: overdueList already leaves it out.
  assert.equal(overdueList([baseDay, baseDayMerged, ...steps], TODAY).total, 0);
});

test('loopa P0 2: the finished Flow folder card has no 밀린 일 and no 기준 날 as its next task', () => {
  for (const base of [baseDay, baseDayMerged]) {
    const tasks = [base, ...steps];
    assert.equal(folderFinish(tasks, FOLDER)?.finished, true, "the folder head says '다 끝냈어요'");
    const list = folderJourneyList({ folders: [folder()], tasks, today: TODAY });
    const card = [...list.active, ...list.recentlyEnded, ...list.collapsedEnded].find(c => c.folder.id === FOLDER)!;
    assert.equal(card.lateCount, 0);
    assert.equal(card.warnTag, null, "no '밀린 일 1' on the folder card");
    assert.equal(card.nextLine, null, "no '→ 첫날 (12/11)'");
    assert.equal(card.ended, true, 'the card agrees with the folder head');
  }
});

test("loopa P0 2: 오늘's Flow hint does not show the past 기준 날 as '밀린 일'", () => {
  for (const base of [baseDay, baseDayMerged]) {
    const hints = upcomingFlows([folder()], [base, ...steps], [], [], TODAY, new Set());
    assert.deepEqual(hints, [], "no '밀린 일: 12월 11일 금 첫날'");
  }
  // A real late step in the same Flow still shows.
  const late = task('t-late', '4주차 6km', { do_date: '2027-01-08' });
  const hints = upcomingFlows([folder()], [baseDay, ...steps, late], [], [], TODAY, new Set());
  assert.deepEqual(hints.map(h => [h.title, h.late]), [['4주차 6km', true]]);
});
