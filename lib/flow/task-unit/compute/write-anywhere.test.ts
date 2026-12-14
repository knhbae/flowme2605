import test from 'node:test';
import assert from 'node:assert/strict';
import { placeWritePop, primaryChoiceHint, waHit, type WaLayout } from './write-anywhere';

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
test('오늘에 따로 보인 내일 할 일의 하위 줄은 폴더 경계에서 새 하위 줄의 기준이 되지 않는다', () => {
  // The standalone editor occupies a top-level slot in 업무, but writes under tomorrow's parent.
  const child = { id: 'child', parent: null, folder: 'work', glyphTop: 100, glyphBottom: 124, standalone: true };
  const day = { lines: [child], folders: [{ id: 'work', headTop: 90, headBottom: 90 }] };
  assert.deepEqual(waHit(day, 140), { kind: 'folder-end', folder: 'work', after: null, y: 124 });
  assert.deepEqual(waHit(day, 90), { kind: 'folder-end', folder: 'work', after: null, y: 90 });
});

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

test('날짜 머리와 첫 폴더 머리 사이 빈 곳(오늘 인라인: 폴더가 위, 폴더 없음이 아래): top 선택 창이 열린다', () => {
  const todayInline: WaLayout = {
    headBottom: 70,
    folders: [{ id: 'hub', headTop: 96, headBottom: 132 }],
    lines: [
      { id: 't1', parent: null, folder: 'hub', glyphTop: 144, glyphBottom: 168 },
      { id: 'u1', parent: null, folder: null, glyphTop: 220, glyphBottom: 244 },
    ],
  };
  assert.equal(waHit(todayInline, 82)?.kind, 'top', 'between date head and first folder head');
  assert.equal(waHit(todayInline, 102)?.kind, 'top', 'upper half of first folder head when unfiled is below folders');
  // Phone today hides h2 (headBottom undefined): gap above first folder still opens top choices.
  const phoneToday: WaLayout = {
    folders: [{ id: 'hub', headTop: 108, headBottom: 144 }],
    lines: [
      { id: 't1', parent: null, folder: 'hub', glyphTop: 156, glyphBottom: 180 },
      { id: 'u1', parent: null, folder: null, glyphTop: 240, glyphBottom: 264 },
    ],
  };
  assert.equal(waHit(phoneToday, 100)?.kind, 'top');
  assert.equal(waHit(phoneToday, 112)?.kind, 'top');
});

test('반복 줄 사이와 반복 줄 아래 빈 곳: 같은 폴더에 일반 할 일 쓰기 판정', () => {
  const withRepeats: WaLayout = {
    folders: [
      { id: 'hub', headTop: 100, headBottom: 136 },
      { id: 'life', headTop: 340, headBottom: 376 },
    ],
    lines: [
      { id: 'repeat:r1|2026-11-27', parent: null, folder: 'hub', glyphTop: 148, glyphBottom: 172, repeat: true },
      { id: 'repeat:r2|2026-11-27', parent: null, folder: 'hub', glyphTop: 194, glyphBottom: 218, contentBottom: 236, repeat: true },
      { id: 't1', parent: null, folder: 'hub', glyphTop: 254, glyphBottom: 278 },
      { id: 'repeat:r3|2026-11-27', parent: null, folder: 'hub', glyphTop: 296, glyphBottom: 320, repeat: true },
      { id: 'repeat:r4|2026-11-27', parent: null, folder: 'life', glyphTop: 388, glyphBottom: 412, repeat: true },
      { id: 'repeat:r5|2026-11-27', parent: null, folder: null, glyphTop: 480, glyphBottom: 504, repeat: true },
    ],
  };
  assert.equal(waHit(withRepeats, 160)?.kind, 'title', 'on repeat title edits the repeat');
  assert.equal(waHit(withRepeats, 226), null, 'inside repeat meta/memo is not a gap');
  assert.deepEqual(waHit(withRepeats, 183), { kind: 'folder-task', folder: 'hub', y: 172 }, 'between two repeat rows in folder');
  assert.deepEqual(waHit(withRepeats, 245), { kind: 'folder-task', folder: 'hub', y: 236 }, 'between repeat row and normal task in folder');
  assert.deepEqual(waHit(withRepeats, 287), { kind: 'task', after: 't1', y: 278 }, 'between normal task and repeat row in folder');
  assert.deepEqual(waHit(withRepeats, 330), { kind: 'folder-end', folder: 'hub', after: null, y: 320 }, 'below last repeat row in folder');
  assert.deepEqual(waHit(withRepeats, 430), { kind: 'folder-end', folder: 'life', after: null, y: 412 }, 'below repeat-only folder');
  assert.deepEqual(waHit(withRepeats, 520), { kind: 'folder-task', folder: null, y: 504 }, 'below unfiled repeat row');
});

