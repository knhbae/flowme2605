// 링크 항목 명령 (LINK-FIELD-PLAN-v1.md). Data layer only: no screen calls these yet. Every builder returns null while
// LINKS_WRITE is false, so the read step never writes a link (it only keeps lists that already exist).
import { buildOccurrenceEditOp } from '../repeat/edit-model';
import { newOpId } from '../model/ids';
import type { TuOp } from '../model/ops';
import type { TuOccurrence, TuRepeat, TuRepeatDraft } from '../model/stage3';
import type { TuTask } from '../model/types';
import { readExtra, readOwnValues, type TuExtraValues, type TuOwnValues } from '../model/task-extra';
import { cleanLinks, hasLinksKey, LINKS_WRITE, readLinks, sameLinks, type TuLink } from '../model/task-links';
import { seenSeq } from '../store/memory-store';

/** The task's own_values with this link list (an empty list removes the key; nothing left is null). Texts and goal are kept. */
export function nextTaskLinks(own: unknown, links: readonly TuLink[]): TuExtraValues | null {
  const next = { ...readExtra(own) };
  const clean = cleanLinks(links);
  if (clean.length) next.links = clean; else delete next.links;
  return Object.keys(next).length ? next : null;
}

/** A repeat's own_values with this link list (an empty list removes the key). Texts are kept; repeats hold no goal here. */
export function nextRepeatLinks(own: unknown, links: readonly TuLink[]): TuOwnValues {
  const next = { ...readOwnValues(own) };
  const clean = cleanLinks(links);
  if (clean.length) next.links = clean; else delete next.links;
  return next;
}

/**
 * An occurrence override with this list for that day only. null takes the override off (the day shows the repeat's list
 * again); an empty list means "no links this time" and is kept as `links: []`.
 */
export function nextOccurrenceLinks(own: unknown, links: readonly TuLink[] | null): TuOwnValues | null {
  const next = { ...readOwnValues(own) };
  if (links === null) delete next.links; else next.links = cleanLinks(links);
  return Object.keys(next).length ? next : null;
}

/** task.set group 'extra' carrying the new list, or null (switch off, read-only row, or nothing changes). */
export function taskLinksOp(task: TuTask | undefined, links: readonly TuLink[], writeLinks = LINKS_WRITE, now = Date.now()): TuOp | null {
  if (!writeLinks || !task || task.deleted_at) return null;
  if (sameLinks(readLinks(task.own_values), cleanLinks(links))) return null;
  return { kind: 'task.set', group: 'extra', id: task.id, opId: newOpId(), at: now, base: task.seq,
    value: { own_values: nextTaskLinks(task.own_values, links) } } as TuOp;
}

/** The repeat draft (이번부터 / 반복 자세히) with this list, or the draft unchanged while the switch is off. */
export function repeatDraftWithLinks(draft: TuRepeatDraft, links: readonly TuLink[], writeLinks = LINKS_WRITE): TuRepeatDraft {
  if (!writeLinks) return draft;
  const own_values = nextRepeatLinks(draft.own_values, links);
  if (Object.keys(own_values).length) return { ...draft, own_values };
  if (!draft.own_values) return draft;
  return { ...draft, own_values: {} };
}

/** occ.put for "이번만" links on one day, or null (switch off, or nothing changes). */
export function occurrenceLinksOp(repeat: Pick<TuRepeat, 'id' | 'own_values'>, day: string, occurrence: TuOccurrence | undefined,
  links: readonly TuLink[] | null, writeLinks = LINKS_WRITE): TuOp | null {
  if (!writeLinks) return null;
  const own = occurrence?.ext?.own_values;
  if (links === null ? !hasLinksKey(own) : hasLinksKey(own) && sameLinks(readLinks(own), cleanLinks(links))) return null;
  // The repeat's own extras switch (REPEAT_EXTRAS_WRITE) has been on since 20261126160000; pass it so the link list is kept.
  return buildOccurrenceEditOp(repeat, day, { own_values: nextOccurrenceLinks(own, links) }, occurrence, seenSeq(occurrence), true);
}
