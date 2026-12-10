import assert from 'node:assert/strict';
import test from 'node:test';
import { INCOMING_MEMO_MAX, readIncoming } from './incoming';

// 2026-12-10 is a Thursday. Every sentence, shop, place and link below is made up.
const TODAY = '2026-12-10';
const read = (text: string, extra: { title?: string; url?: string } = {}) => readIncoming({ text, from: 'paste', ...extra }, TODAY);

test('ASK-LINK 완료 기준 1: "아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)" → 장보기 · 12/12 · 우유, 계란, 두부', () => {
  const d = read('아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)');
  assert.deepEqual(d.task, { title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부' });
  assert.equal(d.pick, 'task');
  assert.equal(d.plan, null);
  assert.equal(d.original, '아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)');
});

test('장면 A·D와 1절 예시: 요일·날짜 말, 부탁 끝말, 동사는 ~기', () => {
  assert.deepEqual(read('화요일까지 회비 2만 원 보내 줘').task, { title: '회비 2만 원 보내기', due: '2026-12-15', memo: '' });
  assert.deepEqual(read('12/18(금)까지 송년회 회비 3만 원 입금 부탁드려요\n계좌는 공지 사진 참고').task,
    { title: '송년회 회비 3만 원 입금', due: '2026-12-18', memo: '계좌는 공지 사진 참고' });
  assert.deepEqual(read('금요일 오전까지 3분기 보고서 초안 보내 주세요').task, { title: '3분기 보고서 초안 보내기', due: '2026-12-11', memo: '' });
  assert.deepEqual(read('수요일까지 식당 6명 예약 부탁해').task, { title: '식당 6명 예약', due: '2026-12-16', memo: '' });
  assert.equal(read('내일까지 택배 받아 줘').task.due, '2026-12-11');
  assert.equal(read('다음 주 월요일까지 서류 내기').task.due, '2026-12-14');
  assert.equal(read('1월 5일까지 등록').task.due, '2027-01-05');
  assert.equal(read('목요일까지 해 둘 일').task.due, TODAY, 'the same weekday is today');
  assert.deepEqual(read('우산 챙기기').task, { title: '우산 챙기기', due: null, memo: '' });
});

test('장면 B·E: 링크는 메모로 가고, [가게 이름]은 제목에서 빠진다', () => {
  const b = read('[예시몰] 아기 물티슈 100매 x 10팩 https://shop.example/p/123');
  assert.equal(b.task.title, '아기 물티슈 100매 x 10팩');
  assert.equal(b.task.memo, 'https://shop.example/p/123');
  assert.deepEqual(b.links, ['https://shop.example/p/123']);
  const e = readIncoming({ title: '[예시지도] 가상동 해오름식당', url: 'https://map.example/abc', from: 'share' }, TODAY);
  assert.equal(e.task.title, '가상동 해오름식당');
  assert.equal(e.task.memo, 'https://map.example/abc');
  assert.equal(e.original, '[예시지도] 가상동 해오름식당\nhttps://map.example/abc');
});

test('목록처럼 보이면 Flow가 기본이고, 읽은 계획이 같이 온다', () => {
  const list = read('- 박스 구하기 2주 전\n- 책 싸기 1주 전\n- 전입신고 1주 뒤\n- 반려동물 맡기기 전날');
  assert.equal(list.pick, 'flow');
  assert.ok(list.plan && list.plan.steps.length >= 4);
  // Two short lines with no list marks stay a task (the 4-line rule is gone, v1.1).
  assert.equal(read('장보기\n우유, 계란').pick, 'task');
});

test('메모는 링크를 뺀 글이 100자까지이고, 링크는 자르지 않는다 (Codex 2차 FIX 2)', () => {
  const long = '가'.repeat(150);
  const d = read('토요일까지 장보기 (' + long.slice(0, 90) + ')\n' + long + ' https://shop.example/p/9');
  assert.ok(d.task.memo.replace(/, https:\/\/\S+$/, '').length <= INCOMING_MEMO_MAX, String(d.task.memo.length));
  assert.ok(d.task.memo.endsWith('https://shop.example/p/9'));
  // A 150-character link stays whole.
  const url = 'https://shop.example/' + 'p'.repeat(129);
  assert.equal(url.length, 150);
  const e = read('토요일까지 장보기 ' + url);
  assert.ok(e.task.memo.includes(url), e.task.memo);
  assert.ok(e.links.includes(url));
});

test('공유로 들어온 {title, text, url}(parseSharePayload 모양)을 그대로 받는다: from 없이도, 있을 때와 같게', () => {
  const shared = { title: '', text: '아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)', url: null };
  const plain = readIncoming(shared, TODAY);
  assert.deepEqual(plain, readIncoming({ ...shared, from: 'share' }, TODAY));
  assert.deepEqual(plain.task, { title: '장보기', due: '2026-12-12', memo: '우유, 계란, 두부' });
  const page = readIncoming({ title: '해오름식당', text: '토요일 12시 6명', url: 'https://map.example/abc' }, TODAY);
  assert.ok(page.links.includes('https://map.example/abc'));
});
