// 저장 믿음 (12/1 평가): the screens that say a change is saved, the save-status sheet, 반복 '앞으로 모두에 적용', 알림, 빈 되돌리기.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { promoteActionLabel, promoteAppliedNotice, promoteFields } from '../../../../lib/flow/task-unit/repeat/edit-model';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
const req = createRequire(__filename); req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { SaveBadge } = req('./SaveBadge') as typeof import('./SaveBadge');
const { SaveSheet } = req('./SaveSheet') as typeof import('./SaveSheet');
const { ConflictPick } = req('./ConflictPick') as typeof import('./ConflictPick');
const { NotificationSettings, NOTIFY_DEVICE_LATER, NOTIFY_NOT_SENT } = req('../settings/NotificationSettings') as typeof import('../settings/NotificationSettings');
const { ALARM_PRIVACY, ALARM_MORNING_SUB, ALARM_QUIET_SUB } = req('../settings/AlarmSettings') as typeof import('../settings/AlarmSettings');
const { PreviewContext, SNACK_EVENT } = req('./preview-context') as typeof import('./preview-context');
const { undoLast } = req('./undo-last') as typeof import('./undo-last');

const here = path.dirname(__filename);
const src = (file: string) => readFileSync(path.join(here, file), 'utf8').replace(/\r\n/g, '\n');
const noop = () => noop;
const task = { id: 'task-a', title: '두 화면 같은 할 일' } as TuTask;
const conflict = (id: string, grp: TuConflict['grp']) => ({ id, entity: 'task', entity_id: 'task-a', grp, kept: grp === 'title' ? { title: 'PC 제목' } : { do_unit: 'day', do_date: '2026-12-02', do_time: null },
  other: [], ext: {}, resolved_at: null, resolution: null, resolved_by: null } as unknown as TuConflict);
function fakeStore(over: Partial<TuStore> = {}): TuStore {
  return { readOnly: false, deviceId: 'device-a', subscribeStatus: noop, subscribe: noop, getStatus: () => ({ state: 'conflict', count: 2 }),
    getHeld: () => [], getOccurrences: () => [], getConflicts: () => [conflict('c1', 'title'), conflict('c2', 'when')],
    getTask: (id: string) => id === 'task-a' ? task : undefined, getFolders: () => [], getRepeats: () => [], getDayMemoDrafts: () => [],
    waitingNotes: () => [], getSettings: () => ({}), ...over } as unknown as TuStore;
}

test('L1 P1: 저장 상태 lists each open conflict by task and field with 남길 값 고르기, and the window names it', () => {
  const html = renderToStaticMarkup(React.createElement(SaveSheet, { store: fakeStore(), open: true, setOpen: () => {}, choose: () => {} }));
  assert.match(html, /data-tu-save-sheet=""/);
  assert.equal(html.split('data-tu-conflict-item=""').length - 1, 2);
  assert.ok(html.includes('“두 화면 같은 할 일”의 제목') && html.includes('“두 화면 같은 할 일”의 날짜'), html);
  assert.ok(html.includes('남길 값 고르기'));
  const pick = renderToStaticMarkup(React.createElement(ConflictPick, { store: fakeStore(), conflict: conflict('c1', 'title'), close: () => {} }));
  assert.ok(pick.includes('“두 화면 같은 할 일”의 제목'), pick);
  // TuToday closes the sheet and opens that conflict's window.
  const today = src('TuToday.tsx');
  assert.ok(today.includes('const chooseConflict=(id:string)=>{setSaveOpen(false);setConflictId(id);};'));
  // today v5 + next14c #1: all 4 headers render SaveBadge with inlineSheet={false}; one shared SaveSheet sits at the common modal location outside <header> with choose={chooseConflict}.
  assert.equal(today.split('<SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/>').length - 1, 4);
  assert.equal(today.split('<SaveSheet store={store} open={saveOpen} setOpen={setSaveOpen} choose={chooseConflict}/>').length - 1, 1);
  assert.ok(today.indexOf('<SaveSheet store={store}') > today.lastIndexOf('</header>'), 'SaveSheet is outside every z-index 4 header');
});

