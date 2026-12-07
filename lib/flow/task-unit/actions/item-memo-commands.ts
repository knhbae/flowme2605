// 하위 항목 메모 명령 (detail-move step2-survey 1). Data layer only: no screen calls these yet. Every builder answers null (or
// the draft unchanged) while ITEM_MEMO_WRITE is false, so the read step never writes an item memo; existing ones are kept.
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat, TuRepeatDraft } from '../model/stage3';
import { readOwnValues, type TuOwnValues } from '../model/task-extra';
import { cleanItemMemo, ITEM_MEMO_WRITE, readItemMemos } from '../model/item-memo';
import { seenSeq } from '../store/memory-store';

type ChecklistItem = NonNullable<TuRepeatDraft['checklist']>[number];

/** The checklist with this item's '모든 회차' memo set (empty or null removes it). Other items are untouched. */
export function checklistWithMemo(checklist: readonly ChecklistItem[], itemId: string, memo: string | null): ChecklistItem[] {
  const clean = cleanItemMemo(memo);
  return checklist.map(item => {
    if (item.id !== itemId) return { ...item };
    const { memo: _old, ...rest } = item;
    return clean ? { ...rest, memo: clean } : rest;
  });
}

/**
 * The repeat draft (이번부터 / 반복 자세히) with this item's '모든 회차' memo, or the draft unchanged: switch off, or no such
 * item. The draft is then saved through the usual repeat edit (split), which keeps every other field.
 */
export function repeatDraftWithItemMemo(draft: TuRepeatDraft, itemId: string, memo: string | null, writeMemo = ITEM_MEMO_WRITE): TuRepeatDraft {
  if (!writeMemo || !draft.checklist?.some(item => item.id === itemId)) return draft;
  return { ...draft, checklist: checklistWithMemo(draft.checklist, itemId, memo) };
}

/** The occurrence override with this item's '이번만' memo (empty or null removes it). Texts, links and other memos are kept. */
export function nextOccurrenceItemMemos(own: unknown, itemId: string, memo: string | null): TuOwnValues | null {
  const next = { ...readOwnValues(own) };
  const memos = { ...readItemMemos(own) };
  const clean = cleanItemMemo(memo);
  if (clean) memos[itemId] = clean; else delete memos[itemId];
  if (Object.keys(memos).length) next.item_memos = memos; else delete next.item_memos;
  return Object.keys(next).length ? next : null;
}

/** occ.put for one item's '이번만' memo on one day, or null (switch off, no such item, or nothing changes). r6 원칙 2: base is
 * the round version the memo box showed when writing started in it (TaskDetail keeps it); without one, the copy's own. */
export function occurrenceItemMemoOp(repeat: Pick<TuRepeat, 'id' | 'checklist'>, day: string, occurrence: TuOccurrence | undefined,
  itemId: string, memo: string | null, writeMemo = ITEM_MEMO_WRITE, base?: number): TuOp | null {
  if (!writeMemo || !repeat.checklist.some(item => item.id === itemId)) return null;
  const own = occurrence?.ext?.own_values;
  const before = readItemMemos(own)[itemId];
  if ((before ?? undefined) === cleanItemMemo(memo)) return null;
  // The repeat's own extras switch (REPEAT_EXTRAS_WRITE) has been on since 20261126160000; pass it so the override is kept.
  return buildOccurrenceEditOp(repeat, day, { own_values: nextOccurrenceItemMemos(own, itemId, memo) }, occurrence, base ?? seenSeq(occurrence), true);
}
