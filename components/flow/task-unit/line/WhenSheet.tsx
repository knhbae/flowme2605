'use client';
// 핵심 줄 A (12/9, 시안 ux-eval/core-row v3.3 6·9절, Codex FIX 1): the 언제 창 a row's [언제] 알약 opens on its first tap,
// the same window on every list (오늘, 폴더, 하위 할 일, 반복 회차). 날짜 · 시간 · 알림 · 마감 lines, each choice saved at once
// through the paths that already wrote them (되돌리기 on the snack). A repeat round says what a change touches (이번 회차만)
// and offers 원래대로 when this round differs. Lazy (v4-parts): never on the first load.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, isTuDueDate, localToday, MAX_DUE_DATE, MIN_DUE_DATE, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { blockDurationMinutes, readTaskDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { allTaskSlots, minutesClock } from '../../../../lib/flow/task-unit/model/time-blocks';
import { dueAllowed, isBaseDay, isEventRow } from '../../../../lib/flow/task-unit/model/event-read';
import { readBase, readDueBase } from '../../../../lib/flow/task-unit/model/task-base';
import { followed, withBase } from '../../../../lib/flow/task-unit/compute/base-snap';
import { snack } from '../today/preview-context';
import { D4Sheet } from '../today/D4Parts';
import { useFreeSlots } from '../today/free-slots';
import type { WhenTarget } from './LineWhenEnd';
import { I3_WEEK_PICK } from '../v14-flag';
import w from './WhenSheet.module.css';

export type WhenChip = { key: string; label: string; on?: boolean; run: () => void };
export const WHEN_TIMES = ['09:00', '11:00', '15:00'] as const;
const slash = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));

// Native date controls zero-pad a single digit before the user has finished the segment.
// A leading zero clears the native value until the next key. Larger digits (e.g. day 5)
// complete the segment on their own because no second digit would fit.
type DueEdit = { digits: string; before: string };
function incompleteDuePart(edit: DueEdit, value: string) {
  if (!edit.before && edit.digits.at(-2) === '0') return false;
  const key = edit.digits.at(-1);
  const day = value.slice(8), month = value.slice(5, 7);
  return (day !== edit.before.slice(8) && day === '0' + key && Number(day) <= 3)
    || (month !== edit.before.slice(5, 7) && month === '01' && key === '1');
}

type TodayChoices = { store: TuStore; day: string; minutes: number; week: WhenChip[] };
const chip = (c: WhenChip) => <button key={c.key} type="button" className={w.chip} aria-pressed={c.on ? 'true' : 'false'}
  data-when-chip={c.key} onClick={c.run}>{c.label}</button>;

/** Prefer whole hours, keeping the familiar 15:00 shortcut only when the task still fits there. */
export function suggestedTimes(free: readonly number[]): string[] {
  const hours = free.filter(m => m % 60 === 0);
  const picks = hours.length ? hours.slice(0, 3) : free.slice(0, 3);
  if (hours.indexOf(900) >= 3) picks[2] = 900;
  return picks.map(minutesClock);
}

function FreeChips({ today, choose }: { today: TodayChoices; choose: (t: string) => void }) {
  const free = useFreeSlots(today.store, today.day, today.day, today.minutes);
  return <TimeChoices times={suggestedTimes(free?.more ?? [])} choose={choose} />;
}

function TimeChoices({ times, choose }: { times: readonly string[]; choose: (t: string) => void }) {
  return times.length ? <>{times.map(t => chip({ key: t, label: t, run: () => choose(t) }))}</>
    : <span className={w.note}>남은 빈 시간이 없어요</span>;
}

