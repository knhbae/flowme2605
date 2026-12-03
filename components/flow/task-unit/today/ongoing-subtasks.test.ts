// 오늘 화면 정리 2 — D1(하는 중 할 일의 하위): pure logic, Today OngoingSection/PcOngoingSection subtask rows,
// OngoingSheet subtask list + '+ 하위 할 일' write line + full-width '자세히 보기' row, and Korean IME guards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildOngoingSubtaskCreateOps, cleanSubtaskDraft, ONGOING_DETAIL_SUB, ONGOING_SUBTASK_LIMIT,
  ongoingSubtaskMoreLabel, ongoingSubtaskProgress, ongoingSubtasks, shouldSubmitSubtaskKey,
  subtaskOwnWhenLabel, visibleOngoingSubtasks,
} from '../../../../lib/flow/task-unit/compute/ongoing-subtasks';
import { TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key),
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });

const { OngoingSection, OngoingSheet, PcOngoingSection, rowsOf } = req('./OngoingSection') as typeof import('./OngoingSection');
const { LineMenuV4 } = req('./LineMenu') as typeof import('./LineMenu');

const TODAY = '2026-12-04';

const mkTask = (id: string, title: string, over: Partial<TuTask> = {}): TuTask => ({
  id, parent_id: null, folder_id: null, title, sort_key: id, groups: {}, ext: {}, delete_batch: null,
  do_unit: 'none', do_date: null, do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: null,
  wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
  own_values: null, seq: 1, created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z', deleted_at: null,
  ...over,
});

const ogExt = (mode: 'active' | 'paused' = 'active', started = '2026-11-30'): TuTask['ext'] => ({
  ongoing: { mode, started_on: started, active_since: started },
});

const folders: TuFolder[] = [
  { id: 'f1', title: '회사', sort_key: 'a', parent_id: null, deleted_at: null, groups: {}, source: null, seq: 1 } as unknown as TuFolder,
];

function mkStore(tasks: TuTask[], over: Partial<TuStore> = {}): TuStore {
  return {
    deviceId: 'dev-d1',
    readOnly: false,
    owner: 'owner-1',
    getFolders: () => folders,
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    getDayRecords: () => [],
    getRecordNotes: () => [],
    getRepeats: () => [],
    getOccurrences: () => [],
    getDayMemos: () => [],
    getConflicts: () => [],
    getTimeBlocks: () => [],
    subscribe: () => () => {},
    setDone: async () => {},
    commitOps: async () => {},
    ...over,
  } as unknown as TuStore;
}

const noop = () => {};

test('ongoingSubtasks & ongoingSubtaskProgress: filters live children in sort_key order and counts done/total', () => {
  const parent = mkTask('p1', '분기 보고서', { ext: ogExt() });
  const c2 = mkTask('c2', '초안 쓰기', { parent_id: 'p1', sort_key: 'b', status: 'open' });
  const c1 = mkTask('c1', '자료 모으기', { parent_id: 'p1', sort_key: 'a', status: 'done' });
  const c3 = mkTask('c3', '검토 받기', { parent_id: 'p1', sort_key: 'c', status: 'open' });
  const deleted = mkTask('c4', '지운 하위', { parent_id: 'p1', sort_key: 'd', deleted_at: '2026-12-01T00:00:00Z' });
  const other = mkTask('o1', '다른 일 하위', { parent_id: 'p2', sort_key: 'a' });

  const list = ongoingSubtasks([parent, c2, deleted, other, c3, c1], 'p1');
  assert.deepEqual(list.map(t => t.id), ['c1', 'c2', 'c3']);
  assert.deepEqual(ongoingSubtaskProgress(list), { done: 1, total: 3, label: '1/3' });
  assert.deepEqual(ongoingSubtaskProgress([]), { done: 0, total: 0, label: '' });
});

