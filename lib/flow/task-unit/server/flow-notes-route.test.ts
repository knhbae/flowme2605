import assert from 'node:assert/strict';
import test from 'node:test';
import * as route from '../../../../app/api/alpha/flow-notes/route';
import { FLOW_NOTES_WRITE } from '../flow/loopa';

test('the disabled notes endpoint gives the same empty response for GET and POST', async () => {
  assert.equal(FLOW_NOTES_WRITE, false);
  const url = 'http://localhost:3000/api/alpha/flow-notes';
  for (const response of [route.GET(), await route.POST(new Request(url, {method: 'POST'}))]) {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
  }
});
