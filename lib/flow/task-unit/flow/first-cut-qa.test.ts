// 첫 판 QA (총괄 12/12): NEXT_PUBLIC_FLOWME_FIRST_CUT_QA=on turns the 첫 판 switches on together; only 'on' does. Off (unset)
// is asserted by each switch's own test (FOLLOW_MY_DATE, LINK_SAME_ADDRESS, FLOW_MAKER_HIDE, PASTE_SPLIT_AI … === false).
// This file runs in its own process, so the value is set before the modules load.
import assert from 'node:assert/strict';
import test from 'node:test';

test("'on' turns every 첫 판 switch on; the maker's 별명 line (LOOPA_CREATOR) stays as it was", async () => {
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  const qa = await import('./first-cut-qa');
  const loopa = await import('./loopa');
  const follow = await import('./follow-sheet');
  const link = await import('./link-update');
  const split = await import('./split-ai');
  assert.equal(qa.FIRST_CUT_QA, true);
  assert.deepEqual(
    [follow.FOLLOW_MY_DATE, loopa.FLOW_FOLLOW_COUNT, link.LINK_SAME_ADDRESS, loopa.FLOW_MAKER_HIDE, loopa.FLOW_NOTES_WRITE, loopa.FLOW_NOTES_PUBLIC,
      loopa.notesPublicOn(), split.PASTE_SPLIT_AI],
    [true, true, true, true, true, true, true, true]);
  assert.equal(loopa.LOOPA_CREATOR, false);
});

test('only the exact value: anything else is off', async () => {
  const fs = await import('node:fs'), path = await import('node:path');
  const src = fs.readFileSync(path.join(__dirname, 'first-cut-qa.ts'), 'utf8');
  assert.match(src, /export const FIRST_CUT_QA: boolean = process\.env\.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA === 'on';/);
});
