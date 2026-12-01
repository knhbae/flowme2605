import assert from 'node:assert/strict';
import test from 'node:test';
import { daysBehind, daysToPicked, delayChoices, delayedAnchor, firstMovableLate, groupOverdueByFlow, slashDayWeek, type OverdueFlowInfo } from './overdue-flow';

test('firstMovableLate: 손으로 옮긴 일·끝낸 일·오늘 이후는 빼고 가장 이른 밀린 날 (Codex r1 FIX 1)', () => {
  const today = '2026-12-08';
  const lines = [
    { open: true, manual: true, day: '2026-12-01' },
    { open: false, manual: false, day: '2026-11-30' },
    { open: true, manual: false, day: '2026-12-06' },
    { open: true, manual: false, day: '2026-12-09' },
    { open: true, manual: false, day: null },
  ];
  assert.equal(firstMovableLate(lines, today), '2026-12-06');
  assert.equal(delayChoices(firstMovableLate(lines, today), today)[0].label, '2일 · 오늘부터');
  assert.equal(firstMovableLate(lines.slice(0, 2), today), null);
  assert.equal(delayChoices(null, today)[0].days, 1);
});

type Item = { id: string; date: string | null; folder: string | null };
const items: Item[] = [
  { id: 'a', date: '2026-12-03', folder: 'move' },
  { id: 'b', date: '2026-11-27', folder: 'baby' },
  { id: 'c', date: '2026-12-02', folder: 'move' },
  { id: 'd', date: '2026-12-01', folder: 'life' },
  { id: 'e', date: '2026-11-30', folder: null },
  { id: 'f', date: '2026-11-27', folder: 'baby' },
];
const flows: Record<string, OverdueFlowInfo> = {
  move: { importId: 'i-move', title: '이사 준비', anchor: '2026-12-24', anchorName: '이사 날' },
  baby: { importId: 'i-baby', title: '영유아 예방접종', anchor: '2026-11-27', anchorName: '아기 생일' },
};

test('one card per Flow in order of its earliest late day; 일반 · 반복 stay apart in their order', () => {
  const asked: string[] = [];
  const { flows: groups, rest } = groupOverdueByFlow(items, (i) => i.folder, (id) => { asked.push(id); return flows[id] ?? null; });
  assert.deepEqual(groups.map((g) => [g.title, g.items.map((i) => i.id), g.firstLate]), [
    ['영유아 예방접종', ['b', 'f'], '2026-11-27'],
    ['이사 준비', ['a', 'c'], '2026-12-02'],
  ]);
  assert.deepEqual(rest.map((i) => i.id), ['d', 'e']);
  assert.deepEqual(asked, ['move', 'baby', 'life'], 'each folder is looked up once');
});

test('answer 1: a birthday Flow is fixed and never offers 전체 미루기; a movable one does once its anchor is set', () => {
  const { flows: groups } = groupOverdueByFlow(items, (i) => i.folder, (id) => flows[id] ?? null);
  const baby = groups.find((g) => g.importId === 'i-baby')!, move = groups.find((g) => g.importId === 'i-move')!;
  assert.equal(baby.fixed, true); assert.equal(baby.canDelay, false);
  assert.equal(move.fixed, false); assert.equal(move.canDelay, true);
  const unset = groupOverdueByFlow(items, (i) => i.folder, (id) => (id === 'move' ? { ...flows.move, anchor: null } : null)).flows[0];
  assert.equal(unset.canDelay, false);
});

test('N일 · 오늘부터 brings the first late step to today; 2주; 날짜 고르기', () => {
  assert.equal(daysBehind('2026-12-02', '2026-12-08'), 6);
  assert.equal(daysBehind('2026-12-08', '2026-12-08'), 1);
  assert.equal(daysBehind(null, '2026-12-08'), 1);
  assert.deepEqual(delayChoices('2026-12-02', '2026-12-08').map((c) => [c.key, c.label, c.days]),
    [['late', '6일 · 오늘부터', 6], ['twoWeeks', '2주', 14], ['pick', '날짜 고르기', null]]);
});

test('the new anchor: pushed by whole days, or a picked later day', () => {
  assert.equal(delayedAnchor('2026-12-24', 6), '2026-12-30');
  assert.equal(delayedAnchor('2026-12-24', 0), null);
  assert.equal(delayedAnchor('2026-12-24', 1.5), null);
  assert.equal(delayedAnchor(null, 6), null);
  assert.equal(daysToPicked('2026-12-24', '2027-01-07'), 14);
  assert.equal(daysToPicked('2026-12-24', '2026-12-24'), null);
  assert.equal(daysToPicked('2026-12-24', '2026-12-20'), null);
  assert.equal(daysToPicked('2026-12-24', ''), null);
  assert.equal(slashDayWeek('2026-12-30'), '12/30(수)');
});

test('Codex 합친 후보 r2 FIX 1: fixed from the caller wins over the shown name (unknown anchor → no 전체 미루기)', () => {
  const { flows: groups } = groupOverdueByFlow(items, (i) => i.folder, (id) => (id === 'move' ? { ...flows.move, anchorName: '마지막 날', fixed: true } : flows[id] ?? null));
  const move = groups.find((g) => g.importId === 'i-move')!;
  assert.equal(move.fixed, true);
  assert.equal(move.canDelay, false);
});
