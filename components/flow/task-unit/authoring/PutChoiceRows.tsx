'use client';
/**
 * 계획 만들기 v7.8 "넣기 전 확인" rows, shared by the authoring screen's sheet and the public Flow page's 넣기 확인
 * (공개 v4.2 `data-put-choices`). The engine stays in lib/flow/task-unit/authoring/put-choices.ts (개발-C).
 *
 * How a host uses it (no store needed; the public page hands the request to its own put):
 *   const [choices, setChoices] = useState(NO_CHOICES);
 *   const pv = putPreview(plan, choices, today);          // plan: { text, anchorDate, on, picks }
 *   <PutChoiceRows today={today} choices={choices} onChoices={setChoices} pv={pv} />
 *   "할 일 {pv.tasks}개 넣기" (off while putBad(pv, choices, today)) → put pv.request ({draft, choice, folderName});
 *   afterwards applyPutChoices(plan, choices, today) is the plan as it went in (text, date, on, picks).
 * Rows: 반복 (주 N회: 주 안에 아무 때나 | 요일 정하기, 할 일마다), 기간 ("N개월 전": 그 달 안에 | 그날부터 1~4주, 단계마다),
 * 이미 지난 할 일 (계획 시작을 이번 주로 · 오늘로 · 했어요로 · 빼고 넣기, 할 일마다). `rows` hides some (a calendar file has
 * no past row; one's own plan only the past row). Colors are the --a-* tokens both pages define.
 */
import { useRef, type ReactNode } from 'react';
import { isIsoDate, shortDate, shortDateWeekday } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import { rangeText } from '../../../../lib/flow/task-unit/authoring/preview/model';
import {
  dayText, exampleWeekdays, isRepeatPlan, monthPicks, phaseSpanToken, putBad, toggleDay, weeklyPicks,
  type PastMode, type PutChoices, type PutPreview, type WeekMode,
} from '../../../../lib/flow/task-unit/authoring/put-choices';
import { movedRepeat, pastStepLimit, type MovedRepeat } from '../../../../lib/flow/task-unit/authoring/to-flow-draft';
import type { PastChoice } from '../../../../lib/flow/task-unit/flow/types';
import s from './put-choices.module.css';

export type PutRows = { week?: boolean; span?: boolean; past?: boolean };

// A past repeat put on a day keeps its rule and length from there; the row says where it really starts and ends.
function movedLine(m: MovedRepeat, day: string): string {
  const at = (d: string) => shortDateWeekday(d) + (m.period ? ' 주' : '');
  const from = (!m.period && m.first !== day ? '다음 회차 ' : '') + at(m.first);
  return m.count === 1 ? from + ' 한 번' : from + '부터 ' + at(m.last) + '까지 · ' + m.count + '번';
}

