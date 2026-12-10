// 이어진 날짜 규칙, loaded apart from the first load (Codex int-v14 r1 FIX 6, G-02). compute/linked-dates is needed only
// when a row carries a date link (only a v1.4 command writes one), so the store loads it as soon as such a row shows
// (store open, a pull, a command that writes a link). Rows without links never load it: the switch off reads as ad7c2f0a.
// Codex int-v14 r2 FIX 3, one rule: before the rule has loaded, only a command on a link's rows waits for it
// (touchesLinkRow); if it cannot be loaded, that command alone is refused with nothing changed ('link-rule-unavailable',
// LINK_RULE_RETRY_TEXT) and the next try loads it again. Every other command goes on at once.
import type { LinkRow } from '../compute/linked-dates';
import type { TuOp } from '../model/ops';
import { hasDateLink, readBase, readDueBase } from '../model/task-base';

type LinkRule = (planned: readonly TuOp[], rows: readonly LinkRow[], today: string, at?: number) => TuOp[];
type Row = Pick<LinkRow, 'id' | 'deleted_at' | 'own_values'>;
let rule: LinkRule | null = null;
let loading: Promise<LinkRule> | null = null;
// 끝이 있는 폴더 v1.2 (Codex a5fab5b5 FIX 5, G-02): the unlink notice (store/unlink-notice → compute/base-snap) loads with the
// rule: only a command the rule added something to can need it.
type LinkNotice = typeof import('./unlink-notice');
let notice: LinkNotice | null = null;
// Codex b73be1a8 FIX 1·3: the snap check (store/snap-guard) comes with it too.
type SnapGuard = typeof import('./snap-guard');
let guard: SnapGuard | null = null;
/** The snap check, loaded with the rule (null before). */
export const snapGuardNow = (): SnapGuard | null => guard;

export const LINK_RULE_RETRY_TEXT = '바꾸지 못했어요. 잠시 뒤 다시 해 주세요.';

/** Some live row carries a date link (base or due_base). */
export const hasLinkedRow = (rows: readonly Row[]): boolean => rows.some(r => !r.deleted_at && hasDateLink(r.own_values));

/**
 * An op of the command is on a row holding a date link or on a row a link counts from. linkRuleOps reads only those
 * rows and adds or changes nothing for any other command.
 */
export function touchesLinkRow(ops: readonly TuOp[], rows: readonly Row[]): boolean {
  const ids = new Set(ops.map(op => op.id));
  return rows.some(r => {
    const base = readBase(r.own_values), due = readDueBase(r.own_values);
    return (base || due) && (ids.has(r.id) || base && ids.has(base.id) || due && ids.has(due.id));
  });
}

/** A command that writes a date link (task.set extra is the only op that writes own_values on a task). */
export const writesDateLink = (ops: readonly TuOp[]): boolean =>
  ops.some(op => op.kind === 'task.set' && op.group === 'extra' && hasDateLink(op.value.own_values));

/** The rule once loaded, else null. */
export const linkRuleNow = (): LinkRule | null => rule;
/** The unlink notice, loaded with the rule (null before). */
export const linkNoticeNow = (): LinkNotice | null => notice;

/** Loads the rule once; a failed load (offline before the chunk was fetched) is tried again on the next call. */
export function loadLinkRule(): Promise<LinkRule> {
  return loading ??= Promise.all([import('../compute/linked-dates'), import('./unlink-notice'), import('./snap-guard')]).then(
    ([m, n, g]) => { notice = n; guard = g; return (rule = m.linkRuleOps); },
    e => { loading = null; throw e; },
  );
}

/** Starts loading when `rows` need the rule; never throws. */
export function preloadLinkRule(rows: readonly Row[]): void {
  if (!rule && hasLinkedRow(rows)) loadLinkRule().catch(() => {});
}
