import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  choseongOf,
  suggestFolders,
  suggestTasks,
} from './suggest';
import type { FolderRef, PastTask } from './suggest';

const TODAY = '2026-11-24';

function task(
  title: string,
  folderId: string | null,
  doneOrSeenAt: string,
): PastTask {
  return { title, folderId, doneOrSeenAt };
}

function folder(
  id: string,
  name: string,
  lastUsedAt: string | null,
): FolderRef {
  return { id, name, lastUsedAt };
}

describe('choseongOf', () => {
  it('1. 기본 한글 문자열을 초성으로 변환한다', () => {
    assert.equal(choseongOf('장보기'), 'ㅈㅂㄱ');
  });

  it('2. 공백을 유지하면서 각 한글 음절의 초성을 추출한다', () => {
    assert.equal(choseongOf('주간 보고 정리'), 'ㅈㄱ ㅂㄱ ㅈㄹ');
  });

  it('3. 쌍자음 초성(ㄲ, ㄸ, ㅃ, ㅆ, ㅉ)을 정확히 구분한다', () => {
    assert.equal(choseongOf('빨래 짜기 쓰레기 꺼내기 뛰기'), 'ㅃㄹ ㅉㄱ ㅆㄹㄱ ㄲㄴㄱ ㄸㄱ');
  });

  it('4. 영문 대문자는 소문자로 변환하고 그대로 유지한다', () => {
    assert.equal(choseongOf('PR 리뷰 API'), 'pr ㄹㅂ api');
  });

  it('5. 숫자와 기호는 그대로 유지한다', () => {
    assert.equal(choseongOf('3분기 보고 (v2.1)'), '3ㅂㄱ ㅂㄱ (v2.1)');
  });

  it('6. 이미 초성 낱자인 문자는 그대로 유지한다', () => {
    assert.equal(choseongOf('ㅈㅂ ㄱㅎ'), 'ㅈㅂ ㄱㅎ');
  });

  it('7. NFD로 분해된 한글도 NFC 정규화 후 초성으로 변환한다', () => {
    const nfd = '장보기'.normalize('NFD');
    assert.equal(choseongOf(nfd), 'ㅈㅂㄱ');
  });

  it('8. 빈 문자열은 빈 문자열을 반환한다', () => {
    assert.equal(choseongOf(''), '');
  });

  it('9. 이모지와 한글이 섞여도 깨지지 않는다', () => {
    assert.equal(choseongOf('🏃 아침 달리기'), '🏃 ㅇㅊ ㄷㄹㄱ');
  });

  it('10. 한글 음절 경계값 가(AC00)와 힣(D7A3)을 정확히 처리한다', () => {
    assert.equal(choseongOf('가힣'), 'ㄱㅎ');
  });
});

