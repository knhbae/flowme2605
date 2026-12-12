// G3 (12/8 use check d5 "시간해제가 안되었음"; feature map E102 vs E113): a 하위 line's 날짜 panel on the board reaches its time
// the way a task line's does — 시간 (TimePanel: 빈 시간 · 시각 직접 쓰기 · 시간 빼기) and 날짜 정하기's time field, both saved.
// The commands and a reload: lib/flow/task-unit/actions/subtask-time-g3.test.ts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

test('G3 도구판 E102·E113: the 하위 날짜 panel’s 시간 and 날짜 정하기 save through the 하위 own-date move', () => {
  const src = read('./LineV21.tsx');
  // 시간 (and 시간 빼기) on a 하위 line: the day it shows on, that time — the own-date move with 되돌리기.
  assert.ok(src.includes("if (kind.k === 'sub') { setPanel(null); subDate({ do_unit: 'day', do_date: subTimeDay(store, savedRow(), kind.parent, localToday(), time), do_time: time }); return; }"));
  // 날짜 정하기: the sheet starts from its own day and time; a day alone keeps the time, a changed time goes with the day.
  assert.ok(src.includes('when={sub ? ownRow ? { do_unit: ownRow.do_unit, do_date: ownRow.do_date, do_time: ownRow.do_time } : undefined'));
  assert.ok(src.includes('chooseWhen={(w, timeChanged) => sub ? subPick(w, timeChanged) : moveTo(w)}'));
  assert.ok(src.includes('subDate(timeChanged ? w : { do_unit: w.do_unit, do_date: w.do_date });'));
  // 내일 · 다음 주: the day alone (its time stays, as a task's — unchanged from next15c, where subLineDateOps dropped the time key).
  assert.ok(src.includes("if (kind.k === 'sub') { setPanel(null); subDate({ do_unit: choice.when.do_unit, do_date: choice.when.do_date }); return; }"));
  assert.ok(src.includes('subLineNotice(text.trim() || now.title, now, when, localToday())'));
  // The 시간 sheet reads the 하위's own time and the free times of its day.
  assert.ok(src.includes("const timeDay = k.k === 'sub' ? subTimeDay(store, savedRow(), k.parent, today) : p.do_unit === 'day' && p.do_date ? p.do_date : today;"));
  assert.ok(src.includes('onToday={timeDay === today}') && src.includes('free={{ store, day: timeDay, today,'));
  // The edit closes even when the tap was on the board (시간's 정하기, the sheet's 확인): the focused button inside the line
  // is blurred, so the line's own onBlur ends the edit (3118 check: the board stayed open with the focus on the page).
  assert.ok(src.includes('const at = document.activeElement;')
    && src.includes('(at instanceof HTMLElement && at !== el && ctx.shell.current?.contains(at) ? at : el).blur();'));
});