test('visibleOngoingSubtasks & ongoingSubtaskMoreLabel: 3개까지 표시, 넘으면 n개 더, 펼치면 전체 + 접기 가능', () => {
  assert.equal(ONGOING_SUBTASK_LIMIT, 3);
  assert.deepEqual(visibleOngoingSubtasks(['a', 'b', 'c'], false), { shown: ['a', 'b', 'c'], hiddenCount: 0, canCollapse: false });
  assert.equal(ongoingSubtaskMoreLabel(0), null);

  const four = visibleOngoingSubtasks(['a', 'b', 'c', 'd'], false);
  assert.deepEqual(four, { shown: ['a', 'b', 'c'], hiddenCount: 1, canCollapse: false });
  assert.equal(ongoingSubtaskMoreLabel(four.hiddenCount), '1개 더');

  const fiveCollapsed = visibleOngoingSubtasks(['a', 'b', 'c', 'd', 'e'], false);
  assert.deepEqual(fiveCollapsed, { shown: ['a', 'b', 'c'], hiddenCount: 2, canCollapse: false });
  assert.equal(ongoingSubtaskMoreLabel(fiveCollapsed.hiddenCount), '2개 더');

  const fiveExpanded = visibleOngoingSubtasks(['a', 'b', 'c', 'd', 'e'], true);
  assert.deepEqual(fiveExpanded, { shown: ['a', 'b', 'c', 'd', 'e'], hiddenCount: 0, canCollapse: true });
});

test('subtaskOwnWhenLabel: 따로 정한 날짜·시각만 표시 (오늘 14:00, 내일, 12/10 09:30, 이번 주 등), 위를 따르면 null', () => {
  const inherited = mkTask('s0', '따르는 하위', { parent_id: 'p1' });
  assert.equal(subtaskOwnWhenLabel(inherited, TODAY), null);

  assert.equal(subtaskOwnWhenLabel(mkTask('s1', '오늘 시각', { parent_id: 'p1', do_unit: 'day', do_date: TODAY, do_time: '14:00:00' }), TODAY), '오늘 14:00');
  assert.equal(subtaskOwnWhenLabel(mkTask('s2', '오늘만', { parent_id: 'p1', do_unit: 'day', do_date: TODAY }), TODAY), '오늘');
  assert.equal(subtaskOwnWhenLabel(mkTask('s3', '내일 시각', { parent_id: 'p1', do_unit: 'day', do_date: '2026-12-05', do_time: '09:30:00' }), TODAY), '내일 09:30');
  assert.equal(subtaskOwnWhenLabel(mkTask('s4', '다른 날', { parent_id: 'p1', do_unit: 'day', do_date: '2026-12-10', do_time: '15:00:00' }), TODAY), '12/10 15:00');
  assert.equal(subtaskOwnWhenLabel(mkTask('s5', '지난 날', { parent_id: 'p1', do_unit: 'day', do_date: '2026-12-03', do_time: '11:00:00' }), TODAY), '12/3 11:00');
  assert.equal(subtaskOwnWhenLabel(mkTask('s6', '이번 주', { parent_id: 'p1', do_unit: 'week', do_date: '2026-11-30' }), TODAY), '이번 주');
  assert.equal(subtaskOwnWhenLabel(mkTask('s7', '다음 주', { parent_id: 'p1', do_unit: 'week', do_date: '2026-12-07' }), TODAY), '다음 주');
  assert.equal(subtaskOwnWhenLabel(mkTask('s8', '12월', { parent_id: 'p1', do_unit: 'month', do_date: '2026-12-01' }), TODAY), '12월');
  assert.equal(subtaskOwnWhenLabel(mkTask('s9', '올해', { parent_id: 'p1', do_unit: 'year', do_date: '2026-01-01' }), TODAY), '2026년');
});

test('buildOngoingSubtaskCreateOps: 기존 task.put + inheritedPlacement 저장 명령을 만들고 빈 줄·제어문자·길이 제한을 처리한다', () => {
  const parent = mkTask('p1', '분기 보고서', { folder_id: 'f1', do_unit: 'week', do_date: '2026-11-30', ext: ogExt() });
  const existing = mkTask('c1', '자료 모으기', { parent_id: 'p1', sort_key: 'a0' });
  const s = mkStore([parent, existing]);

  assert.equal(buildOngoingSubtaskCreateOps(s, 'p1', '   \n\t  '), null, '빈 문자열은 저장하지 않음');

  const plan = buildOngoingSubtaskCreateOps(s, 'p1', '  초안\n쓰기\u0007  ', 1700000000000);
  assert.ok(plan);
  assert.equal(plan.title, '초안 쓰기');
  const putOp = plan.ops.find((op): op is Extract<TuOp, { kind: 'task.put' }> => op.kind === 'task.put');
  assert.ok(putOp, 'task.put op 생성');
  assert.equal(putOp.id, plan.id);
  assert.equal(putOp.row.parent_id, 'p1');
  assert.equal(putOp.row.title, '초안 쓰기');
  assert.equal(putOp.row.do_unit, 'none', '하위 기본 배치(위를 따름)');
  assert.equal(putOp.row.do_date, null);
  assert.equal(putOp.row.do_time, null);
  assert.equal(putOp.row.folder_id, null);
  assert.ok(putOp.row.sort_key > existing.sort_key, '기존 마지막 하위 뒤에 정렬');

  const tooLong = '가'.repeat(TU_TITLE_LIMIT + 50);
  assert.equal(Array.from(cleanSubtaskDraft(tooLong)).length, TU_TITLE_LIMIT);
});

