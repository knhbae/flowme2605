// 작성: Gemini Neon(agy, 80개), 리뷰: Claude. 맨 아래 "번·층 순서 번호"와 상한 시험은 개발-C가 더함.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestGoal } from './goal-suggest';

function assertSuggested(
  title: string,
  target: number,
  unit: string,
  expectedSlice: string,
) {
  const result = suggestGoal(title);
  assert.ok(result, `expected suggestion for "${title}"`);
  assert.equal(result.target, target);
  assert.equal(result.unit, unit);
  assert.equal(title.slice(result.start, result.end), expectedSlice);
  assert.equal(result.end - result.start, expectedSlice.length);
}

// 1. 필수 제안함 (5)
test('필수 제안: 물 8잔', () => {
  assertSuggested('물 8잔', 8, '잔', '8잔');
});

test('필수 제안: 걷기 30분', () => {
  assertSuggested('걷기 30분', 30, '분', '30분');
});

test('필수 제안: 책 20쪽', () => {
  assertSuggested('책 20쪽', 20, '쪽', '20쪽');
});

test('필수 제안: 팔굽혀펴기 30개', () => {
  assertSuggested('팔굽혀펴기 30개', 30, '개', '30개');
});

test('필수 제안: 수학 20문제', () => {
  assertSuggested('수학 20문제', 20, '문제', '20문제');
});

// 2. 필수 제안 안 함 (7)
test('필수 제외: 회의 30분 전', () => {
  assert.equal(suggestGoal('회의 30분 전'), null);
});

test('필수 제외: 우유 2팩', () => {
  assert.equal(suggestGoal('우유 2팩'), null);
});

test('필수 제외: 견적 3곳', () => {
  assert.equal(suggestGoal('견적 3곳'), null);
});

test('필수 제외: 이력서 2부', () => {
  assert.equal(suggestGoal('이력서 2부'), null);
});

test('필수 제외: 3일째', () => {
  assert.equal(suggestGoal('3일째'), null);
});

test('필수 제외: 2가지', () => {
  assert.equal(suggestGoal('2가지'), null);
});

test('필수 제외: 5명', () => {
  assert.equal(suggestGoal('5명'), null);
});

// 3. 단위 표 커버리지 (17)
test('단위: 시간', () => {
  assertSuggested('공부 2시간', 2, '시간', '2시간');
});

test('단위: 페이지', () => {
  assertSuggested('논문 15페이지 읽기', 15, '페이지', '15페이지');
});

test('단위: 장', () => {
  assertSuggested('드로잉 3장', 3, '장', '3장');
});

test('단위: km', () => {
  assertSuggested('러닝 5km', 5, 'km', '5km');
});

test('단위: 킬로', () => {
  assertSuggested('조깅 3킬로', 3, '킬로', '3킬로');
});

test('단위: 문장', () => {
  assertSuggested('영어 10문장 쓰기', 10, '문장', '10문장');
});

test('단위: 단어', () => {
  assertSuggested('영단어 50단어 암기', 50, '단어', '50단어');
});

test('단위: 회독', () => {
  assertSuggested('교재 2회독', 2, '회독', '2회독');
});

test('단위: 세트', () => {
  assertSuggested('스쿼트 3세트', 3, '세트', '3세트');
});

test('단위: 바퀴', () => {
  assertSuggested('운동장 5바퀴', 5, '바퀴', '5바퀴');
});

test('단위: 층', () => {
  assertSuggested('계단 15층 오르기', 15, '층', '15층');
});

test('단위: 번', () => {
  assertSuggested('줄넘기 100번', 100, '번', '100번');
});

test('단위: 회', () => {
  assertSuggested('스트레칭 3회', 3, '회', '3회');
});

test('단위: 리터', () => {
  assertSuggested('물 2리터 마시기', 2, '리터', '2리터');
});

test('단위: L', () => {
  assertSuggested('물 2L', 2, 'L', '2L');
});

test('단위: ml', () => {
  assertSuggested('물 500ml', 500, 'ml', '500ml');
});

test('단위: mL 대소문자 정규화', () => {
  assertSuggested('물 500mL', 500, 'ml', '500mL');
});

// 4. 숫자 형식: 소수, 천 단위 쉼표, 한글 수사 제외, 0 제외 (7)
test('숫자: 소수 시간', () => {
  assertSuggested('독서 1.5시간', 1.5, '시간', '1.5시간');
});

test('숫자: 소수 KM 대소문자 정규화', () => {
  assertSuggested('러닝 2.5KM', 2.5, 'km', '2.5KM');
});

test('숫자: 천 단위 쉼표 걸음', () => {
  assertSuggested('걷기 10,000걸음', 10000, '걸음', '10,000걸음');
});

test('숫자: 천 단위 쉼표 ml', () => {
  assertSuggested('물 1,500ml 마시기', 1500, 'ml', '1,500ml');
});

