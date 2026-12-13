// 끝이 있는 폴더 v1.2 §1 · §4 · §5 (planning folder-finite/FOLDER-FINITE-v1.md; compute/folder-finish.ts). Synthetic rows.
// 1. 끝 장면: a folder with a 기준 날 is finished when its one-time tasks (하위 할 일 at any depth) are all ended; repeats'
//    rows, 일정 and 기준 날 never hold it open; the card says only how many were finished, since when.
// 2. 영역 폴더: the head says the next task (earliest day, else the first undated), or nothing is left.
// 3. Screen: the end card has [다시 하기] and [계획 공유하기], neither emphasized; '+ 새 폴더' asks for the day once and makes
//    the 기준 날 in the same command; the ⚑ is gone from the Flow sheets and the public page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { aheadWords, finishedHead, finishWords, folderFinish, folderOneTime, nextTask } from './folder-finish';
import type { TuTask } from '../model/types';

let n = 0;
const row = (id: string, extra: Partial<TuTask> = {}): TuTask => ({
  id, folder_id: 'f-move', parent_id: null, title: id, memo: null, status: 'open', percent: 0, done_on: null, do_unit: 'day',
  do_date: '2026-12-20', do_time: null, due_date: null, wait_since: null, sort_key: 'k' + String(++n).padStart(3, '0'), first_date: null,
  postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: null, ext: {}, groups: {},
  seq: 3, created_at: '2026-11-26T03:00:00Z', updated_at: '2026-12-01T00:00:00Z', deleted_at: null, delete_batch: null, ...extra,
} as TuTask);
const done = (day: string) => ({ status: 'done', done_on: day, percent: 100 }) as Partial<TuTask>;
const rows = () => [
  row('base', { title: '이삿날', do_date: '2027-01-03', own_values: { milestone: true } as TuTask['own_values'] }),
  row('t1', done('2026-12-20')),
  row('t2', done('2026-12-31')),
  row('s1', { folder_id: null, parent_id: 't1', ...done('2026-12-19') }),
  row('s2', { folder_id: null, parent_id: 's1', ...done('2026-12-18') }),
  row('ev', { ext: { event: { v: 1 } } }),
  row('rep', { repeat_from: { repeat_id: 'r1', day: '2026-12-21' } } as Partial<TuTask>),
  row('skip', { status: 'skipped' }),
  row('gone', { deleted_at: '2026-12-02T00:00:00Z' }),
  row('other', { folder_id: 'f-other' }),
];

test('§4 끝 장면: 한 번짜리 할 일(하위 포함)이 모두 끝나면 끝남; 반복·일정·기준 날·안 하기는 붙잡지 않는다', () => {
  assert.deepEqual(folderOneTime(rows(), 'f-move').map(t => t.id), ['t1', 't2', 's1', 's2', 'skip']);
  const f = folderFinish(rows(), 'f-move')!;
  assert.deepEqual(f, { finished: true, open: 0, done: 4, since: '2026-11-26', lastDone: '2026-12-31' });
  assert.equal(finishWords(f), '11월 26일부터 5주 동안 할 일 4개를 끝냈어요.');
  assert.equal(finishWords({ done: 2, since: '2026-12-01', lastDone: '2026-12-05' }), '12월 1일부터 5일 동안 할 일 2개를 끝냈어요.');
  assert.equal(finishWords({ done: 2, since: '2026-12-09', lastDone: '2026-12-09' }), '12월 9일에 할 일 2개를 끝냈어요.');
  // a task ended on a day before the folder's tasks were made counts from that day
  assert.equal(folderFinish([row('early', { created_at: '2026-12-09T03:00:00Z', ...done('2026-12-08') })], 'f-move')!.since, '2026-12-08');
  assert.equal(finishedHead(f), '다 끝냈어요 · 12월 31일');
  assert.equal(aheadWords([{ title: '이삿날', date: '2027-01-03' }], '2026-12-31'), '이삿날(1월 3일)까지 3일 남았어요. 일정은 그날까지 폴더에 남아요.');
  assert.equal(aheadWords([{ title: '이삿날', date: '2027-01-03' }], '2027-01-03'), null, 'on the day or after: nothing ahead');
  // an open 하위 할 일 two levels down holds it open; a new task too
  const openSub = rows().map(t => (t.id === 's2' ? { ...t, status: 'open', done_on: null } as TuTask : t));
  assert.deepEqual([folderFinish(openSub, 'f-move')!.finished, folderFinish(openSub, 'f-move')!.open], [false, 1]);
  assert.equal(folderFinish([...rows(), row('new')], 'f-move')!.finished, false);
  // nothing ended yet (only 안 하기), or no one-time task at all
  assert.equal(folderFinish([row('skip2', { status: 'skipped' })], 'f-move')!.finished, false);
  assert.equal(folderFinish([row('base2', { own_values: { milestone: true } as TuTask['own_values'] })], 'f-move'), null);
});