export function WhenSheet({ title, kind, scope, close, dates, dateNote, dateAction, confirmDates, time, alarm, due, more, part, today, block }: {
  title: string; kind: string;
  /** A repeat round: what a change here touches, and 원래대로 when this round differs. */
  scope?: { text: string; restore?: () => void };
  close: () => void;
  dates: readonly WhenChip[];
  /** Said under the date chips (a round follows its repeat; a task follows its 기준 날). */
  dateNote?: string;
  /** A link after the note ([날짜 고정]). */
  dateAction?: { label: string; run: () => void };
  confirmDates?: boolean;
  /** null: the row cannot take a time where it is (a week or month row); the line says why. */
  time: { value: string | null; choose: (t: string | null) => void } | { note: string };
  alarm?: { text: string; toggle?: { on: boolean; run: () => void } } | null;
  /** 마감; undefined: this row has none to set (a repeat round). */
  due?: { value: string | null; set: (d: string | null) => void };
  more?: readonly WhenChip[];
  /** Only the outline button on today's list offers free time first. */
  today?: TodayChoices;
  /** A timetable slot keeps its day. The choices exclude its current start and respect its length. */
  block?: { times: readonly string[]; adjustments: ReactNode };
  /** 'due': opened from the red ~M/D, so the 마감 line is open and in view. */
  part?: 'due';
}) {
  const [own, setOwn] = useState(false);
  const [dueOpen, setDueOpen] = useState(part === 'due' || (!today && !!due?.value));
  const [weekOpen, setWeekOpen] = useState(false);
  const dueRef = useRef<HTMLDivElement>(null);
  const dueEdit = useRef<DueEdit | null>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (part !== 'due') return;
    const el = dueRef.current;
    el?.scrollIntoView({ block: 'nearest' });
    el?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
  }, [part]);
  const timeLine = 'choose' in time ? time : null;
  const saveOwn = () => {
    const v = ownRef.current?.value ?? '';
    if (timeLine && /^\d\d:\d\d$/.test(v)) { timeLine.choose(v); setOwn(false); }
  };
  const timeSection = <div className={w.sec}><span className={w.head}>{today ? '오늘 빈 시간' : block ? '빈 시간' : '시간'}</span>
    {timeLine ? <div className={w.chips}>
      {block ? <TimeChoices times={block.times} choose={timeLine.choose} /> : today ? <FreeChips today={today} choose={timeLine.choose} /> : <>
        {chip({ key: 'no-time', label: '시간 빼기', on: !timeLine.value, run: () => timeLine.choose(null) })}
        {WHEN_TIMES.map(t => chip({ key: t, label: t, on: timeLine.value === t, run: () => timeLine.choose(t) }))}
        {timeLine.value && !(WHEN_TIMES as readonly string[]).includes(timeLine.value) && chip({ key: 'now', label: timeLine.value, on: true, run: () => setOwn(true) })}
      </>}
      {chip({ key: 'own', label: '직접', on: own, run: () => setOwn(o => !o) })}
      {own && <span className={w.own}><input ref={ownRef} type="time" aria-label="시간 직접 적기" defaultValue={timeLine.value ?? ''}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveOwn(); } }} />
        <button type="button" className={w.chip} onClick={saveOwn}>확인</button></span>}
    </div> : <p className={w.note}>{'note' in time ? time.note : ''}</p>}</div>;
  const repeat = today && more?.find(c => c.key === 'repeat');
  return (
    <D4Sheet title={title + ' · 언제'} label={title + ' 언제'} close={close}>
      <div className={w.box} data-when-sheet={part ?? ''}>
        <p className={w.kind}>{kind}</p>
        {scope && <p className={w.scope} data-when-scope="">{scope.text}
          {scope.restore && <button type="button" className={w.link} data-when-restore="" onClick={scope.restore}>원래대로</button>}</p>}
        {today && timeSection}
        {!block && <div className={w.sec}><span className={w.head}>날짜</span><div className={w.chips}>
          {(today ? dates.slice(0, 2) : dates).map(chip)}
          {today && <button type="button" className={w.chip} aria-expanded={weekOpen} onClick={() => setWeekOpen(o => !o)}>이번 주 다른 날</button>}
        </div>
          {today && weekOpen && <div className={w.chips} role="group" aria-label="이번 주 다른 날">{today.week.map(chip)}</div>}
          {dateNote && <p className={w.note} data-when-follow={dateAction ? '' : undefined}>{dateNote}
            {dateAction && <button type="button" className={w.link} data-when-pin="" onClick={dateAction.run}>{dateAction.label}</button>}</p>}</div>}
        {!today && timeSection}
        {block && <details className={w.extra}><summary className={w.fold}>시간 세부 조절</summary>{block.adjustments}</details>}
        {alarm && !today && <div className={w.sec} data-when-alarm=""><span className={w.head}>알림</span>
          <p className={w.line}>{alarm.text}{alarm.toggle && <button type="button" className={w.link} aria-pressed={alarm.toggle.on}
            onClick={alarm.toggle.run}>{alarm.toggle.on ? '끄기' : '켜기'}</button>}</p></div>}
        {today && due && <button type="button" className={w.fold} data-when-chip="due" aria-expanded={dueOpen} onClick={() => setDueOpen(o => !o)}>
          마감<span>{due.value ? slash(due.value) : '없음'}</span></button>}
        {due && dueOpen && <div ref={dueRef} className={w.sec} data-when-due="">{!today && <span className={w.head}>마감</span>}
          <p className={w.line}>
            {/* WebKit may expose text. Chromium emits change for each digit, even a zero-padded partial year or day. */}
            <input type="date" aria-label="마감 날짜" min={MIN_DUE_DATE} max={MAX_DUE_DATE} defaultValue={due.value ?? ''}
              onPointerDown={() => { dueEdit.current = null; }}
              onKeyDown={e => {
                if (e.currentTarget.type !== 'date' || e.nativeEvent.isComposing) return;
                if (/^\d$/.test(e.key)) {
                  dueEdit.current = { digits: (dueEdit.current?.digits ?? '') + e.key, before: e.currentTarget.value };
                }
                else if (e.key === 'Enter') e.currentTarget.blur();
                else if (e.key === 'Escape') { dueEdit.current = null; e.currentTarget.value = due.value ?? ''; }
                else if (['ArrowUp', 'ArrowDown', 'Backspace', 'Delete'].includes(e.key)) dueEdit.current = null;
              }}
              onChange={e => {
                const value = e.target.value;
                if (!isTuDueDate(value)) return;
                // Leave typed month/day changes local until confirmation so e.g. 03/15 is one undo step.
                const edit = dueEdit.current;
                if (edit && !edit.digits.endsWith(value.slice(0, 4)) && edit.digits !== value.replaceAll('-', '')) return;
                dueEdit.current = null;
                if (value !== due.value) due.set(value);
              }}
              onBlur={e => {
                const value = e.target.value, edit = dueEdit.current;
                dueEdit.current = null;
                if (!isTuDueDate(value) || (edit && incompleteDuePart(edit, value))) {
                  e.target.value = due.value ?? '';
                } else if (edit && value !== due.value) due.set(value);
              }} />
            {due.value && <span className={w.dueWord}>~{slash(due.value)}</span>}
            {due.value && <button type="button" className={w.link} onClick={() => { due.set(null); setDueOpen(false); }}>마감 빼기</button>}
          </p></div>}
        {repeat && <details className={w.extra}><summary className={w.fold}>반복</summary>
          <button type="button" className={w.link} data-when-chip="repeat" onClick={repeat.run}>자세히에서 반복 정하기 ›</button></details>}
        {today ? <details className={w.extra}><summary className={w.fold}>더 보기</summary>
          <div className={w.chips}>{dates.slice(2).map(chip)}{more?.filter(c => c !== repeat).map(chip)}</div>
          {alarm && <p className={w.note}>{alarm.text}</p>}</details>
        : (more?.length || (due && !dueOpen)) ? <div className={w.sec}><span className={w.head}>더</span><div className={w.chips}>
          {due && !dueOpen && chip({ key: 'due', label: '+ 마감', run: () => setDueOpen(true) })}
          {more?.map(chip)}</div></div> : null}
        <p className={w.foot}>{confirmDates ? '날짜를 바꾼 뒤 알림 줄에서 되돌릴 수 있어요.' : '✓ 고르는 즉시 저장돼요 · 알림 줄에서 되돌리기'}</p>
      </div>
    </D4Sheet>
  );
}

