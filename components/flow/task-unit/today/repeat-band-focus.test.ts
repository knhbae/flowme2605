// Codex r2 P2 (11/28 batch r3): the repeat write band never takes the focus itself. A press only opens the write line's
// choices (the focus goes there), the band stays out of the Tab order, and it has a name for screen readers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { bandTapY, waHit, type WaLayout } from '../../../../lib/flow/task-unit/compute/write-anywhere';

const dir = path.join(process.cwd(), 'components/flow/task-unit/today');
const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
const bandTags = (src: string) => [...src.matchAll(/<button[^>]*data-v4-repeat-band=""[^>]*\/>/g)].map(m => m[0]);

test('반복 띠: tabIndex=-1 유지, 누를 때 mousedown 기본 동작을 막아 띠로 포커스가 가지 않고, 스크린리더 이름이 있다', () => {
  for (const file of ['DayBlock.tsx', 'TodayInlineBlock.tsx']) {
    const tags = bandTags(read(file));
    assert.equal(tags.length, 1, file + ' renders one band');
    const tag = tags[0];
    assert.match(tag, /tabIndex=\{-1\}/, file + ': out of the Tab order');
    assert.match(tag, /onMouseDown=\{e\s*=>\s*e\.preventDefault\(\)\}/, file + ': a press never focuses the band');
    assert.match(tag, /aria-label="반복 아래에 할 일 쓰기"/, file + ': named for screen readers');
    assert.ok(!tag.includes('aria-hidden'), file + ': not a hidden button that can still be focused');
  }
});

test('쓰기 어디서나: 띠 누름은 기본 동작을 막고 쓰던 줄만 끝내며, 선택 창이 포커스를 가져간다', () => {
  const src = read('write-anywhere.tsx');
  const mouseDown = src.slice(src.indexOf('const mouseDown = (e: MouseEvent) =>'), src.indexOf('const touch = (e: TouchEvent)'));
  assert.ok(mouseDown.includes("closest('[data-v4-repeat-band]')"), 'the window mousedown listener knows the band');
  assert.ok(mouseDown.includes('e.preventDefault();'), 'and prevents its default (focus)');
  assert.ok(mouseDown.includes('prior.blur()'), 'the line being written ends, as on an empty spot');
  // The band is not skipped by the gap click, and the popup grabs the focus when nothing editable holds it.
  assert.ok(src.includes("'button:not([data-v4-repeat-band])"));
  assert.ok(src.includes('if (isNodeInsidePop(active, el) || isEditableNode(active)) return;\r\n    el.focus({ preventScroll: true });') ||
    src.includes('if (isNodeInsidePop(active, el) || isEditableNode(active)) return;\n    el.focus({ preventScroll: true });'));
  // Keys on the choices still work only while the focus is inside them.
  assert.ok(src.includes('if (!isNodeInsidePop(active, box.current)) return;'));
});

test('띠를 키보드·스크린리더로 누르면(누른 좌표 없음) 띠 가운데로 판정해 그 폴더의 쓰기 줄을 연다', () => {
  const layout: WaLayout = {
    folders: [{ id: 'hub', headTop: 100, headBottom: 136 }],
    lines: [{ id: 'repeat:r1|2026-11-28', parent: null, folder: 'hub', glyphTop: 148, glyphBottom: 194, repeat: true }],
    repeatBands: [{ folder: 'hub', top: 194, bottom: 206 }],
  };
  const band = layout.repeatBands![0];
  assert.equal(bandTapY(band, 199), 199, 'a press on the band keeps its own y');
  assert.equal(bandTapY(band, null), 200, 'no press: the middle');
  assert.equal(bandTapY(band, 0), 200, 'a stale press elsewhere: the middle');
  assert.deepEqual(waHit(layout, bandTapY(band, null)), { kind: 'folder-end', folder: 'hub', after: null, y: 194 });
});
