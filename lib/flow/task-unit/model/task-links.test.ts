import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { newBatchId, newCmdId, newDeviceId, newOpId, newRepeatId, newTaskId } from './ids';
import type { TuOp } from './ops';
import { isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues, isValidOwnValues, nextExtra, nextGoal, readExtra, readOwnValues } from './task-extra';
import {
  cleanLinks, isLinkList, linkExportLine, linkSite, linkTitle, LINKS_WRITE, normalizeLinkLabel, normalizeLinkUrl, readLinks,
  resolveRepeatLinks, type TuLink,
} from './task-links';
import type { TuRepeat, TuTask } from './types';
import { isTuOp, isTuPullResult, isTuRows, type TuRequest } from './wire';
import { nextOccurrenceLinks, nextRepeatLinks, nextTaskLinks, occurrenceLinksOp, repeatDraftWithLinks, taskLinksOp } from '../actions/link-commands';
import { buildRepeatDurationResizeOp } from '../actions/time-grid-commands';
import { getDraft } from '../repeat/commands';
import { submittedDetail } from '../compute/held-text';
import { buildTaskText } from '../export/text';
import { buildCalendar } from '../export/calendar';
import { TuMemoryBackend } from '../server/memory-backend';
import { createTuStore } from '../store/create-store';
import { memoryDatabase } from '../store/idb';