describe('suggestTasks - 빈 입력과 limit', () => {
  const sample: PastTask[] = [
    task('회의록 정리', 'work', '2026-11-23'),
    task('회의 준비', 'work', '2026-11-22'),
    task('회의실 예약', 'work', '2026-11-21'),
    task('회의 안건 공유', 'work', '2026-11-20'),
    task('회의 참석', 'work', '2026-11-19'),
    task('회의 일정 조율', 'work', '2026-11-18'),
    task('회의 자료 배포', 'work', '2026-11-17'),
    task('회의 요약 발송', 'work', '2026-11-16'),
    task('회의 후속 조치', 'work', '2026-11-15'),
  ];

  it('11. 빈 문자열 입력이면 빈 목록을 반환한다', () => {
    assert.deepEqual(suggestTasks('', sample, { today: TODAY, folderId: null }), []);
  });

  it('12. 공백만 있는 입력이면 빈 목록을 반환한다', () => {
    assert.deepEqual(suggestTasks('   \t\n  ', sample, { today: TODAY, folderId: null }), []);
  });

  it('13. 과거 목록이 비어 있으면 빈 목록을 반환한다', () => {
    assert.deepEqual(suggestTasks('회의', [], { today: TODAY, folderId: null }), []);
  });

  it('14. 기본 limit은 3개이다', () => {
    const res = suggestTasks('회의', sample, { today: TODAY, folderId: null });
    assert.equal(res.length, 3);
  });

  it('15. limit을 5로 지정하면 5개를 반환한다', () => {
    const res = suggestTasks('회의', sample, { today: TODAY, folderId: null, limit: 5 });
    assert.equal(res.length, 5);
  });

  it('16. limit이 8을 넘으면 최대 8개로 제한한다', () => {
    const res = suggestTasks('회의', sample, { today: TODAY, folderId: null, limit: 20 });
    assert.equal(res.length, 8);
  });

  it('17. limit이 0 이하이면 빈 목록을 반환한다', () => {
    assert.deepEqual(suggestTasks('회의', sample, { today: TODAY, folderId: null, limit: 0 }), []);
    assert.deepEqual(suggestTasks('회의', sample, { today: TODAY, folderId: null, limit: -3 }), []);
  });

  it('18. limit이 소수이면 내림하여 적용한다', () => {
    const res = suggestTasks('회의', sample, { today: TODAY, folderId: null, limit: 2.9 });
    assert.equal(res.length, 2);
  });
});

