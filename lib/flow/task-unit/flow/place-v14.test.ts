import assert from 'node:assert/strict';
import test from 'node:test';
import { draftMilestoneDates, FLOW_FIRST_ANCHOR, placeDraftV14 } from './place-v14';
import { resolveFlowSelection } from './projection';
import type { FlowDraft, FlowDraftV14, FlowStepV14 } from './types';

const TODAY = '2026-12-03';
const step = (id: string, when: FlowStepV14['when'], extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({
  id, title: id, description: '', completion: '', sourceUrl: '', caution: '', when, time: null, dueOffset: null, subchecks: [], repeat: null, ...extra,
});
const draft = (steps: FlowStepV14[], extra: Partial<FlowDraftV14> = {}): FlowDraftV14 => ({
  title: '합성', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'last', steps, ...extra,
});

test('a Flow without v1.4 keys places its steps as the projection does (one milestone, FLOW_FIRST_ANCHOR)', () => {
  const steps = [step('a', { unit: 'day', offset: -10 }), step('b', { unit: 'week', offset: -1 }), step('c', { unit: 'month', offset: 1 }),
    step('d', { unit: 'monthday', offset: 2 }), step('e', { unit: 'day', offset: 3 }, { dueOffset: 9 })];
  const d = draft(steps);
  const choice = { anchor: '2026-12-24', selected: steps.map(s => s.id), past: {} };
  const placed = placeDraftV14(d, choice, TODAY);
  const projected = resolveFlowSelection(d as unknown as FlowDraft, choice, TODAY).steps;
  assert.deepEqual(placed.map(p => [p.date, p.dueDate]), projected.map(r => [r.date, r.dueDate]));
  assert.ok(placed.every(p => p.anchorKey === FLOW_FIRST_ANCHOR && p.kind === 'linked' && !p.waiting));
});

test('milestones: a chained one is counted from its parent; a step on a milestone with no date waits', () => {
  const d = draft([
    step('dol-week', { unit: 'day', offset: -7 }, { anchorKey: 'dol' }),
    step('visa', { unit: 'day', offset: -30 }, { anchorKey: 'trip' }),
    step('due-only', { unit: 'none', offset: 0 }, { anchorKey: 'trip', dueOffset: -3 }),
  ], { anchors: [{ key: 'birth', label: '출생일' }, { key: 'dol', label: '돌', base: { key: 'birth', months: 12, days: 0 } }, { key: 'trip', label: '출국일' }] });
  const choice = { anchor: '2027-03-10', selected: [], past: {}, anchors: { birth: '2027-03-10', trip: null } };
  assert.deepEqual(draftMilestoneDates(d, choice), { birth: '2027-03-10', dol: '2028-03-10', trip: null });
  const [dol, visa, dueOnly] = placeDraftV14(d, choice, TODAY);
  assert.deepEqual([dol.date, dol.anchorKey, dol.waiting], ['2028-03-03', 'dol', false]);
  assert.deepEqual([visa.date, visa.anchorKey, visa.waiting], [null, 'trip', true]);
  // an undated step with a 마감 is placed on the import day; its 마감 waits for 출국일
  assert.deepEqual([dueOnly.date, dueOnly.dueDate, dueOnly.anchorKey, dueOnly.waiting], [TODAY, null, 'trip', true]);
});

test("rule '라': a year-less day leans on its 묶음's milestone; the nearest linked step above (else below) says the side", () => {
  const d = draft([
    step('before-1', { unit: 'day', offset: -14 }, { anchorKey: 'move' }),
    step('fixed-a', { unit: 'fixed', offset: 0, date: '11-20' }),
    step('fixed-b', { unit: 'fixed', offset: 0, date: '01-05' }, { sectionKey: 'after' }),
    step('after-1', { unit: 'day', offset: 10 }, { anchorKey: 'balance' }),
    step('written', { unit: 'fixed', offset: 0, date: '2027-08-31' }),
    step('far', { unit: 'fixed', offset: 0, date: '03-31' }),
  ], {
    anchors: [{ key: 'move', label: '이삿날' }, { key: 'balance', label: '잔금일' }],
    sections: [{ key: 'after', label: '이사 뒤', anchorKey: 'balance' }],
  });
  const choice = { anchor: '2026-12-24', selected: [], past: {}, anchors: { move: '2026-12-24', balance: '2026-12-31' } };
  const byId = Object.fromEntries(placeDraftV14(d, choice, TODAY).map(p => [p.id, p]));
  assert.equal(byId['fixed-a'].date, '2026-11-20', 'before 이삿날 (before-1 is 14 days before it)');
  assert.equal(byId['fixed-a'].past, true);
  assert.equal(byId['fixed-b'].date, '2027-01-05', "its 묶음 leans on 잔금일; the nearest linked step on it (below) is after");
  assert.deepEqual([byId.written.date, byId.written.yearFar], ['2027-08-31', false], 'a day written with its year is kept as written');
  assert.deepEqual([byId.far.date, byId.far.yearFar], ['2026-03-31', true], 'before 이삿날, 268 days off → year-far');
});

test('periods: a passed start whose 마감 is ahead moves to the import day; a 마감 before its day is dropped as unreadable', () => {
  const d = draft([
    step('open', { unit: 'fixed', offset: 0, date: '2026-11-20' }, { dueDate: '2026-12-19' }),
    step('open-yearless', { unit: 'fixed', offset: 0, date: '11-20' }, { dueDate: '12-19' }),
    step('bad', { unit: 'fixed', offset: 0, date: '2027-02-10' }, { dueDate: '2027-02-01' }),
  ]);
  const placed = placeDraftV14(d, { anchor: null }, TODAY);
  assert.deepEqual(placed.map(p => [p.date, p.dueDate, p.movedFrom, p.past]), [
    [TODAY, '2026-12-19', '2026-11-20', false],
    [TODAY, '2026-12-19', '2026-11-20', false],
    ['2027-02-10', null, null, false],
  ]);
  assert.equal(placed[2].unreadable, true);
});

test('next14 #1: linked step whose start passed but 마감 is still open stays unpast with original start, due, and anchor', () => {
  const d = draft([
    step('shot1', { unit: 'day', offset: 0 }, { anchorKey: 'birth', dueOffset: 31 }),
    step('reg', { unit: 'day', offset: 0 }, { anchorKey: 'birth', dueOffset: 31 }),
    step('fixed-due', { unit: 'day', offset: 0 }, { anchorKey: 'birth', dueDate: '2026-12-28' }),
    step('no-due', { unit: 'day', offset: 0 }, { anchorKey: 'birth' }),
  ], { anchor: 'first', anchors: [{ key: 'birth', label: '출생일' }] });
  const choice = { anchor: '2026-11-27', anchors: { birth: '2026-11-27' } };

  // 12/01: start 11/27 passed, due 12/28 open -> not past; no-due IS past
  const open = placeDraftV14(d, choice, '2026-12-01');
  assert.deepEqual(open.map(p => [p.id, p.date, p.dueDate, p.past]), [
    ['shot1', '2026-11-27', '2026-12-28', false],
    ['reg', '2026-11-27', '2026-12-28', false],
    ['fixed-due', '2026-11-27', '2026-12-28', false],
    ['no-due', '2026-11-27', null, true],
  ]);

  // 12/28 (due day): still open (not past)
  const onDue = placeDraftV14(d, choice, '2026-12-28');
  assert.deepEqual(onDue.slice(0, 3).map(p => [p.date, p.dueDate, p.past]), [
    ['2026-11-27', '2026-12-28', false],
    ['2026-11-27', '2026-12-28', false],
    ['2026-11-27', '2026-12-28', false],
  ]);

  // 12/29 (day after due): entire period is over -> past
  const afterDue = placeDraftV14(d, choice, '2026-12-29');
  assert.deepEqual(afterDue.slice(0, 3).map(p => p.past), [true, true, true]);
});