const TODAY = '2026-12-02';
const CLOCK = Date.parse(TODAY + 'T10:00:00Z');
const OWNER = 'links-20261202-synthetic';
const ECLASS: TuLink = { url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제 제출' };
const DRIVE: TuLink = { url: 'https://drive.google.com/drive/folders/abc' };
const SIX = [1, 2, 3, 4, 5, 6].map(n => ({ url: `https://${n}.kr` }));

// The same values and answers as supabase/operator/20261202100000_flowme_tu_links_v1_verify.sql ($answers$, its links block;
// the after / item_memos cases are pinned in new-fields.test.ts).
const SQL_ANSWERS: [unknown, boolean, boolean][] = [
  [{ links: [{ url: 'https://eclass.school.ac.kr/assign/2931', label: '기말 과제 제출' }] }, false, true],
  [{ links: [{ url: 'http://a.kr' }, { url: 'https://b.kr/x?y=1#z' }], place: '도서관' }, false, true],
  [{ links: [], goal: { target: 8, unit: '잔' } }, true, true],
  [{ place: '헬스장', cost: '1만원', supplies: '운동화', duration: '30분' }, false, true],
  [{ links: [{ url: 'javascript:alert(1)' }] }, false, false],
  [{ links: [{ url: 'HTTPS://a.kr' }] }, false, false],
  [{ links: [{ url: 'https:///x' }] }, false, false],
  [{ links: [{ url: 'https://a.kr/b c' }] }, false, false],
  [{ links: [{ url: 'https://a.kr', label: '' }] }, false, false],
  [{ links: [{ url: 'https://a.kr', label: ' 앞 공백' }] }, false, false],
  [{ links: [{ url: 'https://a.kr', title: 'x' }] }, false, false],
  [{ links: { url: 'https://a.kr' } }, false, false],
  [{ links: SIX }, false, false],
  [{ goal: { target: 8, unit: '잔' } }, false, false],
  [{ room: 'x' }, false, false],
];

test('링크 validator: the app answers exactly what the SQL verify file pins', () => {
  for (const [value, allowGoal, expected] of SQL_ANSWERS) {
    assert.equal(isValidOwnValues(value, { allowGoal }), expected, JSON.stringify(value));
  }
  const verify = fs.readFileSync(path.resolve(__dirname, '../../../../supabase/operator/20261202100000_flowme_tu_links_v1_verify.sql'), 'utf8');
  const pinned = [...verify.matchAll(/(not )?flowme_private\.tu_own_values_valid_v1\('(.+?)'::jsonb, (true|false)\)/g)]
    .map(m => [JSON.parse(m[2]), m[3] === 'true', !!m[1]] as [unknown, boolean, boolean]).slice(0, SQL_ANSWERS.length);
  assert.deepEqual(pinned, SQL_ANSWERS, 'the verify file holds the same cases');
});

test('링크 shape edges: 2,048-character url, 100-character label, control and separator characters, empty list', () => {
  const long = 'https://a.kr/' + 'x'.repeat(2048 - 13);
  assert.equal([...long].length, 2048);
  assert.ok(isLinkList([{ url: long }]));
  assert.ok(!isLinkList([{ url: long + 'x' }]));
  assert.ok(isLinkList([{ url: 'https://a.kr', label: '가'.repeat(100) }]));
  assert.ok(!isLinkList([{ url: 'https://a.kr', label: '가'.repeat(101) }]));
  assert.ok(!isLinkList([{ url: 'https://a.kr', label: '줄\n바꿈' }]));
  assert.ok(!isLinkList([{ url: 'https://a.kr', label: '끝 공백\u3000' }]));
  assert.ok(!isLinkList([{ url: 'https://a.kr/\u00A0' }]));
  assert.ok(!isLinkList([{ url: 'https://a.kr/\u2028' }]));
  assert.ok(isLinkList([{ url: 'https://a.kr/한글경로' }]), 'non-ASCII paths are kept as typed');
  assert.ok(isLinkList([]));
  assert.ok(isExtraValues({ links: [ECLASS] }) && isRepeatOwnValues({ links: [ECLASS] }) && isOccurrenceOwnValues({ links: [] }));
});

test('링크 reading never breaks: bad items are skipped, future keys ignored, at most 5 shown', () => {
  assert.deepEqual(readLinks(null), []);
  assert.deepEqual(readLinks({ links: 'https://a.kr' }), []);
  assert.deepEqual(readLinks({ links: [{ url: 'javascript:x' }, 7, null, { url: 'https://a.kr', label: 3, title: '미래 칸' }] }),
    [{ url: 'https://a.kr' }]);
  assert.equal(readLinks({ links: [...SIX, ...SIX] }).length, 5);
  assert.deepEqual(readExtra({ place: '도서관', links: [ECLASS], future: 1 }), { place: '도서관', links: [ECLASS] });
});

test('링크 input: www gets https, scheme lowercased, javascript/data refused; site and title for display', () => {
  assert.equal(normalizeLinkUrl('  www.naver.com/x '), 'https://www.naver.com/x');
  assert.equal(normalizeLinkUrl('HTTP://A.kr'), 'http://A.kr');
  assert.equal(normalizeLinkUrl('javascript:alert(1)'), null);
  assert.equal(normalizeLinkUrl('data:text/html,hi'), null);
  assert.equal(normalizeLinkUrl('eclass.school.ac.kr'), null, 'a bare domain needs www. or a scheme');
  assert.equal(normalizeLinkLabel('  회의\n자료  '), '회의 자료');
  assert.equal(normalizeLinkLabel('   '), undefined);
  assert.equal(linkSite('https://www.eclass.school.ac.kr/a'), 'eclass.school.ac.kr');
  assert.equal(linkTitle({ url: 'https://eclass.school.ac.kr/assign/2931' }), 'eclass.school.ac.kr › assign/2931');
  assert.equal(linkTitle(ECLASS), '기말 과제 제출');
  assert.deepEqual(cleanLinks([{ url: 'www.a.kr' }, { url: 'https://www.a.kr' }, { url: 'ftp://x' }, { url: 'https://b.kr', label: ' B ' }]),
    [{ url: 'https://www.a.kr' }, { url: 'https://b.kr', label: 'B' }]);
  assert.equal(linkExportLine(ECLASS), '링크: 기말 과제 제출 https://eclass.school.ac.kr/assign/2931');
});

test('링크 are kept by every rebuilt own_values: place edit, goal, repeat edit draft, occurrence duration', () => {
  const own = { place: '도서관', links: [ECLASS], goal: { target: 8, unit: '잔' } };
  assert.deepEqual(nextExtra(own, 'place', '강의실'), { place: '강의실', links: [ECLASS], goal: { target: 8, unit: '잔' } });
  assert.deepEqual(nextExtra({ links: [ECLASS] }, 'place', ''), { links: [ECLASS] });
  assert.deepEqual(nextGoal(own, null), { place: '도서관', links: [ECLASS] });
  assert.deepEqual(readOwnValues({ links: [], cost: '1만원' }), { cost: '1만원', links: [] }, 'an empty override list is carried');
  const repeat = { id: newRepeatId(), title: '회의', folder_id: null, memo: null, time: '10:00', checklist: [], rule: { freq: 'weekly', weekdays: [3] },
    start_date: TODAY, ends: { kind: 'none' }, notify_off: false, own_values: { place: '3층', links: [DRIVE] }, goal: null,
    seq: 3, created_at: '', updated_at: '', deleted_at: null, ext: {}, delete_batch: null, origin: null, groups: {}, stopped_on: null, prev_repeat_id: null,
  } as unknown as TuRepeat;
  assert.deepEqual(getDraft(repeat, true).own_values, { place: '3층', links: [DRIVE] });
  const occurrence = { repeat_id: repeat.id, day: TODAY, status: 'open', percent: 0, time: null, done_on: null, title_snapshot: '회의',
    done_item_ids: [], detached_task_id: null, memo: null, ext: { own_values: { links: [] } }, at_ms: 0, device_id: 'd', seq: 4,
    created_at: '', updated_at: '', deleted_at: null } as unknown as NonNullable<Parameters<typeof buildRepeatDurationResizeOp>[2]>;
  const resized = buildRepeatDurationResizeOp(repeat, TODAY, occurrence, 60);
  assert.ok(resized.ok);
  if (resized.ok) {
    const op = resized.ops[0];
    assert.equal(op.kind, 'occ.put');
    if (op.kind === 'occ.put') assert.deepEqual(op.value.own_values, { links: [], duration: '1시간' });
  }
  assert.deepEqual(resolveRepeatLinks(repeat, occurrence), [], 'the day\'s empty list wins');
  assert.deepEqual(resolveRepeatLinks(repeat, null), [DRIVE]);
  assert.deepEqual(resolveRepeatLinks(repeat, { ext: { own_values: { duration: '1시간' } } }), [DRIVE]);
});

test('링크 switch on (F4, 묶음 5 2단계); off: builders write nothing; on: they build the whole list', () => {
  assert.equal(LINKS_WRITE, true, 'F4: the detail writes links');
  const task = { id: newTaskId(), seq: 2, deleted_at: null, own_values: { place: '도서관' } } as unknown as TuTask;
  assert.equal(taskLinksOp(task, [ECLASS], false), null);
  assert.equal(occurrenceLinksOp({ id: newRepeatId() }, TODAY, undefined, [ECLASS], false), null);
  const draft = { title: '회의', rule: { freq: 'daily' as const }, start_date: TODAY, ends: { kind: 'none' as const } };
  assert.equal(repeatDraftWithLinks(draft, [ECLASS], false), draft);
  const on = taskLinksOp(task, [ECLASS, { url: 'www.b.kr' }], true, CLOCK);
  assert.ok(on && isTuOp(on));
  assert.deepEqual(on && on.kind === 'task.set' ? on.value : null, { own_values: { place: '도서관', links: [ECLASS, { url: 'https://www.b.kr' }] } });
  assert.equal(taskLinksOp({ ...task, own_values: { links: [ECLASS] } } as TuTask, [ECLASS], true), null, 'same list: no command');
  assert.deepEqual(nextTaskLinks({ links: [ECLASS], goal: { target: 1, unit: '회' } }, []), { goal: { target: 1, unit: '회' } });
  assert.equal(nextTaskLinks({ links: [ECLASS] }, []), null);
  assert.deepEqual(nextRepeatLinks({ place: 'x' }, [DRIVE]), { place: 'x', links: [DRIVE] });
  assert.deepEqual(nextOccurrenceLinks({ duration: '1시간', links: [DRIVE] }, null), { duration: '1시간' });
  assert.deepEqual(nextOccurrenceLinks(null, []), { links: [] });
  assert.deepEqual(repeatDraftWithLinks(draft, [DRIVE], true).own_values, { links: [DRIVE] });
  const occOp = occurrenceLinksOp({ id: newRepeatId() }, TODAY, undefined, [], true);
  assert.ok(occOp && isTuOp(occOp) && occOp.kind === 'occ.put' && JSON.stringify(occOp.value) === '{"own_values":{"links":[]}}');
});

test('링크 wire: older-shape rows and newer rows with links both pass the receive check', () => {
  const rows = {
    tasks: [], folders: [], dayRecords: [],
    repeats: [{ id: newRepeatId(), seq: 1, created_at: TODAY + 'T00:00:00Z', updated_at: TODAY + 'T00:00:00Z', deleted_at: null,
      groups: {}, ext: {}, origin: null, delete_batch: null, title: '회의', start_date: TODAY, rule: { freq: 'daily' }, ends: { kind: 'none' },
      memo: null, folder_id: null, time: null, checklist: [], notify_off: false, prev_repeat_id: null, stopped_on: null,
      own_values: { links: [DRIVE], place: '3층' } }],
  };
  assert.ok(isTuRows(rows));
  assert.ok(!isTuRows({ ...rows, repeats: [{ ...rows.repeats[0], own_values: { links: [{ url: 'javascript:x' }] } }] }),
    'a list the server never accepts is still refused');
});

test('링크 export and held text: TXT lines, calendar description, 보류함 글', () => {
  const task = { id: 't-1', parent_id: null, folder_id: null, title: '과제', memo: null, status: 'open', percent: 0, done_on: null,
    do_unit: 'day', do_date: TODAY, do_time: null, due_date: null, wait_since: null, sort_key: 'J', first_date: TODAY, postpone_count: 0,
    moved_by_hand: false, notify_off: false, repeat_from: null, origin: null, own_values: { links: [ECLASS] }, ext: {}, groups: {},
    seq: 1, created_at: TODAY + 'T00:00:00Z', updated_at: TODAY + 'T00:00:00Z', deleted_at: null, delete_batch: null } as unknown as TuTask;
  const rows = { tasks: [task], folders: [], dayRecords: [] };
  const text = buildTaskText({ rows, today: TODAY, scope: { kind: 'all' } } as never).text;
  assert.match(text, /- \[ \] 과제\n {2}- 링크: 기말 과제 제출 https:\/\/eclass\.school\.ac\.kr\/assign\/2931\n/);
  const ics = buildCalendar({ rows, today: TODAY, scope: { kind: 'all' } } as never);
  assert.match(ics.text.replace(/\r\n /g, ''), /링크: 기말 과제 제출 https:\/\/eclass\.school\.ac\.kr\/assign\/2931/);
  const held = submittedDetail({ kind: 'task.set', group: 'extra', id: 't-1', base: 1, opId: newOpId(), at: CLOCK,
    value: { own_values: { place: '도서관', links: [ECLASS] } } } as TuOp);
  assert.equal(held, '장소: 도서관\n링크: 기말 과제 제출 https://eclass.school.ac.kr/assign/2931');
});

test('링크 round trip with the switch on: store → server → pull another device reads the same list', async () => {
  const backend = new TuMemoryBackend([OWNER], () => CLOCK);
  const storage = new Map<string, string>();
  const requests: TuRequest[] = [];
  const store = await createTuStore({
    owner: OWNER, database: memoryDatabase({ durable: true }), autoSync: false, tabs: {}, now: () => CLOCK,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v); }, removeItem: k => { storage.delete(k); } },
    transport: async req => { requests.push(req); return backend.handle(OWNER, req); },
    wait: async () => {},
  });
  try {
    const id = newTaskId();
    await store.putTask(id, { title: '과제 내기', do_unit: 'day', do_date: TODAY, do_time: null, sort_key: 'J', folder_id: null, parent_id: null });
    await store.flush();
    const off = taskLinksOp(store.getTask(id), [ECLASS], false);
    assert.equal(off, null);
    const sentBefore = JSON.stringify(requests);
    assert.doesNotMatch(sentBefore, /links/, 'switch off: nothing with links left the device');
    const op = taskLinksOp(store.getTask(id), [ECLASS, DRIVE], true, CLOCK);
    assert.ok(op);
    await store.commitOps([op!]);
    await store.flush();
    assert.deepEqual(readLinks(store.getTask(id)?.own_values), [ECLASS, DRIVE]);
    // A place edit afterwards (the existing detail path) keeps the list.
    const row = store.getTask(id)!;
    await store.commitOps([{ kind: 'task.set', group: 'extra', id, base: row.seq, opId: newOpId(), at: CLOCK,
      value: { own_values: nextExtra(row.own_values, 'place', '도서관') } } as TuOp]);
    await store.flush();
    const pulled = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(pulled) && pulled.ok);
    const server = pulled.ok ? pulled.value.rows.tasks.find(t => t.id === id) : undefined;
    assert.deepEqual(server?.own_values, { links: [ECLASS, DRIVE], place: '도서관' });
    // An occurrence-level empty list from another device is accepted as "none this time".
    const rep = newRepeatId();
    const peer = newDeviceId();
    const r = backend.handle(OWNER, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, cursor: 0, batchId: newBatchId(), deviceId: peer,
      commands: [{ cmdId: newCmdId(), ops: [
        { kind: 'repeat.put', id: rep, opId: newOpId(), at: CLOCK, row: { title: '회의', rule: { freq: 'daily' }, start_date: TODAY, ends: { kind: 'none' }, own_values: { links: [DRIVE] } } },
        { kind: 'occ.put', id: rep, opId: newOpId(), at: CLOCK, base: 0, day: TODAY, value: { own_values: { links: [] } } },
      ] }] } });
    assert.ok(r.ok && !!r.value && 'results' in r.value && r.value.results.every((x: { result: string }) => x.result === 'applied'), JSON.stringify(r));
    const again = backend.handle(OWNER, { kind: 'pull', cursor: 0, max: 500 });
    assert.ok(isTuPullResult(again) && again.ok);
  } finally {
    store.close();
  }
});

