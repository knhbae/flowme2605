// F6 할 일에서 Flow 보내기 (12/5; mockup style-mockup/flow-task-send-v2.html, user option A 12/4): the task send in
// FlowSendSheet (task mode), the scope question of an imported Flow's task, the folder send's 끝낸 일 switches, the ⋯ menu
// row, the 자세히 button, and the preview gate.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowSendOrigin, FolderToFlowInput } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import type { TaskSendTask, TaskToFlowOptions } from '../../../../lib/flow/task-unit/flow/task-to-flow';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

const req = createRequire(__filename);
const cssProxy: Record<string, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
);
req.extensions['.css'] = m => { m.exports = cssProxy; };
Object.assign(globalThis, { React });
const { FlowSendSheet } = req('./FlowSendSheet') as typeof import('./FlowSendSheet');
const { LineMenuV4 } = req('../today/LineMenu') as typeof import('../today/LineMenu');

const HOME = 'folder-home-5a5a';
let order = 0;
function mk(id: string, title: string, extra: Partial<TaskSendTask> = {}): TaskSendTask {
  order += 1;
  return {
    id, folder_id: HOME, parent_id: null, title, memo: null, sort_key: `k${String(order).padStart(4, '0')}`,
    do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null, status: 'open',
    ...extra,
  };
}
/** The mockup's example (its weekdays were made up; the real ones are 11/30 월 · 12/6 일): '이사 준비' 이번 주 · 마감 12/20, 하위 4개. */
function moveTasks(top: Partial<TaskSendTask> = {}): TaskSendTask[] {
  return [
    mk('task-move', '이사 준비', { do_unit: 'week', do_date: '2026-11-30', due_date: '2026-12-20', ...top }),
    mk('sub-see', '집 보기', { parent_id: 'task-move', do_unit: 'day', do_date: '2026-11-30', status: 'done' }),
    mk('sub-quote', '견적 받기', { parent_id: 'task-move', do_unit: 'day', do_date: '2026-12-06', do_time: '10:30:00', memo: '업체 010-1111-2222' }),
    mk('sub-report', '전입 신고', { parent_id: 'task-move', do_unit: 'day', do_date: '2026-12-12' }),
    mk('sub-list', '짐 목록', { parent_id: 'task-move' }),
    mk('task-milk', '우유 사기', { do_unit: 'day', do_date: '2026-12-04' }),
  ];
}
const origin: FlowSendOrigin = { folderId: HOME, undone: false, items: [], flow: { title: '이사', steps: [] } };

function renderTask(tasks: TaskSendTask[], opts: {
  initialTaskOptions?: TaskToFlowOptions; imports?: FlowSendOrigin[]; askScope?: boolean;
  initialSubSheet?: import('./FlowSendSheet').FlowSendSubSheet; taskId?: string;
} = {}) {
  return renderToStaticMarkup(React.createElement(FlowSendSheet, {
    taskId: opts.taskId ?? 'task-move', tasks, imports: opts.imports, askScope: opts.askScope,
    folder: { id: HOME, title: '집' }, close: () => {}, initialTaskOptions: opts.initialTaskOptions, initialSubSheet: opts.initialSubSheet,
  })).replace(/<!-- -->/g, '');
}
const tag = (html: string, attr: string) => html.match(new RegExp('<[^>]*' + attr + '[^>]*>'))?.[0] ?? '';
const between = (html: string, from: string, to?: string) => {
  const a = html.indexOf(from);
  if (a < 0) return '';
  const b = to ? html.indexOf(to, a + from.length) : -1;
  return b < 0 ? html.slice(a) : html.slice(a, b);
};