test('1회차 2절 1: after a 503 the note written on this device shows in 저장 상태 and can be copied', () => {
  const store = fakeStore({ getStatus: () => ({ state: 'failed', count: 0 }), getConflicts: () => [],
    waitingNotes: () => [{ opId: 'op-1', target: 'task', id: 'task-a', day: '2026-12-01', text: '생각보다 빨리 끝남' }] });
  const html = renderToStaticMarkup(React.createElement(SaveSheet, { store, open: true, setOpen: () => {} }));
  assert.ok(html.includes('기기에서 기다리는 기록'), html); // 이름 정리 (묶음 5): a held note is a 기록
  assert.ok(html.includes('12/1 “두 화면 같은 할 일” · 생각보다 빨리 끝남'), html);
  assert.ok(/data-tu-waiting-note="">[\s\S]*?글로 복사/.test(html));
});

test('1회차 2절 1·2: notices wait for the server; the bar and the notice step out of the save-status sheet', () => {
  const snack = src('D4Snackbar.tsx'), bar = src('FinishBar.tsx');
  // Every notice after a change watches its rows (its undo target, or track) and picks its text by the send phase.
  assert.ok(snack.includes('s.track ?? (s.undo ? store.commandIds?.(s.undo) : null)'));
  assert.ok(snack.includes('sendNoticeText(phase, s.text, s.pending)'));
  assert.ok(snack.includes("if (!shown || pending || phase === 'sending') return;"), 'no 5 s countdown before an answer');
  assert.ok(snack.includes("!!s.undo && phase !== 'failed'"), 'a refused change offers 저장 상태, not 되돌리기');
  // 한 줄을 남겼어요. only once the server has the note.
  assert.ok(bar.includes("notice({ text: '한 줄을 남겼어요.', pending: '한 줄 보내는 중이에요', track: [taskId]"));
  assert.ok(bar.includes('startSendWatch(store, [taskId], target.undo.firstOpId)') && bar.includes('data-v4-finish-send={phase}'));
  // 다시 시도 in the sheet is not covered (1회차 2절 2).
  assert.match(src('FinishBar.module.css'), /:global\(body:has\(\[data-tu-save-sheet\]\)\) \.bar \{ visibility: hidden; \}/);
  assert.match(src('TodayD4.module.css'), /:global\(body:has\(\[data-tu-save-sheet\]\)\) \.snack \{ visibility: hidden; \}/);
  assert.ok(src('TuToday.tsx').includes('window.addEventListener(OPEN_SAVE_STATUS_EVENT,open)'));
});

test('감사 15: Ctrl/⌘+Z with nothing to undo says so instead of 되돌렸어요', async t => {
  assert.ok(src('TuToday.tsx').includes('void undoLast(store,preview)'));
  const events = new EventTarget(), messages: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {configurable:true, value:events});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); });
  events.addEventListener(SNACK_EVENT, e => messages.push((e as CustomEvent).detail.text));
  const undo = t.mock.fn(async () => {});
  await undoLast(fakeStore({peekUndo: () => null, undo}), true);
  assert.equal(undo.mock.callCount(), 0);
  assert.deepEqual(messages, ['되돌릴 변경이 없어요']);
});

