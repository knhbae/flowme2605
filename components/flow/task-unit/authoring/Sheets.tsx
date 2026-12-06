'use client';
import { useRef, useState, type ReactNode } from 'react';
import type { FlowFieldKey } from '../../../../lib/flow/task-unit/authoring/flow-text';
import { addNoteLine, findTask, parsePlan, setField, setNoteLine, setTaskToken, splitLines, tokenKind, FIELD_NAMES } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import { planWeeks, type PlanView, type ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import { exampleWeekdays, toggleDay, type WeekMode } from '../../../../lib/flow/task-unit/authoring/put-choices';
import { composingKey } from './ime';
import { useSheet } from '../today/sheet-focus';
import { useBackLayer } from '../today/back-layers';
import s from './authoring.module.css';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (12/3, today/sheet-focus): a PC starts in the first field (PlanScreen marks no field of its own), a phone
  // on the sheet; Tab stays inside (Codex int-v14 r3 FIX 2), it sits on the on-screen keyboard, and closing goes back to
  // the button that opened it (r4).
  useSheet(ref);
  useBackLayer(ref, onClose);
  return <div className={s.scrim} onClick={onClose} data-edit-card="">
    <section ref={ref} tabIndex={-1} className={s.sheet} role="dialog" aria-modal="true" aria-label={title}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className={s.sheetHead}><h2>{title}</h2><button type="button" className={s.topBtn} onClick={onClose}>닫기</button></div>
      {children}
    </section>
  </div>;
}

export function MenuSheet({ title, items, onClose }: { title: string; items: { label: string; run: () => void; danger?: boolean }[]; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}>
    <div className={s.menu}>{items.map((item) => <button type="button" key={item.label} className={item.danger ? s.danger : undefined}
      onClick={() => { onClose(); item.run(); }}>{item.label}</button>)}</div>
  </Sheet>;
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
const WD = ['', '월', '화', '수', '목', '금', '토', '일'];
const WEEK_CHOICES = [2, 3, 4, 6, 8, 12];
const ALARMS = ['정시', '10분 전', '30분 전', '1시간 전', '하루 전'];

type Freq = 'daily' | 'count' | 'days' | '';

function initialRepeat(task: ViewTask, view: PlanView) {
  const value = task.repeatValue ?? (task.token ?? '');
  let freq: Freq = '';
  let count = 0;
  let days: number[] = [];
  const countM = /주\s*([1-7])\s*회/.exec(value);
  const weeklyM = /매주\s*([월화수목금토일][월화수목금토일·,\s]*)/.exec(value);
  if (countM) { freq = 'count'; count = Number(countM[1]); }
  else if (weeklyM) { freq = 'days'; days = [...weeklyM[1]].map((c) => WD.indexOf(c)).filter((d) => d > 0); }
  else if (/매일/.test(value)) freq = 'daily';
  const paren = /\(([^)]+)\)/.exec(value);
  if (paren) days = [...paren[1]].map((c) => WD.indexOf(c)).filter((d) => d > 0);
  if (!days.length && task.weekdays) days = [...task.weekdays];
  const w = task.when;
  const weeksM = /(\d{1,2})\s*주\s*$/.exec(value.replace(/\s*\)?\s*$/, ''));
  const weeks = weeksM ? Number(weeksM[1]) : w.kind === 'weekly' ? w.weeks
    : w.kind === 'repeat' ? Math.max(1, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 86_400_000 / 7)) : planWeeks(view.title);
  const time = task.details.find((d) => d.key === 'time')?.value ?? '';
  const tm = /^(\d{1,2}:\d{2})\s*(?:~\s*(\d{1,2}:\d{2}))?/.exec(time);
  return { freq, count, days, weeks, start: tm?.[1]?.padStart(5, '0') ?? '', end: tm?.[2]?.padStart(5, '0') ?? '',
    alarm: task.details.find((d) => d.key === 'alarm')?.value ?? '' };
}

/** Takes every "이름: …" line of one kind off a task, however many (an alarm may be written more than once; Codex 24e P3). */
export function clearField(text: string, line: number, key: FlowFieldKey): string {
  const task = findTask(parsePlan(text), line);
  const drop = new Set((task?.notes ?? []).filter((n) => n.field?.key === key).map((n) => n.lineIndex));
  return drop.size ? splitLines(text).filter((_, i) => !drop.has(i)).join('\n') : text;
}

