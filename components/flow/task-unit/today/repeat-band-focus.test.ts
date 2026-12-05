// The repeat write band stays out of the Tab order and activates its own writing destination.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const dir = path.join(process.cwd(), 'components/flow/task-unit/today');
const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
const bandTags = (src: string) => [...src.matchAll(/<button [^\n]*?data-v4-repeat-band=""[^\n]*?\/>/g)].map(m => m[0]);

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

test('반복 띠는 좌표 없이도 날짜와 폴더를 찾아 그 쓰기 줄을 바로 연다', () => {
  const src = read('write-anywhere.tsx');
  assert.ok(src.includes("'button:not([data-v4-repeat-band])"));
  const bandClick = src.slice(src.indexOf('const band = t.closest<HTMLElement>'), src.indexOf('const y = activeFuzzed'));
  assert.ok(bandClick.includes("t.closest<HTMLElement>('[data-v4-repeat-band]')"));
  assert.ok(bandClick.includes('dayOf(band)'));
  assert.ok(bandClick.includes('band.dataset.v4RepeatBandFolder'));
  assert.ok(bandClick.includes('if (folder) folderLine(folder, bandDay)'));
  assert.ok(bandClick.includes("else writeNoFolder('day/' + bandDay, null)"));
  assert.ok(bandClick.includes('return;'), 'the band does not fall through to the gap choices');
  const days = read('V4Days.tsx');
  // 머리 3단계 v2: both find the line through ownBlank (today's block now holds the period rows' own blocks).
  const own = days.slice(days.indexOf('function ownBlank('), days.indexOf('function write('));
  assert.ok(own.includes('textarea[data-tu-blank="true"]') && own.includes("closest('[data-tu-v4-block]') === el"));
  for (const [start, end] of [['function write(', 'const writeRef'], ['function writeIn(', 'const tailShown']]) {
    const write = days.slice(days.indexOf(start), days.indexOf(end));
    assert.ok(write.includes('ownBlank(key'));
    assert.ok(write.includes('t.focus({ preventScroll: true })'));
  }
});
