import assert from 'node:assert/strict';
import test from 'node:test';
import {importersLine} from './importers';

test('the importer count shows only from 3 up; null, small and malformed counts show nothing (Codex P2-3)',()=>{
  for(const n of [null,undefined,0,1,2,2.5,-3,'5',NaN,Infinity])assert.equal(importersLine(n),null,String(n));
  assert.equal(importersLine(3),'3명이 가져갔어요');
  assert.equal(importersLine(23),'23명이 가져갔어요');
});
