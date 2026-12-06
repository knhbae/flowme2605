// flow-a1 (12/7) 옛 링크 호환: the eight drafts next14a issued in the 3rd evaluation, taken on three fixed choices, store
// exactly what the import code of 718e08f1 stored (flow-a1-old-links.golden.json; see flow-a1-old-links.fixture.ts).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { OLD_LINK_CHOICES, replayAll } from './flow-a1-old-links.fixture';

const links = JSON.parse(readFileSync(join(__dirname, 'flow-a1-old-links.fixture.json'), 'utf8')) as Record<string, Record<string, unknown>>;
const goldenPath = join(__dirname, 'flow-a1-old-links.golden.json');

test('flow-a1 compat: 8 issued old links × 3 choices import exactly as 718e08f1 stored them', () => {
  const now = replayAll(links);
  if (process.env.FLOW_A1_GOLDEN === 'write') writeFileSync(goldenPath, JSON.stringify(now, null, 1) + '\n');
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as Record<string, unknown>;
  assert.equal(Object.keys(golden).length, Object.keys(links).length * Object.keys(OLD_LINK_CHOICES).length);
  for (const key of Object.keys(golden)) assert.deepEqual(now[key], golden[key], key);
  // The replay is not empty: most takes make rows, and the refusals are the same refusals.
  const made = Object.values(golden).filter((r) => r && typeof r === 'object' && !('refused' in r)).length;
  assert.ok(made >= 16, 'takes that made rows: ' + made);
});
