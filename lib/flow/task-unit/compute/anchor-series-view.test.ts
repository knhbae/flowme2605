// 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 '화면에 보이는 상태와 문구'): the folder rows of series showing no repeat. Synthetic rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuRepeat, TuTask } from '../model/types';
import { seriesFolderRows } from './anchor-series-view';

const TODAY = '2026-12-10';
let n = 0;
const series = (extra: Partial<TuAnchorSeries> = {}): TuAnchorSeries => ({
  id: `series-00000000-0000-4000-8000-00000000000${n++}`, folder_id: 'folder-a', anchor_task_id: 'task-exam', anchor_title: '시험 날',
  start_unit: 'day', start_offset: -14, end_count: 7, until_offset: null, definition: { title: '단어 외우기', rule: { freq: 'daily' } },
  projection_id: null, origin: null, ext: {}, seq: 1, at_ms: 0, device_id: 'dev', created_at: `2026-12-0${n}T00:00:00Z`,
  updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ...extra,
} as TuAnchorSeries);
const task = (date: string | null, extra: Partial<TuTask> = {}) => ({ id: 'task-exam', title: '시험 날', deleted_at: null,
  do_unit: date ? 'day' : 'none', do_date: date, ...extra } as unknown as TuTask);

test('folder rows: waiting, past, the 기준 날 deleted; live repeats, deleted series and other folders are not rows', () => {
  const rows = (tasks: TuTask[], list: TuAnchorSeries[], repeats: TuRepeat[] = []) =>
    seriesFolderRows(list, 'folder-a', id => tasks.find(t => t.id === id), id => repeats.find(r => r.id === id), TODAY);
  const a = series();
  assert.deepEqual(rows([task(null)], [a]), [{ id: a.id, title: '단어 외우기', anchorId: 'task-exam', anchorTitle: '시험 날', state: 'waiting',
    meta: '시험 날을 정하면 시작해요 · 매일 7회' }]);
  // 12/15 − 14 = 12/1, seven rounds to 12/7, all before today (12/10)
  assert.deepEqual(rows([task('2026-12-15')], [a]).map(r => [r.state, r.meta]), [['past', '12/1~12/7 · 날짜가 모두 지났어요']]);
  // the 이정표 is gone (no date when deleted): the kept name, and 날짜 정하기
  assert.deepEqual(rows([], [series({ anchor_title: '이삿날' })]).map(r => [r.state, r.meta, r.anchorTitle]), [['orphan', '기준 날이 지워졌어요', '이삿날']]);
  assert.deepEqual(rows([task(null, { deleted_at: '2026-12-09T00:00:00Z' } as Partial<TuTask>)], [a]).map(r => r.state), ['orphan']);
  // shown as its repeat, deleted, or in another folder: no row; a deleted projection shows the row again
  const live = { id: 'repeat-1', deleted_at: null } as unknown as TuRepeat, gone = { id: 'repeat-2', deleted_at: '2026-12-09T00:00:00Z' } as unknown as TuRepeat;
  assert.deepEqual(rows([task('2026-12-24')], [series({ projection_id: 'repeat-1' }), series({ deleted_at: '2026-12-09T00:00:00Z' }),
    series({ folder_id: 'folder-b' })], [live]), []);
  assert.equal(rows([task(null)], [series({ projection_id: 'repeat-2' })], [gone]).length, 1);
  // oldest first; an end counted to a day has no count words
  const later = series({ created_at: '2026-12-09T00:00:00Z', definition: { title: '모의고사', rule: { freq: 'weekly', weekdays: [6] } } as never, end_count: null, until_offset: -1 });
  const first = series({ created_at: '2026-11-01T00:00:00Z' });
  assert.deepEqual(rows([task(null)], [later, first]).map(r => r.meta), ['시험 날을 정하면 시작해요 · 매일 7회', '시험 날을 정하면 시작해요 · 매주 토']);
});
