import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newOpId, newRepeatId, newTaskId } from './ids';
import type { TuStore } from './store-port';
import {
  applyGap, baseRefusal, BASE_DEPTH_LIMIT, isGap, isTaskBase, isTaskChecks, LINKED_DATES_WRITE, readBase, readChecks, readDueBase,
  readSection, isMilestone, TASK_CHECK_WORDS,
} from './task-base';
import { isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues, isValidOwnValues, nextExtra, nextGoal, readOwnValues, unknownOwnKeys } from './task-extra';
import type { TuTask } from './types';
import { isTuOp } from './wire';
import { draftFromLine } from '../repeat/commands';

// 묶음 v1.4 (20261204100000): the app's own_values and repeat-rule checks answer exactly what the SQL verify file pins.
const VERIFY = path.resolve(__dirname, '../../../../supabase/operator/20261204100000_flowme_tu_batch_v14_verify.sql');
const MIGRATION = path.resolve(__dirname, '../../../../supabase/migrations/20261204100000_flowme_tu_batch_v14.sql');
const TODAY = '2026-12-03';

/** SQL allow_goal true = a task's own_values; false = a repeat's or an occurrence override's (item_memos allowed here). */
const sqlScope = (allowGoal: boolean) => allowGoal
  ? { allowGoal: true, allowNull: false, allowAfter: true, allowBase: true }
  : { allowGoal: false, allowNull: false, allowItemMemos: true };

function pinned(fn: string, text = fs.readFileSync(VERIFY, 'utf8')) {
  const re = new RegExp('(not )?flowme_private\\.' + fn + "\\('(.+?)'::jsonb(?:, (true|false))?\\)", 'g');
  return [...text.matchAll(re)].map(m => ({ value: JSON.parse(m[2]) as unknown, allowGoal: m[3] === 'true', expected: !!m[1] }));
}

test('v1.4 own_values: every tu_own_values_valid_v1 answer line in the verify file matches the app validator', () => {
  const lines = pinned('tu_own_values_valid_v1');
  assert.ok(lines.length >= 40, 'the verify file holds the base, checks/section and old-key answers (' + lines.length + ')');
  for (const { value, allowGoal, expected } of lines) {
    assert.equal(isValidOwnValues(value, sqlScope(allowGoal)), expected, JSON.stringify(value) + ' allow_goal=' + allowGoal);
  }
  // Each answer block of the verify file is represented.
  const verify = fs.readFileSync(VERIFY, 'utf8');
  for (const block of ['BASE_VALIDATOR_ANSWERS', 'CHECKS_SECTION_VALIDATOR_ANSWERS', 'OLD_OWN_VALUES_ANSWERS', 'REPEAT_V14_VALIDATOR_ANSWERS']) {
    assert.ok(verify.includes(block), block);
  }
});

test('v1.4 repeat rules: every tu_repeat_valid_stage3 answer line in the verify file matches wire repeat.put', () => {
  const lines = pinned('tu_repeat_valid_stage3');
  assert.ok(lines.length >= 24, 'D1, D2, D6 answers (' + lines.length + ')');
  for (const { value, expected } of lines) {
    const op = { kind: 'repeat.put', id: newRepeatId(), opId: newOpId(), at: Date.parse(TODAY), row: value };
    assert.equal(isTuOp(op), expected, JSON.stringify(value));
  }
});

test('the SQL validator body lists the same check words and limits as the app', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  const words = /array\['no-base'[\s\S]*?\]/.exec(sql)![0].match(/'([a-z-]+)'/g)!.map(w => w.slice(1, -1));
  assert.deepEqual(words, [...TASK_CHECK_WORDS]);
  assert.match(sql, /jsonb_array_length\(v\) > 8/);
  assert.match(sql, /not between -1200 and 1200/);
  assert.match(sql, /not between -36500 and 36500/);
});

