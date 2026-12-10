// 끝이 있는 폴더 v1.2 (A′, planning folder-finite/FOLDER-FINITE-v1.md v1.2 수락 기준 1–5; compute/base-snap.ts). Synthetic rows.
// 1. Snap: a picked day is set to the nearest 기준 날 on or after it (all past: the last), counted in days.
// 2. Head: the next 기준 날 D-n with the one after it; 오늘이 …; n일 지남; at most 3 per folder.
// 3. On a device store with both switches off: a 기준 날 is made, a task is set to it in the move's own command, moving one
//    기준 날 moves only the tasks set to it (one 되돌리기 puts all back), [날짜 고정] takes the link off, and a hand move that
//    drops the link is named for the notice ("잔금일 따라가기를 풀었어요"), with 되돌리기 bringing the day and the link back.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { baseDayPutOps, baseHead, baseUnlinks, canAddBaseDay, folderBaseDays, followed, gapWords, MAX_BASE_DAYS, snapFor, snapTarget,
  unlinkText, withBase } from './base-snap';
import { linkRuleOps } from './linked-dates';
import { BASEDATE_WRITE, EVENT_ROW_WRITE, baseDayWrite } from '../model/event-read';
import type { TuTask } from '../model/types';
import type { TuOp } from '../model/ops';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';
import { unlinkNotice } from '../store/unlink-notice';
import { newFolderId, newOpId, newTaskId } from '../model/ids';
import { setBaseFollowForTest } from '../model/event-read';
// 따라가기 is off in the app (BASE_FOLLOW, next20); these tests check it working, so they run with it on.
setBaseFollowForTest(true);

const TODAY = '2026-12-10', CLOCK = Date.parse('2026-12-10T01:00:00Z');
let n = 0;
const row = (id: string, extra: Partial<TuTask> = {}): TuTask => ({
  id, folder_id: 'f-move', parent_id: null, title: id, memo: null, status: 'open', percent: 0, done_on: null, do_unit: 'day',
  do_date: '2026-12-20', do_time: null, due_date: null, wait_since: null, sort_key: 'k' + String(++n).padStart(3, '0'), first_date: null,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups: {},
  seq: 3, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ...extra,
} as TuTask);
const MS = { milestone: true } as TuTask['own_values'];
const moving = () => [
  row('b-contract', { title: '계약일', do_date: '2026-12-15', own_values: MS }),
  row('b-balance', { title: '잔금일', do_date: '2026-12-24', own_values: MS }),
  row('b-move', { title: '이삿날', do_date: '2027-01-03', own_values: MS }),
  row('t1'), row('s1', { parent_id: 't1', folder_id: null }), row('e1', { ext: { event: { v: 1 } } }),
  row('o1', { folder_id: 'f-other' }),
];

test('v1.2 수락 1: 고른 날짜 뒤에 오는 가장 가까운 기준 날에 맞춘다 (모두 지났으면 마지막), 날수로 센다', () => {
  assert.equal(BASEDATE_WRITE, false); assert.equal(EVENT_ROW_WRITE, false); assert.equal(baseDayWrite(), false);
  const all = moving(), days = folderBaseDays(all, 'f-move');
  assert.deepEqual(days.map(d => [d.id, d.date]), [['b-contract', '2026-12-15'], ['b-balance', '2026-12-24'], ['b-move', '2027-01-03']]);
  const pick = (day: string) => { const s = snapFor(all, all.find(t => t.id === 't1')!, 'f-move', day); return s && [s.base.id, s.base.gap.days, s.words]; };
  assert.deepEqual(pick('2026-12-10'), ['b-contract', -5, '계약일 5일 전']);
  assert.deepEqual(pick('2026-12-15'), ['b-contract', 0, '계약일 당일']);
  assert.deepEqual(pick('2026-12-20'), ['b-balance', -4, '잔금일 4일 전']);
  assert.deepEqual(pick('2026-12-31'), ['b-move', -3, '이삿날 3일 전']);
  assert.deepEqual(pick('2027-01-10'), ['b-move', 7, '이삿날 7일 뒤'], 'all past: the last one');
  // never: a 하위 할 일, an 일정, a 기준 날 itself, a folder with no 기준 날, an undated 기준 날 only
  for (const id of ['s1', 'e1', 'b-balance']) assert.equal(snapFor(all, all.find(t => t.id === id)!, 'f-move', '2026-12-20'), null, id);
  assert.equal(snapFor(all, all.find(t => t.id === 'o1')!, 'f-other', '2026-12-20'), null);
  assert.equal(snapTarget([{ date: null }], '2026-12-20'), null);
  assert.equal(gapWords('시험 날', { months: -1, days: 0 }), '시험 날 1개월 전');
  // the own_values a snap writes keeps other keys, and [날짜 고정] takes only the link off
  assert.deepEqual(withBase({ section: 'a', base: { id: 'x', gap: { months: 0, days: 1 } } }, { id: 'b-move', gap: { months: 0, days: -3 } }),
    { section: 'a', base: { id: 'b-move', gap: { months: 0, days: -3 } } });
  assert.deepEqual(withBase({ section: 'a', base: { id: 'x', gap: { months: 0, days: 1 } } }, null), { section: 'a' });
  assert.equal(withBase({ base: { id: 'x', gap: { months: 0, days: 1 } } }, null), null);
  // the 언제 창 words for a task set to one
  const linked = row('t2', { own_values: { base: { id: 'b-balance', gap: { months: 0, days: -4 } } } as TuTask['own_values'] });
  assert.deepEqual(followed([...all, linked], linked) && followed([...all, linked], linked)!.words, '잔금일 4일 전');
  assert.equal(followed(all, row('t3', { own_values: { base: { id: 't1', gap: { months: 0, days: 1 } } } as TuTask['own_values'] })), null, 'a task link is not a 기준 날');
});

