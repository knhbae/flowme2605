// 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1): the folder rows of repeats that wait for their 기준 날, and 날짜 정하기 for one whose
// 기준 날 was deleted with no date (it comes back on the day picked, or is made again under its name; anchorPickOps).
// Loaded only for a folder holding such a repeat (FolderV2Detail), so other folders never load the series rule.
import { useMemo, useState } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { anchorPickOps, seriesRuleData } from '../../../../lib/flow/task-unit/compute/anchor-series-rule';
import { seriesFolderRows, type SeriesFolderRow } from '../../../../lib/flow/task-unit/compute/anchor-series-view';
import { isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { eulReul } from '../../../../lib/flow/task-unit/compute/today-d4';
import { FIRST_CUT_QA } from '../../../../lib/flow/task-unit/flow/first-cut-qa';
import type { TuAnchorSeries } from '../../../../lib/flow/task-unit/model/anchor-series';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { SheetHead, SheetSection } from '../today/SheetShell';
import s from '../v14-ui.module.css';

export default function SeriesRows({ store, series, tasks, repeats, folderId, today, onOpenDate }: {
  store: TuStore;
  series: readonly TuAnchorSeries[];
  /** The account's tasks: a row follows its 이정표 (a date set, a delete). */
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  folderId: string;
  today: string;
  /** A waiting row opens its 이정표's date sheet. */
  onOpenDate: (anchorId: string) => void;
}) {
  const rows = useMemo(() => {
    const byId = new Map(tasks.map(t => [t.id, t]));
    return seriesFolderRows(series, folderId, id => byId.get(id), id => repeats.find(r => r.id === id), today);
  }, [series, tasks, repeats, folderId, today]);
  const [pick, setPick] = useState<SeriesFolderRow | null>(null);
  const [day, setDay] = useState(today);
  const [failed, setFailed] = useState(false);
  if (!rows.length) return null;

  async function save() {
    if (!pick?.anchorId || !isTuDate(day) || store.readOnly) return;
    try {
      await store.commitOps(checkCommand(anchorPickOps(pick.anchorId, day, seriesRuleData(store), today)));
      setPick(null);
    } catch (e) {
      // The rule could not be loaded: the store already said '잠시 뒤 다시 해 주세요'; nothing changed, the sheet stays.
      if (!(e instanceof RangeError && e.message === 'link-rule-unavailable')) setFailed(true);
    }
  }

  return (
    <div data-v14-series-rows="">
      {rows.map(r => {
        const body = (
          <>
            <div className={s.rowTitle}>{r.title}</div>
            <div className={s.rowMeta}><span>{r.meta}</span></div>
          </>
        );
        return (
          <div key={r.id} className={s.row} data-v14-series={r.state} data-review-series={FIRST_CUT_QA ? r.id : undefined}>
            <span className={s.rowCk} aria-hidden="true"><i /></span>
            {r.state === 'waiting' && r.anchorId ? (
              <button type="button" className={s.rowBodyBtn} disabled={store.readOnly} onClick={() => onOpenDate(r.anchorId!)}>{body}</button>
            ) : (
              <div className={s.rowBodyBtn}>{body}</div>
            )}
            {r.state === 'orphan' && r.anchorId && (
              <button type="button" className={s.btn + ' ' + s.btnS + ' ' + s.btnSm} disabled={store.readOnly} data-v14-series-pick={r.id}
                onClick={() => { setDay(today); setFailed(false); setPick(r); }}>
                날짜 정하기 ›
              </button>
            )}
          </div>
        );
      })}
      {rows.some(r => r.state === 'orphan') && (
        <p className={s.note} data-v14-series-note="">날짜를 다시 정하기 전까지 오늘 화면과 밀린 일에는 나오지 않아요.</p>
      )}
      {pick && (
        <div className={s.scrim} data-v4-scrim="" onClick={() => setPick(null)}>
          <SheetSection
            close={() => setPick(null)}
            className={s.sheet + ' ' + s.sheetHasFoot}
            role="dialog"
            aria-modal="true"
            aria-label={`${pick.anchorTitle}${eulReul(pick.anchorTitle)} 골라 주세요`}
            data-v14-series-pick-sheet=""
            data-v4-sheet=""
            onClick={e => e.stopPropagation()}
          >
            <SheetHead title={`${pick.anchorTitle}${eulReul(pick.anchorTitle)} 골라 주세요`} close={() => setPick(null)} />
            <div className={s.sbody}>
              <input type="date" className={s.dateInput} value={day} onChange={e => setDay(e.target.value)}
                aria-label={`${pick.anchorTitle} 날짜`} data-v14-series-pick-input="" />
              {failed && <p className={s.sheetSub} role="alert">날짜를 저장하지 못했어요. 다시 해 주세요.</p>}
            </div>
            <div className={s.sfoot}>
              <button type="button" className={s.btn + ' ' + s.btnP} disabled={!isTuDate(day) || store.readOnly}
                data-v14-series-pick-save="" onClick={() => void save()}>
                정하기
              </button>
            </div>
          </SheetSection>
        </div>
      )}
    </div>
  );
}