test('base / gap / checks / section shapes', () => {
  assert.ok(isGap({ months: 0, days: 0 }), '{0,0} is allowed (같은 날, D-day)');
  assert.ok(isGap({ months: -1200, days: 36500 }) && !isGap({ months: 1201, days: 0 }) && !isGap({ months: 0, days: -36501 }));
  assert.ok(!isGap({ months: 1.5, days: 0 }) && !isGap({ months: '1', days: 0 }) && !isGap({ days: 3 }) && !isGap({ months: 0, days: 0, weeks: 1 }));
  assert.ok(isTaskBase({ id: 'task-m1', gap: { months: 12, days: -7 } }));
  assert.ok(!isTaskBase({ id: ' ', gap: { months: 0, days: 0 } }) && !isTaskBase({ id: 'a'.repeat(161), gap: { months: 0, days: 0 } }));
  assert.ok(isTaskBase({ id: 'a'.repeat(160), gap: { months: 0, days: 0 } }));
  assert.ok(isTaskChecks([]) && isTaskChecks([...TASK_CHECK_WORDS].slice(0, 8)) && !isTaskChecks([...TASK_CHECK_WORDS].slice(0, 9)));
  assert.ok(!isTaskChecks(['no-base', 'no-base']) && !isTaskChecks(['later']) && !isTaskChecks('no-base'));
  const own = { base: { id: 'm', gap: { months: 0, days: -14 } }, due_base: { id: 'm', gap: { months: 0, days: -3 } }, milestone: true,
    checks: ['ampm'], section: 'sec-1' };
  assert.deepEqual(readBase(own), own.base);
  assert.deepEqual(readDueBase(own), own.due_base);
  assert.ok(isMilestone(own) && !isMilestone({ milestone: 'true' }));
  assert.deepEqual(readChecks(own), ['ampm']);
  assert.equal(readSection(own), 'sec-1');
  assert.equal(readBase({ base: { id: 'm' } }), null, 'a value this build cannot read is no link');
});

test('scopes: tasks hold the v1.4 keys; repeats and occurrence overrides refuse them; unknownOwnKeys knows them', () => {
  const base = { id: 'task-m1', gap: { months: 0, days: -14 } };
  for (const own of [{ base }, { due_base: base }, { milestone: true }, { checks: ['no-base'] }, { section: '준비' }]) {
    assert.ok(isExtraValues(own), JSON.stringify(own));
    assert.ok(!isRepeatOwnValues(own) && !isOccurrenceOwnValues(own), JSON.stringify(own));
  }
  assert.deepEqual(unknownOwnKeys({ base, due_base: base, milestone: true, checks: [], section: 's', future: 1 }), ['future']);
});

test('the v1.4 keys travel with every rebuilt task own_values, and stay behind when a task becomes a repeat', () => {
  const own = { place: '집', base: { id: 'm1', gap: { months: 0, days: -14 } }, due_base: { id: 'm1', gap: { months: 0, days: -3 } },
    milestone: true, checks: ['near-name'], section: 'sec-1', after: 'p1', links: [] };
  const kept = { place: '강의실', links: [], after: 'p1', base: own.base, due_base: own.due_base, milestone: true, checks: ['near-name'], section: 'sec-1' };
  assert.deepEqual(nextExtra(own, 'place', '강의실'), kept, 'a place edit keeps every link');
  assert.deepEqual(nextGoal(own, { target: 3, unit: '회' }), { ...kept, place: '집', goal: { target: 3, unit: '회' } });
  assert.deepEqual(readOwnValues({ base: { id: 'm1' }, checks: ['bad'] }), {}, 'invalid values are not carried');
  const tid = newTaskId();
  const task = { id: tid, parent_id: null, deleted_at: null, memo: null, notify_off: false, own_values: own } as unknown as TuTask;
  const store = { getTask: (id: string) => id === tid ? task : undefined, getTasks: () => [task] } as unknown as TuStore;
  const draft = draftFromLine(store, tid, '운동', { folder_id: null, do_unit: 'day', do_date: TODAY, do_time: null } as never, TODAY, true);
  assert.deepEqual(draft.own_values, { place: '집', links: [] });
  assert.ok(isRepeatOwnValues(draft.own_values));
});

