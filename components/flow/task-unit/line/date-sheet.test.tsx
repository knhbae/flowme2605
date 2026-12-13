import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React, { type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks, type Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const {
  DateSheet,
  changeTimeState,
  clearTimeState,
  commitTimeState,
  hasSelectedDay,
  initTimeState,
  pickWhenValue,
} = req('./DateSheet') as typeof import('./DateSheet');
const { MoveSheet } = req('../today/MoveSheet') as typeof import('../today/MoveSheet');
const { TaskWhenSheet } = req('./WhenSheet') as typeof import('./WhenSheet');
const { default: BaseDateChange } = req('./BaseDateChange') as typeof import('./BaseDateChange');

const DAY = '2026-11-25';
const NEXT_DAY = '2026-11-26';

test('하위 할 일은 언제 창에서 바로 시간 빼기를 제공하고, 추가 시간표 칸만 시간표 안내를 남긴다', () => {
  const sheet = (time: string | null, status = 'open') => {
    const row = { id:'sub', parent_id:'parent', title:'자료', status, do_unit:'day', do_date:'2099-11-25', do_time:time };
    const store = { getTasks:()=>[row], subscribe:()=>()=>{}, getTimeBlocks:()=>[
      { target_type:'task', target_id:'sub', day:row.do_date, start_min:960, minutes:30 },
    ] } as unknown as TuStore;
    return renderToStaticMarkup(<TaskWhenSheet store={store} id="sub" close={()=>{}} move={()=>{}} detail={()=>{}} pick={()=>{}}/>);
  };
  assert.match(sheet('15:00'), /data-when-chip="no-time">시간 빼기<\/button>/);
  assert.match(sheet('15:00'), /시간을 빼면 알림도 꺼져요\./);
  assert.match(sheet('15:00'), /16:00 · 시간표에서 바꿔요/);
  assert.match(sheet(null), /16:00 · 시간표에서 바꿔요/);
  assert.doesNotMatch(sheet('15:00','done'), /시간만 지우기|시간 빼기/);
});

test('기준 날 달력에는 하루와 날짜 빼기만 있고 기간 칩은 없다', () => {
  const html = renderToStaticMarkup(<DateSheet dayOnly calendarOpen value={DAY} when={{do_unit:'day',do_date:DAY,do_time:null}} />);
  assert.match(html, /날짜 빼기/);
  assert.match(html, /11월 25일/);
  assert.doesNotMatch(html, /이번 주 안에|다음 주 안에|달 안에|올해 안에|년 안에/);
});

test('기준 날 언제 창과 연결된 할 일 선택 창의 조작 항목', () => {
  const base: TuTask = {
    id:'base', title:'필기', folder_id:'exam', parent_id:null, sort_key:'A', status:'open', percent:0, memo:null,
    do_unit:'day', do_date:DAY, do_time:null, due_date:null, done_on:null, deleted_at:null, delete_batch:null,
    ext:{}, own_values:{milestone:true}, repeat_from:null, origin:null, seq:1, groups:{}, first_date:null, wait_since:null,
    moved_by_hand:false, notify_off:false, postpone_count:0, created_at:DAY, updated_at:DAY,
  };
  const follower = {...base,id:'card',title:'수험표',own_values:{base:{id:'base',gap:{months:0,days:-2}}}};
  const rows = [base, follower];
  const store = {getTasks:()=>rows,subscribe:()=>()=>{}} as unknown as TuStore;
  const html = renderToStaticMarkup(<TaskWhenSheet store={store} id="base" close={()=>{}} move={()=>{}} detail={()=>{}} pick={()=>{}}/>);
  assert.match(html, /필기 · 언제/);
  assert.match(html, /data-when-chip="today"/);
  assert.match(html, /data-when-chip="pick"/);
  assert.match(html, /날짜 빼기/);
  assert.doesNotMatch(html, /data-when-chip="next-week"/);
  const confirmation = renderToStaticMarkup(<BaseDateChange store={store} close={()=>{}} edit={{ids:['base'],rows,ops:[{
    kind:'task.move',id:'base',opId:'change',at:1,base:1,today:DAY,to:{do_unit:'none',do_date:null,do_time:null},sort_key:'A',
  }]}}/>);
  assert.match(confirmation, /data-i3-base-confirm/);
  assert.doesNotMatch(confirmation, /할 일은 그대로 두기|연결이 풀려요/);
  for (const label of ['수험표', '날짜 기다림', '같이 옮기기', '취소']) assert.ok(confirmation.includes(label), label);
});

function findDateSheetElement(node: ReactNode): ReactElement<Parameters<typeof DateSheet>[0]> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findDateSheetElement(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === DateSheet) return el as ReactElement<Parameters<typeof DateSheet>[0]>;
  return findDateSheetElement(el.props?.children);
}

