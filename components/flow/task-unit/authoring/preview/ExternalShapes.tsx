'use client';
/**
 * 계획 만들기 v7.5 "다른 곳에 쓰기" shapes: 캘린더 · 표 · 메모 · 노션. Drawing only; every number and word comes from
 * lib/flow/task-unit/authoring/preview/export.ts (ported from the v7.5 mockup's render*PreviewHtml functions).
 * Colors come from the host's --a-* variables.
 */
import { Fragment, useState } from 'react';
import type { PreviewModel } from '../../../../../lib/flow/task-unit/authoring/preview/model';
import {
  calendarMonths, calendarWeeks, defaultMonth, defaultWeek, memoPreview, monthGrid, notionPreview, tableModel, weekGrid,
  CALENDAR_EMPTY, TENTATIVE_NOTE, type AgendaEntry, type MonthCell, type MonthKey, type TableColKey,
} from '../../../../../lib/flow/task-unit/authoring/preview/export';
import s from './shapes.module.css';

const keyOfMonth = (k: MonthKey) => k.y + '-' + String(k.m).padStart(2, '0');

/** A choice that holds only while the plan's default stays the same (a new date or plan starts over from its default). */
function usePicked<T>(base: string) {
  const [picked, setPicked] = useState<{ base: string; value: T } | null>(null);
  const value = picked && picked.base === base ? picked.value : null;
  return [value, (v: T | null) => setPicked(v === null ? null : { base, value: v })] as const;
}

// --- 캘린더 모양 -----------------------------------------------------------------------------------------------------