test('applyGap: months first (the month\'s last day when the day is missing), then days', () => {
  // sim addMonths: 말일 맞춤.
  assert.equal(applyGap('2026-03-31', { months: -1, days: 0 }), '2026-02-28');
  assert.equal(applyGap('2026-01-31', { months: 1, days: 0 }), '2026-02-28');
  assert.equal(applyGap('2024-01-31', { months: 1, days: 0 }), '2024-02-29');
  assert.equal(applyGap('2026-08-31', { months: -6, days: 0 }), '2026-02-28');
  assert.equal(applyGap('2026-11-27', { months: 2, days: 0 }), '2027-01-27');
  // '돌 2주 전' = 태어난 날 + 12개월 − 14일; '돌 1주 전' = {12, −7}.
  assert.equal(applyGap('2028-02-29', { months: 12, days: -14 }), '2029-02-14');
  assert.equal(applyGap('2027-05-10', { months: 12, days: -7 }), '2028-05-03');
  assert.equal(applyGap('2027-03-01', { months: 0, days: -30 }), '2027-01-30', 'D-30');
  assert.equal(applyGap('2027-03-01', { months: 0, days: 0 }), '2027-03-01', '같은 날');
  // Always recounted from the base: 3/31 −1개월 then +1개월 from the base again stays 3/31, never 3/28.
  assert.equal(applyGap('2026-03-31', { months: 1, days: 0 }), '2026-04-30');
  assert.equal(applyGap('0001-01-01', { months: 0, days: -1 }), null, 'out of range: no date');
  assert.equal(applyGap('9999-12-01', { months: 1, days: 0 }), null);
});

test('baseRefusal: itself, missing, another folder, loops (done tasks included), too deep; due_base never loops', () => {
  const t = (id: string, folder: string | null, base?: string, extra: Partial<TuTask> = {}) => ({ id, folder_id: folder, deleted_at: null,
    own_values: base ? { base: { id: base, gap: { months: 0, days: 0 } } } : {}, ...extra });
  const tasks = [t('m', 'f1'), t('a', 'f1', 'm'), t('b', 'f1', 'a'), t('x', 'f2'), t('gone', 'f1', undefined, { deleted_at: '2026-12-01T00:00:00Z' }),
    t('done', 'f1', 'b', { status: 'done' } as never), t('inbox', null), t('inbox2', null)];
  assert.equal(baseRefusal(tasks, 'a', 'a'), 'cycle-self');
  assert.equal(baseRefusal(tasks, 'a', 'nope'), 'missing');
  assert.equal(baseRefusal(tasks, 'a', 'gone'), 'missing');
  assert.equal(baseRefusal(tasks, 'a', 'x'), 'other-folder', '§12: no link across folders');
  assert.equal(baseRefusal(tasks, 'm', 'b'), 'cycle', 'm ← a ← b ← m');
  assert.equal(baseRefusal(tasks, 'm', 'done'), 'cycle', 'a done task does not end the walk');
  assert.equal(baseRefusal(tasks, 'new', 'b'), null);
  assert.equal(baseRefusal(tasks, 'inbox', 'inbox2'), null, 'tasks without a folder link among themselves');
  // A loop already stored above (two devices saved c→d and d→c): linking below it is refused too.
  const loop = [t('c', 'f1', 'd'), t('d', 'f1', 'c'), t('y', 'f1')];
  assert.equal(baseRefusal(loop, 'y', 'c'), 'cycle');
  // 32 steps up are fine, 33 are too deep.
  const chain = Array.from({ length: BASE_DEPTH_LIMIT + 1 }, (_, i) => t('n' + i, 'f1', i ? 'n' + (i - 1) : undefined));
  assert.equal(baseRefusal(chain, 'new', 'n' + (BASE_DEPTH_LIMIT - 1)), null);
  assert.equal(baseRefusal(chain, 'new', 'n' + BASE_DEPTH_LIMIT), 'too-deep');
  // due_base reads the base's date, never its due: a due pointing back up the chain is no loop.
  assert.equal(baseRefusal(tasks, 'm', 'b', 'due_base'), null);
  assert.equal(baseRefusal(tasks, 'm', 'm', 'due_base'), 'cycle-self');
  assert.equal(baseRefusal(tasks, 'm', 'x', 'due_base'), 'other-folder');
});

test('V0 read build: the linked-date write switch is off', () => {
  assert.equal(LINKED_DATES_WRITE, false);
});