test('시간 행은 달력을 펼치지 않아도 주간 버튼 바로 아래에 보이고, 마감일 시트에서는 숨긴다', () => {
  const dayHtml = renderToStaticMarkup(
    <DateSheet commitTimeOnly value={DAY} when={{ do_unit: 'day', do_date: DAY, do_time: null }} />,
  );
  assert.match(dayHtml, /<label>시간 <input type="time" value=""\/><\/label>/);
  assert.doesNotMatch(dayHtml, /시간 없음/);
  assert.doesNotMatch(dayHtml, />확인<\/button>/);
  assert.doesNotMatch(dayHtml, /날짜를 고르면 이 시간으로 저장돼요/);
  assert.ok(dayHtml.indexOf('type="time"') < dayHtml.indexOf('이번 주 안에'), '시간 행이 주간 버튼 바로 아래에 온다');

  const withTimeHtml = renderToStaticMarkup(
    <DateSheet commitTimeOnly value={DAY} when={{ do_unit: 'day', do_date: DAY, do_time: '09:30:00' }} />,
  );
  assert.match(withTimeHtml, /<input type="time" value="09:30"\/>/);
  assert.match(withTimeHtml, />시간 없음<\/button>/);
  assert.doesNotMatch(withTimeHtml, />확인<\/button>/);

  const expandedHtml = renderToStaticMarkup(
    <DateSheet calendarOpen value={DAY} when={{ do_unit: 'day', do_date: DAY, do_time: '09:30' }} />,
  );
  assert.equal(expandedHtml.match(/type="time"/g)?.length, 1, '달력을 펼쳐도 시간 입력은 한 번만 나온다');

  const undatedHtml = renderToStaticMarkup(
    <DateSheet value={null} when={{ do_unit: 'none', do_date: null, do_time: null }} />,
  );
  assert.match(undatedHtml, /type="time"/);
  assert.match(undatedHtml, /날짜를 고르면 이 시간으로 저장돼요/);

  const weekHtml = renderToStaticMarkup(
    <DateSheet value="2026-11-23" when={{ do_unit: 'week', do_date: '2026-11-23', do_time: null }} />,
  );
  assert.match(weekHtml, /날짜를 고르면 이 시간으로 저장돼요/);

  // 개발-B 검토: where the day is still a choice (이어 하기 preset to tomorrow, 밀린 일, 폴더 계획 넣기) a time alone is not
  // saved; the hint says the time goes with the day picked.
  const presetHtml = renderToStaticMarkup(
    <DateSheet startTomorrow value={NEXT_DAY} when={{ do_unit: 'day', do_date: NEXT_DAY, do_time: null }} />,
  );
  assert.match(presetHtml, /type="time"/);
  assert.match(presetHtml, /날짜를 고르면 이 시간으로 저장돼요/);
  assert.doesNotMatch(presetHtml, />확인<\/button>/);

  const dueHtml = renderToStaticMarkup(<DateSheet due value={DAY} />);
  assert.doesNotMatch(dueHtml, /type="time"/);
  assert.doesNotMatch(dueHtml, /시간 없음/);
  assert.doesNotMatch(dueHtml, /날짜를 고르면 이 시간으로 저장돼요/);
});

