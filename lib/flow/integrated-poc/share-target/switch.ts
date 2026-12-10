/**
 * 공유 입구 2단계 (SHARE-ENTRY v1.1): the one switch for the Android share list. Off, the manifest has no share_target,
 * /alpha/share answers 404, and the app neither keeps the worker registered nor reads a share. Turning it on is this line.
 */
export const SHARE_TARGET_ON = false;
