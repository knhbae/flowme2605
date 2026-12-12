import { useEffect, useState } from 'react';
import { seoulDay } from '../../../../lib/flow/task-unit/flow/ask';
import { FIRST_CUT_QA } from '../../../../lib/flow/task-unit/flow/first-cut-qa';

// The device's calendar may be in another zone. Refresh the hub and folder count together at Seoul midnight.
export function useSentDay() {
  const [day, setDay] = useState(() => FIRST_CUT_QA ? seoulDay(new Date().toISOString()) : '');
  useEffect(() => {
    if (!FIRST_CUT_QA) return;
    const refresh = () => setDay(seoulDay(new Date().toISOString()));
    const delay = Date.parse(day + 'T00:00:00+09:00') + 86400000 - Date.now();
    const timer = setTimeout(refresh, Math.max(1, delay));
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [day]);
  return day;
}
