// flow-a1 (12/7) 옛 링크 호환: the eight drafts next14a issued in the 3rd evaluation, taken on three fixed choices, store
// exactly what the import code of 718e08f1 stored (flow-a1-old-links.golden.json; see flow-a1-old-links.fixture.ts).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { OLD_LINK_CHOICES, replayAll, replayOldLink } from './flow-a1-old-links.fixture';

const links = JSON.parse(readFileSync(join(__dirname, 'flow-a1-old-links.fixture.json'), 'utf8')) as Record<string, Record<string, unknown>>;
const goldenPath = join(__dirname, 'flow-a1-old-links.golden.json');

test('flow-a1 compat: 8 issued old links × 3 choices preserve 718e08f1 rows except series gating and D1 dates', () => {
  const now = replayAll(links);
  if (process.env.FLOW_A1_GOLDEN === 'write') writeFileSync(goldenPath, JSON.stringify(now, null, 1) + '\n');
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8')) as Record<string, unknown>;
  assert.equal(Object.keys(golden).length, Object.keys(links).length * Object.keys(OLD_LINK_CHOICES).length);
  // 날짜 미정 일정 보관 (Codex item6 r1 FIX 5; r5 rule 7, Codex r4 P1-11): while series writes are closed, a take whose
  // repeats count from an 이정표 is refused ('지금은 날짜 규칙이 있는 Flow를 받을 수 없어요'), dated or not, instead of storing
  // them as plain repeats or dateless one-off tasks as 718e08f1 did (no silent downgrade). F1 (주 3회 달리기 from 대회 날) is
  // the only such link; with the gate open it goes in as series, placed (the same repeat count as 718e08f1) or waiting.
  const seriesOff = new Set(['F1|near', 'F1|later', 'F1|undated']);
  // F6 and F7 are ordinary lists with no dates. Only a chosen start changes the three
  // date fields. Keep the historical fixture and compare every other field, including origin.
  const d1: Record<string, string[]> = {
    'F6|near': ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
    'F6|later': ['2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27'],
    'F7|near': ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'],
    'F7|later': ['2027-01-24', '2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28'],
  };
  for (const key of Object.keys(golden)) {
    if (d1[key]) {
      const before = golden[key] as { tasks: { do_date: string | null; first_date: string | null; do_unit: string }[] };
      assert.equal(before.tasks.length, d1[key].length, key);
      const tasks = before.tasks.map((t, i) => {
        assert.deepEqual([t.do_date, t.first_date, t.do_unit], [null, null, 'none'], key);
        return { ...t, do_date: d1[key][i], first_date: d1[key][i], do_unit: 'day' };
      });
      assert.deepEqual(now[key], { ...before, tasks }, key);
      continue;
    }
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
