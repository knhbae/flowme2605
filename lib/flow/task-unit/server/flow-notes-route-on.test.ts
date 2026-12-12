import assert from 'node:assert/strict';
import test from 'node:test';

test('notes GET stays hidden with either task-unit switch off, even in a write-enabled test build', async () => {
  // Module-scoped flag, isolated in this test process as in first-cut-qa.test.ts.
  process.env.NEXT_PUBLIC_FLOWME_FIRST_CUT_QA = 'on';
  const route = await import('../../../../app/api/alpha/flow-notes/route');
  const {FLOW_NOTES_WRITE} = await import('../flow/loopa');
  assert.equal(FLOW_NOTES_WRITE, true);
  for (const [tu, pub] of [['', 'enabled'], ['enabled', ''], ['', ''], ['enabled', 'enabled']]) {
    process.env.FLOWME_ALPHA_TU = tu;
    process.env.FLOWME_ALPHA_TU_PUBLIC = pub;
    const response = route.GET();
    const enabled = tu === 'enabled' && pub === 'enabled';
    assert.equal(response.status, enabled ? 405 : 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
    if (!enabled) assert.equal((await route.POST(new Request('http://localhost:3000/api/alpha/flow-notes', {method: 'POST'}))).status, 404);
  }
});
