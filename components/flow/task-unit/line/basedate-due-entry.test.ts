// 기준 날 합치기 (Codex e5e05c7d P2, P2-3 남은 것): 저장 규칙이 거절하는 선택지는 화면에 내놓지 않는다. A row carrying the 일정
// marker (a moved 기준 날 included) takes no 마감 (conflict.ts, SQL 20261210100000), so no line-editing entry offers one:
// PropertyBar (줄 편집, both layouts) has no 마감일 without onDue, and TuLine / LineV21 / WhenSheet / 자세히 pass the 마감 picker only
// when event-read dueAllowed says so. Synthetic values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { PropertyBar } = req('./PropertyBar') as typeof import('./PropertyBar');
const { PreviewContext } = req('../today/preview-context') as typeof import('../today/preview-context');
const noop = () => {};

test('기준 날 마감 입구: PropertyBar has no 마감일 without onDue (both layouts), and the line screens pass it only when dueAllowed', () => {
  const base = { when: { do_unit: 'day', do_date: '2026-12-10', do_time: null }, due: null, folderId: null, folders: [], onDay: noop,
    onFolder: noop, onRepeat: noop, createFolder: noop, close: noop } as const;
  const bar = (props: object, preview = false) => renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: preview },
    React.createElement(PropertyBar, { ...base, ...props } as never)));
  assert.match(bar({ onDue: noop }), />마감일<\/button>/);
  assert.doesNotMatch(bar({}), /마감일/);
  // preview: 더 보기 opens with the folder sheet; with a 'due' request and no 마감 the bar opens with no sheet
  assert.match(bar({ onDue: noop, initialSheet: 'folder' }, true), />마감일<\/button>/);
  assert.doesNotMatch(bar({ initialSheet: 'folder' }, true), /마감일/);
  assert.doesNotMatch(bar({ initialSheet: 'due' }, true), /마감일/);
  assert.doesNotMatch(bar({ initialSheet: 'due' }), /마감일 고르기/);

  const src = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
  assert.match(src('TuLine.tsx'), /onDue=\{dueAllowed\(row\)\?due_date=>changePlace\(\{\.\.\.place\(\),due_date\}\):undefined\}/);
  assert.match(src('LineV21.tsx'), /\{!sub && dueAllowed\(saved\) && <DateSheet due /);
  assert.match(src('WhenSheet.tsx'), /due=\{ev \|\| !dueAllowed\(task\) \? undefined : \{/);
  assert.match(src('../today/TaskDetail.tsx'), /noDue: !!taskRow && !dueAllowed\(taskRow\)/);
  // every place that opens the 마감 date picker is one of those (a new one must take the same rule)
  const dir = path.join(__dirname, '..');
  const opens: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) && /<DateSheet due\b/.test(fs.readFileSync(p, 'utf8'))) opens.push(path.relative(dir, p).replace(/\\/g, '/'));
  } };
  walk(dir);
  assert.deepEqual(opens.sort(), ['line/LineV21.tsx', 'line/PropertyBar.tsx', 'today/TaskDetail.tsx']);
});