test('§5 영역 폴더: 다음 할 일 하나(이른 날짜, 없으면 날짜 없는 첫 줄), 남은 게 없으면 null', () => {
  const area = [
    row('a1', { folder_id: 'f-area', do_unit: 'none', do_date: null }),
    row('a2', { folder_id: 'f-area', do_date: '2026-12-12' }),
    row('a3', { folder_id: 'f-area', do_date: '2026-12-08' }),
    row('a4', { folder_id: 'f-area', ...done('2026-12-01'), do_date: '2026-12-01' }),
    row('a5', { folder_id: null, parent_id: 'a2', do_date: '2026-12-01' }),
  ];
  assert.equal(nextTask(area, 'f-area')!.id, 'a3', 'a late one is still next');
  assert.equal(nextTask(area.filter(t => t.id !== 'a3' && t.id !== 'a2'), 'f-area')!.id, 'a1');
  assert.equal(nextTask(area.filter(t => t.id === 'a4'), 'f-area'), null);
});

test('§1 · §4 · ⚑ 화면: 끝 장면 두 버튼(강조 없음), 끝난 머리, 새 폴더 질문, Flow 시트와 공개 페이지에 ⚑ 없음', () => {
  const read = (p: string) => readFileSync(join(__dirname, '../../../../components/flow/task-unit', p), 'utf8');
  const folder = read('folders/FolderV2Detail.tsx');
  const card = folder.slice(folder.indexOf('data-folder-finish-card'), folder.indexOf('{againDraft && ('));
  assert.match(card, /data-folder-again=""[^\r\n]*>다시 하기<\/button>/);
  assert.match(card, />계획 공유하기<\/button>/);
  assert.ok(!card.includes('btnP'), 'neither button is the main one');
  assert.match(folder, /data-folder-finished=""/);
  assert.match(folder, /FINISH_SEEN_KEY\(folder\.id\)/);
  assert.match(folder, /lazy\(\(\) => import\('\.\/FolderAgain'\)\)/, '[다시 하기] loads lazily (G-02)');
  assert.match(read('folders/FolderAgain.tsx'), /<FlowSendNewFolder draft=\{draft\}/, 'the same sheet as 이 Flow로 새 폴더 만들기');
  assert.match(folder, /data-folder-next-task=/);
  assert.match(folder, /'다음 할 일이 없어요'/);
  for (const word of ['이어진 일', '날짜 박힘']) assert.ok(!folder.split('\n').some(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l) && l.includes(word)), word);
  const form = read('folders/FolderForm.tsx');
  assert.match(form, /중요한 날이 있나요\? \(없어도 돼요\)/);
  assert.match(form, /baseDayPutOps\(newTaskId\(\),id,dayName,baseDate,taskKey,head,baseDayWrite\(\)\)/);
  assert.match(form, /title\+' 기준 날'/);
  for (const p of ['flow-public/PublicV14Page.tsx', 'flows/FlowSendSheet.tsx', 'import/FlowImportSheet.tsx', 'import/LimitResolveSheet.tsx',
    'import/PasteImportSheet.tsx', 'folders/FolderV2Detail.tsx']) {
    const s = read(p);
    assert.ok(!/name="flag"/.test(s), p + ': no ⚑ icon');
  }
  assert.match(read('import/FlowImportSheet.tsx'), /<BaseDayTag \/>/);
});