test('shouldSubmitSubtaskKey: 한글 조합(IME) 중 Enter는 저장하지 않고, 조합 밖 일반 Enter만 저장한다', () => {
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter' }, true), false, 'composing ref true');
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', isComposing: true }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', nativeEvent: { isComposing: true } }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', keyCode: 229 }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', nativeEvent: { keyCode: 229 } }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', which: 229 }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Process' }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', shiftKey: true }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter', ctrlKey: true }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'a' }, false), false);
  assert.equal(shouldSubmitSubtaskKey({ key: 'Enter' }, false), true);
});

test('오늘 하는 중 칸(OngoingSection): 하위 3개까지 체크 줄 표시, 4개부터 n개 더, 따로 정한 시각 표시, 메타에서 하위 x/y 제거', () => {
  const parent = mkTask('p1', '분기 보고서', { folder_id: 'f1', do_unit: 'day', do_date: TODAY, do_time: '10:00:00', ext: ogExt() });
  const subs = [
    mkTask('c1', '자료 모으기', { parent_id: 'p1', sort_key: 'a', status: 'done' }),
    mkTask('c2', '초안 쓰기', { parent_id: 'p1', sort_key: 'b', do_unit: 'day', do_date: TODAY, do_time: '14:00:00' }),
    mkTask('c3', '검토 받기', { parent_id: 'p1', sort_key: 'c' }),
    mkTask('c4', '도표 다듬기', { parent_id: 'p1', sort_key: 'd' }),
    mkTask('c5', '최종 제출', { parent_id: 'p1', sort_key: 'e' }),
  ];
  const s = mkStore([parent, ...subs]);

  // 기본(접힘): 3개 + '2개 더'
  const collapsed = renderToStaticMarkup(React.createElement(OngoingSection, {
    store: s, tasks: [parent], folders, today: TODAY, writable: true, limit: 3,
  }));
  assert.equal((collapsed.match(/data-v4-ongoing="/g) ?? []).length, 1, '부모 하는 중 줄 1개');
  assert.equal((collapsed.match(/data-v4-ongoing-sub="/g) ?? []).length, 3, '하위는 3개까지 표시');
  assert.match(collapsed, /data-v4-ongoing-sub="c1" data-v4-done=""/);
  assert.match(collapsed, /aria-pressed="true" aria-label="끝내기 취소 · 자료 모으기"/);
  assert.match(collapsed, /aria-pressed="false" aria-label="끝내기 · 초안 쓰기"/);
  assert.match(collapsed, /data-v4-ongoing-sub-when="">오늘 14:00</);
  assert.doesNotMatch(collapsed, /도표 다듬기/);
  assert.match(collapsed, /data-v4-ongoing-sub-more="p1" aria-expanded="false">2개 더</);
  // 메타 줄에 '하위 1/5' 글자 없음
  const metaMatch = collapsed.match(/data-v4-ongoing-meta="">([^]*?)<\/span>/);
  assert.ok(metaMatch && !metaMatch[1].includes('하위 1/5'), '줄이 보이므로 메타에서 하위 x/y 제거');

  // 펼침: 5개 모두 + '접기 ▴'
  const expanded = renderToStaticMarkup(React.createElement(OngoingSection, {
    store: s, tasks: [parent], folders, today: TODAY, writable: true, limit: 3, initialExpandedSubs: ['p1'],
  }));
  assert.equal((expanded.match(/data-v4-ongoing-sub="/g) ?? []).length, 5, '펼치면 5개 모두 표시');
  assert.match(expanded, /도표 다듬기/);
  assert.match(expanded, /최종 제출/);
  assert.match(expanded, /data-v4-ongoing-sub-more="p1" aria-expanded="true">접기 ▴</);

  // PC 펼침 패널에서도 하위 체크 줄 표시
  const pcOpen = renderToStaticMarkup(React.createElement(PcOngoingSection, {
    store: s, tasks: [parent], folders, today: TODAY, initialOpen: true, initialWidth: 540,
  }));
  assert.equal((pcOpen.match(/data-v4-ongoing-sub="/g) ?? []).length, 3, 'PC 하는 중 패널에도 하위 3개 표시');
  assert.match(pcOpen, /data-v4-ongoing-sub-more="p1" aria-expanded="false">2개 더</);
});

test('하는 중 시트(OngoingSheet): 맨 위 전체 하위 목록 + n/m + + 하위 할 일 쓰기 줄, 타일 아래 큰 자세히 보기 줄, readOnly 보호', () => {
  const parent = mkTask('p1', '분기 보고서', { folder_id: 'f1', do_unit: 'week', do_date: '2026-11-30', ext: ogExt() });
  const subs = [
    mkTask('c1', '자료 모으기', { parent_id: 'p1', sort_key: 'a', status: 'done' }),
    mkTask('c2', '초안 쓰기', { parent_id: 'p1', sort_key: 'b', do_unit: 'day', do_date: TODAY, do_time: '14:00:00' }),
    mkTask('c3', '검토 받기', { parent_id: 'p1', sort_key: 'c' }),
    mkTask('c4', '최종 제출', { parent_id: 'p1', sort_key: 'd' }),
  ];
  const s = mkStore([parent, ...subs]);
  const row = rowsOf(s, [parent], folders, TODAY)[0];
  const actions = { moveWhen: noop, pickFolder: noop, remove: noop, openMenu: noop, openDetail: noop };

  const html = renderToStaticMarkup(React.createElement(OngoingSheet, {
    store: s, row, today: TODAY, writable: true, close: noop, record: noop, detail: noop, actions,
  }));

  // 시트에서는 4개 모두 표시 (3개 제한 없음)
  assert.equal((html.match(/data-v4-ongoing-sub="/g) ?? []).length, 4);
  assert.match(html, /data-v4-ongoing-sub-count="">1\/4</);
  assert.match(html, /data-v4-ongoing-sub-write=""[^]*?placeholder="\+ 하위 할 일"/);
  assert.ok(html.includes(ONGOING_DETAIL_SUB), '큰 자세히 보기 줄 부제 포함');

  // 하위가 0개여도 '+ 하위 할 일' 쓰기 줄이 보여야 함
  const emptyStore = mkStore([parent]);
  const emptyRow = rowsOf(emptyStore, [parent], folders, TODAY)[0];
  const emptyHtml = renderToStaticMarkup(React.createElement(OngoingSheet, {
    store: emptyStore, row: emptyRow, today: TODAY, writable: true, close: noop, record: noop, detail: noop, actions,
  }));
  assert.match(emptyHtml, /data-v4-ongoing-sheet-subs=""/);
  assert.doesNotMatch(emptyHtml, /data-v4-ongoing-sub-count/, '0개일 때는 n/m 숫자 생략');
  assert.match(emptyHtml, /placeholder="\+ 하위 할 일"/);

  // readOnly에서는 체크 버튼 비활성화 + 쓰기 줄 숨김
  const roStore = mkStore([parent, ...subs], { readOnly: true });
  const roRow = rowsOf(roStore, [parent], folders, TODAY)[0];
  const roHtml = renderToStaticMarkup(React.createElement(OngoingSheet, {
    store: roStore, row: roRow, today: TODAY, writable: true, close: noop, record: noop, detail: noop, actions,
  }));
  assert.doesNotMatch(roHtml, /data-v4-ongoing-sub-write/);
  assert.match(roHtml, /aria-label="끝내기 취소 · 자료 모으기" disabled=""/);
});

test('하위 체크·추가 시 기존 저장 명령(setDone / task.put)을 통해 진행 수(n/m)가 갱신된다', async () => {
  const parent = mkTask('p1', '분기 보고서', { folder_id: 'f1', ext: ogExt() });
  let tasks: TuTask[] = [
    parent,
    mkTask('c1', '자료 모으기', { parent_id: 'p1', sort_key: 'a', status: 'done' }),
    mkTask('c2', '초안 쓰기', { parent_id: 'p1', sort_key: 'b', status: 'open' }),
  ];
  const calls: { kind: string; payload: unknown }[] = [];
  const reactiveStore = mkStore(tasks, {
    getTasks: () => tasks,
    getTask: (id: string) => tasks.find(t => t.id === id),
    setDone: async (id: string, done: boolean, day: string) => {
      calls.push({ kind: 'setDone', payload: { id, done, day } });
      tasks = tasks.map(t => (t.id === id ? { ...t, status: done ? 'done' : 'open', done_on: done ? day : null } : t));
    },
    commitOps: async (ops: readonly TuOp[]) => {
      calls.push({ kind: 'commitOps', payload: ops });
      for (const op of ops) {
        if (op.kind === 'task.put') {
          tasks = [...tasks, mkTask(op.id, op.row.title, {
            parent_id: op.row.parent_id ?? null,
            folder_id: op.row.folder_id ?? null,
            do_unit: op.row.do_unit,
            do_date: op.row.do_date ?? null,
            do_time: op.row.do_time ?? null,
            sort_key: op.row.sort_key,
          })];
        }
      }
    },
  });

  // 초기: 1/2
  assert.equal(ongoingSubtaskProgress(ongoingSubtasks(reactiveStore.getTasks(), 'p1')).label, '1/2');

  // 체크 시 setDone 호출 -> 2/2
  await reactiveStore.setDone('c2', true, TODAY);
  assert.equal(ongoingSubtaskProgress(ongoingSubtasks(reactiveStore.getTasks(), 'p1')).label, '2/2');
  const rowAfterCheck = rowsOf(reactiveStore, [parent], folders, TODAY)[0];
  const sheetAfterCheck = renderToStaticMarkup(React.createElement(OngoingSheet, {
    store: reactiveStore, row: rowAfterCheck, today: TODAY, writable: true, close: noop, record: noop, detail: noop,
  }));
  assert.match(sheetAfterCheck, /data-v4-ongoing-sub-count="">2\/2</);

  // 새 하위 추가 -> task.put commitOps -> 2/3
  const plan = buildOngoingSubtaskCreateOps(reactiveStore, 'p1', '검토 받기');
  assert.ok(plan);
  await reactiveStore.commitOps(plan.ops);
  assert.equal(ongoingSubtaskProgress(ongoingSubtasks(reactiveStore.getTasks(), 'p1')).label, '2/3');
  const rowAfterAdd = rowsOf(reactiveStore, [parent], folders, TODAY)[0];
  const sheetAfterAdd = renderToStaticMarkup(React.createElement(OngoingSheet, {
    store: reactiveStore, row: rowAfterAdd, today: TODAY, writable: true, close: noop, record: noop, detail: noop,
  }));
  assert.match(sheetAfterAdd, /data-v4-ongoing-sub-count="">2\/3</);
  assert.match(sheetAfterAdd, /검토 받기/);
  assert.equal(calls[0].kind, 'setDone');
  assert.equal(calls[1].kind, 'commitOps');
});

test('일반 할 일 메뉴(LineMenuV4)는 기존 머리 자세히 › 링크 유지 (회귀 없음) + CSS 토큰·높이·순수 선택자 규칙 확인', () => {
  const normal = mkTask('t1', '일반 할 일', { do_unit: 'day', do_date: TODAY });
  const html = renderToStaticMarkup(React.createElement(LineMenuV4, {
    task: normal, choose: noop, when: noop, close: noop, today: TODAY, nextWeek: '2026-12-07', dayLabel: '12월 4일 금요일',
  }));
  assert.match(html, /data-v4-menu-meta="">[^]*?data-v4-detail="">자세히 ›<\/button>/);
  assert.doesNotMatch(html, /data-v4-menu-group="detail"/);

  const tmCss = fs.readFileSync(path.join(__dirname, 'TaskMenu.module.css'), 'utf8');
  assert.match(tmCss, /\.detailBig\.detailBig\s*\{[^}]*min-height:\s*52px/s, '자세히 보기 손가락 크기 높이 52px');

  const ogCss = fs.readFileSync(path.join(__dirname, 'Ongoing.module.css'), 'utf8');
  assert.match(ogCss, /data-v4-menu-kind="ongoing"\]\):has\(\.sheetSubs\)\s*\{\s*max-height:\s*86dvh;/, '하는 중 시트 높이 86dvh (CSS Modules 순수 선택자)');
  assert.match(ogCss, /\.subCheck > span\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;[^}]*border-radius:\s*5px/s, '하위 네모 체크 모양');
  assert.doesNotMatch(ogCss, /#[0-9a-fA-F]{3,8}|rgb\(|hsl\(/, '새 색 금지: 기존 --v4-* 토큰만 사용');
  assert.doesNotMatch(tmCss, /#[0-9a-fA-F]{3,8}|rgb\(|hsl\(/, '새 색 금지: 기존 --v4-* 토큰만 사용');
});
