import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from '../authoring/catalog-v62.json';
import type { CatalogItem } from '../authoring/catalog';
import { planToFlowDraft } from '../authoring/to-flow-draft';
import { exampleInfo } from './public-examples';
import { PUBLIC_PUT_KEY, keepPublicPut } from './public-put';
import { firstTask, introButton, phaseRows, publicPlan, publicTimeline, summaryLine, taskLabel, toggle } from './public-plan';
import { publicExampleRoute } from '../../../../components/flow/task-unit/flow-public/route';

const items = catalog as CatalogItem[];
const text = (id: string) => items.find((x) => x.id === id)!.text;
const today = '2026-11-24';
const plan = (id: string, anchorDate: string | null = null, on: string[] = []) => publicPlan(text(id), { today, anchorDate, on, picks: {} });
const rows = (id: string, anchorDate: string | null = null) => {
  const p = plan(id, anchorDate), tl = publicTimeline(p, anchorDate !== null, today);
  return { tl, line: tl.rows.map((r) => [r.num, r.when, r.rel, r.state, r.name].join('|')) };
};

test('before a date is put in: relative words only, no D-, 오늘, 지금 or 지남 (v4.1/4.2)', () => {
  const c01 = rows('C-01');
  assert.deepEqual(c01.line, ['1|3개월 전||none|취학통지서·예비소집 챙기기', '2|4~2주 전||none|생활 리듬과 준비물 챙기기', '3|1주 전~당일||none|입학 직전과 당일']);
  assert.deepEqual([c01.tl.start, c01.tl.end, c01.tl.todayAt, c01.tl.todayFirst, c01.tl.dated], [null, '입학식', -1, false, false]);
  const walk = rows('v6-walk3');
  assert.deepEqual(walk.line.map((l) => l.split('|')[1]), ['1~2주차', '3~4주차', '5~6주차']);
  assert.equal(walk.tl.start, '시작');
  assert.deepEqual(rows('C-21').line.map((l) => l.split('|')[1]), ['1월', '3월', '6월', '11월'], '매년: month order (mockup v4.1)');
  assert.deepEqual(rows('v6-move').line, ['1|||none|이삿짐 업체 고르고 계약하기', '2|||none|짐 정리와 주소·공과금 옮기기', '3|||none|이사 당일과 입주 직후'],
    '순서만: numbers only, "1단계 · " not repeated');
});

test('after a date is put in: real days, D- (not on a step that is over), 오늘, 지금 · 지남, and the date on the marks', () => {
  const c01 = rows('C-01', '2027-03-02');
  assert.deepEqual(c01.line, ['1|12/1~12/31|D-91|later|취학통지서·예비소집 챙기기', '2|2/2~2/22|D-28|later|생활 리듬과 준비물 챙기기', '3|2/23~3/2|D-7|later|입학 직전과 당일']);
  assert.deepEqual([c01.tl.end, c01.tl.todayAt], ['3/2 입학식', 0], '오늘 before the first step');
  const soon = rows('C-01', '2027-01-20');
  assert.equal(soon.line[0], '1|10/1~10/31||past|취학통지서·예비소집 챙기기', 'a step that is over has no D-');
  assert.equal(soon.tl.todayAt, 1);
  const during = rows('C-01', '2026-12-20');
  assert.ok(during.tl.rows.some((r) => r.state === 'now'), during.line.join('\n'));
  assert.equal(during.tl.todayAt, -1, '지금 on the step instead of a 오늘 mark');
  const walk = rows('v6-walk3', '2026-11-30');
  assert.deepEqual(walk.line[0], '1|11/30~12/13|1~2주차|later|가볍게 걷기 습관 들이기');
  assert.deepEqual([walk.tl.start, walk.tl.todayFirst, walk.tl.todayAt], ['11/30 시작', true, -1], 'a repeat starting after today: 오늘, then 11/30 시작');
  // 매년 once seen in the calendar (총괄 11/24): the coming month first, the months already past this year below as 내년.
  const car = rows('C-21', '2027-03-02');
  assert.deepEqual(car.line, ['1|11월||now|겨울철 한파 대비 점검하기', '2|1월|내년|later|보험 만기·자동차 검사 확인', '3|3월|내년|later|봄철 세차와 필터 점검하기',
    '4|6월|내년|later|장마·여름 대비 점검하기']);
  assert.deepEqual([car.tl.dated, car.tl.todayAt], [true, -1], '지금 on 11월, no separate 오늘 mark');
});

test('[선택] steps go to their own group, unnumbered; numbers and 오늘 count the steps everyone does', () => {
  const c01 = rows('C-01', '2027-03-02').tl;
  assert.deepEqual(c01.optional.map((r) => [r.num, r.name, r.optional]), [[null, '돌봄교실·방과후 신청할 때', true]]);
  assert.deepEqual(c01.rows.map((r) => r.num), [1, 2, 3]);
  // Turning it on puts its tasks in; the timeline does not move.
  const p = plan('C-01'), key = p.view.phases.find((x) => x.optional)!.optionKey;
  const on = plan('C-01', null, [...toggle({ on: [], picks: {} }, key).on]);
  assert.equal(on.model.taskCount, p.model.taskCount + 2);
  assert.deepEqual(publicTimeline(on, false, today).rows.map((r) => r.name), publicTimeline(p, false, today).rows.map((r) => r.name));
});