test('시트 첫 화면 (mockup ②): 부제, 한 줄 안내, 끝낸 하위 줄, 기준 날 칩 2개, 날짜 있는 단계 3 + 날짜 없음 1, 줄마다 스위치', () => {
  const html = renderTask(moveTasks());
  assert.match(html, /data-flow-send-mode="task"/);
  assert.match(html, /data-flow-send-shape="dates"/);
  assert.ok(html.includes('할 일에서 만든 Flow · 단계 <b data-flow-send-total="">4개</b>'), 'subtitle');
  assert.ok(html.includes('내 날짜·시각·메모는 빠지고, 끝낸 일은 안 끝낸 상태로 들어가요.'), 'one safe line');
  assert.ok(html.includes('끝낸 하위 1개(집 보기)도 단계로 들어가요'), 'done line');
  assert.ok(tag(html, 'data-flow-send-basis="due"').includes('aria-pressed="true"'));
  assert.ok(html.includes('>마감 12/20</button>') && html.includes('>날짜 없이</button>'));
  assert.ok(html.includes('날짜 있는 단계 3<span>마감 기준 · 줄마다 켜고 끄기</span>'));
  assert.ok(html.includes('날짜 없음 1<span>맨 아래 구역에 놓여요</span>'));
  const see = between(html, 'data-flow-send-row="sub-see"', '</button>');
  assert.ok(tag(html, 'data-flow-send-row="sub-see"').includes('aria-checked="true"') && see.includes('>끝냄<') && see.includes('>D-20<') && see.includes('11/30 월 · 안 끝낸 상태로 들어가요'), see);
  const quote = between(html, 'data-flow-send-row="sub-quote"', '</button>');
  assert.ok(quote.includes('>D-14<') && quote.includes('12/6 일 · 시각(10:30) 빼고 나가요'), quote);
  assert.ok(between(html, 'data-flow-send-row="sub-list"', '</button>').includes('날짜 없는 단계로 들어가요'));
  assert.equal(html.includes('우유 사기'), false, 'another task is not read');
  // the same buttons as the folder send: link (곧 열려요), 계획 글 복사, 다른 방법
  assert.ok(tag(html, 'data-flow-send-link-btn').includes('disabled'));
  assert.ok(html.includes('링크 만들기 (단계 4개 · 검색 비노출)'));
  assert.ok(!tag(html, 'data-flow-send-copy-btn').includes('disabled'));
  // the receiver preview is built from the draft only: gaps, no real day, time or memo
  const preview = between(html, 'data-flow-send-receiver-preview');
  assert.ok(preview.includes('마감 20일 전') && preview.includes('단계 <b>4개</b>'), preview);
  for (const w of ['12/20', '11/30', '12/6', '10:30', '010-1111-2222', '끝냄']) assert.equal(preview.includes(w), false, w);
});

test('날짜 없이 (③-나) · 시작 날 (③-가) · 끝낸 줄 끄기 (④) · 빈 할 일', () => {
  const none = renderTask(moveTasks(), { initialTaskOptions: { basis: 'none' } });
  assert.ok(tag(none, 'data-flow-send-basis="none"').includes('aria-pressed="true"'));
  assert.ok(none.includes('순서대로 단계 4') && none.includes('>순서 1<') && none.includes('>순서 4<'));
  assert.ok(between(none, 'data-flow-send-row="sub-quote"', '</button>').includes('날짜·시각(10:30) 빼고 나가요'));

  const start = renderTask(moveTasks({ due_date: null, do_unit: 'none', do_date: null }));
  assert.ok(start.includes('>시작 날 11/30</button>') && start.includes('>당일<') && start.includes('>6일 뒤<') && start.includes('>12일 뒤<'));
  assert.ok(start.includes('시작 날 기준 · 줄마다 켜고 끄기'));

  const off = renderTask(moveTasks(), { initialTaskOptions: { rowsOff: ['sub-see'] } });
  assert.ok(tag(off, 'data-flow-send-row="sub-see"').includes('aria-checked="false"'));
  assert.equal(off.includes('data-flow-send-done-line'), false, 'no done line when the done row is off');
  assert.ok(off.includes('단계 <b data-flow-send-total="">3개</b>'));

  const empty = renderTask([mk('task-move', '이사 준비')]);
  assert.match(empty, /data-flow-send-shape="empty"/);
  assert.ok(empty.includes('보낼 하위 할 일이 없어요'));
  assert.ok(tag(empty, 'data-flow-send-copy-btn').includes('disabled'));

  const more = renderTask(moveTasks(), { initialSubSheet: 'more' });
  assert.ok(more.includes('이사 준비 · 보낼 단계 4개 · 날짜·시각·메모 제외'), 'the same 다른 방법 sheet');
});