test('SQL 20261202100000: replaces only tu_own_values_valid_v1 and tu_repeat_valid_stage3, pinned to their applied bodies; rollback guards rows; checks are read-only', () => {
  const root = path.resolve(__dirname, '../../../../supabase');
  const name = '20261202100000_flowme_tu_links_v1';
  const up = fs.readFileSync(path.join(root, 'migrations', name + '.sql'), 'utf8').replace(/\r/g, '');
  const down = fs.readFileSync(path.join(root, 'rollback', name + '.sql'), 'utf8').replace(/\r/g, '');
  const verify = fs.readFileSync(path.join(root, 'operator', name + '_verify.sql'), 'utf8');
  const precheck = fs.readFileSync(path.join(root, 'operator', name + '_precheck.sql'), 'utf8');
  const base = fs.readFileSync(path.join(root, 'migrations', '20261126160000_flowme_tu_repeat_extras_v1.sql'), 'utf8').replace(/\r/g, '');
  const own = (sql: string) => { const a = sql.indexOf('$own$') + 5; return sql.slice(a, sql.indexOf('$own$', a)); };
  const rep = (sql: string) => {
    const i = sql.indexOf('create or replace function flowme_private.tu_repeat_valid_stage3'), a = sql.indexOf('$body$', i) + 6;
    return sql.slice(a, sql.indexOf('$body$', a));
  };
  const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
  const BEFORE = 'd2bfa75c8ec533b1e5b8e585de0d55a0', AFTER = '2848a3bc176d977453907088bfb01584';
  const RBEFORE = '1ace018136c2310fedd35f06245341a4', RAFTER = '33a759672db97eeccfe93cbf3e0e1b02';
  assert.equal(md5(own(base)), BEFORE, 'the 20261126160000 body, applied 11/26 (db-backups/20261126-repeat-extras-v1 OK 14/14)');
  assert.equal(md5(rep(base)), RBEFORE, 'tu_repeat_valid_stage3 as 20261126160000 left it (its own guard pins the same value)');
  assert.equal(md5(own(up)), AFTER);
  assert.equal(md5(rep(up)), RAFTER);
  assert.equal(md5(own(down)), BEFORE, 'rollback puts back the exact 20261126160000 body');
  assert.equal(md5(rep(down)), RBEFORE);
  // Outside the new key blocks both bodies are the applied ones.
  assert.equal(own(up).replace(/\n {4}-- 링크[\s\S]*?\n {4}end if;\n(?= {4}select r\.kind)/, '\n').replace('  item jsonb;\n  ik text;\n  iv jsonb;\n', ''), own(base));
  assert.equal(rep(up).replace(/\n {4}-- 20261202100000: item_memos[^\n]*\n[^\n]*\n/, '\n')
    .replace(/ {4}-- 20261202100000: an item[^\n]*\n/, '').replace(",array['id','title'],array['memo'])", ",array['id','title'])")
    .replace("\n       or (a ? 'memo' and not flowme_private.tu_text_internal_v1(a->'memo',1,2000))", ''), rep(base));
  assert.equal((up.match(/create or replace function/g) ?? []).length, 2);
  assert.doesNotMatch(up.replace(/--.*$/gm, ''), /\b(alter|drop|insert|update|delete|grant|create table|trigger)\b/i);
  assert.match(up, /revoke all on function flowme_private\.tu_own_values_valid_v1\(jsonb, boolean\) from public, anon, authenticated, service_role;/);
  assert.match(up, /revoke all on function flowme_private\.tu_repeat_valid_stage3\(jsonb\) from public, anon, authenticated, service_role;/);
  for (const [first, second] of [[BEFORE, AFTER], [RBEFORE, RAFTER]]) {
    assert.match(up, new RegExp(`got is distinct from '${first}' and got is distinct from '${second}'`));
    assert.match(down, new RegExp(`got is distinct from '${second}' and got is distinct from '${first}'`));
    assert.match(verify, new RegExp(`got is distinct from '${second}' and got is distinct from '${second}'`));
    assert.match(precheck, new RegExp(`when '${first}' then 'PASS_BASE\\|'\\s+when '${second}' then 'PASS_APPLIED\\|'`));
  }
  assert.match(down, /NEW_FIELD_ROWS_EXIST/);
  // Codex r4 FIX 2: the locks come before the row check, in the same transaction as the swap.
  assert.ok(down.includes(["begin;", "set local search_path=pg_catalog;", "set local lock_timeout='15s';",
    'lock table flowme_private.tu_accounts_v1 in exclusive mode;',
    'lock table flowme_private.tu_tasks_v1, flowme_private.tu_repeats_v1, flowme_private.tu_occurrences_v1 in share row exclusive mode;',
    'do $guard$'].join('\n')), 'locks first');
  for (const key of ["array['links','after']", "c.value ? 'memo'", "array['links','item_memos']"]) assert.ok(down.includes(key), key);
  for (const check of [verify, precheck]) {
    assert.match(check, /begin read only/i);
    assert.doesNotMatch(check.replace(/--.*$/gm, ''), /\b(insert|update|delete|create|drop|alter|grant)\b/i);
    assert.match(check, /rollback;\s*$/);
  }
});
