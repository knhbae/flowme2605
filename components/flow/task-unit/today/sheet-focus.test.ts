// 부품 규칙 시트: one bundle every sheet goes through (sheet-focus holdSheet). 12/3 phone feedback: the record sheet
// '매달리기 + 풀업 기록' opened with the number keyboard up, hiding − + and 저장. Codex int-v14 r3: 찾기 stayed under the
// keyboard (FIX 1), Tab left 새 폴더 / 폴더 고치기 and Flow 할 일·단계 고치기 on a PC (FIX 2). r4: closing Flow 할 일·단계
// 고치기 left focus on the page (their fields took focus as they mounted, before the bundle took its opener).
// No DOM here: the sheet and its controls are stand-ins with what the bundle reads and calls; the sheets are checked in
// their source, and one test walks every dialog in task-unit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { keyboardInset, PHONE_QUERY, phoneScreen } from '../phone';
import { focusablesIn, holdSheet, useOpener } from './sheet-focus';

type Ctl = { name: string; tabIndex: number; disabled: boolean; isConnected: boolean; field: boolean; start?: boolean;
  focus: () => void; getClientRects: () => unknown[]; matches: (q: string) => boolean };
type View = { offsetTop: number; height: number; fire: () => void; count: () => number;
  addEventListener: (k: string, f: () => void) => void; removeEventListener: (k: string, f: () => void) => void };

/** A page with a body, a phone or a PC, and a visual viewport when given. */
function page({ phone = false, view = null as null | { offsetTop: number; height: number } } = {}) {
  const body = { name: 'body', matches: () => false };
  const doc = { activeElement: body as unknown, body };
  const handlers = new Set<() => void>();
  const vv: View | null = view && Object.assign(view, {
    fire: () => handlers.forEach(f => f()), count: () => handlers.size,
    addEventListener: (_k: string, f: () => void) => { handlers.add(f); },
    removeEventListener: (_k: string, f: () => void) => { handlers.delete(f); },
  });
  const g = globalThis as Record<string, unknown>;
  const before = { document: g.document, window: g.window };
  g.document = doc;
  g.window = { visualViewport: vv, innerHeight: 800, matchMedia: (q: string) => ({ matches: phone && q === PHONE_QUERY }) };
  const ctl = (name: string, field = false): Ctl => {
    const c: Ctl = { name, tabIndex: 0, disabled: false, isConnected: true, field,
      focus: () => { doc.activeElement = c; }, getClientRects: () => [1], matches: q => field && q.includes('textarea') };
    return c;
  };
  /** A sheet holding `kids` in order; press() sends Tab / Shift+Tab to its keydown listeners. */
  const sheet = (kids: Ctl[]) => {
    const keys = new Set<(e: unknown) => void>();
    const el = { name: 'sheet', tabIndex: undefined as number | undefined, style: { marginBottom: '', maxHeight: '' },
      focus: () => { doc.activeElement = el; }, matches: () => false,
      contains: (x: unknown) => x === el || kids.includes(x as Ctl),
      querySelector: (q: string) => kids.find(k => (q === '[data-sheet-start]' ? k.start : q.includes('textarea') && k.field && !k.disabled)) ?? null,
      querySelectorAll: () => kids,
      addEventListener: (_k: string, f: (e: unknown) => void) => { keys.add(f); },
      removeEventListener: (_k: string, f: (e: unknown) => void) => { keys.delete(f); } };
    const press = (shiftKey = false, defaultPrevented = false) => {
      let prevented = false;
      const e = { key: 'Tab', shiftKey, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented, preventDefault: () => { prevented = true; } };
      keys.forEach(f => f(e));
      return prevented;
    };
    /** Holds the sheet opened from `opener` (taken before it was on the page; left out: what has focus now). */
    const hold = (opener?: unknown, still?: boolean) => holdSheet(el as never, (opener === undefined ? doc.activeElement : opener) as never, still);
    return { el, press, keys, hold };
  };
  const done = () => { g.document = before.document; g.window = before.window; };
  return { doc, body, vv, ctl, sheet, done };
}

