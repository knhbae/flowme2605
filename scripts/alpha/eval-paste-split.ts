// tsx scripts/alpha/eval-paste-split.ts                         (offline, no network)
// tsx scripts/alpha/eval-paste-split.ts --live fridge walk laundry
// Live uses the signed-in FlowMe endpoint. Set FLOWME_EVAL_ORIGIN (HTTPS) and
// FLOWME_EVAL_ACCESS_TOKEN in the environment. Each selected case can cost one call.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { maskContacts, readRanges, splitSentences } from '../../lib/flow/task-unit/flow/split-ai';
import cases from '../../lib/flow/task-unit/server/__fixtures__/split-ai-ko.json';

const samples = cases.map(({ id, text, expected, fallback = false }) => {
  const { sentences, cut } = splitSentences(text);
  assert(!cut && sentences.length >= 2 && readRanges(expected, sentences.length), id);
  assert.equal(fallback, sentences.length >= 3 && isDeepStrictEqual(expected, [[1, sentences.length]]), id);
  return { id, expected, fallback, body: { own: true, sentences: sentences.map(maskContacts) } };
});
assert.equal(new Set(samples.map(s => s.id)).size, samples.length);

async function main([mode, ...ids]: string[]) {
  if (mode === undefined) {
    for (const s of samples) console.log(s.id, JSON.stringify(s.expected), s.fallback ? '→ unsplit' : '');
    console.log(`Offline: ${samples.length} fixtures validated, 0 API calls. Model quality NOT_RUN.`);
    return;
  }
  const selected = ids.map(id => samples.find(s => s.id === id));
  if (mode !== '--live' || ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length || selected.includes(undefined)) {
    console.error('Use --live with 1–3 distinct fixture IDs.');
    process.exitCode = 1;
    return;
  }
  const origin = process.env.FLOWME_EVAL_ORIGIN;
  const token = process.env.FLOWME_EVAL_ACCESS_TOKEN;
  if (!origin || !URL.canParse(origin) || !origin.startsWith('https://') || new URL(origin).origin !== origin || !token) {
    console.error('Expected FLOWME_EVAL_ORIGIN (HTTPS origin only) and FLOWME_EVAL_ACCESS_TOKEN.');
    process.exitCode = 1;
    return;
  }

  for (const sample of selected) {
    assert(sample);
    const { id, expected, fallback, body } = sample;
    console.log(id, 'requesting');
    const response = await fetch(origin + '/api/alpha/paste-split', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      headers: { origin, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error(id, 'HTTP', response.status);
      process.exitCode = 1;
      return;
    }
    const reply = await response.json();
    // The endpoint also returns unsplit for malformed output. Never score that as a model match.
    if (reply?.ok === false && reply.reason === 'unsplit') {
      console.log(id, fallback ? 'EXPECTED FALLBACK (raw ranges unknown)' : 'MISS unsplit');
      if (!fallback) process.exitCode = 1;
      continue;
    }
    const ranges = reply?.ok === true && reply.draft === true && Array.isArray(reply.ranges)
      ? readRanges(reply.ranges, body.sentences.length) : null;
    if (!ranges) throw Error('No usable response');
    const match = !fallback && isDeepStrictEqual(ranges, expected);
    console.log(id, match ? 'MATCH' : 'MISS');
    if (!match) process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch(() => {
  console.error('Stopped. No usable response. No retry.');
  process.exitCode = 1;
});
