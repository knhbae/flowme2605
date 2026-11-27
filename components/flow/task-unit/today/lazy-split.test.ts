import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const { glyphBox } = req('./write-anywhere') as typeof import('./write-anywhere');

test('glyphBox keeps timed header top wrapper while capping bottom at the textarea bottom', () => {
  const col = {
    getBoundingClientRect: () => ({ top: 90, bottom: 162, height: 72, left: 40, right: 340, width: 300 }),
  };
  const field = {
    getBoundingClientRect: () => ({ top: 104, bottom: 150, height: 46, left: 40, right: 340, width: 300 }),
    closest: (selector: string) => (selector === '[data-v4-title-col]' ? col : null),
  } as unknown as HTMLTextAreaElement;

  const box = glyphBox(field);
  assert.equal(box.top, 90, 'timed row top wrapper stays clickable as title');
  assert.equal(box.bottom, 150, 'space below the textarea bottom is never swallowed as title');
});

test('non-initial workspace tabs, sheets, and heavy preview views are split out of initial chunks', async () => {
  const tuTodaySrc = fs.readFileSync(path.join(__dirname, 'TuToday.tsx'), 'utf8');
  for (const staticForbidden of [
    "from '../calendar/CalendarView'",
    "from '../folders/FoldersView'",
    "from '../daily/DailyScreens'",
    "from '../daily/OverduePanel'",
    "from '../export/ExportSheet'",
    "from '../settings/NotificationSettings'",
    "from '../account/AccountRemovalResult'",
    "from './ConflictPick'",
    "from './D4Parts'",
  ]) {
    assert.equal(tuTodaySrc.includes(staticForbidden), false, `TuToday.tsx must lazy-load ${staticForbidden}`);
  }

  const v4TodaySrc = fs.readFileSync(path.join(__dirname, 'v4-today-parts.ts'), 'utf8');
  for (const staticForbidden of [
    "from './TaskDetail'",
    "from './PcTimePanel'",
    "from './PastDays'",
    "from '../folders/OrganizeMode'",
    "from '../folders/FolderJourneyDetail'",
    "from './ContinueParts'",
    "import('./record/RecordSlots')",
  ]) {
    assert.equal(v4TodaySrc.includes(staticForbidden), false, `v4-today-parts.ts must not eagerly bundle ${staticForbidden}`);
  }

  const previewCtxSrc = fs.readFileSync(path.join(__dirname, 'preview-context.ts'), 'utf8');
  assert.ok(previewCtxSrc.includes("import('./v4-today-parts')"));
  assert.ok(previewCtxSrc.includes("import('./v4-detail-parts')"));
  assert.ok(previewCtxSrc.includes("import('./v4-pc-panel')"));
  assert.ok(previewCtxSrc.includes("import('./v4-extra-parts')"));

  const [v4Today, tuTabs, tuSheets, v4Detail, v4Pc, v4Extra] = await Promise.all([
    import('./v4-today-parts'),
    import('./tu-tabs'),
    import('./tu-sheets'),
    import('./v4-detail-parts'),
    import('./v4-pc-panel'),
    import('./v4-extra-parts'),
  ]);
  for (const fn of [
    v4Today.V4Days, v4Today.TodayInlineBlock, v4Today.TodayDoneFold, v4Today.RepeatRowV4, v4Today.RepeatDetailHost,
    tuTabs.CalendarView, tuTabs.FoldersView,
    tuSheets.SearchSheet, tuSheets.ExportSheet, tuSheets.NotificationSettings, tuSheets.OverduePanel,
    v4Detail.TaskDetail, v4Detail.RepeatDetail,
    v4Pc.PcTimePanel,
    v4Extra.PastDays, v4Extra.OrganizeMode, v4Extra.FolderJourneyDetail,
  ]) {
    assert.equal(typeof fn, 'function');
  }
});
