// 하위 항목 메모 (detail-move step2-survey 1, 사용자 12/1 승인 "ㅇㅇ 그렇게해주세요"): a repeat's checklist item may carry a memo.
// - '모든 회차': tu_repeats_v1.checklist[].memo (SQL tu_repeat_valid_stage3 accepts the optional key since 20261202100000).
// - '이번만': the occurrence override's own_values.item_memos = {item id: memo} (tu_occurrences_v1.ext.own_values). Chosen
//   over a new ext key or a new record-note target because occ.put already validates that object with
//   tu_own_values_valid_v1, which 20261202100000 replaces anyway: no op function or record-note change. The repeat's own_values
//   and tasks refuse the key (SQL: tu_repeat_valid_stage3, allow_goal).
// The two are read together, not as a replacement: a day shows the series memo and its own memo (answer 8). Mirrors SQL
// tu_own_values_valid_v1 / tu_repeat_valid_stage3 after supabase/migrations/20261202100000_flowme_tu_links_v1.sql.
// Commands: actions/item-memo-commands.ts.

/**
 * Deploy gate (same steps as LINKS_WRITE):
 * - false (read step): the app reads, keeps and validates item memos, but no command writes a new or changed one.
 * - true (now, 묶음 5 2단계 F4; after 20261202100000 is applied, FLOWME_TU_FIELDS_WRITE is on and the UI mockup is approved).
 */
export const ITEM_MEMO_WRITE: boolean = true;

export const ITEM_MEMO_LIMITS = { memo: 2000, items: 500, id: 160 } as const;
/** {checklist item id: memo} in an occurrence override. */
export type TuItemMemos = Record<string, string>;
export type TuItemMemo = { all?: string; once?: string };

const BAD = /[\0\uD800-\uDFFF]/u;
const plainObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);

/** 1..2000 characters, several lines allowed (SQL tu_text_internal_v1(v,1,2000)). */
export function isItemMemo(x: unknown): x is string {
  if (typeof x !== 'string' || BAD.test(x) || x.length > ITEM_MEMO_LIMITS.memo * 2) return false;
  const n = [...x].length;
  return n >= 1 && n <= ITEM_MEMO_LIMITS.memo;
}

function isItemKey(k: string): boolean {
  if (BAD.test(k) || !/\S/.test(k)) return false;
  const n = [...k].length;
  return n >= 1 && n <= ITEM_MEMO_LIMITS.id;
}

/** own_values.item_memos: 0..500 entries, each a checklist item id (1..160, not blank) with a memo. */
export function isItemMemoMap(x: unknown): x is TuItemMemos {
  if (!plainObject(x)) return false;
  const entries = Object.entries(x);
  return entries.length <= ITEM_MEMO_LIMITS.items && entries.every(([k, v]) => isItemKey(k) && isItemMemo(v));
}

/** The occurrence's own item memos (valid entries only; never throws). */
export function readItemMemos(own: unknown): TuItemMemos {
  if (!plainObject(own) || !plainObject(own.item_memos)) return {};
  const out: TuItemMemos = {};
  for (const [k, v] of Object.entries(own.item_memos)) if (isItemKey(k) && isItemMemo(v)) out[k] = v;
  return out;
}

/** A memo as stored: line breaks kept (\r\n → \n), no NUL, trimmed, at most 2000 characters; empty means none. */
export function cleanItemMemo(text: string | null | undefined): string | undefined {
  const t = [...(text ?? '').replace(/\r\n?/g, '\n').replace(/\0/g, '').trim()].slice(0, ITEM_MEMO_LIMITS.memo).join('').trim();
  return t && isItemMemo(t) ? t : undefined;
}

/**
 * Each checklist item's memos for one day: `all` from the series item, `once` from the occurrence override. Both may show.
 * Items without either are left out.
 */
export function resolveItemMemos(
  repeat: { checklist?: readonly { id: string; memo?: unknown }[] } | null | undefined,
  occurrence?: { ext?: { own_values?: unknown } | null } | null,
): Record<string, TuItemMemo> {
  const once = readItemMemos(occurrence?.ext?.own_values);
  const out: Record<string, TuItemMemo> = {};
  for (const item of repeat?.checklist ?? []) {
    const memo: TuItemMemo = {};
    if (isItemMemo(item.memo)) memo.all = item.memo;
    if (Object.hasOwn(once, item.id)) memo.once = once[item.id];
    if (memo.all !== undefined || memo.once !== undefined) out[item.id] = memo;
  }
  return out;
}

/** One text for both memos (a moved-out round's sub-task memo, a text export): the series memo, then this day's. */
export function itemMemoText(memo: TuItemMemo | undefined): string | null {
  const parts = [memo?.all, memo?.once].filter((s): s is string => Boolean(s));
  return parts.length ? parts.join('\n') : null;
}
