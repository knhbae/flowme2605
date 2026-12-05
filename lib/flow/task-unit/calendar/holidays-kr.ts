// 한국 공휴일 정적 표 (2026~2028, 월력요항 기준, REPEAT-WIDE-PLAN-v2 §3-3 · §4).
// 첫 로드에 음력 라이브러리를 끌어오지 않기 위해 음력 명절은 S3a 엔진 결과(KASI 대조 통과)를 정적 시드로 두고,
// 대체공휴일 규칙은 순수 함수 buildKoreanHolidaysForYear로 계산한다.
import { addDays, weekday } from '../compute/dates';

export const HOLIDAY_FIRST_YEAR = 2026;
export const HOLIDAY_LAST_YEAR = 2028;
export const HOLIDAY_RANGE_LABEL = '공휴일 2026~2028 · 월력요항 기준';

export type LunarHolidaySeed = {
  /** 설날 연휴 3일: [음력 12월 말일, 1/1, 1/2] */
  readonly seollal: readonly [string, string, string];
  /** 부처님오신날: 음력 4/8 */
  readonly buddha: string;
  /** 추석 연휴 3일: [음력 8/14, 8/15, 8/16] */
  readonly chuseok: readonly [string, string, string];
};

export type ExtraHolidaySeed = {
  readonly date: string;
  readonly name: string;
};

/** 2026~2028 음력 명절 시드 (S3a 음력 엔진 / KASI 대조 결과, holidays-kr.test.ts가 엔진 계산과 일치 검증). */
export const LUNAR_HOLIDAY_SEEDS: Readonly<Record<number, LunarHolidaySeed>> = {
  2026: {
    seollal: ['2026-02-16', '2026-02-17', '2026-02-18'],
    buddha: '2026-05-24',
    chuseok: ['2026-09-24', '2026-09-25', '2026-09-26'],
  },
  2027: {
    seollal: ['2027-02-06', '2027-02-07', '2027-02-08'],
    buddha: '2027-05-13',
    chuseok: ['2027-09-14', '2027-09-15', '2027-09-16'],
  },
  2028: {
    seollal: ['2028-01-26', '2028-01-27', '2028-01-28'],
    buddha: '2028-05-02',
    chuseok: ['2028-10-02', '2028-10-03', '2028-10-04'],
  },
};

/** 확실한 선거일만 포함 (그 밖의 임시공휴일·미확정 선거일은 넣지 않음). */
export const ELECTION_HOLIDAY_SEEDS: Readonly<Record<number, readonly ExtraHolidaySeed[]>> = {
  2026: [{ date: '2026-06-03', name: '전국동시지방선거' }],
  2028: [{ date: '2028-04-12', name: '국회의원선거' }],
};

type HolidayBasis = 'solar' | 'lunar' | 'substitute' | 'election';

export type KoreanHolidayEntry = {
  readonly date: string;
  readonly name: string;
  readonly basis: HolidayBasis;
};

/**
 * 한 해의 한국 공휴일 표를 대체공휴일 규칙까지 포함해 계산한다.
 * - 설날·추석 연휴: 일요일 또는 다른 공휴일과 겹치면 연휴 뒤 첫 평일이 대체공휴일.
 * - 어린이날: 토·일 또는 다른 공휴일과 겹치면 다음 평일이 대체공휴일.
 * - 삼일절·노동절·제헌절·광복절·개천절·한글날·부처님오신날·성탄절: 토·일과 겹치면 다음 평일이 대체공휴일.
 *   (노동절 5/1·제헌절 7/17: 「관공서의 공휴일에 관한 규정」 개정령, 2026-05-01 시행)
 * - 신정·현충일: 대체공휴일 없음.
 */