test('v1.2 수락 4: 폴더 머리는 다음 기준 날 D-n과 그다음 날, 당일·지난 뒤 문구; 기준 날은 폴더마다 3개까지', () => {
  const days = folderBaseDays(moving(), 'f-move');
  const h = baseHead(days, TODAY)!;
  assert.equal(h.kind, 'next');
  assert.deepEqual(h.kind === 'next' && [h.id, h.label, h.date, h.then], ['b-contract', '계약일 D-5', '2026-12-15', { title: '잔금일', date: '2026-12-24' }]);
  assert.equal(baseHead(days, '2026-12-15')!.label, '오늘이 계약일');
  const later = baseHead(days, '2026-12-25')!;
  assert.deepEqual(later.kind === 'next' && [later.label, later.then], ['이삿날 D-9', null]);
  assert.deepEqual(baseHead(days, '2027-01-06')!.label, '이삿날 3일 지남');
  assert.equal(baseHead([{ id: 'u', title: '이삿날', date: null }], TODAY)!.label, '이삿날 · 아직 안 정했어요');
  assert.equal(baseHead([], TODAY), null, 'an area folder: no head line');
  assert.equal(MAX_BASE_DAYS, 3);
  assert.equal(canAddBaseDay(moving(), 'f-move'), false);
  assert.equal(canAddBaseDay(moving().filter(t => t.id !== 'b-move'), 'f-move'), true);
  const at = { opId: 'op', at: CLOCK };
  assert.deepEqual(baseDayPutOps('b4', 'f-move', '집들이', '2027-01-20', 'a0', () => at, false).map(o => o.kind), ['task.put', 'task.set']);
  assert.deepEqual(baseDayPutOps('b4', 'f-move', '집들이', null, 'a0', () => at, true).map(o => o.kind), ['task.put', 'task.set', 'task.kind'],
    'with the write switch on it also gets the 일정 marker (as flow/put-v14)');
});

test('v1.2 수락 3 (규칙): 손으로 옮겨 기준 날 맞춤이 풀리면 그 이름으로 알린다; 스스로 쓴 맞춤·다른 할 일 링크는 아님', () => {
  const t2 = row('t2', { do_date: '2026-12-20', own_values: { base: { id: 'b-balance', gap: { months: 0, days: -4 } } } as TuTask['own_values'] });
  const t3 = row('t3', { do_date: '2026-12-21', own_values: { base: { id: 't1', gap: { months: 0, days: 1 } } } as TuTask['own_values'] });
  const rows = [...moving(), t2, t3];
  const get = (id: string) => rows.find(r => r.id === id);
  const move = (t: TuTask, day: string): TuOp => ({ kind: 'task.move', id: t.id, opId: newOpId(), at: CLOCK, base: t.seq, today: TODAY, sort_key: t.sort_key,
    to: { do_unit: 'day', do_date: day, do_time: null } } as TuOp);
  const hand = [move(t2, '2026-12-22')];
  const added = linkRuleOps(hand, rows, TODAY, CLOCK);
  assert.deepEqual(baseUnlinks(hand, added, get), [{ taskId: 't2', baseTitle: '잔금일' }]);
  assert.equal(unlinkNotice(hand, added, get), '잔금일 따라가기를 풀었어요');
  assert.equal(unlinkText([{ baseTitle: '잔금일' }, { baseTitle: '이삿날' }]), '잔금일·이삿날 따라가기를 풀었어요 · 할 일 2개');
  // moved to the day its link counts to: kept, nothing to say
  const onDay = [move(t2, '2026-12-20')];
  assert.equal(unlinkNotice(onDay, linkRuleOps(onDay, rows, TODAY, CLOCK), get), null);
  // the screen writes the link itself (a snap, [날짜 고정]): the rule adds no drop
  const snapOwn: TuOp = { kind: 'task.set', id: 't2', opId: newOpId(), at: CLOCK, base: t2.seq, group: 'extra',
    value: { own_values: { base: { id: 'b-move', gap: { months: 0, days: -12 } } } } } as TuOp;
  const snapped = [move(t2, '2026-12-22'), snapOwn];
  assert.equal(unlinkNotice(snapped, linkRuleOps(snapped, rows, TODAY, CLOCK), get), null);
  // a link to another task (v1.4 chain) is not a 기준 날
  const chain = [move(t3, '2026-12-28')];
  assert.equal(unlinkNotice(chain, linkRuleOps(chain, rows, TODAY, CLOCK), get), null);
});

