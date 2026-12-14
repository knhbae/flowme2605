import { createContext } from 'react';

/**
 * 폴더 화면 1차 review round 3 (12/14): who is signed in right now, read at the moment of an automatic save. TuApp updates
 * it as soon as another tab signs out or switches account, before the old screen unmounts or its store closes, so a save
 * that fires on the way out (blur, unmount, timer) can tell it no longer belongs to this session. null outside TuApp:
 * hosts without a session (fixtures, tests) skip the check.
 */
export const TuSessionOwnerContext = createContext<(() => string | null) | null>(null);
