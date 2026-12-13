import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { closedCut } from '../../../../lib/flow/task-unit/flow/first-cut';
import { isRepeatScopeEnabled, REPEAT_SCOPE } from '../../../../lib/flow/task-unit/repeat/scope-flag';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { RepeatRowV4 } = req('./RepeatRowV4') as typeof import('./RepeatRowV4');

const { FirstCutContext } = req('../FirstCut') as typeof import('../FirstCut');
const invited = { ...closedCut, creator: true, repeatScope: true };
const renderInvited = (row: React.ReactElement) =>
  renderToStaticMarkup(<FirstCutContext.Provider value={invited}>{row}</FirstCutContext.Provider>);

const R1_ID = 'repeat-11111111-1111-4111-8111-111111111111';
const TODAY = '2026-12-09';
const TS = '2026-12-07T00:00:00.000Z';

function makeRepeat(over: Partial<TuRepeat> = {}): TuRepeat {
  return {
    id: R1_ID,
    folder_id: null,
    title: '산책',
    memo: null,
    time: '08:30',
    checklist: [],
    rule: { freq: 'daily' },
    start_date: '2026-12-07',
    ends: { kind: 'none' },
    stopped_on: null,
    prev_repeat_id: null,
    notify_off: false,
    origin: null,
    ext: {},
    groups: { change: { s: 10, t: 1000, d: 'dev-a' } },
    delete_batch: null,
    seq: 10,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    ...over,
  };
}

function makeOcc(day: string, over: Partial<TuOccurrence> = {}): TuOccurrence {
  return {
    repeat_id: R1_ID,
    day,
    status: 'open',
    percent: 0,
    time: '08:30',
    title_snapshot: '산책',
    done_on: null,
    done_item_ids: [],
    detached_task_id: null,
    memo: null,
    ext: { recVer: 0 },
    at_ms: 1000,
    device_id: 'dev-a',
    seq: 11,
    created_at: TS,
    updated_at: TS,
    deleted_at: null,
    ...over,
  };
}

function makeStore(repeats: TuRepeat[], occurrences: TuOccurrence[] = []): TuStore {
  return {
    owner: 'owner-1',
    deviceId: 'dev-a',
    readOnly: false,
    subscribe: () => () => {},
    subscribeStatus: () => () => {},
    getStatus: () => ({ state: 'saved', count: 0 }),
    getHeld: () => [],
    getTasks: () => [],
    getFolders: () => [],
    getRepeats: () => repeats,
    getOccurrences: () => occurrences,
    getRecordNotes: () => [],
    getTimeBlocks: () => [],
    getAnchorSeries: () => [],
    getDayMemos: () => [],
    getSettings: () => ({ id: 'account', seq: 1, updated_at: TS, settings: {} }),
    getConflicts: () => [],
    getDayRecords: () => [],
    getTask: () => undefined,
    getHasUnsent: () => false,
    getDayMemoDrafts: () => [],
    getSyncNotice: () => null,
    commitOps: async () => {},
  } as unknown as TuStore;
}

test('REPEAT_SCOPE feature flag defaults to OFF (false)', () => {
  assert.equal(REPEAT_SCOPE, false);
  assert.equal(isRepeatScopeEnabled(invited), false);
  assert.equal(isRepeatScopeEnabled(invited, true), true);
  assert.equal(isRepeatScopeEnabled({ ...invited, creator: false }, true), false);
});

test('ON without the account flag keeps the same time sheet even for a maker with AI', () => {
  const repeat = makeRepeat();
  const store = makeStore([repeat]);
  const row = (enabled: boolean) => <RepeatRowV4 store={store} repeat={repeat} day={TODAY} today={TODAY}
    initialModal="when" repeatScope={enabled} />;
  const old = renderInvited(row(false));
  assert.equal(renderToStaticMarkup(row(true)), old);
  assert.equal(renderToStaticMarkup(<FirstCutContext.Provider value={{ ...closedCut, creator: true, ai: true }}>
    {row(true)}</FirstCutContext.Provider>), old);
});

test('REPEAT_SCOPE OFF (default): repeat time sheet preserves exact legacy UI without 이번만/이번부터 picker', () => {
  const r1 = makeRepeat();
  const store = makeStore([r1]);
  const html = renderInvited(
    <RepeatRowV4 store={store} repeat={r1} day={TODAY} today={TODAY} initialModal="when" />,
  );
  assert.match(html, /산책 · 언제/);
  assert.match(html, /여기서 바꾸면 이번 회차만 바뀌어요/);
  assert.match(html, /날짜/);
  assert.match(html, /내일로/);
  assert.match(html, /반복 자세히/);
  assert.doesNotMatch(html, /data-repeat-scope-picker/);
  assert.doesNotMatch(html, /시간을 바꿀 범위/);
  assert.doesNotMatch(html, /이번부터/);
});

test('REPEAT_SCOPE ON (default scope=one): shows 이번만/이번부터 segmented control, week strip, and dates', () => {
  const r1 = makeRepeat();
  const occMon = makeOcc('2026-12-07', { status: 'done', percent: 100, done_on: '2026-12-07' });
  const occTue = makeOcc('2026-12-08', { status: 'done', percent: 100, done_on: '2026-12-08' });
  const store = makeStore([r1], [occMon, occTue]);
  const html = renderInvited(
    <RepeatRowV4 store={store} repeat={r1} day={TODAY} today={TODAY} initialModal="when" repeatScope />,
  );

  assert.match(html, /data-repeat-scope-picker/);
  assert.match(html, /aria-label="시간을 바꿀 범위"/);
  assert.match(html, /data-repeat-scope="one" aria-pressed="true"/);
  assert.match(html, /data-repeat-scope="future" aria-pressed="false"/);
  assert.match(html, /오늘만 바뀌어요\. 내일은 08:30 그대로예요\./);
  // Week strip highlights only today
  assert.match(html, /data-week-day="2026-12-09" data-affected="true"/);
  assert.match(html, /data-week-day="2026-12-10" data-affected="false"/);
  assert.match(html, /data-when-chip="09:30"/);
  assert.match(html, /data-when-chip="19:00"/);
  // Dates section stays visible under 이번만
  assert.match(html, /내일로/);
});