const owner = '00000000-0000-4000-8000-' + 'f'.padStart(12, '0');
async function device(db: TuMemoryBackend) {
  const storage = new Map<string, string>();
  return createTuStore({
    owner, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => db.handle(owner, req), wait: async () => {},
  });
}

test('v1.2 수락 1·2·3 (기기, 스위치 꺼짐): 기준 날 만들기 → 맞춰 두기 → 그 날만 따라감 → 되돌리기 한 번 → 날짜 고정 → 손으로 옮기면 풀림', async () => {
  const db = new TuMemoryBackend([owner], () => CLOCK);
  const store = await device(db);
  try {
    const head = () => ({ opId: newOpId(), at: CLOCK });
    const folder = newFolderId();
    await store.commitOps([{ kind: 'folder.put', id: folder, ...head(), row: { title: '이사 준비', sort_key: 'A' } } as TuOp]);
    // three 기준 날 the way the folder ⋯ '기준 날 정하기' makes them (switch off: milestone only, no 일정 marker)
    const [contract, balance, moveDay] = [newTaskId(), newTaskId(), newTaskId()];
    for (const [id, title, date, key] of [[contract, '계약일', '2026-12-15', 'a1'], [balance, '잔금일', '2026-12-24', 'a2'], [moveDay, '이삿날', '2027-01-03', 'a3']])
      await store.commitOps(baseDayPutOps(id, folder, title, date, key, head, baseDayWrite()));
    assert.deepEqual(store.getTask(balance)!.own_values, { milestone: true });
    assert.deepEqual(store.getTask(balance)!.ext ?? {}, {}, 'no 일정 marker while the switch is off');
    assert.equal(folderBaseDays(store.getTasks(), folder).length, 3);
    assert.equal(canAddBaseDay(store.getTasks(), folder), false);
    const [papers, pack, cleaner, fixed] = [newTaskId(), newTaskId(), newTaskId(), newTaskId()];
    for (const [id, key, day] of [[papers, 'b1', '2026-12-11'], [pack, 'b2', '2026-12-12'], [cleaner, 'b3', '2026-12-13'], [fixed, 'b4', '2026-12-14']])
      await store.putTask(id, { do_unit: 'day', do_date: day, do_time: null, folder_id: folder, parent_id: null, sort_key: key, title: key } as never);
    // 수락 1: a picked day goes in one command with its link (what TaskActions deliver sends)
    const pick = async (id: string, day: string) => {
      const t = store.getTask(id)!, snap = snapFor(store.getTasks(), t, folder, day)!;
      const ops: TuOp[] = [{ kind: 'task.move', id, ...head(), base: t.seq, today: TODAY, sort_key: t.sort_key, to: { do_unit: 'day', do_date: day, do_time: null } } as TuOp,
        { kind: 'task.set', id, ...head(), base: t.seq, group: 'extra', value: { own_values: withBase(t.own_values, snap.base) } } as TuOp];
      await store.commitOps(ops);
      return snap;
    };
    assert.equal((await pick(papers, '2026-12-13')).words, '계약일 2일 전');
    assert.equal((await pick(pack, '2026-12-22')).words, '잔금일 2일 전');
    assert.equal((await pick(cleaner, '2026-12-30')).words, '이삿날 4일 전');
    assert.deepEqual(followed(store.getTasks(), store.getTask(pack)!)?.words, '잔금일 2일 전');
    // 수락 2: 잔금일 three days later — only the task set to it follows
    const before = new Map(store.getTasks().map(t => [t.id, t.do_date]));
    const b = store.getTask(balance)!;
    const shiftOp = { kind: 'task.move', id: balance, ...head(), base: b.seq, today: TODAY, sort_key: b.sort_key, to: { do_unit: 'day', do_date: '2026-12-27', do_time: null } } as TuOp;
    await store.commitOps([shiftOp]);
    const day = (id: string) => store.getTask(id)!.do_date;
    assert.deepEqual([day(balance), day(pack), day(papers), day(cleaner), day(fixed), day(contract), day(moveDay)],
      ['2026-12-27', '2026-12-25', '2026-12-13', '2026-12-30', '2026-12-14', '2026-12-15', '2027-01-03']);
    await store.undo({ firstOpId: shiftOp.opId });
    for (const t of store.getTasks()) assert.equal(t.do_date, before.get(t.id), 'one 되돌리기: ' + t.title);
    // [날짜 고정]: the link goes, the day stays; moving 계약일 no longer moves it
    const p = store.getTask(papers)!;
    await store.commitOps([{ kind: 'task.set', id: papers, ...head(), base: p.seq, group: 'extra', value: { own_values: withBase(p.own_values, null) } } as TuOp]);
    assert.equal(store.getTask(papers)!.own_values, null);
    const c = store.getTask(contract)!;
    await store.commitOps([{ kind: 'task.move', id: contract, ...head(), base: c.seq, today: TODAY, sort_key: c.sort_key, to: { do_unit: 'day', do_date: '2026-12-16', do_time: null } } as TuOp]);
    assert.equal(day(papers), '2026-12-13', 'a fixed task stays');
    // 수락 3: a hand move drops the link (named for the notice); 되돌리기 brings the day and the link back
    const k = store.getTask(cleaner)!;
    const handOp = { kind: 'task.move', id: cleaner, ...head(), base: k.seq, today: TODAY, sort_key: k.sort_key, to: { do_unit: 'day', do_date: '2026-12-31', do_time: null } } as TuOp;
    const rule = linkRuleOps([handOp], store.getTasks(), TODAY, CLOCK);
    assert.equal(unlinkNotice([handOp], rule, id => store.getTask(id)), '이삿날 따라가기를 풀었어요');
    await store.commitOps([handOp]);
    assert.deepEqual([day(cleaner), store.getTask(cleaner)!.own_values], ['2026-12-31', null]);
    await store.undo({ firstOpId: handOp.opId });
    assert.equal(day(cleaner), '2026-12-30');
    assert.deepEqual(store.getTask(cleaner)!.own_values, { base: { id: moveDay, gap: { months: 0, days: -4 } } });
    await store.flush();
    const srv = db.inspectMigration(owner).rows.tasks.find(x => x.id === cleaner)!;
    assert.deepEqual([srv.do_date, srv.own_values], ['2026-12-30', { base: { id: moveDay, gap: { months: 0, days: -4 } } }], 'the server holds the same');
  } finally { store.close(); }
});

