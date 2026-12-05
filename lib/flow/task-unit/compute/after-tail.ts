// 다음 할 일 v1 (12/5, NEXT-TASK-UX-v1 · mockup next-task-link-v1 ①④⑥⑦): the one-line tail under a top-level row that follows
// another or is followed by one. "이어진 두 일은 어디서든 서로의 이름이 보인다."
//   list   → 아이 데리고 오기 · 12:00      ← 아이 학원 데려다주기 다음 · 12/6      → 첫째 외 1
//   grid   → 12:00 데리고 오기             ← 08:00 데려다주기   (a block under 30 minutes: a small → / ← before its title)
// Top-level tasks only (a 하위 할 일 row has none). A previous task that was deleted gives no tail (자세히 still says
// '지워진 할 일에서'). Followers are found, never stored (model/task-after followersOf); one index per tasks snapshot.
import { compareOrder } from '../model/sort-key';
import { readAfter } from '../model/task-after';
import type { TuTask } from '../model/types';

type Row = Pick<TuTask, 'id' | 'title' | 'parent_id' | 'deleted_at' | 'own_values' | 'do_unit' | 'do_date' | 'do_time' | 'sort_key'>;

export type AfterTail = {
  dir: 'prev' | 'next';
  /** The other task (the first one, when several follow). */
  id: string;
  title: string;
  /** List words after the title: next '12:00' · '12/8' · '12/8 12:00' · ''; prev its day when not this row's day, else ''. */
  when: string;
  /** Grid words before the title: the other's day when not this one's, else its time, else ''. */
  at: string;
  /** How many more follow (next only). */
  more: number;
};

/** A block shorter than this shows a small → / ← before its title instead of a tail line. */
export const AFTER_TAIL_SHORT_MIN = 30;

const dayOf = (t: Row) => (t.do_unit === 'day' && t.do_date ? t.do_date : null);
const timeOf = (t: Row) => (t.do_time ? t.do_time.slice(0, 5) : null);
const monthDay = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
export const afterTitle = (t: Pick<TuTask, 'title'>) => t.title.trim() || '할 일';

/** Followers by when: day (none last), then time (none last), then list order. */
function byWhen(a: Row, b: Row): number {
  const da = dayOf(a) ?? '~', db = dayOf(b) ?? '~';
  if (da !== db) return da < db ? -1 : 1;
  const ta = timeOf(a) ?? '~', tb = timeOf(b) ?? '~';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return compareOrder(a, b);
}

type Index = { byId: Map<string, Row>; followers: Map<string, Row[]> };
const indexes = new WeakMap<readonly Row[], Index>();
function indexOf(tasks: readonly Row[]): Index {
  const known = indexes.get(tasks);
  if (known) return known;
  const byId = new Map<string, Row>(), followers = new Map<string, Row[]>();
  for (const t of tasks) {
    byId.set(t.id, t);
    if (t.deleted_at || t.parent_id) continue;
    const prev = readAfter(t.own_values);
    if (!prev || prev === t.id) continue;
    const list = followers.get(prev);
    if (list) list.push(t); else followers.set(prev, [t]);
  }
  for (const list of followers.values()) list.sort(byWhen);
  const made = { byId, followers };
  indexes.set(tasks, made);
  return made;
}

/** The live top-level tasks that follow `id`, by when. */
export function tailFollowers<T extends Row>(tasks: readonly T[], id: string): T[] {
  return (indexOf(tasks).followers.get(id) ?? []) as T[];
}

function nextWhen(other: Row, here: string | null): string {
  const d = dayOf(other), t = timeOf(other);
  if (!d) return '';
  if (d === here) return t ?? '';
  return t ? monthDay(d) + ' ' + t : monthDay(d);
}
/** 자세히 '이어진 일' (mockup ⑧ '→ 제출하기 · 12/8'): a follower's when, seen from the task it follows. */
export function afterNextWhen(other: Row, from: Row): string {
  return nextWhen(other, dayOf(from));
}
function gridAt(other: Row, here: string | null): string {
  const d = dayOf(other);
  if (d && d !== here) return monthDay(d);
  return d ? timeOf(other) ?? '' : '';
}

/** The row's tails: the task it follows (if live and top-level), then the first of its followers. */
export function afterTails(tasks: readonly Row[], task: Row | null | undefined): AfterTail[] {
  if (!task || task.deleted_at || task.parent_id) return [];
  const { byId, followers } = indexOf(tasks);
  const here = dayOf(task), out: AfterTail[] = [];
  const prevId = readAfter(task.own_values);
  const prev = prevId && prevId !== task.id ? byId.get(prevId) : undefined;
  if (prev && !prev.deleted_at && !prev.parent_id) {
    const d = dayOf(prev);
    out.push({ dir: 'prev', id: prev.id, title: afterTitle(prev), when: d && d !== here ? monthDay(d) : '', at: gridAt(prev, here), more: 0 });
  }
  const next = followers.get(task.id) ?? [];
  if (next.length) out.push({ dir: 'next', id: next[0].id, title: afterTitle(next[0]), when: nextWhen(next[0], here), at: gridAt(next[0], here), more: next.length - 1 });
  return out;
}

/** List words: `main` in the link colour, `soft` greyed ('다음', '다음 · 12/6'). */
export function afterTailWords(t: AfterTail): { main: string; soft: string } {
  if (t.dir === 'prev') return { main: '← ' + t.title, soft: '다음' + (t.when ? ' · ' + t.when : '') };
  return { main: '→ ' + t.title + (t.more ? ' 외 ' + t.more : t.when ? ' · ' + t.when : ''), soft: '' };
}
export function afterTailText(t: AfterTail): string {
  const w = afterTailWords(t);
  return w.soft ? w.main + ' ' + w.soft : w.main;
}
/** Grid words: the time (or day) first. */
export function afterGridText(t: AfterTail): string {
  return (t.dir === 'prev' ? '← ' : '→ ') + (t.at ? t.at + ' ' : '') + t.title + (t.more ? ' 외 ' + t.more : '');
}
/** A short block's mark before its title: '←', '→' or '←→'. */
export function afterMark(tails: readonly AfterTail[]): string {
  return tails.map(t => (t.dir === 'prev' ? '←' : '→')).join('');
}
