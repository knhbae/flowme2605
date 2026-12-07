// 폴더에서 할 일 추가 r2 (Codex QA inbox/codex-qa-folder-add-fix-20261207.md):
// P1 새 줄은 기존 행의 순서 키를 바꾸지 않는다 (같은 키·틈 없는 이웃은 지나쳐 그 바로 뒤에) · P2 PC 달력 칸에서도 '하위 할 일
// 추가'가 오른쪽을 자세히로 바꾼다 · P2 같은 날 일·주 단위가 섞여도 보이는 목록 그대로 바로 아래 · P2 묶음 안 행 아래 줄은 그 묶음에.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { insertionKeys } from '../../../../lib/flow/task-unit/actions/insertion';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { splitPlan } from '../line/split-merge';
import {
  buildFolderDateGroups, buildSectionGroups, folderBelowPlan, folderSectionOps, folderShownAfter, readTaskSection, type FolderShownRow,
} from '../v14-view';

const TODAY = '2026-12-07'; // 월요일
const F = 'folder-00000000-0000-4000-8000-000000001207';
const task = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: F, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'day', do_date: TODAY, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, ...over,
});
const undated = (id: string, key: string, over: Partial<TuTask> = {}) => task(id, id, { do_unit: 'none', do_date: null, sort_key: key, ...over });
const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const dateLists = (rows: TuTask[]): FolderShownRow[][] => buildFolderDateGroups(rows, [], [], TODAY).groups
  .map(g => g.items.flatMap(i => (i.kind === 'task' ? [{ task: i.task, date: i.date }] : [])));
const writesOthers = (ops: readonly { kind: string; id: string }[], made: readonly string[]) => ops.filter(op => !made.includes(op.id));

test('P1 순서 키: 폴더 줄(keep)은 같은 키·틈 없는 이웃을 지나쳐 그 뒤에 키를 만들고 이웃 키는 그대로 둔다', () => {
  const kept = insertionKeys(1, 'M', [undated('t-09', 'M'), undated('t-11', 'N')], 'ab', true);
  assert.deepEqual(kept.reorder, []);
  assert.ok('M' < kept.keys[0] && kept.keys[0] < 'N', kept.keys[0]);
  // 'a'와 'a ' 사이에는 키가 없다: 'a '를 지나 그 뒤, 'b' 앞.
  const tight = insertionKeys(2, 'a', [undated('t-x', 'a '), undated('t-y', 'b')], 'ab', true);
  assert.deepEqual(tight.reorder, []);
  assert.ok(tight.keys.every(k => 'a ' < k && k < 'b') && tight.keys[0] < tight.keys[1], tight.keys.join('|'));
  // 오늘 화면(기본)은 지금처럼 이웃을 옮긴다.
  assert.equal(insertionKeys(1, 'M', [undated('t-09', 'M'), undated('t-11', 'N')], 'ab').reorder.length, 1);
});

test('P1 같은 키 두 행: 첫 줄은 같은 키 이웃 바로 뒤에 열리고, 첫 Enter도 기존 행의 키를 바꾸지 않는다', () => {
  // 10번과 09번이 같은 키 0027V (ID 순으로 10번이 먼저 보인다), 다음 줄은 0028.
  const t10 = undated('t-a10', '0027V'), t09 = undated('t-b09', '0027V'), t11 = undated('t-c11', '0028');
  const after = folderShownAfter(dateLists([t11, t09, t10]), t10.id)!;
  assert.deepEqual(after.map(t => t.id), [t09.id, t11.id]);
  const plan = folderBelowPlan(t10, after, 'ab');
  assert.equal(plan.after, t09.id, '줄은 키가 같은 이웃 바로 뒤에 열린다 (저장 뒤 자리와 같다)');
  assert.deepEqual(plan.before, [t11.id], 'Enter 경계에 같은 키 이웃이 남지 않는다');
  assert.ok('0027V' < plan.seed.place.sort_key && plan.seed.place.sort_key < '0028', plan.seed.place.sort_key);
  const following = plan.before.map(id => [t09, t10, t11].find(t => t.id === id)!);
  const enter = splitPlan(plan.seed.id, undefined, ['A 바로 아래', ''], plan.seed.place, following, 'ab', 0, plan.seed.place, true);
  assert.deepEqual(writesOthers(enter.ops, [plan.seed.id]), [], '첫 Enter: 기존 행에 쓰는 연산이 없다');
  // 틈이 없는 다음 줄이어도 (keep) 옮기지 않고 그 뒤에 만든다.
  const tightPlace: TuPlace = { ...plan.seed.place, sort_key: 'a' };
  const tight = splitPlan('t-new', undefined, ['x', ''], tightPlace, [undated('t-x', 'a ')], 'ab', 0, tightPlace, true);
  assert.deepEqual(writesOthers(tight.ops, ['t-new']), []);
  // 폴더 줄 목록은 Enter와 그 목록 안 '아래에 할 일 추가' 모두 keep으로 키를 만든다.
  const list = src('../line/TuLineList.tsx');
  assert.match(list, /splitPlan\(id, row, parts, where, following, suffix, entry\?\.base \?\? row\?\.seq \?\? 0,nextPlace, !!fixed\)/);
  assert.match(list, /belowPlan\(row, following, store\.deviceId\.slice\(-2\), visibleDay, [^;]*group\.do_time, !!fixed\)/);
});