test('가져온 Flow의 할 일 (mockup ⑤): 먼저 범위를 묻고, 이 할 일만 보내면 출처 띠', () => {
  const ask = renderTask(moveTasks(), { imports: [origin], askScope: true });
  assert.match(ask, /data-flow-send-scope=""/);
  assert.ok(ask.includes('‘이사’ Flow에서 가져온 할 일이에요'));
  assert.ok(ask.includes('‘이사 준비’ 할 일의 하위 4개만 따로 보낼지 골라 주세요.'));
  assert.ok(ask.includes('>폴더 전체 보내기</button>') && ask.includes('>이 할 일만 보내기</button>'));
  const only = renderTask(moveTasks(), { imports: [origin] });
  assert.ok(only.includes('‘이사’ Flow 일부'), 'origin bar');
  assert.equal(renderTask(moveTasks()).includes('Flow 일부'), false);
});

test('폴더 보내기 (option A): 끝낸 일에 끝냄 꼬리표와 줄 스위치, 안내 한 줄', () => {
  const F = 'folder-trip-1b1b';
  const own: FolderToFlowInput = {
    folder: { id: F, title: '여행' },
    tasks: [mk('t1', '항공권 사기', { folder_id: F, do_unit: 'day', do_date: '2027-03-01', status: 'done' }), mk('t2', '짐 싸기', { folder_id: F, do_unit: 'day', do_date: '2027-03-02' })],
  };
  const html = renderToStaticMarkup(React.createElement(FlowSendSheet, { folder: own.folder, tasks: own.tasks, close: () => {} })).replace(/<!-- -->/g, '');
  assert.ok(html.includes('끝낸 일 1개도 안 끝낸 상태로 들어가요 · 줄마다 끌 수 있어요'));
  const row = between(html, 'data-flow-send-row="t1"', '</button>');
  assert.ok(tag(html, 'data-flow-send-row="t1"').includes('aria-checked="true"') && row.includes('>끝냄<'), row);
  assert.equal(html.includes('data-flow-send-done-section'), false, 'an own folder lists every row above already');

  // A folder taken from a Flow: an original step that is done is not in '내가 쓰거나 고친 일', so it gets its own switch.
  const run: FlowSendOrigin = {
    folderId: F, undone: false, items: [{ id: 't1', kind: 'task', stepId: 's1', createdSeq: 1 }, { id: 't2', kind: 'task', stepId: 's2', createdSeq: 2 }],
    flow: { title: '여행', steps: [
      { id: 's1', title: '항공권 사기', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
      { id: 's2', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', subchecks: [] },
    ] },
  };
  const taken = renderToStaticMarkup(React.createElement(FlowSendSheet, { folder: own.folder, tasks: own.tasks, imports: [run], close: () => {} })).replace(/<!-- -->/g, '');
  const done = between(taken, 'data-flow-send-done-section');
  assert.ok(done.includes('끝낸 일 1<span>안 끝낸 상태로 들어가요 · 줄마다 끄기</span>') && done.includes('data-flow-send-row="t1"'), done);
});

test('⋯ 메뉴 (mockup ①): 하위 있는 할 일에만 폴더로 만들기 바로 아래 Flow로 보내기', () => {
  const TODAY = '2026-12-04';
  const t = { id: 'task-move', parent_id: null, folder_id: 'f', title: '이사 준비', sort_key: 'a', groups: {}, ext: {}, delete_batch: null,
    do_unit: 'week', do_date: '2026-11-30', do_time: null, memo: null, status: 'open', percent: 0, done_on: null, due_date: '2026-12-20',
    wait_since: null, first_date: null, postpone_count: 0, moved_by_hand: false, notify_off: false, repeat_from: null, origin: null,
    own_values: null, seq: 1, created_at: '', updated_at: '', deleted_at: null } as unknown as TuTask;
  const base = { task: t, choose: () => {}, when: () => {}, close: () => {}, today: TODAY, nextWeek: '2026-12-07', dayLabel: '이번 주' };
  const rows = (html: string) => [...html.matchAll(/data-v4-menu-row="([^"]+)"/g)].map(m => m[1]);
  const withRow = renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, flowSend: 4 }));
  const keys = rows(withRow);
  assert.equal(keys[keys.indexOf('folder') + 1], 'flow-send', keys.join());
  assert.ok(withRow.includes('Flow로 보내기') && withRow.includes('하위 할 일 4개를 단계로 묶어 보내요'));
  assert.equal(rows(renderToStaticMarkup(React.createElement(LineMenuV4, base))).includes('flow-send'), false, 'hidden without 하위 할 일');
  assert.equal(rows(renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, flowSend: 0 }))).includes('flow-send'), false);
  // an imported Flow's task has no 폴더로 만들기 but still sends
  assert.ok(rows(renderToStaticMarkup(React.createElement(LineMenuV4, { ...base, imported: true, flowSend: 2 }))).includes('flow-send'));
});