export function CalendarShape({ model }: { model: PreviewModel }) {
  const baseMonth = defaultMonth(model);
  const baseWeek = defaultWeek(model);
  const base = keyOfMonth(baseMonth) + '|' + baseWeek + '|' + model.items.length;
  const [pickedMonth, setMonth] = usePicked<MonthKey>(base);
  const [pickedWeek, setWeek] = usePicked<string>(base);
  const [pickedDay, setDay] = usePicked<string>(base);
  const [sub, setSub] = useState<'month' | 'week'>('month');

  if (!model.items.length) return <div className={s.calCard} data-shape="calendar"><p className={s.empty}>{CALENDAR_EMPTY}</p></div>;

  const week = model.hasTimed && sub === 'week';
  const month = pickedMonth ?? baseMonth;
  const monday = pickedWeek ?? baseWeek;
  const mg = week ? null : monthGrid(model, month, pickedDay);
  const wg = week ? weekGrid(model, monday) : null;
  const title = mg ? mg.title : wg!.title;
  const pickLabel = (week ? '주 고르기' : '월 고르기') + ': ' + title;

  return <div className={s.calCard} data-shape="calendar">
    <div className={s.calTop}>
      <label className={s.pick}>
        <span aria-hidden="true">{title}</span>
        <span className={s.chev} aria-hidden="true">▾</span>
        {week
          ? <select aria-label={pickLabel} value={monday} onChange={(e) => setWeek(e.target.value)}>
            {calendarWeeks(model, monday).map((o) => <option key={o.key} value={o.key}>{o.label} · {o.sub}</option>)}
          </select>
          : <select aria-label={pickLabel} value={keyOfMonth(month)} onChange={(e) => {
            const [y, m] = e.target.value.split('-').map(Number);
            setMonth({ y, m });
            setDay(null);
          }}>
            {calendarMonths(model, month).map((o) => <option key={o.key} value={keyOfMonth(o)}>{o.label} · {o.sub}</option>)}
          </select>}
      </label>
      <span className={s.calCount}>{mg ? mg.countText : wg!.countText}</span>
    </div>
    {model.hasTimed && <div className={s.subBar}>
      <button type="button" className={s.switch} role="switch" aria-checked={week} aria-label="달 보기와 주 시간표 전환"
        onClick={() => setSub(week ? 'month' : 'week')}>
        <span className={s.seg} data-on={!week ? '' : undefined}>달 보기</span>
        <span className={s.seg} data-on={week ? '' : undefined}>주 시간표</span>
      </button>
    </div>}
    {model.tentative && <div className={s.calNote}>{TENTATIVE_NOTE}</div>}
    {mg && <>
      <div className={s.wdRow} aria-hidden="true">{mg.weekdays.map((w) => <span key={w}>{w}</span>)}</div>
      <div className={s.grid}>
        {mg.cells.map((c) => <DayCell key={c.date} cell={c} selected={pickedDay === c.date && c.has}
          onPick={() => setDay(pickedDay === c.date ? null : c.date)} />)}
      </div>
    </>}
    {wg && <>
      {wg.periods.length > 0 && <div className={s.wkPeriod}>
        <div className={s.wkPeriodLbl}>{wg.periodLabel}</div>
        <div className={s.wkPeriodList}>{wg.periods.map((p, i) => <span key={i} className={s.wkPill}>{p}</span>)}</div>
      </div>}
      <div className={s.wkScroll} tabIndex={0} role="group" aria-label={'주 시간표 ' + wg.title}>
        <div className={s.wkInner}>
          <div className={s.wkRow}>
            <div className={s.wkHd}>시각</div>
            {wg.days.map((d) => <div key={d.date} className={s.wkHd} data-has={d.has ? '' : undefined}>{d.label}</div>)}
          </div>
          {wg.allDay && <div className={s.wkRow} data-allday="">
            <div className={s.wkAllDayLbl}>하루<br />종일</div>
            {wg.allDay.map((list, i) => <div key={i} className={s.wkAllDayCell}>
              {list.map((t, j) => <div key={j} className={s.wkChip} title={t}>{t}</div>)}
            </div>)}
          </div>}
          <div className={s.wkRow} style={{ height: wg.trackRem + 1 + 'rem' }}>
            <div className={s.wkHours} style={{ height: wg.trackRem + 'rem' }}>
              {wg.hours.map((h) => <span key={h.label} className={s.wkHour} style={{ top: h.topRem + 'rem' }}>{h.label}</span>)}
            </div>
            {wg.bars.map((list, i) => <div key={i} className={s.wkCol} style={{ height: wg.trackRem + 'rem' }}>
              {wg.hours.map((h) => <div key={h.label} className={s.wkLine} style={{ top: h.topRem + 'rem' }} />)}
              {list.map((b) => <div key={b.id} className={s.wkBar} style={{ top: b.topRem + 'rem', height: b.heightRem + 'rem' }} title={b.title + ' ' + b.time}>
                <strong>{b.title}</strong>
                {b.showTime ? <span>{b.time}</span> : <span className={s.sr}>{b.time}</span>}
              </div>)}
            </div>)}
          </div>
        </div>
      </div>
    </>}
    <Agenda entries={(mg ?? wg)!.agenda} more={(mg ?? wg)!.moreText} empty={(mg ?? wg)!.emptyText} />
  </div>;
}

function DayCell({ cell, selected, onPick }: { cell: MonthCell; selected: boolean; onPick: () => void }) {
  const inner = <>
    <span className={s.dnum}>{cell.day}</span>
    {cell.points > 0 && <span className={s.dots} aria-hidden="true">
      {cell.points <= 3
        ? Array.from({ length: cell.points }, (_, i) => <span key={i} className={s.dot} />)
        : <span className={s.cnt}>{cell.points}개</span>}
    </span>}
    {cell.band && <span className={s.band} data-start={cell.band.start ? '' : undefined} data-end={cell.band.end ? '' : undefined} aria-hidden="true" />}
  </>;
  const attrs = { 'data-out': cell.inMonth ? undefined : '', 'data-has': cell.has ? '' : undefined, 'data-sel': selected ? '' : undefined };
  if (!cell.has) return <div className={s.cell} {...attrs}>{inner}</div>;
  return <button type="button" className={s.cell} {...attrs} aria-pressed={selected} aria-label={cell.label} onClick={onPick}>{inner}</button>;
}