export function buildKoreanHolidaysForYear(
  year: number,
  lunar: LunarHolidaySeed,
  extras: readonly ExtraHolidaySeed[] = [],
): Readonly<Record<string, string>> {
  const y = String(year);
  const byDate = new Map<string, string[]>();
  const addName = (date: string, name: string) => {
    const list = byDate.get(date);
    if (list) list.push(name);
    else byDate.set(date, [name]);
  };

  // 1. 양력 고정 공휴일
  const solarFixed: readonly [string, string, 'none' | 'weekend' | 'childrens'][] = [
    [`${y}-01-01`, '신정', 'none'],
    [`${y}-03-01`, '삼일절', 'weekend'],
    [`${y}-05-01`, '노동절', 'weekend'],
    [`${y}-05-05`, '어린이날', 'childrens'],
    [`${y}-06-06`, '현충일', 'none'],
    [`${y}-07-17`, '제헌절', 'weekend'],
    [`${y}-08-15`, '광복절', 'weekend'],
    [`${y}-10-03`, '개천절', 'weekend'],
    [`${y}-10-09`, '한글날', 'weekend'],
    [`${y}-12-25`, '성탄절', 'weekend'],
  ];
  for (const [date, name] of solarFixed) addName(date, name);

  // 2. 음력 명절
  addName(lunar.seollal[0], '설날 연휴');
  addName(lunar.seollal[1], '설날');
  addName(lunar.seollal[2], '설날 연휴');
  addName(lunar.buddha, '부처님오신날');
  addName(lunar.chuseok[0], '추석 연휴');
  addName(lunar.chuseok[1], '추석');
  addName(lunar.chuseok[2], '추석 연휴');

  // 3. 확정 선거일·임시공휴일
  for (const extra of extras) addName(extra.date, extra.name);

  // 4. 대체공휴일 계산
  const baseCounts = new Map<string, number>();
  for (const [d, names] of byDate) baseCounts.set(d, names.length);

  const occupied = new Set<string>(byDate.keys());
  const nextWorkday = (fromDate: string): string => {
    let cursor = addDays(fromDate, 1);
    while (weekday(cursor) >= 6 || occupied.has(cursor)) {
      cursor = addDays(cursor, 1);
    }
    return cursor;
  };
  const addSubstitute = (afterDate: string) => {
    const subDate = nextWorkday(afterDate);
    occupied.add(subDate);
    addName(subDate, '대체공휴일');
  };

  // 설날·추석 연휴: 연휴 중 하루라도 일요일이거나 다른 공휴일과 겹치면 연휴 뒤 첫 평일
  const groupSubCovered = new Set<string>();
  for (const group of [lunar.seollal, lunar.chuseok]) {
    const needsSub = group.some(d => weekday(d) === 7 || (baseCounts.get(d) ?? 0) > 1);
    if (needsSub) {
      addSubstitute(group[2]);
      for (const d of group) groupSubCovered.add(d);
    }
  }

  // 어린이날: 토·일 또는 다른 공휴일과 겹치면 다음 평일
  const childrensDay = `${y}-05-05`;
  const childrensSub = weekday(childrensDay) >= 6 || (baseCounts.get(childrensDay) ?? 0) > 1;
  if (childrensSub && !groupSubCovered.has(childrensDay)) {
    addSubstitute(childrensDay);
  }

  // 삼일절·노동절·제헌절·광복절·개천절·한글날·부처님오신날·성탄절: 토·일과 겹치면 다음 평일
  const weekendSubDates = [
    `${y}-03-01`,
    `${y}-05-01`,
    lunar.buddha,
    `${y}-07-17`,
    `${y}-08-15`,
    `${y}-10-03`,
    `${y}-10-09`,
    `${y}-12-25`,
  ];
  const weekendSeen = new Set<string>();
  for (const d of weekendSubDates) {
    if (d === childrensDay && childrensSub) continue;
    if (groupSubCovered.has(d) || weekendSeen.has(d)) continue;
    if (weekday(d) >= 6) {
      weekendSeen.add(d);
      addSubstitute(d);
    }
  }

  const out: Record<string, string> = {};
  for (const date of [...byDate.keys()].sort()) {
    out[date] = byDate.get(date)!.join('·');
  }
  return out;
}

const ALL_HOLIDAYS: Record<string, string> = {};
for (let year = HOLIDAY_FIRST_YEAR; year <= HOLIDAY_LAST_YEAR; year++) {
  Object.assign(ALL_HOLIDAYS, buildKoreanHolidaysForYear(year, LUNAR_HOLIDAY_SEEDS[year], ELECTION_HOLIDAY_SEEDS[year]));
}

/** 2026~2028년 한국 공휴일 정적 표 (`YYYY-MM-DD` → 이름). 2029년 이후는 비어 있다. */
export const HOLIDAYS_KR: Readonly<Record<string, string>> = ALL_HOLIDAYS;

/** `YYYY-MM-DD`의 공휴일 이름. 2026~2028 범위 밖이거나 평일이면 null. */
export function holidayName(date: string): string | null {
  return HOLIDAYS_KR[date] ?? null;
}

export function isKoreanHoliday(date: string): boolean {
  return date in HOLIDAYS_KR;
}
