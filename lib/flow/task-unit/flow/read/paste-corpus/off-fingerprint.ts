// Fingerprints of what the reader gives with the new paste rules off (PASTE-RULES v1, 12/11): every corpus text and every
// read-bank text, read by readPlanText and placed by buildPreview. paste-rules-v2.test.ts compares them with
// off-snapshot.json, taken from next25 (5c8644c4) before the rules were written, so 'off' stays the reading it was.
// Regenerate only on purpose: tsx lib/flow/task-unit/flow/read/paste-corpus/off-fingerprint.ts --write
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readPlanText } from '../plan';
import { buildPreview } from '../preview';
import { loadBank } from '../read-bank.fixture';

const hash = (v: unknown) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24);

export function corpusTexts(): { id: string; text: string }[] {
  return fs.readdirSync(__dirname).filter(f => f.endsWith('.txt')).sort()
    .map(f => ({ id: f.replace(/\.txt$/, ''), text: fs.readFileSync(path.join(__dirname, f), 'utf8') }));
}

export function offFingerprints(): Record<string, string> {
  const out: Record<string, string> = {};
  const texts = [...corpusTexts().map(c => ({ id: `corpus/${c.id}`, text: c.text })), ...loadBank().items.map(b => ({ id: `bank/${b.id}`, text: b.text }))];
  for (const { id, text } of texts) {
    const plan = readPlanText(text);
    const dates: Record<string, string> = {};
    for (const m of plan.milestones) dates[m.key] = '2027-01-22';
    const pv = buildPreview(plan, { today: '2026-12-14', milestoneDates: dates });
    out[id] = `${hash(plan)}:${hash(pv)}`;
  }
  return out;
}

if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(__dirname, 'off-snapshot.json'), JSON.stringify(offFingerprints(), null, 1) + '\n', 'utf8');
  console.log('written');
}
