'use client';
// The old screen is closed (owner approval 11/23, server env FLOWME_ALPHA_OLD_SCREEN=closed). The page passes the server's
// answer down once; screens that used to link to /alpha/old read it here instead of each taking a prop.
import { createContext, useContext, type ReactNode } from 'react';

export const OLD_SCREEN_CLOSED_NOTICE = '예전 화면은 닫혔어요. 옮겨 온 글은 설정 › 예전 글 보기에서 볼 수 있어요.';
export const OLD_SCREEN_CLOSED_GATE = '예전 화면은 닫혔어요. 이 계정의 글은 지우지 않고 그대로 보관하고 있어요.';

const OldScreen = createContext(false);
export function OldScreenProvider({ closed, children }: { closed: boolean; children: ReactNode }) {
  return <OldScreen.Provider value={closed}>{children}</OldScreen.Provider>;
}
export function useOldScreenClosed(): boolean { return useContext(OldScreen); }

/** Fragments never reach the server, so an old hash bookmark (/alpha#flowme/space) is sent here to the same address a
 * query bookmark gets from the server: /alpha?old=closed, which shows the notice once. Anything else is unchanged. */
export function closedBookmarkTarget(found: string | null, closed: boolean): string | null {
  return closed && found?.startsWith('/alpha/old') ? '/alpha?old=closed' : found;
}

/** True once per page load when the old screen's address sent the browser here (/alpha?old=closed); the key is removed
 * from the address so a reload does not show the notice again. */
export function takeOldScreenNotice(loc: Pick<Location, 'href'> = location, hist: Pick<History, 'replaceState' | 'state'> = history): boolean {
  const url = new URL(loc.href);
  if (url.searchParams.get('old') !== 'closed') return false;
  url.searchParams.delete('old');
  try { hist.replaceState(hist.state, '', url.pathname + url.search + url.hash); } catch { /* the notice still shows */ }
  return true;
}
