// 이어진 날짜 규칙, loaded apart from the first load (Codex int-v14 r1 FIX 6, G-02). compute/linked-dates is needed only
// when a row carries a date link (only a v1.4 command writes one), so the store loads it as soon as such a row shows
// (store open, a pull, a command that writes a link). Rows without links never load it: the switch off reads as ad7c2f0a.
// Codex int-v14 r2 FIX 3, one rule: only a command on a link's rows waits for the rule (linkNeed 'touches'); if it cannot be
// loaded, that command alone is refused with nothing changed ('link-rule-unavailable', LINK_RULE_RETRY_TEXT) and the next
// try loads it again. Every other command goes on at once.
import type { LinkRow } from '../compute/linked-dates';
import type { TuOp } from '../model/ops';
import { hasDateLink, readBase, readDueBase } from '../model/task-base';

type LinkRule = (planned: readonly TuOp[], rows: readonly LinkRow[], today: string, at?: number) => TuOp[];
type Row = Pick<LinkRow, 'id' | 'deleted_at' | 'own_values'>;
let rule: LinkRule | null = null;
let loading: Promise<LinkRule> | null = null;
let load = () => import('../compute/linked-dates');

export const LINK_RULE_RETRY_TEXT = '바꾸지 못했어요. 잠시 뒤 다시 해 주세요.';

/** Some live row carries a date link (base or due_base). */
export const hasLinkedRow = (rows: readonly Row[]): boolean => rows.some(r => !r.deleted_at && hasDateLink(r.own_values));

/**
 * What a command needs of the rule. linkRuleOps reads only the rows a command's ops are on and adds or changes something
 * only when one of them holds a date link or is a row a link counts from: 'touches' (it waits for the rule), 'apart'
 * (links exist, none on these rows: the rule would add nothing), 'none' (no row holds a link).
 */
export function linkNeed(ops: readonly TuOp[], rows: readonly Row[]): 'none' | 'apart' | 'touches' {
  const ids = new Set(ops.map(op => op.id));
  let any = false;
  for (const r of rows) {
    const base = readBase(r.own_values), due = readDueBase(r.own_values);
    if (!base && !due) continue;
    if (ids.has(r.id) || (base && ids.has(base.id)) || (due && ids.has(due.id))) return 'touches';
    any = true;
  }
  return any ? 'apart' : 'none';
}

/** A command that writes a date link (task.set extra is the only op that writes own_values on a task). */
export const writesDateLink = (ops: readonly TuOp[]): boolean =>
  ops.some(op => op.kind === 'task.set' && op.group === 'extra' && hasDateLink(op.value.own_values));

/** The rule once loaded, else null. */
export const linkRuleNow = (): LinkRule | null => rule;

/** Loads the rule once; a failed load (offline before the chunk was fetched) is tried again on the next call. */
export function loadLinkRule(): Promise<LinkRule> {
  return loading ??= load().then(
    m => (rule = m.linkRuleOps),
    e => { loading = null; throw e; },
  );
}

/** Starts loading when `rows` need the rule; never throws. */
export function preloadLinkRule(rows: readonly Row[]): void {
  if (!rule && hasLinkedRow(rows)) loadLinkRule().catch(() => {});
}

/** Tests only: how the chunk is fetched (a failing fetch stands for a device offline before it was loaded). */
export function setLinkRuleLoadForTest(next: typeof load): void { load = next; }