function Agenda({ entries, more, empty }: { entries: AgendaEntry[]; more: string; empty: string }) {
  if (!entries.length) return <p className={s.empty}>{empty}</p>;
  return <div className={s.agenda}>
    {entries.map((e) => <div key={e.id} className={s.agItem} data-period={e.period ? '' : undefined}>
      <span className={s.agMeta}>{e.meta}</span>
      <span className={s.agTitle}>{e.title}</span>
    </div>)}
    {more && <p className={s.hint}>{more}</p>}
  </div>;
}

// --- 표 모양 ---------------------------------------------------------------------------------------------------------

const CELL_CLASS: Partial<Record<TableColKey, string>> = { title: s.colTask, date: s.colDate, time: s.nowrap, cost: s.nowrap, memo: s.colMemo };
const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ') || undefined;

export function TableShape({ model }: { model: PreviewModel }) {
  const t = tableModel(model);
  if (t.empty) return <div className={s.memoBox} data-shape="table"><p className={s.empty}>{t.empty}</p></div>;
  return <div data-shape="table">
    <div className={s.tableWrap} tabIndex={0} role="group" aria-label="표 모양">
      <table className={s.table}>
        <thead><tr>{t.columns.map((c) => <th key={c.key} scope="col" className={cx(c.wideOnly && s.wideOnly)}>{c.label}</th>)}</tr></thead>
        <tbody>
          {t.groups.map((g, gi) => <Fragment key={gi}>
            {g.title && <tr className={s.phaseRow}>
              <th colSpan={t.columns.length} scope="colgroup">{g.title}{g.sharedDate && <span className={s.phaseDate}> · {g.sharedDate}</span>}</th>
            </tr>}
            {g.rows.map((r) => <tr key={r.id}>
              {r.cells.map((c) => c.sameAsPhase
                ? <td key={c.key} className={cx(CELL_CLASS[c.key])} aria-label={c.ariaLabel ?? undefined} />
                : <td key={c.key} className={cx(CELL_CLASS[c.key], c.wideOnly && s.wideOnly)}>{c.text}</td>)}
            </tr>)}
          </Fragment>)}
        </tbody>
      </table>
    </div>
    <p className={s.hint}>{t.hint}</p>
  </div>;
}

// --- 메모 모양 -------------------------------------------------------------------------------------------------------

export function MemoShape({ model }: { model: PreviewModel }) {
  const lines = memoPreview(model);
  return <div className={s.memoBox} data-shape="memo">
    {lines.map((l, i) => l.kind === 'gap'
      ? <div key={i} className={s.memoGap} aria-hidden="true" />
      : <div key={i} className={s.memoLine} data-kind={l.kind}>{l.text}</div>)}
  </div>;
}

// --- 노션 모양 -------------------------------------------------------------------------------------------------------

export function NotionShape({ model }: { model: PreviewModel }) {
  const n = notionPreview(model);
  return <div className={s.notion} data-shape="notion">
    <div className={s.nH1}>{n.title}</div>
    <div className={s.nMeta}>{n.meta}</div>
    {n.empty ? <p className={s.empty}>{n.empty}</p> : n.groups.map((g, gi) => <Fragment key={gi}>
      {g.title && <div className={s.nH2}>{g.title}</div>}
      <div className={s.nList}>
        {g.items.map((it) => <div key={it.id} className={s.nItem}>
          <div className={s.nRow}>
            <span className={s.nBox} aria-hidden="true" />
            <span>{it.badge && <span className={s.nDate}>{it.badge}</span>}{it.title}</span>
          </div>
          {it.subs.length > 0 && <div className={s.nSubs}>
            {it.subs.map((d, i) => <div key={i} data-kind={d.kind}>
              {d.kind === 'check' ? '☐ ' + d.text : d.label + ': ' + d.text}
            </div>)}
          </div>}
        </div>)}
      </div>
    </Fragment>)}
  </div>;
}