/**
 * v6.1/6.2 + v7.8: the one place to set a repeat — how often; for 주 N회 how it goes in ([주 안에 아무 때나 | 요일 정하기]:
 * one "매주 안에" task a week, or those days; the person putting the plan in may change it); which days; how many weeks;
 * time · alarm. 아무 때나 has no day, so the time · alarm box hides and saving takes the 시각/알림 lines out.
 */
export function RepeatSheet({ task, view, text, onApply, onClose }: {
  task: ViewTask; view: PlanView; text: string; onApply: (text: string) => void; onClose: () => void;
}) {
  const init = useRef(initialRepeat(task, view)).current;
  const [freq, setFreq] = useState<Freq>(init.freq);
  const [count, setCount] = useState(init.count || 3);
  const [mode, setMode] = useState<WeekMode>(init.freq === 'count' && init.days.length ? 'days' : 'any');
  const [days, setDays] = useState<number[]>(init.days);
  const [weeks, setWeeks] = useState(init.weeks);
  const [start, setStart] = useState(init.start);
  const [end, setEnd] = useState(init.end);
  const [alarm, setAlarm] = useState(init.alarm);
  const words = task.title + ' ' + task.name + ' ' + view.title;
  const anyWeek = freq === 'count' && mode === 'any';
  const showDays = freq === 'days' || (freq === 'count' && mode === 'days');
  const ordered = (list: number[]) => WEEKDAYS.filter((d) => list.includes(d)).map((d) => WD[d]).join('·');
  // 주 N회: the day pressed first goes off when one more is pressed (no notice).
  const pressDay = (d: number) => setDays(freq === 'count' ? toggleDay(days, d, count) : days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);
  const pickMode = (m: WeekMode) => {
    setMode(m);
    if (m === 'days' && !days.length) setDays(exampleWeekdays(count, words));
  };
  const pickCount = (n: number) => {
    setFreq('count');
    setCount(n);
    setDays(mode === 'days' && freq === 'count' && !days.length ? exampleWeekdays(n, words) : days.slice(Math.max(0, days.length - n)));
  };
  const value = freq === 'count' ? '주 ' + count + '회' + (mode === 'days' && days.length ? ' (' + ordered(days) + ')' : '') + ' · ' + weeks + '주'
    : freq === 'days' && days.length ? '매주 ' + ordered(days) + ' · ' + weeks + '주'
    : freq === 'daily' ? '매일 · ' + weeks + '주' : '';
  const stripLineToken = (t: string) => {
    const kind = task.token ? tokenKind(task.token, view.kind) : null;
    return kind === 'repeat' || kind === 'weekly-count' ? setTaskToken(t, task.lineIndex, null) : t;
  };
  const save = () => {
    let t = stripLineToken(text);
    t = setField(t, task.lineIndex, 'repeat', value || null);
    if (anyWeek) {
      t = clearField(clearField(t, task.lineIndex, 'time'), task.lineIndex, 'alarm');
    } else {
      const time = start ? (end ? start + '~' + end : start) : null;
      if (time !== (init.start ? (init.end ? init.start + '~' + init.end : init.start) : null)) t = setField(t, task.lineIndex, 'time', time);
      if (alarm !== init.alarm) t = setField(t, task.lineIndex, 'alarm', alarm || null);
    }
    onApply(t);
  };
  const alarmOptions = ['', ...ALARMS, ...(alarm && !ALARMS.includes(alarm) ? [alarm] : [])];
  return <Sheet title="반복" onClose={onClose}>
    <p className={s.sub}><b>{task.title || task.name}</b></p>
    <div className={s.row} role="group" aria-label="얼마나 자주">
      <button type="button" className={s.chip} aria-pressed={freq === 'daily'} onClick={() => setFreq('daily')}>매일</button>
      {[1, 2, 3, 4, 5, 6].map((n) => <button type="button" key={n} className={s.chip} aria-pressed={freq === 'count' && count === n}
        onClick={() => pickCount(n)}>주 {n}회</button>)}
      <button type="button" className={s.chip} aria-pressed={freq === 'days'} onClick={() => setFreq('days')}>매주 요일</button>
    </div>
    {freq === 'count' && <div className={s.pickBox} data-plan-repeat-mode={mode}>
      <p className={s.groupLabel}>주 {count}회를 어떻게 넣을까요</p>
      <div className={s.pick2} role="group" aria-label={'주 ' + count + '회 넣는 방식'}>
        <button type="button" aria-pressed={mode === 'any'} onClick={() => pickMode('any')}>주 안에 아무 때나</button>
        <button type="button" aria-pressed={mode === 'days'} onClick={() => pickMode('days')}>요일 정하기</button>
      </div>
      <p className={s.pickNote}>{mode === 'any'
        ? '매주 한 건으로 들어가고, 그 주 안에 ' + count + '번 하면 돼요. 정한 날이 없어서 시각·알림은 없어요. 가져가는 사람이 요일을 정할 수도 있어요.'
        : '고른 요일마다 따로 들어가요. 가져가는 사람이 바꿀 수 있어요.'}</p>
    </div>}
    {showDays && <>
      <div className={s.weekdays} role="group" aria-label="요일">{WEEKDAYS.map((d) => <button type="button" key={d}
        aria-pressed={days.includes(d)} onClick={() => pressDay(d)}>{WD[d]}</button>)}</div>
      <p className={s.hint}>{freq === 'count' ? (days.length < count ? '요일 ' + days.length + '/' + count + '개 골랐어요.' : '고른 요일마다 넣어요.')
        : days.length ? '매주 ' + ordered(days) : '요일을 골라 주세요.'}</p>
    </>}
    {freq && <><p className={s.groupLabel}>몇 주 동안</p>
      <div className={s.row}>{WEEK_CHOICES.map((w) => <button type="button" key={w} className={s.chip} aria-pressed={weeks === w} onClick={() => setWeeks(w)}>{w}주</button>)}</div></>}
    {!anyWeek && <div className={s.pickBox} data-plan-repeat-time="">
      <p className={s.groupLabel}>시각 · 알림 (선택)</p>
      <div className={s.times}>
        <input type="time" aria-label="시작 시각" value={start} onChange={(e) => setStart(e.target.value)} />
        <span aria-hidden="true">~</span>
        <input type="time" aria-label="끝 시각" value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      <select aria-label="알림" value={alarm} onChange={(e) => setAlarm(e.target.value)}>
        {alarmOptions.map((a) => <option key={a} value={a}>{a || '알림 없음'}</option>)}</select>
    </div>}
    <div className={s.row}>
      <button type="button" className={s.addBtn} onClick={save} disabled={showDays && !days.length}>저장</button>
      {(task.repeatValue || init.freq) && <button type="button" className={s.tool + ' ' + s.danger}
        onClick={() => onApply(setField(stripLineToken(text), task.lineIndex, 'repeat', null))}>반복 없애기</button>}
    </div>
  </Sheet>;
}

