/**
 * 묶음 v1.4 screens (import preview, folder v2, today folding, due chips). On from the ON build (12/3, after 20261204100000);
 * its release sets FLOWME_TU_MIN_READ=3 and FLOWME_TU_DATES_WRITE=on, without which a v1.4 write waits (503 dates-off).
 * Off (5c4125cc): every screen is as on ad7c2f0a.
 */
export const V14_UI = true;
/** One switch for the weekly picker, Monday groups, base-date editing and Today hints. */
export const I3_WEEK_PICK = process.env.NEXT_PUBLIC_I3_WEEK_PICK !== 'off';
/**
 * 폴더 보관 button (folder.set closed_on), apart from V14_UI: the server refuses closed_on until FLOWME_TU_DATES_WRITE is on
 * and FLOWME_TU_MIN_READ is 3 (503 dates-off), so it is on only with them (the ON build). Takes effect only with V14_UI on.
 */
export const V14_FOLDER_ARCHIVE = true;
