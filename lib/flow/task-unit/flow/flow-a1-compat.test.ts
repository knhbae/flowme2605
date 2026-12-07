// flow-a1 (12/7) 옛 링크 호환: the eight drafts next14a issued in the 3rd evaluation, taken on three fixed choices, store
// exactly what the import code of 718e08f1 stored (flow-a1-old-links.golden.json; see flow-a1-old-links.fixture.ts).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { OLD_LINK_CHOICES, replayAll, replayOldLink } from './flow-a1-old-links.fixture';

const links = JSON.parse(readFileSync(join(__dirname, 'flow-a1-old-links.fixture.json'), 'utf8')) as Record<string, Record<string, unknown>>;
const goldenPath = join(__dirname, 'flow-a1-old-links.golden.json');

test('flow-a1 compat: 8 issued old links × 3 choices import exactly as 718e08f1 stored them', () => {
  const now = replayAll(links);
  if (process.env.FLOW_A1_GOLDEN === 'write') writeFileSync(goldenPath, JSON.stringify(now, null, 1) + '\n');
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as Record<string, unknown>;
  assert.equal(Object.keys(golden).length, Object.keys(links).length * Object.keys(OLD_LINK_CHOICES).length);
  // 날짜 미정 일정 보관 (Codex item6 r1 FIX 5; r5 rule 7, Codex r4 P1-11): while series writes are closed, a take whose
  // repeats count from an 이정표 is refused ('지금은 날짜 규칙이 있는 Flow를 받을 수 없어요'), dated or not, instead of storing
  // them as plain repeats or dateless one-off tasks as 718e08f1 did (no silent downgrade). F1 (주 3회 달리기 from 대회 날) is
  // the only such link; with the gate open it goes in as series, placed (the same repeat count as 718e08f1) or waiting.
  const seriesOff = new Set(['F1|near', 'F1|later', 'F1|undated']);
  for (const key of Object.keys(golden)) {
    if (!seriesOff.has(key)) { assert.deepEqual(now[key], golden[key], key); continue; }
    assert.deepEqual(now[key], { refused: 'series-off' }, key);
    const [id, name] = key.split('|') as [string, keyof typeof OLD_LINK_CHOICES];
    const open = replayOldLink(links[id], OLD_LINK_CHOICES[name], true) as { anchorSeries?: unknown[]; repeats?: unknown[] };
    const was = (golden[key] as { repeats?: unknown[] }).repeats?.length ?? 0;
    assert.ok((open.anchorSeries?.length ?? 0) > 0 && (open.repeats?.length ?? 0) === was, key + ': open, the repeats go in as series');
  }
  // The replay is not empty: most takes make rows, and the refusals are the same refusals.
  const made = Object.values(golden).filter((r) => r && typeof r === 'object' && !('refused' in r)).length;
  assert.ok(made >= 16, 'takes that made rows: ' + made);
});
