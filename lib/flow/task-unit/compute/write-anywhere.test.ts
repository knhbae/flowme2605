import test from 'node:test';
import assert from 'node:assert/strict';
import { waHit, type WaLayout } from './write-anywhere';

// 원하는 줄에 쓰기 v3.3: a day laid out top to bottom (y in px). Titles' glyph boxes are already ±4px.
//   a (unfiled) 100–124, its memo to 150
//   b (unfiled) 170–194
//   [회사] head 210–250
//     c 260–284, subs c1 300–324, c2 330–354
//     d 370–394
//   [집] head 420–460
//     e 470–494
const layout: WaLayout = {
  lines: [
    { id: 'a', parent: null, folder: null, glyphTop: 100, glyphBottom: 124, contentBottom: 150 },
    { id: 'b', parent: null, folder: null, glyphTop: 170, glyphBottom: 194 },
    { id: 'c', parent: null, folder: 'work', glyphTop: 260, glyphBottom: 284, contentBottom: 354 },
    { id: 'c1', parent: 'c', folder: 'work', glyphTop: 300, glyphBottom: 324 },
    { id: 'c2', parent: 'c', folder: 'work', glyphTop: 330, glyphBottom: 354 },
    { id: 'd', parent: null, folder: 'work', glyphTop: 370, glyphBottom: 394 },
    { id: 'e', parent: null, folder: 'home', glyphTop: 470, glyphBottom: 494 },
  ],
  folders: [{ id: 'work', headTop: 210, headBottom: 250 }, { id: 'home', headTop: 420, headBottom: 460 }],
};
const kind = (y: number) => { const h = waHit(layout, y); return h ? h.kind + (('after' in h && h.after) ? ':' + h.after : '') + ('folder' in h ? '@' + h.folder : '') : null; };

test('on a title (±4px) it is the title; a memo inside the bundle is not a gap', () => {
  assert.equal(kind(110), 'title'); assert.equal(kind(305), 'title');
  assert.equal(kind(140), null, 'inside a\'s memo');
});

test('between bundles: + 새 할 일 below the bundle; the unfiled group\'s last one continues unfiled', () => {
  assert.equal(kind(160), 'task:a');
  assert.equal(kind(200), 'task:b', 'below b, above the first folder head: continue without a folder');
  assert.equal(kind(360), 'task:c', 'below c\'s sub-tasks, above d: + 새 할 일 after c');
});

test('sub-task lines: between two sub-tasks + 하위 할 일; between the task and its first sub-task nothing', () => {
  assert.equal(kind(327), 'sub:c1');
  assert.equal(kind(292), null);
});

test('folder boundaries: below a folder\'s last bundle, the upper half of the next head, below the last folder', () => {
  assert.equal(kind(405), 'folder-end:d@work');
  assert.equal(kind(425), 'folder-end:d@work', 'upper half of 집\'s head: 회사\'s end');
  assert.equal(kind(455), 'folder-end:e@home', 'lower half of 집\'s head: 집');
  assert.equal(kind(600), 'folder-end:e@home', 'below the day\'s last folder');
  assert.equal(kind(215), 'task:b', 'upper half of the first folder head: the unfiled tasks above it');
});

test('above everything: the top choices; a day with only folders', () => {
  assert.equal(kind(40), 'top');
  const onlyFolders: WaLayout = { lines: [{ id: 'x', parent: null, folder: 'work', glyphTop: 160, glyphBottom: 184 }], folders: [{ id: 'work', headTop: 100, headBottom: 140 }] };
  assert.equal(waHit(onlyFolders, 105)?.kind, 'top', 'upper half of the first head with nothing above: the top');
  assert.equal(waHit(onlyFolders, 200)?.kind, 'folder-end');
});

test('rows over the list (above the day\'s own head) are not the top; between the head and the first line is', () => {
  const withHead: WaLayout = { ...layout, headBottom: 70 };
  assert.equal(waHit(withHead, 40), null);
  assert.equal(waHit(withHead, 80)?.kind, 'top');
});

test('a sub-task\'s memo belongs to it: no band inside it, the band starts below it (Gemini review P2-10)', () => {
  const memo: WaLayout = { lines: [
    { id: 'c', parent: null, folder: null, glyphTop: 100, glyphBottom: 124 },
    { id: 'c1', parent: 'c', folder: null, glyphTop: 140, glyphBottom: 164, contentBottom: 200 },
    { id: 'c2', parent: 'c', folder: null, glyphTop: 220, glyphBottom: 244 },
  ], folders: [] };
  assert.equal(waHit(memo, 180), null, 'inside c1\'s memo');
  assert.equal(waHit(memo, 210)?.kind, 'sub');
});