export function PutChoiceRows({ today, choices, onChoices, pv, rows = {} }: {
  today: string; choices: PutChoices; onChoices: (next: PutChoices) => void; pv: PutPreview; rows?: PutRows;
}) {
  const weekRowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const view = pv.base;
  const set = (next: Partial<PutChoices>) => onChoices({ ...choices, ...next });
  const out: ReactNode[] = [];

  // 반복: 주 N회 tasks.
  const weekly = rows.week === false ? [] : weeklyPicks(view);
  if (weekly.length) {
    const now = weekly.map((w) => {
      const c = choices.week[w.task.lineIndex];
      return { w, mode: c?.mode ?? w.mode, days: c ? [...c.days] : w.days };
    });
    type Now = (typeof now)[number];
    const modes = new Set(now.map((x) => x.mode));
    const mode: WeekMode | 'mixed' = modes.size === 1 ? [...modes][0] : 'mixed';
    const counts = [...new Set(now.map((x) => x.w.count))];
    const label = counts.length === 1 ? '주 ' + counts[0] + '회 할 일' + (now.length > 1 ? ' ' + now.length + '개' : '') : '주마다 하는 할 일 ' + now.length + '개';
    const words = (x: Now) => x.w.task.title + ' ' + x.w.task.name + ' ' + view.title;
    const daysFor = (x: Now, all: Now[]) => {
      if (x.days.length) return x.days;
      const mate = all.find((y) => y !== x && y.w.count === x.w.count && y.mode === 'days' && y.days.length);
      return mate ? mate.days : exampleWeekdays(x.w.count, words(x));
    };
    const setModes = (pick: (x: Now) => WeekMode) => {
      const week: Record<number, { mode: WeekMode; days: readonly number[] }> = { ...choices.week };
      const next = now.map((x) => ({ ...x, mode: pick(x) }));
      for (const x of next) week[x.w.task.lineIndex] = { mode: x.mode, days: x.mode === 'days' ? daysFor(x, next.filter((y) => y.mode === 'days')) : x.days };
      set({ week });
    };
    const pressDay = (count: number, day: number) => {
      const group = now.filter((x) => x.w.count === count && x.mode === 'days');
      if (!group.length) return;
      const days = toggleDay(group[0].days, day, count);
      const week = { ...choices.week };
      for (const x of group) week[x.w.task.lineIndex] = { mode: 'days', days };
      set({ week });
    };
    // Counted as stored: after the past choice moved, kept or left out a step (Codex 24e P2), not from the plan as shown.
    const after = weeklyPicks(pv.view);
    const entries = after.reduce((n, w) => n + (pv.entries.get(w.task.lineIndex) ?? 0), 0);
    const weeks = after.reduce((n, w) => n + w.weeks, 0);
    const why = mode === 'any'
      ? weeks + '주 동안 주마다 한 건씩 들어가서 달력에 ' + entries + '번이에요. ' + (counts.length === 1 ? '그 주 안에 ' + counts[0] + '번 하면 돼요.' : '그 주 안에 정한 횟수만큼 하면 돼요.')
      : mode === 'days' ? '고른 요일마다 따로 들어가서 달력에 ' + entries + '번이에요' + (counts.length === 1 ? ' (주 ' + counts[0] + '번 × ' + weeks + '주).' : '.')
      : '할 일마다 다르게 골랐어요. 달력에 ' + entries + '번 들어가요.';
    out.push(<div key="wk" className={s.putRow} data-plan-put-week={mode}>
      <p className={s.putHead}><span>{label}</span><span className={s.putVal}>달력에 {entries}번</span></p>
      <div className={s.pick2} role="group" aria-label={label + ' 넣는 방식'}>
        <button type="button" aria-pressed={mode === 'any'} onClick={() => setModes(() => 'any')}>주 안에 아무 때나</button>
        <button type="button" aria-pressed={mode === 'days'} onClick={() => setModes(() => 'days')}>요일 정하기</button>
      </div>
      {counts.map((count) => {
        const first = now.find((x) => x.w.count === count && x.mode === 'days');
        if (!first) return null;
        return <div key={count} ref={(el) => { weekRowRefs.current[count] = el; }}>
          {counts.length > 1 && <p className={s.groupLabel}>주 {count}회 요일</p>}
          <div className={s.weekdays} role="group" aria-label={'주 ' + count + '회 요일 ' + count + '개 고르기'}>{[1, 2, 3, 4, 5, 6, 7].map((d) =>
            <button type="button" key={d} aria-pressed={first.days.includes(d)} onClick={() => pressDay(count, d)}>{dayText([d])}</button>)}</div>
          {!first.days.length && <p className={s.hint} role="status" data-plan-put-noday="">요일을 하나 이상 골라 주세요.</p>}
        </div>;
      })}
      <p className={s.pickNote} data-plan-put-why="">{why}</p>
      {now.length > 1 && <details className={s.putEach} data-plan-put-each="week">
        <summary>할 일마다 고르기</summary>
        {now.map((x) => <div key={x.w.task.lineIndex} className={s.putEachLine}>
          <span className={s.putEachName}>{x.w.task.title || x.w.task.name}<small>주 {x.w.count}회 · {x.w.weeks}주</small></span>
          <div className={s.pick2 + ' ' + s.pick2sm} role="group" aria-label={(x.w.task.title || x.w.task.name) + ' 넣는 방식'}>
            <button type="button" aria-pressed={x.mode === 'any'} onClick={() => setModes((y) => (y === x ? 'any' : y.mode))}>아무 때나</button>
            <button type="button" aria-pressed={x.mode === 'days'} onClick={() => {
              setModes((y) => (y === x ? 'days' : y.mode));
              // The weekday row sits above, once per count (v7.8); bring it into view so the choice is not missed.
              requestAnimationFrame(() => weekRowRefs.current[x.w.count]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
            }}>요일</button>
          </div>
        </div>)}
      </details>}
    </div>);
  }

  // 단계 기간: "N개월 전" phases.
  const months = rows.span === false ? [] : monthPicks(view);
  if (months.length) {
    const spans = months.map((m) => choices.span[m.phase.lineIndex] ?? m.weeks);
    const same = spans.every((v) => v === spans[0]);
    const one = months.length === 1;
    const tokName = (m: (typeof months)[number]) => phaseSpanToken(m.phase.token ?? '', 0) || '그 단계';
    // The same phases in the same order once the choices are written (the date word, and so the phase's key, changes).
    const after = monthPicks(pv.view);
    const rangeOf = (m: (typeof months)[number]) => {
      const r = after[months.indexOf(m)]?.phase.range;
      return r ? rangeText(r.start, r.end, view.kind) : '';
    };
    const label = one ? '‘' + tokName(months[0]) + '’ 단계 기간' : '‘몇 개월 전’ 단계 ' + months.length + '개 기간';
    const setSpan = (lines: number[], weeks: number) => {
      const span = { ...choices.span };
      for (const l of lines) span[l] = weeks;
      set({ span });
    };
    out.push(<div key="span" className={s.putRow} data-plan-put-span={same ? spans[0] : 'mixed'}>
      <p className={s.putHead}><label htmlFor="plan-put-span">{label}</label>
        <span className={s.putVal}>{one ? rangeOf(months[0]) : same ? (spans[0] ? '그날부터 ' + spans[0] + '주' : '그 달 안에') : '단계마다 다름'}</span></p>
      <select id="plan-put-span" value={same ? String(spans[0]) : ''} onChange={(e) => { if (e.target.value !== '') setSpan(months.map((m) => m.phase.lineIndex), Number(e.target.value)); }}>
        {!same && <option value="" disabled>단계마다 다르게 골랐어요</option>}
        <option value="0">그 달 안에{one ? ' (' + rangeText(months[0].month.start, months[0].month.end, view.kind) + ')' : ' (모두)'}</option>
        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{one ? shortDate(months[0].day) : '그날'}부터 {n}주</option>)}
      </select>
      {!one && <details className={s.putEach} data-plan-put-each="span">
        <summary>단계마다 고르기</summary>
        {months.map((m, i) => <div key={m.phase.lineIndex} className={s.putEachLine}>
          <label className={s.putEachName} htmlFor={'plan-put-span-' + m.phase.lineIndex}>{tokName(m)}<small>{rangeOf(m)}</small></label>
          <select id={'plan-put-span-' + m.phase.lineIndex} value={spans[i]} onChange={(e) => setSpan([m.phase.lineIndex], Number(e.target.value))}>
            <option value={0}>그 달 안에 ({rangeText(m.month.start, m.month.end, view.kind)})</option>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{shortDate(m.day)}부터 {n}주</option>)}
          </select>
        </div>)}
      </details>}
    </div>);
  }

  // 이미 지난 할 일.
  const pn = rows.past === false ? 0 : pv.pastAsked.length;
  if (pn) {
    const rep = isRepeatPlan(view);
    const mode = pv.pastMode;
    const limit = pastStepLimit(pv.request);
    const defaultMode = !rep && choices.past === null;
    const setEach = (id: string, c: PastChoice) => set({ past: 'each', pastEach: { ...pv.request.choice.past, [id]: c } });
    const bad = putBad(pv, choices, today);
    const options: [PastMode, string][] = [
      ...(rep ? [['restart', '계획 시작을 이번 주로 (순서 유지)'] as [PastMode, string]] : []),
      ['today', '지난 할 일은 오늘로'], ['done', '지난 할 일은 했어요로'], ['skip', '지난 할 일은 빼고 넣기'],
    ];
    const note = defaultMode ? '마감이 남은 일은 원래 날짜에, 기간이 끝난 일은 오늘 할 일로 넣어요.' : mode === 'restart'
      ? '넣으면 시작하는 날이 ' + shortDate(pv.anchorAfter ?? today) + '(이번 주 월요일)로 바뀌어요. 지금은 ' + shortDate(pv.anchorBefore ?? today) + '이고, 닫으면 그대로예요. 단계 순서와 간격은 그대로예요.'
      : mode === 'today' ? pn + '개가 오늘 할 일로 들어가요.' + (rep ? ' 1~2주차와 3~4주차처럼 나뉜 반복은 같은 주에 겹쳐요.' : '')
      : mode === 'done' ? pn + '개는 했어요 표시로 들어가요.'
      : mode === 'skip' ? pn + '개는 빼고 넣어요.'
      : '할 일마다 다르게 골랐어요.';
    out.push(<div key="past" className={s.putRow} data-plan-past={defaultMode ? 'default' : mode}>
      <p className={s.putHead}><label htmlFor="plan-put-past">이미 지난 할 일 {pn}개</label><span className={s.putVal}>{rep ? '반복 계획' : '기준 날 계획'}</span></p>
      <select id="plan-put-past" value={defaultMode ? 'default' : mode === 'each' ? '' : mode} onChange={(e) => { if (e.target.value) set({ past: e.target.value === 'default' ? null : e.target.value as PastMode, pastEach: {} }); }}>
        {!rep && <option value="default">날짜에 맞춰 넣기</option>}
        {mode === 'each' && <option value="" disabled>할 일마다 다르게 골랐어요</option>}
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <p className={s.pickNote} data-plan-past-note="">{note}</p>
      <details className={s.putEach} data-plan-put-each="past" open={mode === 'each' || undefined}>
        <summary>할 일마다 고르기</summary>
        {pv.pastAsked.map((st) => {
          const c = pv.request.choice.past[st.id];
          const day = c?.action === 'today' ? today : c?.action === 'date' && c.day && isIsoDate(c.day) ? c.day : null;
          const moved = st.repeat && day && mode !== 'restart' ? movedRepeat(pv.request, st.id, day) : null;
          return <div key={st.id} className={s.pastRow}>
            <span className={s.pastTitle}>{st.title}<small>{rangeText(st.date, st.date, view.kind)}</small>
              {moved && <small data-plan-past-moved="">{movedLine(moved, day!)}</small>}</span>
            <select aria-label={st.title + ' 지난 일 처리'} value={c?.action ?? ''} onChange={(e) => {
              const action = e.target.value as PastChoice['action'];
              setEach(st.id, action === 'date' ? { action, day: today } : { action });
            }}>{!c && <option value="" disabled>계획 기본값</option>}<option value="today">오늘로</option><option value="date" disabled={limit !== null && limit < today}>날짜 고르기</option>
              <option value="done">했어요</option><option value="omit">빼기</option></select>
            {c?.action === 'date' && <input type="date" aria-label={st.title + ' 둘 날짜'} value={c.day ?? ''} min={today} max={limit ?? undefined}
              onChange={(e) => setEach(st.id, { action: 'date', day: e.target.value })} />}
          </div>;
        })}
        {bad && <p className={s.hint} role="status">고른 날짜를 다시 봐 주세요. 오늘부터{limit ? ' ' + rangeText(limit, limit, view.kind) + '까지' : ''} 고를 수 있어요.</p>}
      </details>
    </div>);
  }

  return out.length ? <div className={s.rows} data-plan-put-rows="">{out}</div> : null;
}
