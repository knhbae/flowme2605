// 12/8 Codex QA P0-3 (reply60.json): three lines pasted into a phone 하위 할 일 line whose save failed (IndexedDB) said
// '하위 할 일 3개를 넣었어요 · 되돌리기', the server had none and only the first line came back after a reload. Lines typed or
// pasted at once now leave the line, with that notice, only once they are saved; a failed save keeps them ('저장하지 못했어요
// · 다시'). An Enter (one line) moves on at once; its text stays in the input journal and [다시] saves it.
// The list's real split (TuLineList, its hooks stubbed), the line's real keys (createLineInput) and a real store whose local
// database fails on demand.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import React from 'react';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOpenValue } from '../../../../lib/flow/task-unit/model/wire';
import { TuMemoryBackend } from '../../../../lib/flow/task-unit/server/memory-backend';
import { createTuStore, type TuActiveStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import type { Snack } from '../today/preview-context';

const req = createRequire(__filename);
const cssNames: Record<string, unknown> = new Proxy({}, {
  get: (_t, key) => (key === 'default' ? cssNames : key === '__esModule' || typeof key !== 'string' ? undefined : key),
});
req.extensions['.css'] = m => { m.exports = cssNames; };
Object.assign(globalThis, { React });
const { TuLineList } = req('./TuLineList') as typeof import('./TuLineList');
const { createLineInput, onListPaste } = req('./use-line-keys') as typeof import('./use-line-keys');
const { pasteNotice, pasteWords } = req('./paste-notice') as typeof import('./paste-notice');
type Actions = import('./TuLine').LineActions;

const owner = 'synthetic-p0-3-paste-fail';
const open: TuOpenValue = { exists: true, state: 'moved', epoch: 1, seq: 0, purgeFloor: 0, settings: {}, schemaVersion: 1 };
const tick = () => new Promise(resolve => setTimeout(resolve, 15));

/** A browser just big enough for the line: the focused field, the snacks, CSS (fitText leaves the height to it). */
function page(t: TestContext) {
  const snacks: Snack[] = [];
  const doc = { activeElement: null as unknown, body: {}, visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {} };
  const keep = ['window', 'document', 'CSS'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    dispatchEvent: (e: CustomEvent<Snack>) => { snacks.push(e.detail); return true; }, addEventListener() {}, removeEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => true, escape: (s: string) => s } });
  t.after(() => { for (const [key, d] of keep) if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); });
  return { snacks, doc };
}

async function opened() {
  let failing = false;
  const data = new Map<string, string>(), server = new TuMemoryBackend([owner]);
  const store = await createTuStore({ owner, open, tabs: {}, autoSync: false, online: () => true, wait: async () => {},
    database: memoryDatabase({ durable: true, beforeComplete: () => { if (failing) throw new Error('synthetic IndexedDB write failure'); } }),
    storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } },
    transport: async r => server.handle(owner, r) });
  return { store, fail: (on: boolean) => { failing = on; } };
}

/** The list's actions as its render hands them to its lines (hooks stubbed: no React root in node). */
function listActions(props: Parameters<typeof TuLineList>[0]): { actions: Actions; tail: string } {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const before = internals.H;
  internals.H = {
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
    useRef: (init: unknown) => ({ current: init }), useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
    useLayoutEffect() {}, useEffect() {}, useContext: () => undefined,
  };
  let tree: unknown;
  try { tree = TuLineList(props); } finally { internals.H = before; }
  const found: { id: string; actions: Actions }[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object' || !('props' in node)) return;
    const p = (node as { props: Record<string, unknown> }).props;
    if (p.actions && typeof p.id === 'string') found.push({ id: p.id, actions: p.actions as Actions });
    walk(p.children);
  };
  walk(tree);
  assert.equal(found.length, 1, 'the write line');
  return { actions: found[0].actions, tail: found[0].id };
}

/** The write line's field and keys, wired as TuLine wires them (split → the list's split). */
type Area = { value: string; selectionStart: number; selectionEnd: number; isConnected: boolean; style: object; dataset: object;
  setSelectionRange(start: number, end: number): void; setRangeText(text: string, start?: number, end?: number, mode?: SelectionMode): void;
  focus(): void; blur(): void };
function line(store: TuActiveStore, doc: { activeElement: unknown }, actions: Actions, id: string) {
  const area: Area = {
    value: '', selectionStart: 0, selectionEnd: 0, isConnected: true, style: {}, dataset: { tuTitle: id },
    setSelectionRange(start: number, end: number) { area.selectionStart = start; area.selectionEnd = end; },
    setRangeText(text: string, start = area.selectionStart, end = area.selectionEnd, mode?: SelectionMode) {
      area.value = area.value.slice(0, start) + text + area.value.slice(end);
      if (mode === 'end') area.selectionStart = area.selectionEnd = start + text.length;
    },
    focus() { doc.activeElement = area; }, blur() { if (doc.activeElement === area) doc.activeElement = null; },
  };
  const el = area as unknown as HTMLTextAreaElement;
  const keys = createLineInput(() => ({ id, store, field: { current: el }, place: () => actions.place(id),
    split: (parts, caret, entry, lines) => actions.split(id, el, parts, caret, actions.place(id), entry, undefined, lines),
    back: () => {}, finish: () => {}, limit: () => {} }));
  el.focus();
  keys.begin();
  const paste = (text: string) => keys.paste({ currentTarget: el, clipboardData: { types: ['text/plain'], getData: () => text },
    preventDefault() {} } as unknown as ClipboardEvent<HTMLTextAreaElement>);
  /** As TuLine's blur: the line's end, then the edit's. */
  const leave = () => { el.blur(); keys.prepareEnd(el); keys.end(); };
  return { area, keys, paste, leave };
}