test('입구와 게이트 (source): preview · V14_UI · Flow 연결 · 하위 있는 위 할 일만, 시트는 열 때만 불러옴', () => {
  const root = path.resolve(__dirname, '../../../..');
  const actions = fs.readFileSync(path.join(root, 'components/flow/task-unit/actions/TaskActions.tsx'), 'utf8');
  assert.match(actions, /const LazyFlowSendSheet = lazy\(\(\) => import\('\.\.\/flows\/FlowSendSheet'\)\);/);
  assert.ok(actions.includes("if(!preview || !V14_UI || !flows || store.readOnly)return 0;"), 'preview accounts with V14_UI and Flow access only');
  assert.ok(actions.includes('row.parent_id || row.repeat_from)return 0;'), 'never a 하위 할 일 or a repeat task');
  assert.ok(actions.includes('flowSend={flowSendCount(task.id)||null}'), 'the ⋯ menu row');
  assert.ok(actions.includes('setFlowSend({id,ask:!!folder?.source})'), 'a task of a Flow folder asks first');
  assert.doesNotMatch(actions, /from\s+['"][^'"]*(task-to-flow|folder-to-flow|FlowSendSheet)['"]/, 'nothing of the send on the first load');
  const detail = fs.readFileSync(path.join(root, 'components/flow/task-unit/today/TaskDetail.tsx'), 'utf8');
  assert.ok(detail.includes('{root && !!actions?.flowSendCount?.(taskId) && ('), '자세히: only when the same gate offers it');
  // the first load still reaches neither builder (G-02, as FlowSendSheet.test checks for folder-to-flow)
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      if (/\.css$/.test(m[1])) continue;
      const b = path.resolve(path.dirname(file), m[1]);
      const next = [b, b + '.ts', b + '.tsx', path.join(b, 'index.ts'), path.join(b, 'index.tsx')].find(c => fs.existsSync(c) && fs.statSync(c).isFile());
      if (next) walk(next);
    }
  };
  walk(path.join(root, 'components/flow/task-unit/TuApp.tsx'));
  const files = [...seen].map(f => path.relative(root, f).split(path.sep).join('/'));
  assert.equal(files.includes('lib/flow/task-unit/flow/task-to-flow.ts'), false);
  assert.equal(files.includes('components/flow/task-unit/flows/FlowSendSheet.tsx'), false);
});
