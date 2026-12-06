// next14d 5: 되돌리기 on a folder just made while writing took focus off the line (the notice's button had it, then the
// notice went and the phone keyboard with it). FolderFind now runs what undoMade returns once the undo has landed (or
// failed), and the write line and the timetable's write sheet return focus to what was being written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });

const hooks = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
/** The component as a mounted one: state and refs persist between renders, effects do not run. */
function mounted<P extends object>(Comp: (p: P) => React.ReactNode) {
  const states: unknown[] = [], refs: { current: unknown }[] = [];
  return (props: P) => {
    let s = 0, r = 0;
    const prev = hooks.H;
    hooks.H = {
      useState: (init: unknown) => { const i = s++; if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
        return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? (next as (c: unknown) => unknown)(states[i]) : next; }]; },
      useRef: (init: unknown) => { const i = r++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useEffect: () => {}, useLayoutEffect: () => {}, useInsertionEffect: () => {},
      useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
      useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
      useId: () => ':r0:',
    };
    try { return Comp(props); } finally { hooks.H = prev; }
  };
}
type El = React.ReactElement<Record<string, unknown>>;
function find(node: React.ReactNode, pred: (el: El) => boolean): El | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) { for (const n of node) { const hit = find(n, pred); if (hit) return hit; } return undefined; }
  const el = node as El;
  if (pred(el)) return el;
  return el.props && 'children' in el.props ? find(el.props.children as React.ReactNode, pred) : undefined;
}
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };

test('FolderFind: 되돌리기 runs undoMade at once, and what it returns only after the undo lands — or fails', async () => {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) });
  Object.assign(globalThis, { window: win });
  try {
    const { SNACK_EVENT } = req('../today/preview-context') as typeof import('../today/preview-context');
    const { FolderFind } = req('./FolderPicker') as typeof import('./FolderPicker');
    for (const outcome of ['landed', 'failed'] as const) {
      const notices: { action?: { label: string; run: () => void } }[] = [];
      const listen = (e: Event) => notices.push((e as CustomEvent).detail);
      win.addEventListener(SNACK_EVENT, listen);
      const calls: string[] = [];
      let settle!: () => void;
      const store = {
        readOnly: false, deviceId: 'device-a', getFolders: () => [],
        commitOps: async () => { calls.push('folder.put'); },
        undo: () => { calls.push('undo'); return new Promise<void>((ok, no) => { settle = outcome === 'landed' ? ok : () => no(new Error('refused')); }); },
      };
      const render = mounted(FolderFind as (p: object) => React.ReactNode);
      const props = { mode: 'inline', folders: [], tasks: [], value: null, title: '어느 폴더에 쓸까요', seed: '운동', store,
        close: () => calls.push('close'), pick: (id: string | null) => calls.push('pick ' + (id ? 'new' : 'none')),
        undoMade: () => { calls.push('undoMade'); return () => calls.push('focus back'); } };
      const make = find(render(props), el => el.type === 'button' && 'data-folder-new' in el.props);
      assert.ok(make, "the '+ 운동 새 폴더' row");
      (make.props.onClick as () => void)();
      await tick();
      win.removeEventListener(SNACK_EVENT, listen);
      assert.deepEqual(calls, ['folder.put', 'pick new']);
      const undo = notices.at(-1)?.action;
      assert.equal(undo?.label, '되돌리기');
      undo!.run();
      assert.deepEqual(calls.slice(2), ['undoMade', 'undo'], 'the line is taken back first; focus waits for the undo');
      await tick();
      assert.ok(!calls.includes('focus back'), 'not before the undo has landed');
      settle();
      await tick();
      assert.deepEqual(calls.slice(2), ['undoMade', 'undo', 'focus back'], outcome);
    }
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test('the write line and the timetable write sheet return focus to what was being written', () => {
  const line = fs.readFileSync(path.join(__dirname, 'LineV21.tsx'), 'utf8');
  assert.ok(line.includes("import { followLine, type LineActions, type StartKind } from './TuLine';"));
  // Still editing: the line goes back out of the folder (changePlace → commitThenMove follows it). Otherwise focus follows it
  // to its place once the undo has landed.
  assert.match(line, /if \(ctx\.isEditing\(\) && ctx\.place\(\)\.folder_id === made\) \{ ctx\.changePlace\(\{ \.\.\.ctx\.place\(\), folder_id: current \}\); return; \}\s+const at = ctx\.place\(\);\s+return \(\) => followLine\(id, at\.do_unit \?\? 'day', at\.do_date \?\? null\);/);
  const sheet = fs.readFileSync(path.join(__dirname, '../today/MobileTimetable.tsx'), 'utf8');
  assert.ok(sheet.includes("return () => { const a = document.activeElement; if (!a || a === document.body || a.tagName === 'BUTTON') inputRef.current?.focus({ preventScroll: true }); }; }}"));
  // followLine itself never takes focus from another field the person moved to meanwhile.
  const tu = fs.readFileSync(path.join(__dirname, 'TuLine.tsx'), 'utf8');
  assert.ok(tu.includes("if (a && a !== document.body && !(a instanceof HTMLTextAreaElement && a.dataset.tuTitle === id) && a.tagName !== 'BUTTON') return;"));
});