test('§4 다시 하기 되돌리기: 새 폴더를 되돌리면 원래 폴더(끝난 화면)로 돌아간다 — afterUndo는 되돌리기가 된 뒤에만', () => {
  const read = (p: string) => readFileSync(join(__dirname, '../../../../components/flow/task-unit', p), 'utf8');
  assert.match(read('folders/FolderV2Detail.tsx'), /afterUndo=\{onOpenFolder \? \(\) => \{ const back = folder\.id; onOpenFolder\(back\); \} : undefined\}/);
  assert.match(read('folders/FolderAgain.tsx'), /afterUndo=\{afterUndo\} \/>/);
  assert.match(read('flows/FlowSendNewFolder.tsx'), /undo: \{ firstOpId: result\.firstOpId \},\s*\.\.\.\(afterUndo \? \{ afterUndo \} : \{\}\)/);
  const bar = read('today/D4Snackbar.tsx');
  const success = bar.indexOf('store.undo(target).then(async () => {');
  const ok = bar.indexOf('s.afterUndo?.();'), fail = bar.indexOf("() => present({ text: '되돌리지 못했어요' }));", ok);
  assert.ok(success >= 0 && ok > success && fail > ok && bar.lastIndexOf('s.afterUndo?.();') === ok, 'called in the success branch only');
  assert.match(bar.slice(ok, fail), /present\(\{ text: s\.undoText \?\? '되돌렸어요',/);
});

test('Codex a5fab5b5 FIX 1·2·5: 기준 날 날짜는 언제 창, 시각만 바꾸면 맞추지 않음, 풀림 알림은 규칙과 같이 늦게', () => {
  const read = (p: string) => readFileSync(join(__dirname, '../../../..', p), 'utf8');
  const detail = read('components/flow/task-unit/folders/FolderV2Detail.tsx');
  assert.match(detail, /function openMilestoneDatePicker\(ms: V14MilestoneSummary<TuTask>\) \{\r?\n    if \(store\.readOnly\) return;\r?\n    if \(taskActions\) \{ taskActions\.openWhen\(ms\.milestone\.id\); return; \}/);
  const when = read('components/flow/task-unit/line/WhenSheet.tsx');
  assert.match(when, /kind=\{\s*baseDay\s*\?\s*'기준 날'\s*:/);
  assert.match(when, /due=\{ev \|\| baseDay \|\|/);
  const actions = read('components/flow/task-unit/actions/TaskActions.tsx');
  // next20 (G-02): the snap and its gate load with actions/follow-deliver, only while 따라가기 is on.
  assert.match(actions, /if\(!baseFollow\(\)\)\{deliverNow\(t,d,null\);return;\}/);
  assert.match(actions, /import\('\.\/follow-deliver'\)/);
  assert.doesNotMatch(actions, /compute\/base-snap|movePlan/);
  const follow = read('components/flow/task-unit/actions/follow-deliver.ts');
  assert.match(follow, /const sameDay = !!row && row\.do_unit === 'day' && row\.do_date === day;/);
  assert.match(follow, /if \(!row \|\| !day \|\| sameDay \|\| t\.mode !== 'move' \|\| t\.direct/);
  const store = read('lib/flow/task-unit/store/create-store.ts');
  assert.doesNotMatch(store, /from '\.\/unlink-notice'/, 'not on the first load');
  assert.doesNotMatch(store, /compute\/base-snap/);
  assert.match(read('lib/flow/task-unit/store/link-rule.ts'), /import\('\.\/link-kit'\)/);
  assert.match(read('lib/flow/task-unit/store/link-kit.ts'), /from '\.\/unlink-notice'[\s\S]*from '\.\/snap-guard'/, 'one chunk: the rule, the notice, the snap check');
  // Codex b73be1a8 FIX 3 (G-02): the snap check comes with the rule; the first-load store files never import it.
  for (const p of ['create-store.ts', 'outbox.ts', 'sender.ts']) assert.doesNotMatch(read('lib/flow/task-unit/store/' + p), /from '\.\/snap-guard'/, p);
  assert.doesNotMatch(read('components/flow/task-unit/folders/FolderJourneyList.tsx'), /compute\/base-snap/, 'the card D-n needs no base-snap');
  assert.doesNotMatch(read('components/flow/task-unit/actions/TaskActions.tsx'), /따라오는 할 일 \$\{/, 'the follower words load with base-snap');
  assert.doesNotMatch(read('lib/flow/task-unit/store/outbox.ts'), /compute\/base-snap/);
});