test('날짜가 이미 정해진 시트에서는 입력 중에는 저장하지 않고 blur/확인 시 같은 날과 바꾼 시간으로 저장한다', () => {
  const when: TuWhen = { do_unit: 'day', do_date: DAY, do_time: null };
  assert.equal(hasSelectedDay(when, DAY, false), true);
  assert.equal(hasSelectedDay(when, DAY, true), false);

  const s0 = initTimeState(when);
  assert.deepEqual(commitTimeState(s0, when, DAY), { state: s0, commit: null }, '바꾸지 않은 채 blur해도 저장하지 않는다');

  // 휠 스크롤 중 연속 onChange는 상태만 갱신하고 커밋하지 않는다
  const s1 = changeTimeState(s0, '09:00');
  const s2 = changeTimeState(s1, '10:30');
  assert.equal(s2.time, '10:30');
  assert.notEqual(s2.time, s2.committed, '확인 버튼이 표시될 상태');

  // blur 또는 [확인] 시 같은 날 + 바꾼 시간으로 한 번만 커밋
  const committed = commitTimeState(s2, when, DAY);
  assert.deepEqual(committed.commit, {
    when: { do_unit: 'day', do_date: DAY, do_time: '10:30' },
    timeChanged: true,
  });
  assert.equal(committed.state.committed, '10:30');

  // 이미 커밋한 뒤 이어지는 blur는 중복 커밋하지 않는다
  assert.equal(commitTimeState(committed.state, when, DAY).commit, null);
});

test('시간 없음은 날짜가 정해졌을 때 do_time: null을 같은 날로 커밋하고, 날짜가 없으면 상태만 비운다', () => {
  const dayWhen: TuWhen = { do_unit: 'day', do_date: DAY, do_time: '09:30' };
  const clearedDay = clearTimeState(initTimeState(dayWhen), dayWhen, DAY);
  assert.deepEqual(clearedDay.commit, {
    when: { do_unit: 'day', do_date: DAY, do_time: null },
    timeChanged: true,
  });
  assert.equal(clearedDay.state.time, '');
  assert.equal(clearedDay.state.committed, '');

  const noneWhen: TuWhen = { do_unit: 'none', do_date: null, do_time: null };
  const typed = changeTimeState(initTimeState(noneWhen), '14:00');
  const clearedNone = clearTimeState(typed, noneWhen, null);
  assert.equal(clearedNone.commit, null);
  assert.equal(clearedNone.state.time, '');
  assert.deepEqual(pickWhenValue(clearedNone.state, 'day', NEXT_DAY), {
    when: { do_unit: 'day', do_date: NEXT_DAY, do_time: null },
    timeChanged: true,
  });
});

test('날짜가 없는 상태에서 시간을 먼저 입력하면 커밋을 보류하고 날짜를 고를 때 함께 저장한다', () => {
  for (const [when, value] of [
    [{ do_unit: 'none', do_date: null, do_time: null } as TuWhen, null],
    [{ do_unit: 'week', do_date: '2026-11-23', do_time: null } as TuWhen, '2026-11-23'],
    [{ do_unit: 'month', do_date: '2026-11-01', do_time: null } as TuWhen, '2026-11-01'],
    [{ do_unit: 'year', do_date: '2026-01-01', do_time: null } as TuWhen, '2026-01-01'],
    [undefined, null],
  ] as const) {
    assert.equal(hasSelectedDay(when, value), false);
    const edited = changeTimeState(initTimeState(when), '15:45');
    assert.equal(commitTimeState(edited, when, value).commit, null);
    assert.deepEqual(pickWhenValue(edited, 'day', NEXT_DAY), {
      when: { do_unit: 'day', do_date: NEXT_DAY, do_time: '15:45' },
      timeChanged: true,
    });
  }
});

test('주/월/연/날짜 없음 선택은 입력해 둔 시간을 버린다', () => {
  const edited = changeTimeState(initTimeState(undefined), '18:20');
  assert.deepEqual(pickWhenValue(edited, 'week', '2026-11-23'), {
    when: { do_unit: 'week', do_date: '2026-11-23', do_time: null },
    timeChanged: true,
  });
  assert.deepEqual(pickWhenValue(edited, 'month', '2026-11-01'), {
    when: { do_unit: 'month', do_date: '2026-11-01', do_time: null },
    timeChanged: true,
  });
  assert.deepEqual(pickWhenValue(edited, 'year', '2026-01-01'), {
    when: { do_unit: 'year', do_date: '2026-01-01', do_time: null },
    timeChanged: true,
  });
  assert.deepEqual(pickWhenValue(edited, 'none', null), {
    when: { do_unit: 'none', do_date: null, do_time: null },
    timeChanged: true,
  });
});

