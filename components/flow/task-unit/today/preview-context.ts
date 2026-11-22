import { createContext, useContext } from 'react';
/** True only inside the test-account "today-v4" preview. */
export const PreviewContext = createContext(false);
export const usePreview = () => useContext(PreviewContext);
/** V12-3/7: the past view's notes ("날짜는 밀린 일에서") open 밀린 일 through this window event. */
export const OPEN_OVERDUE_EVENT = 'flowme:v4-open-overdue';
export function openOverdue() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_OVERDUE_EVENT)); }
