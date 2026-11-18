import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedDetail } from './held-text';

test('held day memo copies the original submitted text with line breaks and whitespace',()=>{
  const body='  합성\n끝  ';
  assert.equal(submittedDetail({kind:'memo.set',id:'memo-sample',opId:'op-sample',at:0,base:3,value:{body}}),body);
});