type AddKind = { key: FlowFieldKey | 'warn'; chip: string; placeholder: string; presets?: string[]; multi?: boolean };
const COMMON: AddKind[] = [
  { key: 'time', chip: '시각·하루 종일', placeholder: '' },
  { key: 'due', chip: '마감', placeholder: '예: 1주 전 18:00' },
  { key: 'alarm', chip: '알림', placeholder: '예: 10분 전', presets: ALARMS, multi: true },
  { key: 'place', chip: '장소', placeholder: '예: 집 앞 공원' },
  { key: 'note', chip: '메모', placeholder: '예: 참고할 메모', multi: true },
];
const FLOWME: AddKind[] = [
  { key: 'cost', chip: '비용', placeholder: '예: 15,000원' },
  { key: 'prep', chip: '준비물', placeholder: '예: 요가매트, 물병' },
  { key: 'duration', chip: '걸리는 시간', placeholder: '예: 30분', presets: ['15분', '30분', '1시간', '1시간 30분', '2시간'] },
  { key: 'warn', chip: '주의', placeholder: '예: 주의할 점', multi: true },
  { key: 'check', chip: '확인 목록', placeholder: '예: 확인할 것', multi: true },
];
const MORE: AddKind[] = [
  { key: 'color', chip: '색', placeholder: '예: 초록', presets: ['초록', '파랑', '주황', '보라', '빨강', '회색'] },
  { key: 'priority', chip: '중요도', placeholder: '예: 높음', presets: ['높음', '보통', '낮음'] },
  { key: 'tz', chip: '시간대', placeholder: '예: 서울 (KST)', presets: ['서울 (KST)', '도쿄 (JST)', '뉴욕 (EST)', '런던 (GMT)'] },
];
const ALL_KINDS = [...COMMON, ...FLOWME, ...MORE];

function lineFor(kind: AddKind, value: string): string {
  if (kind.key === 'warn') return '주의: ' + value;
  if (kind.key === 'check') return '- ' + value;
  return FIELD_NAMES[kind.key] + ': ' + value;
}

