import { createContext } from 'react';
/** today-v4 캘린더 (calendar-v1 K3): the day picked in the calendar while its write line is open. The bar above the
 * keyboard then shows that one day as a chip ([11월 19일 목 ▾]) instead of 오늘 · 내일 · 다음 주. */
export const CalendarWriteDay = createContext<string | null>(null);