test('a phone: the sheet opens on its panel (tabIndex -1), never a field, so no keyboard comes up', () => {
  const p = page({ phone: true });
  try {
    const ring = p.ctl('ring'), minus = p.ctl('−'), field = p.ctl('number', true), save = p.ctl('저장');
    p.doc.activeElement = ring;
    const s = p.sheet([minus, field, p.ctl('+'), save]);
    s.hold();
    assert.equal(p.doc.activeElement, s.el, 'the panel, not the number field');
    assert.equal(s.el.tabIndex, -1);
  } finally { p.done(); }
});

test('a PC: the first field (11/27 keyboard audit), else the first control, else the panel', () => {
  const p = page();
  try {
    const opener = p.ctl('기록 바꾸기');
    const minus = p.ctl('−'), field = p.ctl('number', true);
    p.doc.activeElement = opener;
    p.sheet([minus, field]).hold();
    assert.equal(p.doc.activeElement, field);
    p.doc.activeElement = opener;
    p.sheet([minus, p.ctl('+')]).hold();
    assert.equal(p.doc.activeElement, minus, 'no field: the first control');
    p.doc.activeElement = opener;
    const bare = p.sheet([]);
    bare.hold();
    assert.equal(p.doc.activeElement, bare.el, 'nothing at all: the panel');
    const kind = Object.assign(p.ctl('날짜 방식: 날짜'), { start: true });
    p.doc.activeElement = opener;
    p.sheet([p.ctl('계획 이름', true), kind]).hold();
    assert.equal(p.doc.activeElement, kind, '계획 정보 opened from 날짜 방식 starts at its chosen kind ([data-sheet-start])');
  } finally { p.done(); }
});

test('nothing moves when focus is already inside, or when a line is being written outside (its chips keep the keyboard)', () => {
  for (const phone of [true, false]) {
    const p = page({ phone });
    try {
      const title = p.ctl('title');
      p.doc.activeElement = title;
      p.sheet([title, p.ctl('x', true)]).hold();
      assert.equal(p.doc.activeElement, title, 'a sheet that focused its own title keeps it');
      const line = p.ctl('line', true);
      p.doc.activeElement = line;
      const release = p.sheet([p.ctl('2일'), p.ctl('field', true)]).hold();
      assert.equal(p.doc.activeElement, line, 'the line keeps focus and its keyboard');
      p.doc.activeElement = p.body;
      release();
      assert.equal(p.doc.activeElement, phone ? p.body : line, phone ? 'a phone never gives focus back to a field (no keyboard pops up)' : 'a PC goes back to the line');
    } finally { p.done(); }
  }
});

test('Tab and Shift+Tab go round inside (Codex int-v14 r3 FIX 2: 새 폴더, 폴더 고치기, Flow 할 일·단계 고치기)', () => {
  const p = page();
  try {
    const x = p.ctl('✕'), name = p.ctl('폴더 이름', true), save = p.ctl('만들기');
    const s = p.sheet([x, name, save]);
    s.hold();
    assert.equal(p.doc.activeElement, name);
    assert.equal(s.press(), false, 'the middle: the browser moves on');
    save.focus();
    assert.equal(s.press(), true);
    assert.equal(p.doc.activeElement, x, 'Tab on the last goes to the first');
    assert.equal(s.press(true), true);
    assert.equal(p.doc.activeElement, save, 'Shift+Tab on the first goes to the last');
    s.el.focus();
    s.press();
    assert.equal(p.doc.activeElement, x, 'from the panel itself: the first');
    save.disabled = true;
    name.focus();
    assert.equal(s.press(), true, 'a disabled control is not in the round');
    assert.equal(p.doc.activeElement, x);
    x.focus();
    assert.equal(s.press(true, true), false, 'an inner sheet already took the key');
  } finally { p.done(); }
});

