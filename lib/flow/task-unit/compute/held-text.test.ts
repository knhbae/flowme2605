import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedDetail } from './held-text';

test('held day memo copies the original submitted text with line breaks and whitespace',()=>{
  const body='  합성\n끝  ';
  assert.equal(submittedDetail({kind:'memo.set',id:'memo-sample',opId:'op-sample',at:0,base:3,value:{body}}),body);
});

test('held or rejected own_values writes include extra values in 글로 복사 text',()=>{
  const splitText=submittedDetail({
    kind:'repeat.split',
    id:'repeat-00000000-0000-4000-8000-000000000001',
    newId:'repeat-00000000-0000-4000-8000-000000000002',
    opId:'op-split-1',
    at:0,
    base:87,
    day:'2026-11-26',
    row:{
      title:'QA 이전 DB 거절',
      memo:'QA 보존 메모',
      rule:{freq:'daily'},
      start_date:'2026-11-26',
      ends:{kind:'none'},
      own_values:{place:'거절된 장소도 잃지 않아야 해요',cost:'1만 5천원',supplies:'보조 배터리',duration:'1시간 30분'},
    },
  });
  assert.equal(
    splitText,
    'QA 이전 DB 거절\nQA 보존 메모\n장소: 거절된 장소도 잃지 않아야 해요\n비용: 1만 5천원\n준비물: 보조 배터리\n걸리는 시간: 1시간 30분',
  );

  const putText=submittedDetail({
    kind:'repeat.put',
    id:'repeat-00000000-0000-4000-8000-000000000003',
    opId:'op-put-1',
    at:0,
    row:{
      title:'운동',
      rule:{freq:'daily'},
      start_date:'2026-11-26',
      ends:{kind:'none'},
      own_values:{place:'강남 헬스장',duration:'1시간'},
    },
  });
  assert.equal(putText,'운동\n장소: 강남 헬스장\n걸리는 시간: 1시간');

  const occText=submittedDetail({
    kind:'occ.put',
    id:'repeat-00000000-0000-4000-8000-000000000003',
    opId:'op-occ-1',
    at:0,
    base:1,
    day:'2026-11-26',
    value:{title_snapshot:'오늘만 야외 운동',own_values:{place:'한강 공원',duration:'45분'}},
  });
  assert.equal(occText,'오늘만 야외 운동\n장소: 한강 공원\n걸리는 시간: 45분');

  const taskExtraText=submittedDetail({
    kind:'task.set',
    group:'extra',
    id:'task-00000000-0000-4000-8000-000000000001',
    opId:'op-extra-1',
    at:0,
    base:2,
    value:{own_values:{place:'서울 회의실',cost:'2만원'}},
  });
  assert.equal(taskExtraText,'장소: 서울 회의실\n비용: 2만원');

  assert.equal(submittedDetail({
    kind:'task.set',
    group:'extra',
    id:'task-00000000-0000-4000-8000-000000000001',
    opId:'op-extra-2',
    at:0,
    base:2,
    value:{own_values:null},
  }),undefined);
});