test('숫자: 한글 수사 제외 (여덟 잔)', () => {
  assert.equal(suggestGoal('물 여덟 잔'), null);
});

test('숫자: 한글 수사 제외 (한 시간)', () => {
  assert.equal(suggestGoal('한 시간 걷기'), null);
});

test('숫자: 0 제외', () => {
  assert.equal(suggestGoal('0분 명상'), null);
});

// 5. 띄어쓰기 변형, 조사, UTF-16 인덱스 (5)
test('띄어쓰기: 붙여쓰기 물8잔', () => {
  const res = suggestGoal('물8잔');
  assert.deepEqual(res, { target: 8, unit: '잔', start: 1, end: 3 });
  assert.equal('물8잔'.slice(res.start, res.end), '8잔');
});

test('띄어쓰기: 숫자-단위 사이 공백 물 8 잔', () => {
  const res = suggestGoal('물 8 잔');
  assert.deepEqual(res, { target: 8, unit: '잔', start: 2, end: 5 });
  assert.equal('물 8 잔'.slice(res.start, res.end), '8 잔');
});

test('조사: 단위 뒤 을 붙음', () => {
  const res = suggestGoal('물 8잔을 마시기');
  assert.deepEqual(res, { target: 8, unit: '잔', start: 2, end: 4 });
  assert.equal('물 8잔을 마시기'.slice(res.start, res.end), '8잔');
});

test('조사: 단위 뒤 까지 붙음', () => {
  const res = suggestGoal('책 20쪽까지 읽기');
  assert.deepEqual(res, { target: 20, unit: '쪽', start: 2, end: 5 });
  assert.equal('책 20쪽까지 읽기'.slice(res.start, res.end), '20쪽');
});

test('UTF-16 인덱스: 이모지(서로게이트 페어) 뒤 위치', () => {
  const title = '💧 물 8잔';
  const res = suggestGoal(title);
  assert.deepEqual(res, { target: 8, unit: '잔', start: 5, end: 7 });
  assert.equal(title.slice(res.start, res.end), '8잔');
});

// 6. 다중 후보: 마지막 선택 및 무효 후보 건너뛰기 (4)
test('다중 후보: 물 2잔씩 8잔 -> 8잔', () => {
  const res = suggestGoal('물 2잔씩 8잔');
  assert.deepEqual(res, { target: 8, unit: '잔', start: 6, end: 8 });
  assert.equal('물 2잔씩 8잔'.slice(res.start, res.end), '8잔');
});

test('다중 후보: 팔굽혀펴기 10개씩 3세트 -> 3세트', () => {
  assertSuggested('팔굽혀펴기 10개씩 3세트', 3, '세트', '3세트');
});

test('다중 후보: 유효 후보 둘이면 마지막 것 선택', () => {
  const title = '오전 걷기 20분 오후 걷기 30분';
  const res = suggestGoal(title);
  assert.deepEqual(res, { target: 30, unit: '분', start: 16, end: 19 });
  assert.equal(title.slice(res.start, res.end), '30분');
});

test('다중 후보: 뒤쪽이 씩이면 앞쪽 유효 후보 선택', () => {
  assertSuggested('물 8잔 (2잔씩)', 8, '잔', '8잔');
});

// 7. 금지 접미사 (9)
test('금지 접미사: 후', () => {
  assert.equal(suggestGoal('식사 1시간 후 약 먹기'), null);
});

test('금지 접미사: 뒤', () => {
  assert.equal(suggestGoal('출발 30분 뒤 확인'), null);
});

test('금지 접미사: 안에', () => {
  assert.equal(suggestGoal('30분 안에 답장하기'), null);
});

test('금지 접미사: 이내', () => {
  assert.equal(suggestGoal('1시간 이내 제출'), null);
});

test('금지 접미사: 째', () => {
  assert.equal(suggestGoal('복습 3번째'), null);
});

test('금지 접미사: 씩', () => {
  assert.equal(suggestGoal('물 2잔씩 마시기'), null);
});

test('금지 접미사: 마다', () => {
  assert.equal(suggestGoal('30분마다 스트레칭'), null);
});

test('금지 접미사: 간격', () => {
  assert.equal(suggestGoal('2시간 간격으로 체크'), null);
});

test('금지 접미사: 붙여쓴 전', () => {
  assert.equal(suggestGoal('회의 30분전 알림'), null);
});

// 8. 제외 단위, 돈, 접두사 오탐 방지 (6)
test('제외 단위: 병', () => {
  assert.equal(suggestGoal('생수 2병'), null);
});

test('제외 단위: 박스', () => {
  assert.equal(suggestGoal('택배 3박스'), null);
});

test('제외 단위: 권', () => {
  assert.equal(suggestGoal('책 2권'), null);
});

test('제외 돈: 원', () => {
  assert.equal(suggestGoal('커피 5,000원'), null);
});