test('keyboard up: the sheet sits on it, never taller than what is left, and gets its own values back (Codex r3 FIX 1: 찾기)', () => {
  const p = page({ phone: true, view: { offsetTop: 0, height: 800 } });
  try {
    const s = p.sheet([p.ctl('찾을 말', true), p.ctl('닫기')]);
    s.el.style.maxHeight = '85dvh';
    const release = s.hold();
    assert.deepEqual(s.el.style, { marginBottom: '', maxHeight: '85dvh' }, 'no keyboard: untouched');
    const vv = p.vv!;
    vv.height = 480; vv.fire();
    assert.deepEqual(s.el.style, { marginBottom: '320px', maxHeight: '468px' }, 'Android: the visual viewport shrinks');
    vv.offsetTop = 100; vv.height = 380; vv.fire();
    assert.deepEqual(s.el.style, { marginBottom: '320px', maxHeight: '368px' }, 'iOS: it also scrolls');
    vv.offsetTop = 0; vv.height = 100; vv.fire();
    assert.equal(s.el.style.maxHeight, '160px', 'a floor for a very small window');
    vv.height = 800; vv.fire();
    assert.deepEqual(s.el.style, { marginBottom: '', maxHeight: '85dvh' }, 'keyboard down: its own values');
    vv.height = 480; vv.fire();
    release();
    assert.deepEqual(s.el.style, { marginBottom: '', maxHeight: '85dvh' }, 'closed with the keyboard up: its own values');
    assert.equal(vv.count(), 0, 'no listener left');
    p.sheet([]).hold(undefined, true);
    assert.equal(vv.count(), 0, 'still: a sheet that places itself is not lifted');
  } finally { p.done(); }
});

test('closing gives focus back to what opened it when focus fell to the page; a closed sheet leaves no key listener', () => {
  const p = page();
  try {
    const opener = p.ctl('⋯');
    p.doc.activeElement = opener;
    const s = p.sheet([p.ctl('옮기기')]);
    const release = s.hold();
    p.doc.activeElement = p.body;
    release();
    assert.equal(p.doc.activeElement, opener);
    assert.equal(s.keys.size, 0);
    const other = p.ctl('other');
    p.doc.activeElement = opener;
    const again = p.sheet([p.ctl('a')]).hold();
    other.focus();
    again();
    assert.equal(p.doc.activeElement, other, 'focus that went somewhere else stays there');
    p.doc.activeElement = opener;
    const gone = p.sheet([p.ctl('b')]).hold();
    opener.isConnected = false;
    p.doc.activeElement = p.body;
    gone();
    assert.equal(p.doc.activeElement, p.body, 'an opener no longer on the page is left alone');
  } finally { p.done(); }
});

test('every kind of sheet gives focus back to what opened it as it closes by 닫기 or Esc (Codex int-v14 r4)', () => {
  // Each: how focus moves as the sheet mounts. 닫기 and Esc both take the sheet away, and focus falls to the page.
  const kinds: [string, boolean, (s: { field: Ctl; title: Ctl }) => void][] = [
    ['a phone sheet: the bundle focuses the panel', true, () => {}],
    ['a PC sheet: the bundle focuses the first field', false, () => {}],
    ['a field that took focus as the sheet mounted (autoFocus: Flow 할 일·단계 고치기 before r4)', false, s => s.field.focus()],
    ['a sheet that focuses its own title first (미루기, 공개 계획)', false, s => s.title.focus()],
    ['the same on a phone', true, s => s.title.focus()],
  ];
  for (const [name, phone, mount] of kinds) {
    const p = page({ phone });
    try {
      const button = p.ctl('할 일 고치기: QA 준비할 일');
      button.focus();
      const opener = p.doc.activeElement;
      const parts = { title: p.ctl('title'), field: p.ctl('할 일 이름', true) };
      const s = p.sheet([parts.title, parts.field, p.ctl('닫기')]);
      mount(parts);
      const release = s.hold(opener);
      p.doc.activeElement = p.body;
      release();
      assert.equal(p.doc.activeElement, button, name);
    } finally { p.done(); }
  }
  const p = page();
  try {
    const dots = p.ctl('⋯'), move = p.ctl('옮기기');
    move.focus();
    const menuItem = p.doc.activeElement;
    move.isConnected = false;
    dots.focus();
    const release = p.sheet([p.ctl('내일')]).hold(menuItem);
    p.doc.activeElement = p.body;
    release();
    assert.equal(p.doc.activeElement, dots, 'opened from a menu that closed as it opened: back to what the menu gave focus to');
    const lower = p.ctl('폴더: 운동');
    lower.focus();
    const picker = p.sheet([p.ctl('건강')]);
    const shut = picker.hold(lower);
    p.doc.activeElement = p.body;
    shut();
    assert.equal(p.doc.activeElement, lower, 'a picker over a sheet: back to the control in the sheet under it');
  } finally { p.done(); }
});

