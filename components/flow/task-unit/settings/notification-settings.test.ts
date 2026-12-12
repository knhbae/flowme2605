import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { notificationDefaults, type NoticeRow } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { NotificationSettings } = req('./NotificationSettings') as typeof import('./NotificationSettings');

test('G6 hides the evening switch, clock and tomorrow summary without changing saved preferences', () => {
  const notifications = Object.freeze({ ...notificationDefaults, evening: true, eveningTime: '20:45' });
  const store = { getSettings: () => ({ notifications }) } as unknown as TuStore;
  const day = '2026-12-13';
  const row: NoticeRow = { id: 'a', title: '회의', parent_id: null, deleted_at: null, status: 'open',
    do_date: day, do_unit: 'day', do_time: '11:00', notify_off: false, due_date: '2026-12-14' };
  const html = renderToStaticMarkup(React.createElement(NotificationSettings, { store, owner: 'test', day,
    rows: [row], overdue: 0, close: () => {}, open: () => {} }));
  assert.doesNotMatch(html, /저녁|20:45|내일 마감/);
  assert.match(html, /아침 요약 시각/);
  assert.match(html, /10:50 · 11:00 회의/);
});
