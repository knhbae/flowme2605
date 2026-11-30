// 모바일 시간표 (11/30, style-mockup/mobile-timetable-v1.html v8): the phone 오늘 tab's [목록 | 시간표] choice, kept on this
// device. On the first load (TuToday), so nothing is imported here; the timetable itself lives in the lazy preview parts.

export type PhoneTodayView = 'list' | 'grid';
export const PHONE_TODAY_VIEW_KEY = 'flowme:v4:phone-today-view:v1';

/** The view picked last on this device ('list' when nothing is kept or storage is blocked). */
export function readPhoneView(storage: Pick<Storage, 'getItem'> | undefined): PhoneTodayView {
  try { return storage?.getItem(PHONE_TODAY_VIEW_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}

/** Keeps the picked view (private mode or a full storage keeps it in memory only). */
export function writePhoneView(storage: Pick<Storage, 'setItem'> | undefined, view: PhoneTodayView): void {
  try { storage?.setItem(PHONE_TODAY_VIEW_KEY, view); } catch { /* in memory only */ }
}