test('제외 돈: 만원', () => {
  assert.equal(suggestGoal('회비 3만원'), null);
});

test('접두사 오탐 방지: 개월/킬로그램/지하층', () => {
  assert.equal(suggestGoal('영어 3개월 과정'), null);
  assert.equal(suggestGoal('아령 5킬로그램'), null);
  assert.equal(suggestGoal('지하 2층 주차'), null);
});

// 9. 장보기·주문 낱말 전체 제외 (6)
test('장보기 전체 제외: 사기', () => {
  assert.equal(suggestGoal('사과 5개 사기'), null);
});

test('장보기 전체 제외: 사 오기', () => {
  assert.equal(suggestGoal('생수 2L 사 오기'), null);
});

test('장보기 전체 제외: 구매', () => {
  assert.equal(suggestGoal('커피 2잔 구매'), null);
});

test('장보기 전체 제외: 주문', () => {
  assert.equal(suggestGoal('아메리카노 2잔 주문'), null);
});

test('장보기 전체 제외: 장보기', () => {
  assert.equal(suggestGoal('장보기 계란 10개'), null);
});

test('장보기 전체 제외: 배송', () => {
  assert.equal(suggestGoal('생수 500ml 배송 확인'), null);
});

// 10. 날짜·시각·반복 표현 제외 (9)
test('날짜·시각 제외: 3시', () => {
  assert.equal(suggestGoal('3시 미팅'), null);
});

test('날짜·시각 제외: 10:30', () => {
  assert.equal(suggestGoal('10:30 회의'), null);
});

test('날짜·시각 제외: 11/24', () => {
  assert.equal(suggestGoal('11/24 발표'), null);
});

test('날짜·시각 제외: 3월 2일', () => {
  assert.equal(suggestGoal('3월 2일 마감'), null);
});

test('날짜·시각 제외: 3시 30분 (시각의 분)', () => {
  assert.equal(suggestGoal('오후 3시 30분 치과'), null);
});

test('반복 표현 제외: 주 3회', () => {
  assert.equal(suggestGoal('운동 주 3회'), null);
});

test('반복 표현 제외: 매주 3회', () => {
  assert.equal(suggestGoal('매주 3회 수영'), null);
});

test('반복 표현 제외: 하루 3회', () => {
  assert.equal(suggestGoal('약 하루 3회'), null);
});

test('반복 표현 제외: 일 3번', () => {
  assert.equal(suggestGoal('스트레칭 일 3번'), null);
});

// 11. 이미 목표: 붙은 이름 및 경계 케이스 (5)
test('이미 목표 붙음: 목표: 물 8잔', () => {
  assert.equal(suggestGoal('목표: 물 8잔'), null);
});

test('이미 목표 붙음: 공백 포함 목표 :', () => {
  assert.equal(suggestGoal('오늘 목표 : 걷기 30분'), null);
});

test('날짜 뒤 유효한 목표는 제안: 11/24 걷기 30분', () => {
  assertSuggested('11/24 걷기 30분', 30, '분', '30분');
});

test('범위 표현 제외: 책 10~20쪽 읽기', () => {
  assert.equal(suggestGoal('책 10~20쪽 읽기'), null);
});

test('복합 시간 제외: 공부 2시간 30분', () => {
  assert.equal(suggestGoal('공부 2시간 30분'), null);
});

// 개발-C (총괄 리뷰 11/24): 순서 번호로 쓰인 번·층은 제안하지 않는다.
test('번·층 순서 번호: 뒤에 동사 없이 명사가 오면 제안 안 함', () => {
  for (const title of ['2번 버스 타기', '1번 출구에서 만나기', '3층 회의실 예약', '5번 문제집 풀기', '집 앞 7번 마을버스', '4층 약국 들르기']) {
    assert.equal(suggestGoal(title), null, title);
  }
});

test('번·층 횟수: 뒤에 동작 말이 오거나 끝나면 제안 유지', () => {
  assertSuggested('계단 15층 오르기', 15, '층', '15층');
  assertSuggested('스쿼트 20번 하기', 20, '번', '20번');
  assertSuggested('영어 문장 3번 반복하기', 3, '번', '3번');
  assertSuggested('줄넘기 100번', 100, '번', '100번');
  assertSuggested('복습 3번을 채우기', 3, '번', '3번');
});

test('다른 단위는 그대로: 사진 5장 고르기, 영단어 50개 외우기, 스쿼트 3세트', () => {
  assertSuggested('사진 5장 고르기', 5, '장', '5장');
  assertSuggested('영단어 50개 외우기', 50, '개', '50개');
  assertSuggested('스쿼트 3세트', 3, '세트', '3세트');
});

test('상한(1,000,000)을 넘는 숫자는 목표로 제안하지 않음', () => {
  assert.equal(suggestGoal('걷기 2,000,000걸음'), null);
  assertSuggested('걷기 10,000걸음', 10000, '걸음', '10,000걸음');
});