describe('suggestTasks - 일치 등급 순서', () => {
  it('19. "회의" 입력 시 앞부분 일치("회의록 정리")가 낱말 시작("주간 회의")보다 먼저 나온다', () => {
    const past = [
      task('주간 회의', 'work', '2026-11-24'),
      task('회의록 정리', 'work', '2026-11-10'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리', '주간 회의']);
    assert.ok(res[0].score > res[1].score);
  });

  it('20. 앞부분 > 낱말 시작 > 중간 포함 순으로 정렬한다', () => {
    const past = [
      task('대회의실 예약', 'work', '2026-11-24'),
      task('주간 회의', 'work', '2026-11-23'),
      task('회의록 정리', 'work', '2026-11-01'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), [
      '회의록 정리',
      '주간 회의',
      '대회의실 예약',
    ]);
  });

  it('21. 괄호·슬래시·하이픈 뒤에서 시작해도 낱말 시작으로 본다', () => {
    const past = [
      task('정기보고서', 'work', '2026-11-24'),
      task('[보고] 주간 요약', 'work', '2026-11-20'),
      task('월간-보고 작성', 'work', '2026-11-21'),
    ];
    const res = suggestTasks('보고', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), [
      '월간-보고 작성',
      '[보고] 주간 요약',
      '정기보고서',
    ]);
  });

  it('22. 같은 제목 안에 중간 포함과 낱말 시작이 함께 있으면 낱말 시작으로 인정한다', () => {
    const past = [
      task('대회의실 점검', 'work', '2026-11-24'),
      task('주간회의 회의 준비', 'work', '2026-11-10'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['주간회의 회의 준비', '대회의실 점검']);
  });

  it('23. 앞뒤 공백과 연속 공백은 무시하고 비교한다', () => {
    const past = [task('주간 보고 정리', 'work', '2026-11-23')];
    const res = suggestTasks('  주간   보고  ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['주간 보고 정리']);
  });

  it('24. 같은 등급 안에서는 최근 항목이 먼저 나온다', () => {
    const past = [
      task('회의 준비', 'work', '2026-11-10'),
      task('회의록 정리', 'work', '2026-11-24'),
      task('회의실 예약', 'work', '2026-11-18'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리', '회의실 예약', '회의 준비']);
  });

  it('25. ISO 시분초가 다른 같은 날 항목도 더 최근 시각이 앞선다', () => {
    const past = [
      task('회의 준비', 'work', '2026-11-24T09:00:00Z'),
      task('회의록 정리', 'work', '2026-11-24T15:30:00Z'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리', '회의 준비']);
    assert.ok(res[0].score > res[1].score);
  });
});

describe('suggestTasks - 초성 검색', () => {
  it('26. 초성 "ㅈㅂ"로 "장보기" 계열을 찾는다', () => {
    const past = [
      task('장보기', 'home', '2026-11-23'),
      task('장 보기 목록', 'home', '2026-11-22'),
      task('주말 장보기', 'home', '2026-11-20'),
      task('택배 찾기', 'home', '2026-11-24'),
    ];
    const res = suggestTasks('ㅈㅂ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['장보기', '장 보기 목록', '주말 장보기']);
  });

  it('27. 한글 조합 중 낱자 "ㄱ" 하나만 입력해도 초성 검색으로 동작한다', () => {
    const past = [
      task('강아지 산책', 'home', '2026-11-23'),
      task('건강검진 예약', 'home', '2026-11-21'),
      task('우유 배달', 'home', '2026-11-24'),
    ];
    const res = suggestTasks('ㄱ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['강아지 산책', '건강검진 예약']);
  });

  it('28. 문자 자체가 앞부분 일치하는 항목이 초성 일치보다 앞선다', () => {
    const past = [
      task('강아지 산책', 'home', '2026-11-24'),
      task('ㄱ자 책상 조립', 'home', '2026-11-01'),
    ];
    const res = suggestTasks('ㄱ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['ㄱ자 책상 조립', '강아지 산책']);
  });

  it('29. 완성형 한글 입력은 초성 일치로 오탐하지 않는다', () => {
    const past = [
      task('복구 테스트', 'work', '2026-11-24'),
      task('보고서 작성', 'work', '2026-11-20'),
    ];
    const res = suggestTasks('보고', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['보고서 작성']);
  });

  it('30. 쌍자음 초성 "ㅃㄹ"는 "빨래"만 찾고 "바람"은 찾지 않는다', () => {
    const past = [
      task('빨래 개기', 'home', '2026-11-20'),
      task('바람 쐬기', 'home', '2026-11-24'),
    ];
    const res = suggestTasks('ㅃㄹ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['빨래 개기']);
  });

  it('31. 공백이 섞인 초성 "ㅈ ㅂ"도 "장보기"와 "장 보기"를 찾는다', () => {
    const past = [
      task('장보기', 'home', '2026-11-23'),
      task('장 보기', 'home', '2026-11-22'),
    ];
    const res = suggestTasks('ㅈ ㅂ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['장보기', '장 보기']);
  });

  it('32. 모음 낱자 "ㅏ"는 초성 검색으로 처리하지 않는다', () => {
    const past = [
      task('아침 산책', 'home', '2026-11-24'),
      task('강아지 밥 주기', 'home', '2026-11-23'),
    ];
    const res = suggestTasks('ㅏ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res, []);
  });
});

describe('suggestTasks - 고른 폴더 우선', () => {
  it('33. 같은 등급 안에서 고른 폴더의 과거 할 일이 더 오래되었어도 먼저 나온다', () => {
    const past = [
      task('보고서 검토', 'home', '2026-11-24'),
      task('보고서 작성', 'work', '2026-11-01'),
    ];
    const res = suggestTasks('보고', past, { today: TODAY, folderId: 'work' });
    assert.deepEqual(res.map((r) => r.title), ['보고서 작성', '보고서 검토']);
    assert.equal(res[0].folderId, 'work');
    assert.equal(res[1].folderId, 'home');
  });

  it('34. 고른 폴더가 아닌 항목도 같은 등급 뒤쪽에 이어서 나온다', () => {
    const past = [
      task('정리하기', 'home', '2026-11-24'),
      task('정리 목록', null, '2026-11-23'),
      task('정리 문서', 'work', '2026-11-10'),
    ];
    const res = suggestTasks('정리', past, { today: TODAY, folderId: 'work' });
    assert.deepEqual(res.map((r) => r.title), ['정리 문서', '정리하기', '정리 목록']);
  });

  it('35. 등급이 다르면 고른 폴더보다 더 높은 일치 등급이 우선한다', () => {
    const past = [
      task('주간 회의', 'work', '2026-11-24'),
      task('회의록 정리', 'home', '2026-11-10'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: 'work' });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리', '주간 회의']);
  });

  it('36. 초성 등급 안에서도 고른 폴더 항목이 먼저 나온다', () => {
    const past = [
      task('장보기', 'home', '2026-11-24'),
      task('정보 보안 점검', 'work', '2026-11-05'),
    ];
    const res = suggestTasks('ㅈㅂ', past, { today: TODAY, folderId: 'work' });
    assert.deepEqual(res.map((r) => r.title), ['정보 보안 점검', '장보기']);
  });

  it('37. opts.folderId가 null이면 폴더 우대 없이 최근 순으로 정렬한다', () => {
    const past = [
      task('보고서 작성', null, '2026-11-10'),
      task('보고서 검토', 'work', '2026-11-24'),
    ];
    const res = suggestTasks('보고', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['보고서 검토', '보고서 작성']);
  });

  it('38. 고른 폴더 안의 여러 항목은 최근 순으로 정렬한다', () => {
    const past = [
      task('회의 준비', 'work', '2026-11-10'),
      task('회의록 작성', 'work', '2026-11-23'),
      task('회의실 예약', 'home', '2026-11-24'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: 'work' });
    assert.deepEqual(res.map((r) => r.title), ['회의록 작성', '회의 준비', '회의실 예약']);
  });
});

describe('suggestTasks - 90일 범위', () => {
  it('39. 정확히 90일 전 항목(2026-08-26)은 포함한다', () => {
    const past = [task('회의록 정리', 'work', '2026-08-26')];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리']);
  });

  it('40. 91일 전 항목(2026-08-25)은 제외한다', () => {
    const past = [
      task('회의록 정리', 'work', '2026-08-25'),
      task('회의 준비', 'work', '2026-08-26'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의 준비']);
  });

  it('41. 윤년(2024년)에서도 90일 경계를 정확히 계산한다', () => {
    const past = [
      task('보고서 A', 'work', '2024-02-28'), // 91일 전
      task('보고서 B', 'work', '2024-02-29'), // 정확히 90일 전
    ];
    const res = suggestTasks('보고', past, { today: '2024-05-29', folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['보고서 B']);
  });

  it('42. 타임존 오프셋(+09:00)이 포함된 ISO 날짜도 정상 처리한다', () => {
    const past = [
      task('회의록 정리', 'work', '2026-11-24T19:00:00+09:00'),
      task('회의 준비', 'work', '2026-08-25T10:00:00+09:00'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의록 정리']);
  });

  it('43. 잘못된 날짜 문자열의 과거 항목은 안전하게 무시한다', () => {
    const past = [
      task('회의 오류', 'work', 'not-a-date'),
      task('회의 윤달오류', 'work', '2026-02-30'),
      task('회의 정상', 'work', '2026-11-20'),
    ];
    const res = suggestTasks('회의', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['회의 정상']);
  });

  it('44. opts.today가 잘못된 날짜면 빈 목록을 반환한다', () => {
    const past = [task('회의록 정리', 'work', '2026-11-23')];
    assert.deepEqual(suggestTasks('회의', past, { today: 'invalid', folderId: null }), []);
  });
});

describe('suggestTasks - 중복 합치기와 동일 제목 제외', () => {
  it('45. 같은 제목은 하나로 합치고 가장 최근 기록을 사용한다', () => {
    const past = [
      task('장보기', 'old-folder', '2026-11-01'),
      task('장보기', 'home', '2026-11-23'),
      task('장보기', 'other', '2026-11-10'),
    ];
    const res = suggestTasks('장보', past, { today: TODAY, folderId: null });
    assert.equal(res.length, 1);
    assert.equal(res[0].title, '장보기');
    assert.equal(res[0].folderId, 'home');
  });

  it('46. 공백만 다른 중복 제목도 하나로 합친다', () => {
    const past = [
      task('  주간   보고  정리 ', 'work', '2026-11-23'),
      task('주간 보고 정리', 'home', '2026-11-10'),
    ];
    const res = suggestTasks('주간', past, { today: TODAY, folderId: null });
    assert.equal(res.length, 1);
    assert.equal(res[0].title, '주간 보고 정리');
    assert.equal(res[0].folderId, 'work');
  });

  it('47. 대소문자만 다른 영문 제목도 중복으로 합치고 최근 표기를 쓴다', () => {
    const past = [
      task('pr 리뷰', 'work', '2026-11-10'),
      task('PR 리뷰', 'work', '2026-11-23'),
    ];
    const res = suggestTasks('pr', past, { today: TODAY, folderId: null });
    assert.equal(res.length, 1);
    assert.equal(res[0].title, 'PR 리뷰');
  });

  it('48. 같은 제목·같은 시각의 중복은 고른 폴더 기록을 우선 유지한다', () => {
    const past = [
      task('주간 보고', 'home', '2026-11-23'),
      task('주간 보고', 'work', '2026-11-23'),
    ];
    const res = suggestTasks('주간', past, { today: TODAY, folderId: 'work' });
    assert.equal(res.length, 1);
    assert.equal(res[0].folderId, 'work');
  });

  it('49. 입력과 완전히 같은 제목은 제안하지 않는다', () => {
    const past = [
      task('장보기', 'home', '2026-11-24'),
      task('장보기 목록', 'home', '2026-11-20'),
    ];
    const res = suggestTasks('장보기', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['장보기 목록']);
  });

  it('50. 앞뒤 공백이나 대소문자만 다른 동일 제목도 제외한다', () => {
    const past = [
      task('PR 리뷰', 'work', '2026-11-24'),
      task('PR 리뷰 정리', 'work', '2026-11-20'),
    ];
    const res = suggestTasks('  pr   리뷰 ', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['PR 리뷰 정리']);
  });
});

describe('suggestTasks - 영문·숫자·특수문자·불변성', () => {
  it('51. 영문 대소문자를 구분하지 않고 찾는다', () => {
    const past = [
      task('API 문서 정리', 'work', '2026-11-23'),
      task('GraphQL api 점검', 'work', '2026-11-24'),
    ];
    const res = suggestTasks('Api', past, { today: TODAY, folderId: null });
    assert.deepEqual(res.map((r) => r.title), ['API 문서 정리', 'GraphQL api 점검']);
  });

  it('52. 숫자가 섞인 제목("3분기 보고")을 앞부분·중간·초성으로 찾는다', () => {
    const past = [
      task('3분기 보고', 'work', '2026-11-23'),
      task('4분기 계획', 'work', '2026-11-22'),
    ];
    assert.deepEqual(
      suggestTasks('3분기', past, { today: TODAY, folderId: null }).map((r) => r.title),
      ['3분기 보고'],
    );
    assert.deepEqual(
      suggestTasks('분기', past, { today: TODAY, folderId: null }).map((r) => r.title),
      ['3분기 보고', '4분기 계획'],
    );
    assert.deepEqual(
      suggestTasks('ㅂㄱ', past, { today: TODAY, folderId: null }).map((r) => r.title),
      ['3분기 보고', '4분기 계획'],
    );
  });

  it('53. 정규식 메타문자(+, *, [, () 등)가 포함된 입력도 안전하게 처리한다', () => {
    const past = [
      task('C++ 과제 제출', 'study', '2026-11-23'),
      task('[긴급] 서버 점검', 'work', '2026-11-24'),
    ];
    assert.deepEqual(
      suggestTasks('c++', past, { today: TODAY, folderId: null }).map((r) => r.title),
      ['C++ 과제 제출'],
    );
    assert.deepEqual(
      suggestTasks('[긴급]', past, { today: TODAY, folderId: null }).map((r) => r.title),
      ['[긴급] 서버 점검'],
    );
  });

  it('54. 호출 후 원본 past 배열을 변경하지 않는다', () => {
    const past = [
      task('주간 회의', 'work', '2026-11-24'),
      task('회의록 정리', 'work', '2026-11-10'),
    ];
    const snapshot = JSON.stringify(past);
    suggestTasks('회의', past, { today: TODAY, folderId: 'work' });
    assert.equal(JSON.stringify(past), snapshot);
  });
});

describe('suggestFolders', () => {
  const folders: FolderRef[] = [
    folder('f1', '회사', '2026-11-10'),
    folder('f2', '회사 일', '2026-11-24'),
    folder('f3', '회계', '2026-11-22'),
    folder('f4', '동호회', '2026-11-23'),
    folder('f5', '집', '2026-11-21'),
    folder('f6', '이사 준비', null),
    folder('f7', 'DevOps', '2026-11-19'),
  ];

  it('55. 이름이 정확히 같은 폴더가 더 오래되었어도 맨 앞에 나온다', () => {
    const res = suggestFolders('회사', folders);
    assert.deepEqual(res.map((f) => f.id), ['f1', 'f2']);
  });

  it('56. 앞부분 일치 > 포함 > 초성 순으로 정렬한다', () => {
    const extra: FolderRef[] = [
      folder('a', '동호회', '2026-11-24'),
      folder('b', '회계', '2026-11-15'),
      folder('c', '회사 일', '2026-11-20'),
    ];
    const res = suggestFolders('회', extra);
    assert.deepEqual(res.map((f) => f.name), ['회사 일', '회계', '동호회']);
  });

  it('57. 초성 "ㅎㅅ"로 "회사", "회사 일"을 lastUsedAt 최근 순으로 찾는다', () => {
    const res = suggestFolders('ㅎㅅ', folders);
    assert.deepEqual(res.map((f) => f.name), ['회사 일', '회사']);
  });

  it('58. 같은 등급에서 lastUsedAt이 null인 폴더는 날짜가 있는 폴더 뒤에 나온다', () => {
    const list: FolderRef[] = [
      folder('a', '이사 준비', null),
      folder('b', '이사 체크', '2026-10-01'),
    ];
    const res = suggestFolders('이사', list);
    assert.deepEqual(res.map((f) => f.id), ['b', 'a']);
  });

  it('59. 영문 대소문자와 앞뒤 공백을 무시하고 정확 일치를 맨 앞에 둔다', () => {
    const list: FolderRef[] = [
      folder('a', 'DevOps 팀', '2026-11-24'),
      folder('b', 'DevOps', '2026-11-01'),
    ];
    const res = suggestFolders('  devops ', list);
    assert.deepEqual(res.map((f) => f.id), ['b', 'a']);
  });

  it('60. 빈 입력이나 공백만 입력하면 빈 목록을 반환한다', () => {
    assert.deepEqual(suggestFolders('', folders), []);
    assert.deepEqual(suggestFolders('   ', folders), []);
  });

  it('61. 기본 limit 3과 최대 limit 8을 지킨다', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      folder(`f${i}`, `프로젝트 ${i}`, `2026-11-${String(10 + i).padStart(2, '0')}`),
    );
    assert.equal(suggestFolders('프로젝트', many).length, 3);
    assert.equal(suggestFolders('프로젝트', many, { limit: 15 }).length, 8);
    assert.equal(suggestFolders('프로젝트', many, { limit: 0 }).length, 0);
  });

  it('62. 조합 중 낱자 "ㅈ" 하나로 폴더를 찾는다', () => {
    const res = suggestFolders('ㅈ', folders);
    assert.deepEqual(res.map((f) => f.name), ['집', '이사 준비']);
  });

  it('63. 원본 folders 배열을 변경하지 않는다', () => {
    const copy = folders.map((f) => ({ ...f }));
    const snapshot = JSON.stringify(copy);
    suggestFolders('회', copy);
    assert.equal(JSON.stringify(copy), snapshot);
  });
});

describe('suggestTasks - 2,000건 규모 정확성', () => {
  it('64. 2,000건 데이터에서 90일 필터·중복 합치기·고른 폴더 우선·등급 정렬이 정확하다', () => {
    const past: PastTask[] = [];
    for (let i = 0; i < 1995; i++) {
      const month = i % 2 === 0 ? '10' : '09';
      const day = String((i % 28) + 1).padStart(2, '0');
      past.push(task(`일반 업무 ${i}`, i % 3 === 0 ? 'work' : 'home', `2026-${month}-${day}`));
    }
    past.push(
      task('회의록 정리', 'home', '2026-11-24'), // 앞부분 일치, 다른 폴더, 최신
      task('회의 안건', 'work', '2026-10-01'), // 앞부분 일치, 고른 폴더
      task('회의 안건', 'other', '2026-09-15'), // 오래된 중복 -> 무시
      task('주간 회의', 'work', '2026-11-24'), // 낱말 시작, 고른 폴더
      task('회의 옛기록', 'work', '2026-08-20'), // 90일 초과 -> 제외
    );

    const res = suggestTasks('회의', past, {
      today: TODAY,
      folderId: 'work',
      limit: 5,
    });
    assert.deepEqual(res.map((r) => r.title), [
      '회의 안건',
      '회의록 정리',
      '주간 회의',
    ]);
    assert.equal(res[0].folderId, 'work');
    assert.equal(res[1].folderId, 'home');
  });

  it('65. 2,000건 데이터에서 초성 검색과 limit 상한(8)이 정확하다', () => {
    const past: PastTask[] = [];
    for (let i = 0; i < 1985; i++) {
      past.push(task(`기록 항목 ${i}`, 'etc', '2026-11-01'));
    }
    for (let i = 1; i <= 15; i++) {
      const day = String(i).padStart(2, '0');
      past.push(
        task(
          `장보기 품목 ${i}`,
          i <= 2 ? 'work' : 'home',
          `2026-11-${day}`,
        ),
      );
    }

    const res = suggestTasks('ㅈㅂ', past, {
      today: TODAY,
      folderId: 'work',
      limit: 10,
    });
    assert.equal(res.length, 8);
    assert.deepEqual(res.slice(0, 4).map((r) => r.title), [
      '장보기 품목 2',
      '장보기 품목 1',
      '장보기 품목 15',
      '장보기 품목 14',
    ]);
  });
});

// 줄 쓰기 연결 (11/24): the line asks for three, in the chosen folder first.
import test from 'node:test';
test('the write line: three suggestions, the line\'s folder first, its own title left out', () => {
  const past = [{ title: '장보기', folderId: 'home', doneOrSeenAt: '2026-11-20' }, { title: '장보기 목록', folderId: 'work', doneOrSeenAt: '2026-11-23' },
    { title: '장부 정리', folderId: 'work', doneOrSeenAt: '2026-11-22' }, { title: '장보기 영수증', folderId: null, doneOrSeenAt: '2026-08-01' }];
  const got = suggestTasks('장', past, { today: '2026-11-24', folderId: 'work', limit: 3 }).map(s => s.title);
  assert.equal(got.length, 3); assert.deepEqual(got.slice(0, 2).sort(), ['장보기 목록', '장부 정리'], 'the chosen folder first');
  assert.ok(!got.includes('장보기 영수증'), 'older than 90 days');
  assert.deepEqual(suggestTasks('ㅈㅂ', past, { today: '2026-11-24', folderId: null }).map(s => s.title)[0], '장보기 목록', '초성');
});