test('L1 P2: 앞으로 모두에 적용 names what it carries forward on both paths', () => {
  const series = { id: 'r', title: '종이 봉투 살피기', time: null, memo: null, rule: { freq: 'daily' } } as unknown as TuRepeat;
  const occ = { title_snapshot: '저녁 종이 봉투 살피기', time: '17:00:00', memo: null } as unknown as TuOccurrence;
  // From the notice: only the field just edited.
  assert.deepEqual(promoteFields(series, occ, { fields: ['title'] }), ['title']);
  assert.equal(promoteActionLabel(['title']), '제목을 앞으로 모두에 적용');
  assert.equal(promoteAppliedNotice(['title']), '제목을 앞으로 모두에 적용했어요');
  // From the menu's confirm: every changed field.
  assert.deepEqual(promoteFields(series, occ, {}), ['title', 'time']);
  assert.equal(promoteAppliedNotice(['title', 'time']), '제목·시간을 앞으로 모두에 적용했어요');
  assert.equal(promoteAppliedNotice(['memo']), '메모를 앞으로 모두에 적용했어요');
  const row = src('../repeat/RepeatRowV4.tsx');
  assert.ok(row.includes('text: promoteAppliedNotice(fields),') && row.includes('label: promoteActionLabel([editedField]),'));
});

test('감사 6절 1·2·14: 알림 has one device switch (the morning push) and marks what is not sent as 준비 중', () => {
  const store = fakeStore();
  const props = { store, owner: 'o', day: '2026-12-01', rows: [], overdue: 0, close: () => {}, open: () => {} };
  const plain = renderToStaticMarkup(React.createElement(NotificationSettings, props));
  assert.ok(!plain.includes('이 기기에서 알림 받기'), 'the local-only box is gone');
  assert.ok(plain.includes(NOTIFY_DEVICE_LATER) && plain.includes(NOTIFY_NOT_SENT) && plain.includes('앞으로 보낼 알림 · 준비 중'), plain);
  assert.ok(plain.includes('오늘 알림 계획 · 아직 보내지 않음'));
  const push = async () => ({ ok: false as const, reason: 'not-ready' });
  const v4 = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true },
    React.createElement(NotificationSettings, { ...props, push: push as never })));
  assert.ok(!v4.includes(NOTIFY_DEVICE_LATER) && !v4.includes(NOTIFY_NOT_SENT) && !v4.includes('오늘 알림 계획'), v4);
  assert.equal(v4.split('type="checkbox"').length - 1, 0, 'no 준비 중 boxes: the kinds that are sent have switches');
  const settings = src('../settings/NotificationSettings.tsx');
  assert.ok(!settings.includes('localStorage') && !settings.includes('deviceKey'));
});

test('시각 알림 1단계: 나 → 알림 in the preview (device switch, three kinds, test, privacy; saved at once; 메뉴 3차: no 저녁 준비 중 row)', () => {
  const props = { store: fakeStore(), owner: 'o', day: '2026-12-07', rows: [], overdue: 0, close: () => {}, open: () => {},
    push: (async () => ({ ok: false as const, reason: 'not-ready' })) as never };
  const html = renderToStaticMarkup(React.createElement(PreviewContext.Provider, { value: true }, React.createElement(NotificationSettings, props)));
  // Defaults (12/7 승인): 8:00 · 10분 · 밤 10시~아침 7시.
  for (const text of ['이 기기 알림', '아침 요약 · 오전 8:00', '시각 있는 할 일 · 10분 전', '알리지 않는 시간 · 밤 10시~아침 7시',
    '바꾸기 ›', ALARM_MORNING_SUB, ALARM_QUIET_SUB, ALARM_PRIVACY, '이 기기로 시험 알림 보내기'])
    assert.ok(html.includes(text), text);
  assert.match(html, /aria-label="아침 요약 시각 바꾸기"[^>]*>바꾸기 ›<\/button>/);
  assert.match(html, /aria-label="알리지 않는 시간 바꾸기"[^>]*>바꾸기 ›<\/button>/);
  assert.ok(!html.includes('저녁 알림'), '메뉴 3차 E275: 저녁 알림 · 준비 중 줄 없음');
  assert.deepEqual([...html.matchAll(/aria-label="몇 분 전에 알릴지"[\s\S]*?<\/div>/g)][0][0].match(/>[^<]+<\/button>/g),
    ['>5분 전</button>', '>10분 전</button>', '>30분 전</button>', '>1시간 전</button>']);
  assert.equal(html.split('role="switch"').length - 1, 4, 'device, 아침 요약, 시각 있는 할 일, 알리지 않는 시간');
  // Before the device answer the account rows wait (they follow this device's switch, as in the mockup).
  assert.match(html, /<fieldset[^>]*disabled=""[^>]*data-alarm-group=""/);
  assert.ok(!html.includes('type="submit"') && !html.includes('>저장<') && !html.includes('>닫기</button>'), 'each change is saved at once; the head has ✕');
  // The privacy line is inside the sheet (12/7 승인 문구).
  assert.ok(ALARM_PRIVACY.includes('Google·Apple') && ALARM_PRIVACY.includes('잠금 화면') && ALARM_PRIVACY.includes('30일') && ALARM_PRIVACY.includes('계정을 지우면'));
  const alarm = src('../settings/AlarmSettings.tsx');
  // r4 원칙 4 (Codex r3 P1-10): the answer to that one command; the switches read only the server's value (nothing to put back).
  assert.ok(alarm.includes('store.updateSettingsTracked({ notifications: patch }, base).then(id => settleCommand(store, id, undefined, signal))') && !alarm.includes('setPrefs'), 'saved at once, shown once answered');
  assert.ok(!alarm.includes('getHeld()'), 'no guessing from the held list');
  assert.ok(!alarm.includes('localStorage'), 'the device note lives in push-client / alarm-device');
});