test('MoveSheet는 시간을 건드리지 않았을 때 기존 do_time을 덮어쓰지 않고, 바꿨을 때만 반영한다', async () => {
  const storage = new Map<string, string>();
  const store = await createTuStore({
    owner: 'date-sheet-move-test',
    database: memoryDatabase({ durable: true }),
    tabs: {},
    autoSync: false,
    online: () => false,
    open: { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 },
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, v); },
      removeItem: (k) => { storage.delete(k); },
    },
  });
  try {
    const firstId = newTaskId();
    const secondId = newTaskId();
    await store.putTask(firstId, { title: '아침 운동', sort_key: 'A', do_unit: 'day', do_date: DAY, do_time: '07:30' });
    await store.putTask(secondId, { title: '저녁 약속', sort_key: 'B', do_unit: 'day', do_date: DAY, do_time: '19:00' });
    const first = store.getTask(firstId)!;

    const chosen: NonNullable<Destination['when']>[] = [];
    const tree = MoveSheet({
      title: '고른 할 일 2개',
      when: first,
      mode: 'move',
      direct: () => {},
      choose: (w) => chosen.push(w),
      folders: [],
      chooseFolder: () => {},
      close: () => {},
    });
    const dateSheet = findDateSheetElement(tree);
    assert.ok(dateSheet?.props.chooseWhen);

    // 시간을 건드리지 않고 내일로 옮기면 do_time을 보내지 않아 각 할 일의 원래 시간이 유지된다
    const untouched = pickWhenValue(initTimeState(first), 'day', NEXT_DAY);
    assert.equal(untouched.timeChanged, false);
    dateSheet.props.chooseWhen(untouched.when, untouched.timeChanged);
    assert.deepEqual(chosen[0], { do_unit: 'day', do_date: NEXT_DAY });
    assert.equal('do_time' in chosen[0], false);

    const keepOps = transferTasks(store, [firstId, secondId], { when: chosen[0] }, 'move', DAY);
    await store.commitOps(keepOps);
    assert.equal(store.getTask(firstId)?.do_date, NEXT_DAY);
    assert.equal(store.getTask(firstId)?.do_time, '07:30:00');
    assert.equal(store.getTask(secondId)?.do_date, NEXT_DAY);
    assert.equal(store.getTask(secondId)?.do_time, '19:00:00');

    // 같은 날에서 시간만 바꾸면 timeChanged=true로 새 시간이 저장된다
    const movedFirst = store.getTask(firstId)!;
    const edited = commitTimeState(changeTimeState(initTimeState(movedFirst), '08:15'), movedFirst, movedFirst.do_date);
    assert.ok(edited.commit);
    dateSheet.props.chooseWhen(edited.commit.when, edited.commit.timeChanged);
    assert.deepEqual(chosen[1], { do_unit: 'day', do_date: NEXT_DAY, do_time: '08:15' });

    const timeOps = transferTasks(store, [firstId], { when: chosen[1] }, 'move', DAY);
    await store.commitOps(timeOps);
    assert.equal(store.getTask(firstId)?.do_date, NEXT_DAY);
    assert.equal(store.getTask(firstId)?.do_time, '08:15:00');

    // 시간 없음으로 비우면 do_time: null이 저장된다
    const withNewTime = store.getTask(firstId)!;
    const cleared = clearTimeState(initTimeState(withNewTime), withNewTime, withNewTime.do_date);
    assert.ok(cleared.commit);
    dateSheet.props.chooseWhen(cleared.commit.when, cleared.commit.timeChanged);
    assert.deepEqual(chosen[2], { do_unit: 'day', do_date: NEXT_DAY, do_time: null });

    const clearOps = transferTasks(store, [firstId], { when: chosen[2] }, 'move', DAY);
    await store.commitOps(clearOps);
    assert.equal(store.getTask(firstId)?.do_date, NEXT_DAY);
    assert.equal(store.getTask(firstId)?.do_time, null);
  } finally {
    store.close();
  }
});
