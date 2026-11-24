// today-v4 (preview accounts only): the parts the today screen loads after the preview check, as one chunk (one entry in
// the shared webpack runtime, which counts toward G-02). TuToday imports this file dynamically only.
export { V4Days } from './V4Days';
export { PastDays } from './PastDays';
export { TaskDetail } from './TaskDetail';
// The record parts (ring, chip, sheet) load right after, before the first tap: a weekly goal's ring shown as the plain
// button while they load lost its first tap (Codex int-g r2 P2).
// A press on a goal row's stand-in before then is kept and run by the ring (Codex int-g r3 P2).
import './record/press-wait';
if (typeof window !== 'undefined') void import('./record/RecordSlots').catch(() => {});
