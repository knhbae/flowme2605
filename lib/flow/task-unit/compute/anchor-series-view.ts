// 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 '화면에 보이는 상태와 문구'): the folder rows of series that show no repeat now.
// A series with a live repeat on the days is that repeat's row; these are the rest, in the spec's words.
import type { TuAnchorSeries } from '../model/anchor-series';
import type { TuRepeat, TuTask } from '../model/types';
import { ruleLabel } from '../repeat/engine';
import { seriesPlacement } from './anchor-series-rule';
import { eulReul } from './today-d4';

export type SeriesFolderRow = {
  id: string;
  /** The repeat's name ('단어 외우기'). */
  title: string;
  /** waiting: its 이정표 has no date · orphan: its 이정표 was deleted with no date · past: every counted day is past. */
  state: 'waiting' | 'orphan' | 'past';
  /** '시험 날을 정하면 시작해요 · 매일 7회' · '기준 날이 지워졌어요' · '12/1~12/7 · 날짜가 모두 지났어요' */
  meta: string;
  anchorId: string | null;
  /** The 이정표's name now, or its kept copy once it is gone (the pick sheet's "시험 날을 골라 주세요"). */
  anchorTitle: string;
};

const slashDay = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
/** '매일 7회' (a count), or the rule alone. */
export const seriesRuleWords = (s: Pick<TuAnchorSeries, 'definition' | 'end_count'>): string =>
  ruleLabel(s.definition.rule) + (s.end_count ? ` ${s.end_count}회` : '');
const dayOf = (t: TuTask | undefined) => (t && !t.deleted_at && t.do_unit !== 'none' ? t.do_date : null);

/** The live series of `folderId` that show no live repeat, oldest first, with the row each one gets. */
export function seriesFolderRows(series: readonly TuAnchorSeries[], folderId: string, getTask: (id: string) => TuTask | undefined,
  getRepeat: (id: string) => TuRepeat | undefined, today: string): SeriesFolderRow[] {
  const rows: SeriesFolderRow[] = [];
  const ordered = [...series].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  for (const s of ordered) {
    if (s.deleted_at || s.folder_id !== folderId) continue;
    const shown = s.projection_id ? getRepeat(s.projection_id) : undefined;
    if (shown && !shown.deleted_at) continue;
    const anchor = s.anchor_task_id ? getTask(s.anchor_task_id) : undefined;
    const anchorTitle = anchor && !anchor.deleted_at ? anchor.title : s.anchor_title;
    const base = { id: s.id, title: s.definition.title, anchorId: s.anchor_task_id, anchorTitle };
    if (!anchor || anchor.deleted_at) { rows.push({ ...base, state: 'orphan', meta: '기준 날이 지워졌어요' }); continue; }
    const date = dayOf(anchor);
    if (!date) { rows.push({ ...base, state: 'waiting', meta: `${anchorTitle}${eulReul(anchorTitle)} 정하면 시작해요 · ${seriesRuleWords(s)}` }); continue; }
    const counted = seriesPlacement(s, date, today).counted;
    // No round of its rule falls in the span counted from this date (Codex r1 FIX 11): the rule waits for another date.
    if (!counted) { rows.push({ ...base, state: 'past', meta: '이 날짜로는 넣을 날이 없어요' }); continue; }
    const span = slashDay(counted.first) + (counted.last && counted.last !== counted.first ? '~' + slashDay(counted.last) : '') + ' · ';
    rows.push({ ...base, state: 'past', meta: span + '날짜가 모두 지났어요' });
  }
  return rows;
}