test('P2 같은 날 일·주 단위가 섞여도: 보이는 목록의 다음 줄(주 단위) 앞에 들어가 고른 줄 바로 아래에 남는다', () => {
  const A = task('t-a', '오늘 날짜 A', { sort_key: 'L' });
  const B = task('t-b', '이번 주 B', { do_unit: 'week', sort_key: 'M' });
  const C = task('t-c', '오늘 날짜 C', { sort_key: 'Z' });
  const after = folderShownAfter(dateLists([C, B, A]), A.id)!;
  assert.deepEqual(after.map(t => t.id), [B.id, C.id]);
  const plan = folderBelowPlan(A, after, 'ab');
  assert.equal(plan.after, A.id);
  const made = task(plan.seed.id, 'A 바로 아래', { ...plan.seed.place });
  const shown = buildFolderDateGroups([C, B, A, made], [], [], TODAY).groups.flatMap(g => g.items.map(i => (i.kind === 'task' ? i.task.id : '')));
  assert.deepEqual(shown, [A.id, made.id, B.id, C.id]);
  assert.equal(folderShownAfter(dateLists([A]), 'missing'), null, '목록에 없는 줄은 찾지 못한다');
});

test('P2 묶음: 묶음별 보기 목록도 날짜·순서 키 순이고, 묶음 안 행 아래 줄은 저장되면 그 묶음 키를 받는다', () => {
  const sec = (id: string, key: string, over: Partial<TuTask> = {}) => undated(id, key, { own_values: { section: 'pack' }, ...over });
  const rows = [sec('t-z', 'Z'), sec('t-m', 'M'), sec('t-d', 'A', { do_unit: 'day', do_date: '2026-12-09' }), undated('t-out', 'B')];
  const open = (list: TuTask[]) => buildSectionGroups(list, [], [], TODAY, [{ key: 'pack', label: '포장 묶음' }]).bundles[0].openTasks.map(t => t.id);
  assert.deepEqual(open(rows), ['t-d', 't-m', 't-z']);
  assert.deepEqual(open([...rows].reverse()), ['t-d', 't-m', 't-z'], '새로고침으로 읽은 순서가 달라도 같다');
  const made = undated('t-new', 'N'), already = sec('t-already', 'P');
  const ops = folderSectionOps([made, already], 'pack');
  assert.equal(ops.length, 1, '이미 그 묶음인 줄은 쓰지 않는다');
  const op = ops[0];
  assert.ok(op.kind === 'task.set' && op.group === 'extra' && op.id === 't-new' && op.base === made.seq);
  assert.equal(readTaskSection(op.kind === 'task.set' && op.group === 'extra' ? op.value.own_values : null), 'pack');
  const folderSrc = src('./FolderV2Detail.tsx');
  assert.match(folderSrc, /section: readTaskSection\(row\.own_values\)/);
  // 12/8 (r2 P2-1·P2-2): the change goes through the 묶음 queue (section-queue.test.ts).
  assert.match(folderSrc, /wantSection\(store, \[id\], below\.section\)/);
  assert.match(src('./section-queue.ts'), /folderSectionOps\(/);
});

test('P2 PC 달력 칸: 이미 본 할 일에 하위 할 일 추가를 다시 물어도 오른쪽 칸이 자세히로 바뀐다', () => {
  assert.match(src('../today/TuToday.tsx'),
    /useEffect\(\(\)=>\{if\(actions\.detail\)\{repeatDetailLatestRef\.current=null;setRepeatDetail\(null\);setSideAsk\('detail'\);\}\},\[actions\.detail,actions\.subAsk\]\);/);
});
