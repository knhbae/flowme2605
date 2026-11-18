import assert from 'node:assert/strict';
import test from 'node:test';
import { allowsBenchHeaders } from './bench-request';

test('bench accepts a loopback host with no forwarded client address', () => {
  for (const host of ['localhost', '127.0.0.1:3104']) {
    assert.equal(allowsBenchHeaders(new Headers({host})), true);
    assert.equal(allowsBenchHeaders(new Headers({host, 'x-forwarded-host':host, 'x-forwarded-proto':'http'})), true);
  }
});

test('bench denies every present forwarded client address, including empty and loopback values', () => {
  for (const value of ['', '127.0.0.1', '::1', '::ffff:127.0.0.1', '192.0.2.4', '::1, 127.0.0.1']) {
    assert.equal(allowsBenchHeaders(new Headers({host:'localhost', 'X-Forwarded-For':value})), false);
  }
});

test('bench still denies external hosts and forwarded origins', () => {
  const denied: HeadersInit[] = [
    {}, {host:'example.test'}, {host:'localhost', forwarded:'for=127.0.0.1'},
    {host:'localhost', 'x-forwarded-host':'example.test'}, {host:'localhost', 'x-forwarded-proto':'https'},
  ];
  for (const headers of denied) assert.equal(allowsBenchHeaders(new Headers(headers)), false);
});
