// today-v4 (preview accounts only): the parts the today screen loads after the preview check, as one chunk (one entry in
// the shared webpack runtime, which counts toward G-02). Imported dynamically only via v4Part (preview-context.ts).
export { D4Snackbar } from './D4Snackbar';
export { V4Days } from './V4Days';
export { PhoneCalendarSheet } from './PhoneCalendarSheet';
export { PcTimePanel } from './PcTimePanel';
export { PastDays } from './PastDays';
export { TaskDetail } from './TaskDetail';
export { ContinueSheet, ContinuedTrace, FolderViewSheet } from './ContinueParts';
export { OrganizeMode } from '../folders/OrganizeMode';
export { FolderJourneyList } from '../folders/FolderJourneyList';
export { FolderJourneyDetail } from '../folders/FolderJourneyDetail';
export { RepeatRowV4 } from '../repeat/RepeatRowV4';
export { RepeatDetail, RepeatDetailHost } from '../repeat/RepeatDetail';
export { TodayInlineBlock } from './TodayInlineBlock';
export { TodayDoneFold } from './TodayDoneFold';
// The record parts (ring, chip, sheet) load right after, before the first tap: a weekly goal's ring shown as the plain
// button while they load lost its first tap (Codex int-g r2 P2).
// A press on a goal row's stand-in before then is kept and run by the ring (Codex int-g r3 P2).
import './record/press-wait';
if (typeof window !== 'undefined') void import('./record/RecordSlots').catch(() => {});
