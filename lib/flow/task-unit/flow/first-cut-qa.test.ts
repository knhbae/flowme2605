// 첫 판 QA (총괄 12/12): NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on turns the 첫 판 switches on together; only 'on' does. Off (unset)
// is asserted by each switch's own test (FOLLOW_MY_DATE, LINK_SAME_ADDRESS, FLOW_MAKER_HIDE, PASTE_SPLIT_AI … === false).
// This file runs in its own process, so the value is set before the modules load.
import assert from 'node:assert/strict';
import test from 'node:test';

test("'on' turns every 첫 판 switch on, including the maker's 별명 line", async () => {
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  const qa = await import('./first-cut-qa');
  const loopa = await import('./loopa');
  const follow = await import('./follow-sheet');
  const link = await import('./link-update');
  const split = await import('./split-ai');
  assert.equal(qa.FIRST_CUT_QA, true);
  assert.equal(qa.CHANGED_STEP_QA, false);
  assert.equal(loopa.FLOW_NOTE_PLACEHOLDER, '어디서 막혔나요? 뭘 바꿔 보니 어땠나요?');
  const { askDoneLabel } = await import('./ask-done');
  for (const count of [1, 3]) assert.equal(askDoneLabel({ count, last: '2026-12-12T16:00:00Z' }), '했어요 ' + count + '회 · 12/13');
  assert.deepEqual(
    [follow.FOLLOW_MY_DATE, loopa.FLOW_FOLLOW_COUNT, link.LINK_SAME_ADDRESS, loopa.FLOW_MAKER_HIDE, loopa.FLOW_NOTES_WRITE, loopa.FLOW_NOTES_PUBLIC,
      loopa.notesPublicOn(), split.PASTE_SPLIT_AI],
    [true, true, true, true, true, true, true, true]);
  assert.equal(loopa.LOOPA_CREATOR, true);
});

test('only the exact value, and never on Vercel or a production stage', async () => {
  const { firstCutQaAllowed } = await import('./first-cut-qa');
  const on = { NEXT_PUBLIC_FLOWME_FIRST_CUT_QA: 'on' };
  assert.equal(firstCutQaAllowed(on), true);
  for (const v of [undefined, '', 'ON', 'true', '1', 'on ']) assert.equal(firstCutQaAllowed({ NEXT_PUBLIC_FLOWME_FIRST_CUT_QA: v }), false, String(v));
  assert.equal(firstCutQaAllowed({ ...on, FLOWME_FIRST_CUT_QA_DENY: '1' }), false, 'next.config said Vercel or production');
  assert.equal(firstCutQaAllowed({ ...on, VERCEL: '1' }), false);
  assert.equal(firstCutQaAllowed({ ...on, VERCEL_ENV: 'preview' }), false);
  assert.equal(firstCutQaAllowed({ ...on, NEXT_PUBLIC_VERCEL_ENV: 'production' }), false);
  assert.equal(firstCutQaAllowed({ ...on, FLOWME_ALPHA_STAGE: 'production' }), false);
  assert.equal(firstCutQaAllowed({ ...on, FLOWME_ALPHA_STAGE: 'development', FLOWME_FIRST_CUT_QA_DENY: '' }), true);
});

test('a plain list follows the picked day in both the calendar and the imported folder', async () => {
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  const { withFollowStart } = await import('./follow-sheet');
  const { buildPublicV14Calendar } = await import('./public-v14');
  const { FLOW_FIRST_ANCHOR } = await import('./place-v14');
  const { planFlow } = await import('../server/flow-plan');
  const { blankRows } = await import('../server/flow-state');
  const flow: import('./types').FlowPublic = {
    flowId: 'flow-test', versionId: 'version-test', number: 1, publishedAt: '2026-12-11T00:00:00Z',
    title: '여행 준비', summary: '', authorLabel: '', anchor: 'first', source: { kind: 'mine', label: '', url: '' },
    steps: ['여권 확인', '환전 준비'].map((title, i) => ({ id: 'step-' + i, title, description: '', completion: '', sourceUrl: '',
      caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null })),
  };
  const today = '2026-12-11', start = '2026-12-14';
  const take = (anchor: string | null) => planFlow({
    ...blankRows(), dayMemos: [], state: 'moved', epoch: 1, cursor: 0, repeatableFlows: [],
  }, {
    kind: 'import.create', epoch: 1, requestId: 'request', flowId: flow.flowId, versionId: flow.versionId, today, folderName: flow.title,
    choice: { anchor, selected: flow.steps.map(s => s.id), past: {} },
  }, flow, Date.parse(flow.publishedAt)).rows.tasks;
  const calendar = buildPublicV14Calendar(withFollowStart(flow), { [FLOW_FIRST_ANCHOR]: start }, today);
  assert.equal(calendar.eventCount, 2);
  assert.match(calendar.text, /DTSTART;VALUE=DATE:20261214/);
  assert.match(calendar.text, /DTSTART;VALUE=DATE:20261215/);
  assert.deepEqual(take(start).map(t => [t.title, t.do_date]), [['여권 확인', '2026-12-14'], ['환전 준비', '2026-12-15']]);
  assert.deepEqual(take(null).map(t => t.do_date), [null, null]);
  assert.deepEqual(flow.steps.map(s => s.when.unit), ['none', 'none']);
  assert.equal(withFollowStart(flow, false), flow);
  const mixed = structuredClone(flow);
  mixed.steps[0].when.unit = 'day';
  assert.equal(withFollowStart(mixed), mixed);
  const named = { ...flow, anchors: [{ key: 'm1', label: '기준 날' }] };
  assert.equal(withFollowStart(named), named);
});

test('a follow sheet on a sectioned Flow without a named milestone agrees with the receiving server', async () => {
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  const { buildPublicV14Calendar, buildPublicV14View } = await import('./public-v14');
  const { planFlow } = await import('../server/flow-plan');
  const { blankRows } = await import('../server/flow-state');
  const today = '2026-12-12', start = '2026-12-30';
  const flow: import('./types').FlowPublicV14 = {
    flowId: 'flow-test', versionId: 'version-test', number: 1, publishedAt: '2026-12-12T00:00:00Z',
    title: '여행', summary: '', authorLabel: '', anchor: 'last', source: { kind: 'mine', label: '', url: '' },
    sections: [{ key: 'sec', label: '준비', anchorKey: null }],
    steps: ['환전', '짐 싸기'].map((title, i) => ({ id: 'step-' + i, title, sectionKey: 'sec', description: '', completion: '',
      sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: null, dueOffset: null, subchecks: [], repeat: null })),
  };
  const view = buildPublicV14View(flow, { default: start }, today, undefined, { followDates: true });
  const dates = view.groups.flatMap(g => g.steps.map(s => s.date));
  assert.deepEqual(dates, [start, '2026-12-31']);
  const cal = buildPublicV14Calendar(flow, { default: start }, today, { followDates: true });
  assert.equal(cal.eventCount, 2);
  const plan = planFlow({ ...blankRows(), dayMemos: [], state: 'moved', epoch: 1, cursor: 0, repeatableFlows: [] }, {
    kind: 'import.create', epoch: 1, requestId: 'take', flowId: flow.flowId, versionId: flow.versionId, today, folderName: flow.title,
    choice: view.choice,
  }, flow as import('./types').FlowPublic, Date.parse(flow.publishedAt));
  assert.deepEqual(plan.rows.tasks.map(t => t.do_date), dates);
});