const titles = (store: TuActiveStore, parent: string) => store.getTasks().filter(t => t.parent_id === parent && !t.deleted_at).map(t => t.title).sort();
/** The input journal's texts (the store's unsent text also lists its outbox, not sent in these tests). */
const journal = (store: TuActiveStore) => store.localUnsentText().filter(l => l.id.startsWith('journal:')).map(l => l.text);

async function subLine(t: TestContext) {
  const { snacks, doc } = page(t);
  const { store, fail } = await opened();
  t.after(() => store.close());
  const parent = newTaskId();
  await store.putTask(parent, { do_unit: 'none', do_date: null, do_time: null, folder_id: null, parent_id: null, sort_key: 'M', title: '이사 준비' });
  const { actions, tail } = listActions({ store, ids: [], showBlank: true,
    place: { parent_id: parent, folder_id: null, do_date: null, do_time: null, do_unit: 'none' } });
  // The 하위 할 일 line takes list pastes with its notice, as LineV21 does (10 lines or fewer go in at once).
  const off = onListPaste(tail, (list, put) => { put(list.items.join('\n'), pasteNotice(store, tail, pasteWords(true, null))); return true; });
  t.after(off);
  return { store, fail, snacks, parent, ...line(store, doc, actions, tail) };
}

test('P0-3 붙여 넣은 3줄의 저장이 실패하면: 성공 알림 없이 글은 입력칸에 그대로, \'저장하지 못했어요 · 다시\'; [다시]로 들어가고 그때 알린다', async t => {
  const { store, fail, snacks, parent, area, paste } = await subLine(t);
  fail(true);
  paste('실패행1\n실패행2\n실패행3');
  assert.equal(area.value, '실패행1', 'the first line shows at once, the others wait for the save');
  await tick();
  assert.ok(!snacks.some(s => s.text.includes('개를 넣었어요')), 'no success notice for a failed save');
  const failed = snacks.find(s => s.text === '저장하지 못했어요');
  assert.equal(failed?.action?.label, '다시');
  assert.equal(area.value, '실패행1\n실패행2\n실패행3', 'every line is back in the line as typed');
  assert.deepEqual(titles(store, parent), [], 'nothing saved');
  assert.ok(journal(store).includes('실패행1\n실패행2\n실패행3'), 'and kept in the input journal (a reload brings back every line)');

  fail(false);
  failed!.action!.run();
  await tick();
  assert.deepEqual(titles(store, parent), ['실패행1', '실패행2', '실패행3']);
  assert.equal(area.value, '실패행1');
  const ok = snacks.find(s => s.text === '하위 할 일 3개를 넣었어요');
  assert.equal(ok?.action?.label, '되돌리기', 'the notice comes once the lines are saved');
  assert.ok(!journal(store).some(text => text.includes('실패행')), 'the journal is cleared with the save');
});

test('P0-3 실패한 줄을 두고 칸을 떠나면 줄마다 할 일로 저장된다 (한 제목으로 합치지 않는다)', async t => {
  const { store, fail, parent, area, paste, leave } = await subLine(t);
  fail(true);
  paste('하나\n둘\n셋');
  await tick();
  assert.equal(area.value, '하나\n둘\n셋');
  fail(false);
  leave();
  await tick();
  assert.deepEqual(titles(store, parent), ['둘', '셋', '하나']);
  assert.ok(!store.getTasks().some(t => t.title.includes('하나둘')), 'not joined');
});

test('P0-3 한 줄 Enter: 바로 다음 줄로 가고(성공 알림은 원래 없음), 저장이 실패하면 \'저장하지 못했어요 · 다시\', 글은 입력 기록에 남아 [다시]로 저장된다', async t => {
  const { store, fail, snacks, parent, area, keys } = await subLine(t);
  area.value = '약국 들르기'; area.selectionStart = area.selectionEnd = area.value.length;
  keys.input(area as unknown as HTMLTextAreaElement, false);
  fail(true);
  keys.key({ key: 'Enter', currentTarget: area, nativeEvent: { isComposing: false }, preventDefault() {} } as unknown as KeyboardEvent<HTMLTextAreaElement>);
  assert.equal(area.value, '약국 들르기', 'moves on at once');
  await tick();
  const failed = snacks.find(s => s.text === '저장하지 못했어요');
  assert.equal(failed?.action?.label, '다시');
  assert.ok(journal(store).includes('약국 들르기'), 'the typed text stays in the input journal');
  assert.deepEqual(titles(store, parent), []);
  fail(false);
  failed!.action!.run();
  await tick();
  assert.deepEqual(titles(store, parent), ['약국 들르기']);
});
