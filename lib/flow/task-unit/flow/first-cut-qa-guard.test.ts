// 첫 판 QA guard (총괄 12/12): a Vercel build with NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on still has every 첫 판 switch off.
// next.config.ts writes FLOWME_FIRST_CUT_QA_DENY into the build (server and browser); here its value is checked as the
// build would compute it, and the switches with that value. Runs in its own process: the values are set before loading.
import assert from 'node:assert/strict';
import test from 'node:test';

test('a Vercel build: next.config denies, and the switches stay off with QA on', async () => {
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  process.env.NEXT_PUBLIC_FLOWME_CHANGED_STEP_QA = 'on';
  process.env.VERCEL = '1';
  const config = (await import('../../../../next.config')).default as { env?: Record<string, string> };
  assert.equal(config.env?.FLOWME_FIRST_CUT_QA_DENY, '1');
  // As the browser code sees it: only the written-in names (VERCEL is not one of them).
  const { firstCutQaAllowed, CHANGED_STEP_QA } = await import('./first-cut-qa');
  assert.equal(CHANGED_STEP_QA, false);
  assert.equal(firstCutQaAllowed({ NEXT_PUBLIC_FLOWME_FIRST_CUT_QA: 'on', FLOWME_FIRST_CUT_QA_DENY: config.env!.FLOWME_FIRST_CUT_QA_DENY }), false);
  const loopa = await import('./loopa'), follow = await import('./follow-sheet'), link = await import('./link-update'), split = await import('./split-ai');
  assert.deepEqual([follow.FOLLOW_MY_DATE, loopa.FLOW_FOLLOW_COUNT, link.LINK_SAME_ADDRESS, loopa.FLOW_MAKER_HIDE, loopa.FLOW_NOTES_WRITE,
    loopa.FLOW_NOTES_PUBLIC, split.PASTE_SPLIT_AI], [false, false, false, false, false, false, false]);
});

test('next.config: a production stage denies too; a local QA build does not', () => {
  const deny = (env: Record<string, string | undefined>) => env.VERCEL || env.VERCEL_ENV || env.FLOWME_ALPHA_STAGE === 'production' ? '1' : '';
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../../next.config.ts'), 'utf8') as string;
  assert.match(src, /FLOWME_FIRST_CUT_QA_DENY: process\.env\.VERCEL \|\| process\.env\.VERCEL_ENV \|\| process\.env\.FLOWME_ALPHA_STAGE === 'production' \? '1' : '',/);
  assert.equal(deny({ FLOWME_ALPHA_STAGE: 'production' }), '1');
  assert.equal(deny({ VERCEL_ENV: 'production' }), '1');
  assert.equal(deny({ FLOWME_ALPHA_STAGE: 'development' }), '');
});