test('v1.2 수락 5 · 화면: 기준 날은 두 톤 달력 + 기준 (⚑ 없음), 언제 창 [날짜 고정], 날짜 고르기 맞춤, 폴더 머리, ⋯ 기준 날 정하기', () => {
  const read = (p: string) => readFileSync(join(__dirname, '../../../../components/flow/task-unit', p), 'utf8');
  for (const p of ['line/TuLine.tsx', 'today/TaskDetail.tsx', 'today/D4Parts.tsx', 'today/TodayV14Parts.tsx', 'today/OngoingSection.tsx',
    'folders/UndatedView.tsx', 'folders/FolderV2Detail.tsx', 'folders/FolderMonthCalendar.tsx']) {
    const s = read(p);
    assert.ok(!s.includes('⚑'), p + ': no ⚑');
    assert.ok(/BaseDay(Mark|Icon)|기준<\/small>/.test(s), p + ': the 기준 mark');
  }
  const mark = read('line/EventMark.tsx');
  assert.match(mark, /export function BaseDayIcon\(\) \{\s*return <><EventCalendar \/><small className=\{s\.base\} aria-hidden="true">기준<\/small><\/>;/);
  const when = read('line/WhenSheet.tsx');
  assert.match(when, /follows\.words \+ ' · 따라가요'/);
  assert.match(when, /label: '날짜 고정'/);
  // next20 (G-02): the snap loads with actions/follow-deliver (it brings compute/base-snap), only while 따라가기 is on.
  assert.match(read('actions/TaskActions.tsx'), /import\('\.\/follow-deliver'\)/);
  const follow = read('actions/follow-deliver.ts');
  assert.match(follow, /from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/flow\/task-unit\/compute\/base-snap'/);
  assert.match(follow, /t\.direct/, 'a drag is a hand move, not a pick');
  const folder = read('folders/FolderV2Detail.tsx');
  assert.match(folder, /data-folder-base-head=\{head\.kind\}/);
  assert.match(folder, /그다음 \{head\.then\.title\}/);
  assert.match(folder, /<b>계획 공유하기<\/b>/);
  assert.match(folder, /baseDayCount >= MAX_BASE_DAYS/);
});

test('§3 폴더 카드 D-n: 다음 기준 날 "D-5", 당일 "오늘", 다 지나면 "n일 지남", 날짜 없는 기준 날·영역 폴더는 없음', async () => {
  const { cardBadges } = await import('../../../../components/flow/task-unit/folders/card-badges');
  const all = [...moving(), row('h1', { folder_id: 'f-area' }), row('gone', { folder_id: 'f-gone', own_values: MS, deleted_at: '2026-12-01T00:00:00Z' }),
    row('u', { folder_id: 'f-undated', own_values: MS, do_unit: 'none', do_date: null })];
  assert.deepEqual([...cardBadges(all as never, TODAY)], [['f-move', 'D-5']]);
  assert.equal(cardBadges(moving() as never, '2026-12-15').get('f-move'), '오늘');
  assert.equal(cardBadges(moving() as never, '2027-01-06').get('f-move'), '3일 지남');
  const card = readFileSync(join(__dirname, '../../../../components/flow/task-unit/folders/FolderJourneyList.tsx'), 'utf8');
  assert.equal(card.match(/data-folder-card-dn=/g)?.length, 2, 'my folders and received folders both show it');
});

test('next20 actions/follow-deliver (loaded while 따라가기 is on): a pick snaps one task and puts its link after its move', async () => {
  const { followSnap } = await import('../../../../components/flow/task-unit/actions/follow-deliver');
  const tasks = moving();
  const store = { getTasks: () => tasks, getTask: (id: string) => tasks.find(t => t.id === id) } as never;
  const pick = (over: object = {}) => ({ ids: ['t1'], mode: 'move' as const, direct: false, ...over });
  const when = (day: string) => ({ when: { do_unit: 'day' as const, do_date: day, do_time: null } });
  const snap = followSnap(store, pick(), when('2026-12-22'))!;
  assert.equal(snap.words, '잔금일 2일 전 · 따라가요');
  const ops = [{ kind: 'task.move', id: 't1' }] as TuOp[];
  snap.add!(ops);
  assert.deepEqual(ops.slice(1).map(op => [op.kind, op.id, op.kind === 'task.set' ? op.group : '']), [['task.set', 't1', 'extra']]);
  assert.deepEqual(((ops[1] as { value: { own_values: { base: unknown } } }).value.own_values).base, { id: 'b-balance', gap: { months: 0, days: -2 } });
  const none: TuOp[] = [{ kind: 'task.set', id: 't1' } as TuOp];
  snap.add!(none);
  assert.equal(none.length, 1, 'no move in the command (it lost): no link');
  // No snap: a drag (direct), a copy, the same day, a sub-task, another folder's destination, a folder without a 기준 날.
  assert.equal(followSnap(store, pick({ direct: true }), when('2026-12-22')), null);
  assert.equal(followSnap(store, pick({ mode: 'copy' }), when('2026-12-22')), null);
  assert.equal(followSnap(store, pick(), when('2026-12-20')), null);
  assert.equal(followSnap(store, pick({ ids: ['s1'] }), when('2026-12-22')), null);
  assert.equal(followSnap(store, pick(), { ...when('2026-12-22'), folderId: 'f-other' }), null);
  assert.equal(followSnap(store, pick({ ids: ['o1'] }), when('2026-12-22')), null);
  // A 기준 날 moved: the words only (the store's link rule moves its tasks).
  const withFollower = [...tasks.filter(t => t.id !== 't1'), { ...tasks.find(t => t.id === 't1')!, own_values: { base: { id: 'b-balance', gap: { months: 0, days: -2 } } } } as TuTask];
  const s2 = { getTasks: () => withFollower, getTask: (id: string) => withFollower.find(t => t.id === id) } as never;
  assert.deepEqual(followSnap(s2, pick({ ids: ['b-balance'] }), when('2026-12-27')), { words: '따라오는 할 일 1개도 같이 옮겼어요' });
});
