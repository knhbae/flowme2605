/** 묶음 v1.4 screens (import preview, folder v2, today folding, due chips). Off: every screen is as on ad7c2f0a. */
export const V14_UI = false;
/**
 * 폴더 보관 button (folder.set closed_on), apart from V14_UI: the server refuses closed_on until FLOWME_TU_DATES_WRITE is on
 * and FLOWME_TU_MIN_READ is 3 (503 dates-off), so this turns on only after that. Takes effect only with V14_UI on.
 */
export const V14_FOLDER_ARCHIVE = false;