/** "세부 정보" (+ 항목): only what was added shows under the task; the rest waits behind these chips. */
export function DetailSheet({ task, text, onApply, onClose }: { task: ViewTask; text: string; onApply: (text: string) => void; onClose: () => void }) {
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [editLine, setEditLine] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [value, setValue] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = task.details.filter((d) => d.key !== 'repeat');
  const openAdd = (kind: AddKind) => { setAdding(kind); setEditLine(null); setValue(''); setStart(''); setEnd(''); setTimeout(() => inputRef.current?.focus(), 0); };
  const commitAdd = (raw?: string) => {
    if (!adding) return;
    const v = adding.key === 'time' ? (raw ?? (start ? (end ? start + '~' + end : start) : '')) : (raw ?? inputRef.current?.value ?? value).trim();
    if (!v) return;
    if (adding.multi) onApply(addNoteLine(text, task.lineIndex, lineFor(adding, v)));
    else onApply(setField(text, task.lineIndex, adding.key as FlowFieldKey, v));
    setAdding(null);
  };
  const commitEdit = (d: ViewTask['details'][number]) => {
    const v = (inputRef.current?.value ?? value).trim();
    const line = d.kind === 'caution' ? '주의: ' + v : d.kind === 'check' ? '- ' + v : d.kind === 'memo' ? v
      : (FIELD_NAMES[d.key as FlowFieldKey] ?? d.label) + ': ' + v;
    onApply(setNoteLine(text, d.lineIndex, v ? line : null));
    setEditLine(null);
  };
  const chips = (list: AddKind[]) => list.map((k) => <button type="button" key={k.chip} className={s.chip} aria-pressed={adding?.chip === k.chip}
    onClick={() => openAdd(k)}>{k.chip}</button>);
  return <Sheet title="세부 정보" onClose={onClose}>
    <p className={s.sub}><b>{task.title || task.name}</b></p>
    {shown.length > 0 && <ul className={s.list} aria-label="넣은 세부 정보">{shown.map((d) => <li key={d.lineIndex}>
      <span>{d.label}</span>
      {editLine === d.lineIndex
        ? <span className={s.addRow}><input ref={inputRef} type="text" defaultValue={d.value} data-back-original={d.value} aria-label={d.label + ' 고치기'} autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); commitEdit(d); } }} />
            <button type="button" className={s.addBtn} onClick={() => commitEdit(d)}>저장</button></span>
        : <span className={s.row}><span>{d.value}</span>
            <button type="button" className={s.link} onClick={() => { setEditLine(d.lineIndex); setAdding(null); }}>고치기</button>
            <button type="button" className={s.link + ' ' + s.danger} onClick={() => onApply(setNoteLine(text, d.lineIndex, null))}>빼기</button></span>}
    </li>)}</ul>}
    <p className={s.groupLabel}>자주 쓰는 것</p>
    <div className={s.row}>{chips(COMMON)}</div>
    <p className={s.groupLabel}>FlowMe에서 챙기는 것</p>
    <div className={s.row}>{chips(FLOWME)}</div>
    {more ? <><p className={s.groupLabel}>더 보기</p><div className={s.row}>{chips(MORE)}</div></>
      : <button type="button" className={s.link} onClick={() => setMore(true)}>더 보기</button>}
    {adding && <div className={s.editCard} data-detail-form="">
      {adding.key === 'time' ? <>
        <div className={s.times}>
          <input type="time" aria-label="시작 시각" value={start} onChange={(e) => setStart(e.target.value)} />
          <span aria-hidden="true">~</span>
          <input type="time" aria-label="끝 시각" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div className={s.row}><button type="button" className={s.addBtn} onClick={() => commitAdd()}>넣기</button>
          <button type="button" className={s.tool} onClick={() => commitAdd('하루 종일')}>하루 종일</button></div>
      </> : <>
        <div className={s.addRow}><input ref={inputRef} type="text" aria-label={adding.chip} placeholder={adding.placeholder} value={value} data-back-original=""
          onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); commitAdd(); } }} />
          <button type="button" className={s.addBtn} onClick={() => commitAdd()}>넣기</button></div>
        {adding.presets && <div className={s.row}>{adding.presets.map((v) => <button type="button" key={v} className={s.chip} onClick={() => commitAdd(v)}>{v}</button>)}</div>}
      </>}
    </div>}
  </Sheet>;
}

export { ALL_KINDS };