test('선택 창 위치 계산(placeWritePop)과 첫 칸 한 줄 안내(primaryChoiceHint)', () => {
  const phoneViewport = { top: 0, bottom: 844, left: 0, right: 390 };
  const phoneList = { left: 0, right: 390 };

  // Enough space below: attaches directly below the write line (lineY + 6), aligned with write line left (+44).
  const below = placeWritePop({
    lineY: 160,
    popWidth: 240,
    popHeight: 112,
    viewport: phoneViewport,
    list: phoneList,
  });
  assert.equal(below.side, 'below');
  assert.equal(below.top, 166);
  assert.equal(below.left, 44);

  // Not enough space below (near bottom or keyboard up): flips directly above (lineY - 6 - popHeight).
  const above = placeWritePop({
    lineY: 430,
    popWidth: 240,
    popHeight: 112,
    viewport: { top: 0, bottom: 480, left: 0, right: 390 },
    list: phoneList,
  });
  assert.equal(above.side, 'above');
  assert.equal(above.top, 312);
  assert.equal(above.top + 112, 424, 'bottom of popup sits 6px above write line');

  // Wide popup on 390px phone clamps left so it stays inside the viewport with margin.
  const wide = placeWritePop({
    lineY: 160,
    popWidth: 360,
    popHeight: 100,
    viewport: phoneViewport,
    list: phoneList,
  });
  assert.ok(wide.left >= 8 && wide.left + Math.min(360, wide.maxWidth) <= 382);

  // 새 줄 자리 (12/8): the popup follows where the write line's text starts (a sub-task's title column 78), still clamped.
  const sub = placeWritePop({ lineY: 160, popWidth: 240, popHeight: 112, viewport: phoneViewport, list: phoneList, anchorLeft: 78 });
  assert.equal(sub.left, 78);
  const subWide = placeWritePop({ lineY: 160, popWidth: 312, popHeight: 112, viewport: phoneViewport, list: phoneList, anchorLeft: 78 });
  assert.equal(subWide.left, 390 - 8 - 312, 'a wide popup still stays inside the list');

  assert.equal(primaryChoiceHint('지식 허브에 할 일'), '지식 허브에 할 일 · Enter');
  assert.equal(primaryChoiceHint('폴더 없이 할 일'), '폴더 없이 할 일 · Enter');
});

test('제목·메모 입력칸 전체 영역(상하 여백·경계 포함)은 빈 곳으로 판정되지 않는다', () => {
  // Full 46px title textarea boxes (padding included: 100..146 and 180..226) and memo box (146..170)
  const fullBoxLayout: WaLayout = {
    headBottom: 60,
    folders: [],
    lines: [
      { id: 'a', parent: null, folder: null, glyphTop: 100, glyphBottom: 146, contentBottom: 170 },
      { id: 'b', parent: null, folder: null, glyphTop: 180, glyphBottom: 226 },
    ],
  };
  // Top and bottom padding inside title B (180..191 and 215..226) -> title, NOT a gap!
  assert.deepEqual(waHit(fullBoxLayout, 180), { kind: 'title', id: 'b' });
  assert.deepEqual(waHit(fullBoxLayout, 184), { kind: 'title', id: 'b' });
  assert.deepEqual(waHit(fullBoxLayout, 222), { kind: 'title', id: 'b' });
  assert.deepEqual(waHit(fullBoxLayout, 226), { kind: 'title', id: 'b' });
  // Inside and at exact bottom edge of A's memo (147..170) -> null, NOT a gap!
  assert.equal(waHit(fullBoxLayout, 150), null);
  assert.equal(waHit(fullBoxLayout, 170), null);
  // Real gap between A's memo (170) and B's title box (180) -> task gap
  assert.deepEqual(waHit(fullBoxLayout, 175), { kind: 'task', after: 'a', y: 170 });
});

test('반복 줄 묶음 아래 전용 밴드(repeatBands): 폴더 안/폴더 없음 마지막 반복 줄 아래에서 쓰기 판정', () => {
  const withBands: WaLayout = {
    folders: [
      { id: 'hub', headTop: 100, headBottom: 136 },
      { id: 'life', headTop: 300, headBottom: 336 },
    ],
    lines: [
      { id: 'repeat:r1|2026-11-28', parent: null, folder: 'hub', glyphTop: 148, glyphBottom: 194, repeat: true },
      { id: 'repeat:r2|2026-11-28', parent: null, folder: 'hub', glyphTop: 204, glyphBottom: 250, repeat: true },
      { id: 'repeat:r3|2026-11-28', parent: null, folder: 'life', glyphTop: 348, glyphBottom: 394, repeat: true },
      { id: 'repeat:r4|2026-11-28', parent: null, folder: null, glyphTop: 440, glyphBottom: 486, repeat: true },
    ],
    repeatBands: [
      { folder: 'hub', top: 250, bottom: 262 },
      { folder: 'life', top: 394, bottom: 406 },
      { folder: null, top: 486, bottom: 498 },
    ],
  };
  // Gap between two memo-less repeat rows (194..204) -> folder-task in hub
  assert.deepEqual(waHit(withBands, 199), { kind: 'folder-task', folder: 'hub', y: 194 });
  // Dedicated repeat band below last repeat row in hub -> folder-end for hub
  assert.deepEqual(waHit(withBands, 256), { kind: 'folder-end', folder: 'hub', after: null, y: 250 });
  // Dedicated repeat band below repeat-only folder life -> folder-end for life
  assert.deepEqual(waHit(withBands, 400), { kind: 'folder-end', folder: 'life', after: null, y: 394 });
  // Dedicated repeat band below last unfiled repeat row -> folder-task (null)
  assert.deepEqual(waHit(withBands, 492), { kind: 'folder-task', folder: null, y: 486 });
  // Title box itself still edits the repeat
  assert.deepEqual(waHit(withBands, 220), { kind: 'title', id: 'repeat:r2|2026-11-28' });
});
