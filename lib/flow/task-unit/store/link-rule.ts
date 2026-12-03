// 이어진 날짜 규칙, loaded apart from the first load (Codex int-v14 r1 FIX 6, G-02). compute/linked-dates is needed only
// when a row carries a date link (linkRuleOps gives [] for rows without one, and only a v1.4 command writes one), so the
// store loads it as soon as such a row shows (store open, a pull, a command that writes a link) and waits for it only on a
// command that comes before it has loaded. Rows without links never load it: the switch off reads as ad7c2f0a.
import type { LinkRow } from '../compute/linked-dates';
import type { TuOp } from '../model/ops';
import { hasDateLink } from '../model/task-base';

type LinkRule = (planned: readonly TuOp[], rows: readonly LinkRow[], today: string, at?: number) => TuOp[];
let rule: LinkRule | null = null;
let loading: Promise<LinkRule> | null = null;

/** Some live row carries a date link (base or due_base). */
export const hasLinkedRow = (rows: readonly Pick<LinkRow, 'deleted_at' | 'own_values'>[]): boolean =>
  rows.some(r => !r.deleted_at && hasDateLink(r.own_values));

/** A command that writes a date link (task.set extra is the only op that writes own_values on a task). */
export const writesDateLink = (ops: readonly TuOp[]): boolean =>
  ops.some(op => op.kind === 'task.set' && op.group === 'extra' && hasDateLink(op.value.own_values));

/** The rule once loaded, else null. */
export const linkRuleNow = (): LinkRule | null => rule;

/** Loads the rule once; a failed load (offline before the chunk was fetched) is tried again on the next call. */
export function loadLinkRule(): Promise<LinkRule> {
  return loading ??= import('../compute/linked-dates').then(
    m => (rule = m.linkRuleOps),
    e => { loading = null; throw e; },
  );
}

/** Starts loading when `rows` need the rule; never throws. */
export function preloadLinkRule(rows: readonly Pick<LinkRow, 'deleted_at' | 'own_values'>[]): void {
  if (!rule && hasLinkedRow(rows)) loadLinkRule().catch(() => {});
}