/** The 언제 창 of a task or a 하위 할 일 (TaskActions opens it). Dates and times go through `move` (TaskActions deliver →
 *  transferTasks: rule A for 하위 할 일, follow moves, 되돌리기); 달력 through the move sheet; 마감 and 알림 as 자세히 writes them. */
export function TaskWhenSheet({ store, id, part, close, move, pick, detail }: {
  store: TuStore; id: string; part?: WhenTarget['part']; close: () => void;
  move: (when: NonNullable<Destination['when']>) => void; pick: () => void; detail: () => void;
}) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const task = tasks.find(t => t.id === id && !t.deleted_at);
  useEffect(() => { if (!task) close(); }, [task, close]);
  if (!task) return null;
  const today = localToday(), nextWeek = addDays(startOfWeek(today), 7);
  const sub = !!task.parent_id;
  // 일정 줄 (Codex 3차 FIX 2, 원칙 A): an 일정 says so, and has no 마감 and no 며칠 계속 (the save path refuses a 마감 too).
  const ev = isEventRow(task);
  // 끝이 있는 폴더 v1.2 (Codex FIX 1): a 기준 날 is changed here too; the tasks set to it follow it.
  const baseDay = !sub && isBaseDay(task);
  const day = task.do_unit === 'day' ? task.do_date : null;
  // 끝이 있는 폴더 v1.2 (A′): a task set to a 기준 날 says so ("이삿날 7일 전 · 따라가요"); [날짜 고정] takes the link off.
  const follows = followed(tasks, task);
  const confirmDates = I3_WEEK_PICK && baseDay && tasks.some(row => !row.deleted_at && row.id !== id && row.folder_id === task.folder_id &&
    (readBase(row.own_values)?.id === id || readDueBase(row.own_values)?.id === id));
  const on = (unit: string, date: string) => task.do_unit === unit && task.do_date === date;
  const write = (op: TuOp, text: string) => {
    if (store.readOnly) return;
    void store.commitOps([op]).then(() => snack({ text, undo: { firstOpId: op.opId } }), () => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }));
  };
  const head = () => ({ id, opId: newOpId(), at: Date.now(), base: store.getTask(id)?.seq ?? task.seq });
  const accountOn = (store.getSettings?.() as { notifications?: { timed?: unknown } } | undefined)?.notifications?.timed !== false;
  const timed = !!day && !!task.do_time;
  // A 하위 할 일 whose time is pieces on the timetable (B 1단계) keeps them there; the line says where they are.
  const pieces = sub ? allTaskSlots(task, store.getTimeBlocks?.() ?? []).filter(s => s.day >= today) : [];
  const quick = part === 'today' && day === today && !timed && !sub && !ev && !baseDay && task.status === 'open';
  const apply: typeof move = when => { if (quick) close(); move(when); };
  const moveDay = (date: string) => apply({ do_unit: 'day', do_date: date });
  const tomorrow = addDays(today, 1);
  return <WhenSheet title={task.title.trim() || '제목 없음'} kind={baseDay ? '기준 날' : ev ? (sub ? '하위 일정' : '일정') : sub ? '하위 할 일' : '할 일'} close={close} part={!ev && part === 'due' ? part : undefined}
    today={quick ? { store, day: today, minutes: blockDurationMinutes(readTaskDuration(task.own_values)),
      week: Array.from('월화수목금토일', (wd, i) => {
        const date = addDays(nextWeek, i - 7);
        return { key: date, label: wd + ' ' + slash(date), run: () => moveDay(date) };
      }).filter(c => c.key !== today && c.key !== tomorrow) } : undefined}
    confirmDates={confirmDates}
    dateNote={[follows ? follows.words + ' · 따라가요' : '', confirmDates ? '날짜를 바꾸면 따라오는 할 일도 옮길지 물어요.' : ''].filter(Boolean).join(' ')}
    dateAction={follows && !store.readOnly ? { label: '날짜 고정', run: () => write({ ...head(), kind: 'task.set', group: 'extra',
      value: { own_values: withBase(task.own_values, null) } } as TuOp, '날짜를 고정했어요 · 기준 날이 움직여도 그대로예요') } : undefined}
    dates={[
      { key: 'today', label: '오늘', on: on('day', today), run: () => quick ? close() : moveDay(today) },
      { key: 'tomorrow', label: '내일', on: on('day', tomorrow), run: () => moveDay(tomorrow) },
      ...(I3_WEEK_PICK && baseDay ? [] : [{ key: 'next-week', label: '다음 주', on: on('week', nextWeek), run: () => apply({ do_unit: 'week', do_date: nextWeek }) }]),
      { key: 'pick', label: '달력 ›', run: () => { close(); pick(); } },
      { key: 'none', label: sub ? '위 할 일 날짜 따르기' : '날짜 빼기', on: task.do_unit === 'none', run: () => apply({ do_unit: 'none', do_date: null }) },
    ]}
    time={pieces.length ? { note: '시간표에 잡아 둔 시간 ' + pieces.map(s => minutesClock(s.start)).join(' · ')
      + (task.status === 'open' && !store.readOnly && pieces.some(s => s.kind === 'main')
        ? ' · 시간을 빼려면 ⋯ → 시간만 지우기' : ' · 시간표에서 바꿔요') }
      : task.do_unit === 'day' || task.do_unit === 'none'
      ? { value: day ? task.do_time?.slice(0, 5) ?? null : null, choose: t => { if (t || day) apply({ do_unit: 'day', do_date: day ?? today, do_time: t }); } }
      : { note: '하루를 고르면 시간을 정할 수 있어요' }}
    alarm={!timed ? { text: '시간을 정한 일만 알려요' }
      : !accountOn ? { text: '시각 있는 할 일 알림이 꺼져 있어요' }
      : { text: task.notify_off ? '이 할 일은 알리지 않아요' : task.do_time!.slice(0, 5) + '에 맞춰 알려요',
        toggle: { on: !task.notify_off, run: () => write({ ...head(), kind: 'task.set', group: 'notify', value: { notify_off: !task.notify_off } },
          task.notify_off ? '알림을 켰어요' : '이 일의 알림을 껐어요') } }}
    due={ev || baseDay || !dueAllowed(task) ? undefined : { value: task.due_date ?? null, set: d => write({ ...head(), kind: 'task.set', group: 'due', value: { due_date: d } },
      d ? '마감을 ' + Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) + '로 정했어요' : '마감을 뺐어요') }}
    more={sub || baseDay ? [] : [
      { key: 'repeat', label: '+ 반복 ›', run: () => { close(); detail(); } },
      ...(ev ? [] : [{ key: 'ongoing', label: '+ 며칠 계속 ›', run: () => { close(); detail(); } }]),
    ]} />;
}
