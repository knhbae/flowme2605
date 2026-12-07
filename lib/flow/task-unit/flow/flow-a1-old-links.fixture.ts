/**
 * flow-a1 (12/7) compatibility replay: the eight link drafts that next14a really issued in the 3rd evaluation (Codex
 * eval-r3-20261206 b/flow/F*-link-payload.json, `draft` only; synthetic plans, no personal data) taken by the import code
 * on a fixed set of choices. flow-a1-old-links.golden.json holds what the import code of 718e08f1 stored for each — made
 * by `replayAll()` while every import-side file was byte-identical to 718e08f1 (FLOW_A1_GOLDEN=write in
 * flow-a1-compat.test.ts). flow-a1 changes only what an author writes for new links, so these must never change; item 6
 * (Codex r1 FIX 5) refuses one take while series writes are closed (flow-a1-compat.test.ts seriesOff).
 */
import { createImport } from '../server/flow-import';
import { blankRows, type Plan } from '../server/flow-state';
import { TuMemoryBackend } from '../server/memory-backend';
import type { FlowPublic, FlowPublicV14 } from './types';

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const STAMP = Date.UTC(2026, 11, 7, 3);

/** today · the anchor the receiver picks (null = 날짜 없이) · the 이정표 dates by key. */
export const OLD_LINK_CHOICES = {
  near: { today: '2026-12-01', anchor: '2026-12-14', anchors: { m1: '2026-12-14', m2: '2027-01-10', m3: '2027-02-01' } },
  later: { today: '2026-12-20', anchor: '2027-01-24', anchors: { m1: '2027-01-24', m2: '2027-02-20', m3: '2027-03-15' } },
  undated: { today: '2026-12-01', anchor: null, anchors: {} },
} as const;

type Choice = (typeof OLD_LINK_CHOICES)[keyof typeof OLD_LINK_CHOICES];

/** Ids are random per import: each distinct id becomes #n in order of first appearance, so two runs compare exactly. */
function stable(x: unknown): unknown {
  const seen = new Map<string, string>();
  const json = JSON.stringify(x).replace(/\b(?:[a-z]+-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, (id) => {
    if (!seen.has(id)) seen.set(id, '#' + (seen.size + 1));
    return seen.get(id)!;
  });
  return JSON.parse(json);
}

/** One import of `draft` with `choice`: the rows it makes (ids made stable), or the refusal it throws. series: the series gate. */
export function replayOldLink(draft: Record<string, unknown>, choice: Choice, series = false): unknown {
  const db = new TuMemoryBackend([OWNER], () => STAMP);
  const pub = { ...draft, flowId: 'flow-00000000-0000-4000-8000-0000000000a1', versionId: 'fver-00000000-0000-4000-8000-0000000000a1',
    number: 1, publishedAt: '2026-12-01T00:00:00Z' } as unknown as FlowPublicV14;
  const keys = Array.isArray(pub.anchors) ? pub.anchors.map((a) => a.key) : [];
  const anchors = Object.fromEntries(keys.map((k) => [k, (choice.anchors as Record<string, string>)[k] ?? null]));
  const take = { anchor: choice.anchor, ...(keys.length ? { anchors } : {}), selected: pub.steps.map((s) => s.id), past: {} };
  const s = db.flowSnapshot(OWNER);
  const p: Plan = { rows: blankRows(), removedDrafts: [], from: s.cursor, to: s.cursor, epoch: s.epoch, outcome: {}, publication: null };
  try {
    createImport(s, p, pub as unknown as FlowPublic, { choice: take, folderName: '받은 Flow', today: choice.today } as Parameters<typeof createImport>[3],
      new Date(STAMP).toISOString(), undefined, series);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  return stable(p.rows);
}

/** Every fixture draft × every choice, keyed "F3|near". */
export function replayAll(links: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [id, draft] of Object.entries(links)) {
    for (const [name, choice] of Object.entries(OLD_LINK_CHOICES)) out[id + '|' + name] = replayOldLink(draft, choice);
  }
  return out;
}