test('the button under the first screen names the date once it is in', () => {
  assert.equal(introButton(plan('C-01').view, false), '내 날짜로 보기');
  assert.equal(introButton(plan('C-01', '2027-03-02').view, true), '입학식 3/2 기준으로 보기');
  assert.equal(introButton(plan('v6-walk3', '2026-11-30').view, true), '11/30 시작으로 보기');
  assert.equal(introButton(plan('C-21').view, true), '내 달력에서 보기');
  assert.equal(introButton(plan('v6-move').view, false), '넣기 전에 보기');
});

test('summary, first task and task labels', () => {
  assert.equal(summaryLine(plan('C-01'), 142), '3개월 · 할 일 9개 · 해 본 사람 142명');
  assert.equal(summaryLine(plan('C-01'), 2), '3개월 · 할 일 9개', 'fewer than 3 people: not shown');
  assert.deepEqual(firstTask(plan('C-01', '2027-03-02').model), { when: '12월 1일(화)부터', title: '취학통지서 확인하고 예비소집 참석하기' });
  const last = (dated: boolean) => phaseRows(plan('C-01', '2027-03-02'), dated, '입학').find((r) => r.name === '입학 직전과 당일')!.tasks.map((t) => t.label);
  assert.deepEqual(last(false), ['입학 7일 전', '입학 전날', '입학 당일']);
  assert.deepEqual(last(true), ['2/23(화)', '3/1(월)', '3/2(화)']);
  const walk = phaseRows(plan('v6-walk3'), false, '').at(-1)!;
  assert.deepEqual(walk.tasks.map((t) => t.label), ['주 3회', '주 1회 · 선택']);
  assert.equal(walk.sub, '5~6주차 · 할 일 1개 · 선택 1개');
  const t = plan('C-01').full.phases[3].tasks[0];
  assert.equal(taskLabel(t, undefined, false, ''), 'D-7', 'no short word for the date: the plan word as written');
});

test('the put request is the plan as shown (the same planToFlowDraft as 계획 만들기)', () => {
  const p = plan('C-01', '2027-03-02');
  const request = planToFlowDraft(p.view);
  assert.equal(request.draft.steps.length, 9);
  assert.equal(request.choice.anchor, '2027-03-02');
});

test('dev route: only where the fixture route opens, a known example, a real date', () => {
  const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development' };
  const known = (id: string) => items.some((x) => x.id === id);
  assert.deepEqual(publicExampleRoute(env, 'C-01', { anchor: '2027-03-02', tried: '142' }, known), { id: 'C-01', anchor: '2027-03-02', tried: 142 });
  assert.deepEqual(publicExampleRoute(env, 'C-01', { anchor: '2027-3-2', tried: 'x' }, known), { id: 'C-01', anchor: null, tried: 0 });
  assert.equal(publicExampleRoute(env, 'nope', {}, known), null);
  assert.equal(publicExampleRoute(env, '../C-01', {}, known), null);
  for (const off of [{ FLOWME_ALPHA_TU_PUBLIC: undefined }, { FLOWME_ALPHA_TU_BACKEND: 'supabase' }, { FLOWME_ALPHA_STAGE: 'production' }, { FLOWME_ALPHA_HOSTING: 'oracle' }, { VERCEL_ENV: 'production' }])
    assert.equal(publicExampleRoute({ ...env, ...off }, 'C-01', {}, known), null, JSON.stringify(off));
});

test('page words: the four mockup examples keep theirs; any other example gets its one-liner and no invented count', () => {
  assert.deepEqual([exampleInfo(items.find((x) => x.id === 'C-01')!).check, exampleInfo(items.find((x) => x.id === 'C-21')!).check], ['학교별 확인 필요', '차량별 확인 필요']);
  const other = items.find((x) => !['C-01', 'v6-walk3', 'C-21', 'v6-move'].includes(x.id))!;
  const info = exampleInfo(other);
  assert.deepEqual([info.line, info.tried, info.check, info.cover], [other.desc, 0, '', null]);
  const kept: Record<string, string> = {};
  const put = keepPublicPut({ setItem: (k, v) => { kept[k] = v; } }, { id: 'C-01', anchorDate: '2027-03-02', selection: { on: ['p:x'], picks: {} }, request: { folderName: '입학 준비' } }, {}, 1);
  assert.deepEqual(JSON.parse(kept[PUBLIC_PUT_KEY]), put);
  assert.deepEqual(put, { v: 1, id: 'C-01', anchorDate: '2027-03-02', on: ['p:x'], picks: {}, folderName: '입학 준비', at: 1 });
});
