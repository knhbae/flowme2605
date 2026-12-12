// 다음 묶음 D① · E (next-batch-v2.1): the 하는 중 row's lower line, five 하위 then '하위 N개 더', '1개 더 · 주간 회고' and the
// '일이 커졌어요' nudge (하위 6개 이상 or 2주 넘게, kept away per task on this device).
import assert from 'node:assert/strict';
import test from 'node:test';
import { bigKept, isBigOngoing, keepBig, ongoingListWhen, ongoingLowerLine, ongoingMoreText, shownSubs } from './ongoing-row';

const TODAY = '2026-12-07';
const sub = (title: string, status: 'open' | 'done' = 'open') => ({ title, status });

test('D①: the lower line says 하위 done/all, the next open one, today\'s record or none, and the deadline', () => {
  const subs = [sub('자료 조사', 'done'), sub('초안'), sub('리허설')];
  assert.equal(ongoingLowerLine({ subs, expanded: false, recordedToday: true, progress: '60%', due: null, startedOn: '2026-12-05', today: TODAY }),
    '하위 1/3 · 다음: 초안 · 오늘 60%');
  assert.equal(ongoingLowerLine({ subs: [], expanded: false, recordedToday: false, progress: '', due: null, startedOn: '2026-12-05', today: TODAY }), '오늘 기록 없음');
  assert.equal(ongoingLowerLine({ subs: [], expanded: false, recordedToday: true, progress: '', due: '2026-12-11', startedOn: '2026-12-05', today: TODAY }),
    '오늘 기록함 · 마감 12/11');
  // Open: the list shows what is next, so '다음:' leaves the line (E②).
  assert.equal(ongoingLowerLine({ subs, expanded: true, recordedToday: false, progress: '', due: null, startedOn: '2026-12-05', today: TODAY }), '하위 1/3 · 오늘 기록 없음');
  // Two weeks and more: its start shows (E③ '하위 3/9 · 11/20 시작 · 오늘 기록 없음').
  assert.equal(ongoingLowerLine({ subs, expanded: true, recordedToday: false, progress: '', due: null, startedOn: '2026-11-20', today: TODAY }),
    '하위 1/3 · 11/20 시작 · 오늘 기록 없음');
});

test('E②: five 하위 shown, then 하위 N개 더; all of them after it, with 접기', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  assert.deepEqual(shownSubs(six, false), { shown: six.slice(0, 5), more: '하위 3개 더', canFold: false });
  assert.deepEqual(shownSubs(six, true), { shown: six, more: null, canFold: true });
  assert.deepEqual(shownSubs(six.slice(0, 5), false), { shown: six.slice(0, 5), more: null, canFold: false });
});

test('E①: what is past the first rows reads by name', () => {
  assert.equal(ongoingMoreText([{ title: '주간 회고' }]), '1개 더 · 주간 회고');
  assert.equal(ongoingMoreText([{ title: '주간 회고' }, { title: '책 읽기' }, { title: ' ' }]), '3개 더 · 주간 회고 외 2');
  assert.equal(ongoingMoreText([]), '');
});

test('E③: 하위 6개 이상 or 14일 넘게 하는 중; 이대로 두기 is kept per task on this device', () => {
  assert.equal(isBigOngoing(6, '2026-12-05', TODAY), true);
  assert.equal(isBigOngoing(5, '2026-12-05', TODAY), false);
  assert.equal(isBigOngoing(0, '2026-11-23', TODAY), true, '14 days');
  assert.equal(isBigOngoing(0, '2026-11-24', TODAY), false);
  assert.equal(isBigOngoing(0, '2026-12-20', TODAY), false, 'a start after today reads today');
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  assert.equal(bigKept(storage, 't1'), false);
  keepBig(storage, 't1');
  assert.equal(bigKept(storage, 't1'), true);
  assert.equal(bigKept(storage, 't2'), false);
  assert.equal(bigKept(undefined, 't1'), false);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(bigKept(broken, 't1'), false);
  assert.doesNotThrow(() => keepBig(broken, 't1'));
});

test('오늘 목록 시각은 자정을 넘어 24시간까지 우선하고, 마감일을 예정 시각으로 바꾸지 않는다', () => {
  const task = { id: 'a', do_unit: 'day' as const, do_date: '2026-12-13', do_time: '12:00', due_date: '2026-12-12' };
  const atNoon = (do_time: string | null) => ongoingListWhen({ ...task, do_time }, [], '2026-12-12', 720);
  assert.deepEqual(atNoon('12:00'), { time: '내일 12:00', soon: true, due: '오늘 마감' });
  assert.equal(atNoon('12:01').soon, false);
  assert.equal(atNoon(null).time, null);
  const late = { ...task, do_date: '2026-12-12', do_time: '21:00', due_date: null };
  assert.deepEqual(ongoingListWhen(late, [], '2026-12-12', 1439), { time: '21:00', soon: false, due: null });
  const blocks: Parameters<typeof ongoingListWhen>[1] = [{
    id: 'block-1', day: '2026-12-13', start_min: 0, minutes: 30, target_type: 'task', target_id: task.id,
    at_ms: 0, device_id: 'local', seq: 1, created_at: '', updated_at: '', deleted_at: null,
  }];
  assert.deepEqual(ongoingListWhen(late, blocks, '2026-12-12', 1439), { time: '내일 00:00', soon: true, due: null });
});
