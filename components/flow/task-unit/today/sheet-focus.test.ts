// 부품 규칙 시트 (12/3 phone feedback: the record sheet '매달리기 + 풀업 기록' opened with the number keyboard up, hiding
// − + and 저장). One rule: on a phone a sheet that opens focuses its panel, never a field; a PC starts in the first field.
// No DOM here: the panel is a stand-in with the calls the rule makes; the sheets are checked in their source.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PHONE_QUERY, phoneScreen } from '../phone';
import { focusOnOpen, keyboardLift, openFocusTarget } from './sheet-focus';

type Fake = { name: string; focused: number; attrs: Map<string, string> };
function el(name: string): Fake & { focus: () => void; hasAttribute: (k: string) => boolean; setAttribute: (k: string, v: string) => void } {
  const self = { name, focused: 0, attrs: new Map<string, string>(),
    focus() { self.focused++; }, hasAttribute: (k: string) => self.attrs.has(k), setAttribute: (k: string, v: string) => { self.attrs.set(k, v); } };
  return self;
}
/** The record sheet: − button, the number field, + button, 저장 (the field is the first field). */
function recordPanel(withField = true) {
  const minus = el('−'), field = el('number'), panel = el('panel');
  const asked: string[] = [];
  const box = Object.assign(panel, { querySelector: (q: string) => { asked.push(q); return withField ? field : null; } });
  return { box, minus, field, asked };
}

test('a phone: the sheet opens on its panel (tabIndex=-1), not the number field, so no keyboard comes up', () => {
  const { box, minus, field } = recordPanel();
  assert.equal(openFocusTarget(box as never, minus as never, true), null);
  focusOnOpen(box as never, minus as never, true);
  assert.equal(field.focused, 0, 'the field is not focused');
  assert.equal(minus.focused, 0);
  assert.equal(box.focused, 1, 'the panel is');
  assert.equal(box.attrs.get('tabindex'), '-1');
});

test('a PC: the sheet opens in its first field (11/27 keyboard audit), else the first control, else the panel', () => {
  const { box, minus, field, asked } = recordPanel();
  focusOnOpen(box as never, minus as never, false);
  assert.equal(field.focused, 1);
  assert.equal(box.focused, 0);
  assert.match(asked[0], /^input:not\(:disabled\)/, 'a field: input or textarea');
  assert.ok(asked[0].includes('textarea:not(:disabled)'));
  assert.ok(asked[0].includes(':not([type="checkbox"])'), 'a checkbox is not a field');
  const none = recordPanel(false);
  focusOnOpen(none.box as never, none.minus as never, false);
  assert.equal(none.minus.focused, 1, 'no field: the first control');
  const bare = recordPanel(false);
  focusOnOpen(bare.box as never, null, false);
  assert.equal(bare.box.focused, 1, 'nothing at all: the panel');
});

test('the phone line is the one the 12/2 phone calendar uses (below 700px)', () => {
  assert.equal(PHONE_QUERY, '(max-width: 699px)');
  const g = globalThis as { window?: unknown };
  const before = g.window;
  try {
    for (const [width, phone] of [[390, true], [699, true], [700, false], [1280, false]] as const) {
      g.window = { matchMedia: (q: string) => ({ matches: q === PHONE_QUERY && width < 700 }) };
      assert.equal(phoneScreen(), phone, width + 'px');
    }
    g.window = undefined;
    assert.equal(phoneScreen(), false, 'no window (server): not a phone');
  } finally { g.window = before; }
});

test('keyboard up: the sheet goes up by the keyboard and is never taller than what is left above it', () => {
  assert.deepEqual(keyboardLift(null, 800), { lift: 0, maxHeight: null }, 'no visual viewport');
  assert.deepEqual(keyboardLift({ offsetTop: 0, height: 800 }, 800), { lift: 0, maxHeight: null }, 'no keyboard');
  assert.deepEqual(keyboardLift({ offsetTop: 0, height: 480 }, 800), { lift: 320, maxHeight: 468 }, 'Android: the visual viewport shrinks');
  assert.deepEqual(keyboardLift({ offsetTop: 100, height: 380 }, 800), { lift: 320, maxHeight: 368 }, 'iOS: it also scrolls');
  assert.equal(keyboardLift({ offsetTop: 0, height: 100 }, 800).maxHeight, 160, 'a floor for a very small window');
});

const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');

test('the sheets that open on a field follow the rule (record, 폴더, 찾기, 계획 고치기) and the phone calendar shares the line', () => {
  const record = src('record/RecordSlots.tsx');
  assert.match(record, /focusOnOpen\(panel, focusablesIn\(panel\)\[0\]\)/, 'the record sheets (task and repeat) go through the rule');
  assert.ok(!record.includes("querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)')"), 'no field focus of its own');
  assert.match(record, /useKeyboardLift\(panelRef\)/);
  assert.match(record, /ref=\{panelRef\} tabIndex=\{-1\}/);
  assert.match(src('record/record.module.css'), /\.panel \.sheet > footer \{ position: sticky; bottom: 0;/, '저장 stays at the sheet\'s bottom');

  const folder = src('../folders/FolderForm.tsx');
  assert.ok(!/autoFocus/.test(folder), '폴더 이름 is not focused by itself');
  assert.match(folder, /focusOnOpen\(box\.current\)/);
  assert.match(folder, /useKeyboardLift\(box\)/);

  const daily = src('../daily/DailyDialog.tsx');
  assert.match(daily, /\(phoneScreen\(\)\?root:root\.querySelector<HTMLElement>\('\[data-daily-initial\]'\)/, '찾기: the dialog on a phone');
  assert.match(daily, /tabIndex=\{-1\}/);

  const plan = src('../authoring/PlanScreen.tsx');
  assert.equal((plan.match(/autoFocus=\{!phoneScreen\(\)\}/g) ?? []).length, 2, '할 일 고치기, 단계 고치기');
  assert.match(plan, /autoFocus=\{focus === 'title' && !phoneScreen\(\)\}/, '계획 정보');
  assert.ok(!/ autoFocus /.test(plan), 'no bare autoFocus left');
  assert.match(src('../authoring/Sheets.tsx'), /useKeyboardLift\(ref\)/);

  const calendar = src('../calendar/CalendarV12.tsx');
  assert.match(calendar, /import \{ PHONE_QUERY, phoneScreen \} from '\.\.\/phone';/);
  assert.ok(!calendar.includes("'(max-width: 699px)'"), 'one phone line, not two');
});
