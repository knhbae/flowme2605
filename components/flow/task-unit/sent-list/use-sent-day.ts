import { useEffect, useState } from 'react';
import { seoulDay } from '../../../../lib/flow/task-unit/flow/ask';
import { useFirstCut } from '../FirstCut';

// The device's calendar may be in another zone. Refresh the hub and folder count together at Seoul midnight.
export function useSentDay() {
  const creator = useFirstCut().creator;
  const [day, setDay] = useState(() => creator ? seoulDay(new Date().toISOString()) : '');
  useEffect(() => {
    if (!creator) return;
    const refresh = () => setDay(seoulDay(new Date().toISOString()));
    if (!day) { refresh(); return; }
    const delay = Date.parse(day + 'T00:00:00+09:00') + 86400000 - Date.now();
    const timer = setTimeout(refresh, Math.max(1, delay));
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [day, creator]);
  return day;
}