test('REPEAT_SCOPE ON (scope=future): hides dates, highlights future open days, preserves separately-changed tomorrow', () => {
  const r1 = makeRepeat();
  const occMon = makeOcc('2026-12-07', { status: 'done', percent: 100, done_on: '2026-12-07' });
  const occTue = makeOcc('2026-12-08', { status: 'done', percent: 100, done_on: '2026-12-08' });
  const occThuOnce = makeOcc('2026-12-10', { status: 'open', time: '11:00' });
  const store = makeStore([r1], [occMon, occTue, occThuOnce]);
  const html = renderInvited(
    <RepeatRowV4
      store={store}
      repeat={r1}
      day={TODAY}
      today={TODAY}
      initialModal="when"
      repeatScope
      initialScope="future"
    />,
  );

  assert.match(html, /data-repeat-scope="one" aria-pressed="false"/);
  assert.match(html, /data-repeat-scope="future" aria-pressed="true"/);
  assert.match(html, /오늘부터 바뀌어요\. 끝낸 날은 그대로예요\. 따로 바꾼 1일도 그대로예요\./);
  // Done days stay unaffected, today + Fri/Sat/Sun affected, separately-changed Thu unaffected
  assert.match(html, /data-week-day="2026-12-07" data-affected="false" data-done="true"/);
  assert.match(html, /data-week-day="2026-12-08" data-affected="false" data-done="true"/);
  assert.match(html, /data-week-day="2026-12-09" data-affected="true" data-done="false"/);
  assert.match(html, /data-week-day="2026-12-10" data-affected="false" data-done="false"/);
  assert.match(html, /data-week-day="2026-12-11" data-affected="true" data-done="false"/);
  // Dates section is hidden under 이번부터
  assert.doesNotMatch(html, /내일로/);
  assert.doesNotMatch(html, /다른 날로 옮기면/);
});

test('REPEAT_SCOPE ON (done today + scope=future): keeps done today unaffected and highlights tomorrow+', () => {
  const r1 = makeRepeat();
  const occDoneToday = makeOcc('2026-12-09', { status: 'done', percent: 100, done_on: '2026-12-09' });
  const store = makeStore([r1], [occDoneToday]);
  const html = renderInvited(
    <RepeatRowV4
      store={store}
      repeat={r1}
      day={TODAY}
      today={TODAY}
      occurrence={occDoneToday}
      initialModal="when"
      repeatScope
      initialScope="future"
    />,
  );

  assert.match(html, /오늘은 이미 끝내서 08:30 그대로예요\. 내일부터 바뀌어요\./);
  assert.match(html, /data-week-day="2026-12-09" data-affected="false" data-done="true"/);
  assert.match(html, /data-week-day="2026-12-10" data-affected="true" data-done="false"/);
});

test('REPEAT_SCOPE ON (exhausted count=1 series done today): disables time chips and shows no-future message', () => {
  const r1 = makeRepeat({ start_date: TODAY, ends: { kind: 'count', count: 1 } });
  const occDoneToday = makeOcc(TODAY, { status: 'done', percent: 100, done_on: TODAY });
  const store = makeStore([r1], [occDoneToday]);
  const html = renderInvited(
    <RepeatRowV4
      store={store}
      repeat={r1}
      day={TODAY}
      today={TODAY}
      occurrence={occDoneToday}
      initialModal="when"
      repeatScope
      initialScope="future"
    />,
  );

  assert.match(html, /앞으로 바꿀 날이 없어요\./);
  assert.match(html, /data-when-chip="09:30" disabled=""/);
  assert.match(html, /data-when-chip="own" disabled=""/);
});

test('REPEAT_SCOPE ON: shows 원래대로 restore button under 이번만 when round has custom time, hides it under 이번부터', () => {
  const r1 = makeRepeat({ time: '08:30' });
  const occOnce = makeOcc(TODAY, { time: '10:00' });
  const store = makeStore([r1], [occOnce]);

  const htmlOne = renderInvited(
    <RepeatRowV4 store={store} repeat={r1} day={TODAY} today={TODAY} occurrence={occOnce} initialModal="when" repeatScope initialScope="one" />,
  );
  assert.match(htmlOne, /data-when-restore/);
  assert.match(htmlOne, /원래대로/);

  const htmlFuture = renderInvited(
    <RepeatRowV4 store={store} repeat={r1} day={TODAY} today={TODAY} occurrence={occOnce} initialModal="when" repeatScope initialScope="future" />,
  );
  assert.doesNotMatch(htmlFuture, /data-when-restore/);
});

test('REPEAT_SCOPE ON: hides scope picker for read-only or stopped/past repeats', () => {
  const stopped = makeRepeat({ stopped_on: TODAY });
  const store = makeStore([stopped]);
  const html = renderInvited(
    <RepeatRowV4 store={store} repeat={stopped} day={TODAY} today={TODAY} initialModal="when" repeatScope />,
  );
  assert.doesNotMatch(html, /data-repeat-scope-picker/);
});
