// 이어진 날짜 kit, one chunk loaded apart from the first load (store/link-rule, G-02): the rule (compute/linked-dates), the
// unlink notice (store/unlink-notice) and the snap check (store/snap-guard). One import, one chunk request.
export { linkRuleOps } from '../compute/linked-dates';
export { announceUnlink, LINKED_TOO_MANY_TEXT, unlinkNotice } from './unlink-notice';
export { linksAfter, linksBefore, prepareSnaps, retryWithRule, snapsBeforeSend } from './snap-guard';