test('the opener is taken while rendering, before the sheet is on the page (useOpener)', () => {
  const p = page();
  try {
    const button = p.ctl('단계 고치기: QA 준비 단계');
    button.focus();
    const seen: unknown[] = [];
    const Probe = ({ box }: { box: { current: unknown } }) => { seen.push(useOpener(box as never).current); return null; };
    renderToStaticMarkup(createElement(Probe, { box: { current: null } }));
    renderToStaticMarkup(createElement(Probe, { box: { current: { name: 'sheet' } } }));
    assert.deepEqual(seen, [button, null], 'taken while the sheet is not there; never once it is');
  } finally { p.done(); }
});

test('the phone line is the one the 12/2 phone calendar uses (below 700px), and the keyboard inset', () => {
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
  assert.equal(keyboardInset(null, 800), 0);
  assert.equal(keyboardInset({ offsetTop: 0, height: 480 }, 800), 320);
  const tabbable = (disabled: boolean, tabIndex = 0, shown = true) => ({ disabled, tabIndex, getClientRects: () => (shown ? [1] : []) });
  const root = { querySelectorAll: () => [tabbable(false), tabbable(true), tabbable(false, -1), tabbable(false, 0, false), tabbable(false)] };
  assert.equal(focusablesIn(root as never).length, 2, 'disabled, tabIndex -1 and hidden controls are skipped');
});

const ROOT = path.join(__dirname, '..');
const src = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/** Dialogs that are not sheets of their own, with why. */
const NOT_SHEETS: Record<string, string> = {
  'today/PcTimePanel.tsx': "the PC time panel's block menus: small popovers beside a block, no scrim, not modal (Esc and a click outside close them)",
  'today/record/RecordParts.tsx': "the record sheet's body, drawn inside RecordShell's Overlay, which the shell holds",
  'today/record/RecordWindow.tsx': "the record window's body (다음 묶음 C), drawn inside RecordShell's Overlay, which the shell holds",
};

