// 다음 할 일 v1 (12/5, mockup next-task-link-v1 ①④⑥⑦): the tail words under a row and in a timetable block.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuTask } from '../model/types';
import { afterGridText, afterMark, afterNextWhen, afterTails, afterTailText, afterTailWords, tailFollowers } from './after-tail';

const TODAY = '2026-12-05';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null, ...over });
const texts = (tasks: TuTask[], id: string) => afterTails(tasks, tasks.find(t => t.id === id)).map(afterTailText);
const grid = (tasks: TuTask[], id: string) => afterTails(tasks, tasks.find(t => t.id === id)).map(afterGridText);

test('목록 꼬리 (시안 ①): → 뒤 일 · 12:00, 시각 없으면 · 12/8, 같은 날·시각 없으면 제목만; ← 앞 일 다음', () => {
  const drop = task('a', '아이 학원 데려다주기', { do_time: '08:00:00', status: 'done' });
  const pick = task('b', '아이 데리고 오기', { do_time: '12:00:00', own_values: { after: 'a' } });
  const print = task('p', '서류 출력', { status: 'done' });
  const sign = task('s', '서명 받기', { own_values: { after: 'p' } });
  const send = task('x', '제출하기', { do_date: '2026-12-08', own_values: { after: 's' } });
  const rows = [drop, pick, print, sign, send];
  assert.deepEqual(texts(rows, 'a'), ['→ 아이 데리고 오기 · 12:00']);
  assert.deepEqual(texts(rows, 'b'), ['← 아이 학원 데려다주기 다음']);
  assert.deepEqual(texts(rows, 's'), ['← 서류 출력 다음', '→ 제출하기 · 12/8'], 'a middle one: both, the previous first');
  assert.deepEqual(texts(rows, 'p'), ['→ 서명 받기'], 'the same day, no time: the title only');
  assert.deepEqual(afterTailWords(afterTails(rows, pick)[0]), { main: '← 아이 학원 데려다주기', soft: '다음' });
  // Another day with a time; the previous task on another day (시안 ⑦ '다음 · 12/6').
  const later = [drop, { ...pick, do_date: '2026-12-08', do_time: '09:00:00' }];
  assert.deepEqual(texts(later, 'a'), ['→ 아이 데리고 오기 · 12/8 09:00']);
  const moved = [{ ...drop, do_date: '2026-12-06' }, pick];
  assert.deepEqual(texts(moved, 'b'), ['← 아이 학원 데려다주기 다음 · 12/6']);
  assert.deepEqual(texts([drop, { ...pick, do_unit: 'none', do_date: null, do_time: null }], 'a'), ['→ 아이 데리고 오기'], 'no date: the title only');
  assert.equal(afterNextWhen(send, sign), '12/8');
});

test('목록 꼬리: 뒤 일이 여럿이면 "→ 첫째 외 1"; 지워진 앞 일·하위 줄·하위 상대는 꼬리 없음', () => {
  const mail = task('m', '견적 메일 보내기', { status: 'done' });
  const late = task('l', '전화하기', { do_date: '2026-12-09', own_values: { after: 'm' } });
  const soon = task('r', '답 확인', { do_date: '2026-12-08', own_values: { after: 'm' } });
  assert.deepEqual(texts([mail, late, soon], 'm'), ['→ 답 확인 외 1'], 'the earliest one first');
  assert.deepEqual(tailFollowers([mail, late, soon], 'm').map(t => t.id), ['r', 'l']);
  // The previous task was deleted: no tail (자세히 still says 지워진 할 일에서).
  assert.deepEqual(texts([{ ...mail, deleted_at: 'x' }, soon], 'r'), []);
  assert.deepEqual(texts([soon], 'r'), [], 'not loaded: no tail');
  // A deleted follower is not counted.
  assert.deepEqual(texts([mail, { ...late, deleted_at: 'x' }, soon], 'm'), ['→ 답 확인 · 12/8']);
  // 하위 줄은 해당 없음: a subtask row has no tail, and a subtask is never the other side.
  const sub = task('u', '하위', { parent_id: 'm', own_values: { after: 'm' } });
  assert.deepEqual(texts([mail, sub], 'm'), []);
  assert.deepEqual(texts([mail, sub], 'u'), []);
  assert.deepEqual(texts([{ ...mail, parent_id: 'q' }, soon], 'r'), []);
  assert.deepEqual(texts([mail], 'm'), [], 'no link: nothing');
});

test('시간표 꼬리 (시안 ⑥): 시각을 앞에 "→ 12:00 데리고 오기" / "← 08:00 데려다주기"; 짧은 블록은 →/← 표시', () => {
  const drop = task('a', '데려다주기', { do_time: '08:00:00' });
  const pick = task('b', '데리고 오기', { do_time: '12:00:00', own_values: { after: 'a' } });
  const send = task('x', '제출하기', { do_date: '2026-12-08', own_values: { after: 'b' } });
  assert.deepEqual(grid([drop, pick], 'a'), ['→ 12:00 데리고 오기']);
  assert.deepEqual(grid([drop, pick], 'b'), ['← 08:00 데려다주기']);
  assert.deepEqual(grid([drop, pick, send], 'b'), ['← 08:00 데려다주기', '→ 12/8 제출하기']);
  assert.equal(afterMark(afterTails([drop, pick, send], pick)), '←→');
  assert.equal(afterMark(afterTails([drop, pick], drop)), '→');
});
