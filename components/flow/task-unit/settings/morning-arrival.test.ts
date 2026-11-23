import test from 'node:test';
import assert from 'node:assert/strict';
import { takeMorningArrival } from './morning-arrival';

test('opened from the morning summary: true once, and "from" leaves the address', () => {
  const calls: string[] = [];
  const hist = { state: { k: 1 }, replaceState: (_s: unknown, _t: string, url?: string | URL | null) => { calls.push(String(url)); } } as Pick<History, 'replaceState' | 'state'>;
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha?from=morning&task=t1#x' }, hist), true);
  assert.deepEqual(calls, ['/alpha?task=t1#x']);
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha' }, hist), false);
  assert.equal(takeMorningArrival({ href: 'https://alpha.example/alpha?from=other' }, hist), false);
  assert.equal(calls.length, 1);
});