test('every dialog in task-unit goes through the bundle: the shell (useSheetClose, SheetSection) or useSheet / holdSheet', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (d.name.endsWith('.tsx') && !d.name.includes('.test.')) files.push(p);
    }
  };
  walk(ROOT);
  const missing: string[] = [], seen = new Set<string>();
  let sheets = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const dialogs = (text.match(/\srole=["']dialog["']/g) ?? []).length;
    if (!dialogs) continue;
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (NOT_SHEETS[rel]) { seen.add(rel); continue; }
    const calls = (text.match(/\buseSheetClose\(|<SheetSection\b|\buseSheet\(/g) ?? []).length;
    const modal = (text.match(/aria-modal/g) ?? []).length;
    sheets += dialogs;
    if (calls < dialogs) missing.push(rel + ': ' + dialogs + ' dialog(s), ' + calls + ' bundle call(s)');
    if (modal < dialogs) missing.push(rel + ': ' + dialogs + ' dialog(s), ' + modal + ' aria-modal');
  }
  assert.deepEqual(missing, [], 'a sheet that does not hold itself, or is not marked modal (TuToday used to mark three)');
  assert.ok(sheets >= 40, 'the walk found the sheets (' + sheets + ')');
  assert.deepEqual([...seen].sort(), Object.keys(NOT_SHEETS).sort(), 'every exception is still there');

  // holdSheet only through the two hooks, which take the opener before the sheet is on the page (r4).
  const direct = files.filter(f => /\bholdSheet\(/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.deepEqual(direct, ['today/SheetShell.tsx'], 'no sheet calls holdSheet with an opener of its own');
  const shell = src('today/SheetShell.tsx');
  assert.match(shell, /opener = useOpener\(box\)/);
  assert.match(shell, /release = el && holdSheet\(el, opener\.current, still\)/, 'the shell holds every shell sheet');
  assert.match(shell, /if \(release\) release\(\);/);
  const bundle = src('today/sheet-focus.ts');
  assert.match(bundle, /const opener = useOpener\(box\);\s+useEffect\(\(\) => \(\(when === undefined \|\| when\) && box\.current \? holdSheet\(box\.current, opener\.current, still\)/);
  assert.match(src('today/record/RecordShell.tsx'), /useSheetClose\(close, panelRef, \{ escape: false \}\)/, 'the record Overlay (RecordParts, RecordWindow) is held');
});

test('the three sheets Codex r3 named, and no trap or field focus of their own left in the sheets that had one', () => {
  const daily = src('daily/DailyDialog.tsx');
  assert.match(daily, /useSheet\(dialog\);/, '찾기 and the other daily dialogs: held and lifted (FIX 1)');
  assert.ok(!/'Tab'|focus\(/.test(daily), 'no focus or Tab code of its own');
  const folder = src('folders/FolderForm.tsx');
  assert.match(folder, /useSheetClose\(close,box,\{escape:false\}\);/, '새 폴더 · 폴더 고치기: the shell holds it (FIX 2)');
  assert.ok(!/autoFocus|focusOnOpen|useKeyboardLift/.test(folder), '폴더 이름 is not focused by itself');
  assert.match(src('authoring/Sheets.tsx'), /useSheet\(ref\);/, 'Flow 할 일·단계 고치기 (FIX 2)');

  // 다음 묶음 C: the Overlay moved to RecordShell.tsx; the record window is drawn inside it.
  const record = ['RecordSlots.tsx', 'RecordShell.tsx', 'RecordWindow.tsx'].map(f => src('today/record/' + f)).join('\n');
  assert.ok(!/'Tab'|focusablesIn|useKeyboardLift/.test(record), 'the record sheet has no trap or lift of its own');
  assert.match(record, /ref=\{panelRef\} tabIndex=\{-1\}/);
  assert.match(src('today/record/record.module.css'), /\.panel \.sheet > footer \{ position: sticky; bottom: 0;/, "저장 stays at the sheet's bottom");
  const today = src('today/TuToday.tsx');
  assert.ok(!today.includes("sheet.setAttribute('aria-modal','true')"), 'TuToday no longer traps its sheets itself');
  assert.ok(!src('actions/TaskActions.tsx').includes('const trap='), 'nor TaskActions');
  assert.ok(!/e\.key==='Tab'/.test(src('flows/FlowProvider.tsx')), 'nor the Flow sheet');
  assert.match(src('flows/FlowProvider.tsx'), /useSheet\(modal,screen&&screen\.kind,true\);/, 'Flow keeps its own place over the keyboard');
  assert.match(src('today/MobileTimetable.tsx'), /<SheetSection close=\{dismiss\} escape=\{false\} still /, 'so does the phone timetable');

  const plan = src('authoring/PlanScreen.tsx');
  assert.ok(!/autoFocus/.test(plan), '할 일 고치기, 단계 고치기, 계획 정보: no field focuses itself; the bundle starts in the first field (r4)');
  assert.match(plan, /data-sheet-start=\{focus === 'kind' && view\.kind === k\.kind \? '' : undefined\}/, '계획 정보 from 날짜 방식 starts at the chosen kind');
  const calendar = src('calendar/CalendarV12.tsx');
  assert.match(calendar, /import \{ PHONE_QUERY, phoneScreen \} from '\.\.\/phone';/);
  assert.ok(!calendar.includes("'(max-width: 699px)'"), 'one phone line, not two');
});