// Codex FIX (12/1 batch 1 review): every screen that said a change was done right after writing it on this device.
test('Codex FIX: 정리 모드 and the other direct notices wait for the server before their done text', () => {
  const organize = src('../folders/OrganizeMode.tsx');
  // The watch is taken before the commit (a refusal that comes back fast still counts), for the move and its undo.
  assert.ok(/const watch = watchOps\(ops\);\s*setBusy\(true\);\s*try \{\s*await store\.commitOps\(ops\);/.test(organize), 'act watches before commitOps');
  assert.ok(organize.includes('say(label, true, watch);') && organize.includes("say('되돌렸어요 · ' + step.label, false, watch);"));
  assert.ok(organize.includes('toast.watch ? sendNoticeText(phase, toast.text) : toast.text'));
  assert.ok(organize.includes("if (!toast || phase === 'sending') return;"), 'no countdown before an answer');
  assert.ok(organize.includes("toast.undo && phase !== 'failed'") && organize.includes('onClick={openSaveStatus}'));
  const actions = src('../actions/TaskActions.tsx');
  assert.ok(actions.includes('const watch=startSendWatch(store,[...new Set(ops.map(op=>op.id))],ops[0].opId);await store.commitOps(ops);'));
  assert.ok(actions.includes('else setMessage({text:success,undo:{firstOpId:ops[0].opId},watch,...(deletes?{deletes}:{})});'), 'the notice undoes its own command (Codex 3차 FIX 3) and reads a kept delete');
  assert.ok(actions.includes("setMessage({text:'폴더를 지웠습니다.',folderDelete,watch});"));
  const overdue = src('../daily/OverduePanel.tsx');
  assert.ok(overdue.includes('setNotice(message);setUndo(target);setNoticeWatch(watch);') && overdue.includes('{noticeText}'));
  const daily = src('../daily/DailyScreens.tsx');
  // 메뉴 3차 O1: 계정 has no 표시 이름 editor any more.
  assert.ok(daily.includes(":'되살렸습니다.');setWatch(next);") && !daily.includes('<label>표시 이름') && !daily.includes('이름 저장'));
  assert.ok(src('../line/LineV21.tsx').includes("const track = store.commandIds?.('last');"));
  assert.ok(!src('TuToday.tsx').includes('어제 날짜로 저장했어요'));
});

test('Codex FIX: the menu toast says 보내는 중, then 저장하지 못했어요 with 저장 상태 and no 되돌리기 when refused', () => {
  const { TaskActionToast } = req('../actions/TaskActions') as typeof import('../actions/TaskActions');
  const watch = { ids: ['task-a'], firstOpId: 'op-1', heldBefore: new Set<string>() };
  const render = (store: TuStore) => renderToStaticMarkup(React.createElement(TaskActionToast,
    { store, notice: { text: '지웠습니다.', watch }, dismiss: () => {}, failed: () => {} }));
  const sending = render(fakeStore({ sendState: () => 'sending' }));
  assert.ok(sending.includes('보내는 중이에요') && !sending.includes('지웠습니다.'), sending);
  const sent = render(fakeStore({ sendState: () => 'sent' }));
  assert.ok(sent.includes('지웠습니다.') && sent.includes('되돌리기'), sent);
  const refused = render(fakeStore({ sendState: () => 'sent',
    getHeld: () => [{ cmdId: 'c-1', ops: [{ id: 'task-a', opId: 'op-1', kind: 'task.delete' }] }] as never }));
  assert.ok(refused.includes('저장하지 못했어요') && refused.includes('저장 상태') && !refused.includes('되돌리기'), refused);
});

test('Codex r2: screens with their own undo drop a refused step and never take back a refused create', () => {
  const organize = src('../folders/OrganizeMode.tsx');
  assert.ok(organize.includes('const rejectedStep = (step: OrganizeStep) => !!store.isRejected?.(step.ops.map(op => op.opId));'));
  assert.ok(organize.includes('const next = prev.filter(step => !rejectedStep(step));'), '되돌리기 N stops counting it');
  assert.ok(organize.includes('if (rejectedStep(step)) { setSteps(prev => prev.filter(other => other !== step)); return; }'), 'no commands for it');
  assert.ok(src('../line/LineV21.tsx').includes('!(made.opId && store.isRejected?.([made.opId]))'));
  assert.ok(src('../line/FolderPicker.tsx').includes("track: [op.id], action: { label: '되돌리기'"));
  assert.ok(src('FinishBar.tsx').includes("{!store.readOnly && phase !== 'failed' && <button type=\"button\" className={s.undo}"));
});

test('next14c #1: SaveSheet lives outside <header> and phone + hides during week selection and while detail, save sheet, folder finder, or repeat history is open', () => {
  const badgeOnly = renderToStaticMarkup(React.createElement(SaveBadge, { store: fakeStore(), open: true, setOpen: () => {}, inlineSheet: false }));
  assert.ok(!badgeOnly.includes('data-tu-save-sheet'), 'inlineSheet={false} keeps the sheet out of the header');
  const modalHtml = renderToStaticMarkup(React.createElement(SaveSheet, { store: fakeStore(), open: true, setOpen: () => {}, choose: () => {} }));
  assert.match(modalHtml, /data-tu-save-sheet=""/);
  assert.match(modalHtml, /role="dialog" aria-modal="true" aria-label="저장 상태"/);
  const closedHtml = renderToStaticMarkup(React.createElement(SaveSheet, { store: fakeStore(), open: false, setOpen: () => {}, choose: () => {} }));
  assert.equal(closedHtml, '');
  const today = src('TuToday.tsx');
  assert.match(today, /const fabHidden=!!actions\.weekFolderId \|\| recordOpen \|\| !!activeDetail \|\| saveOpen \|\| actions\.modal \|\| settings \|\| !!sheet \|\| topMenu \|\| !!folderMove \|\| !!conflict \|\| panel==='overdue';/);
  assert.match(today, /\{preview && !wide && tab==='today' && !past && !fabHidden && <button type="button" className=\{v4\.fab5\}/);
  const css = src('TuTodayV4.module.css');
  assert.match(css, /:global\(body:has\([^)]*\[data-folder-find-layer\][^)]*\[data-v4-detail-page\][^)]*\[data-v4-repeat-history\][^)]*\[data-tu-save-sheet\][^)]*\)\) \.root \.fab5 \{ display: none; \}/);
});
