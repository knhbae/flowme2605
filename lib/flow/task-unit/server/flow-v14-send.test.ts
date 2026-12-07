// Flow 보내기 F3 (12/4): a v1.4 draft (F1 folderToFlowV14) saved as a private draft and read back, published, and taken
// into a new folder by import.create (createImport → flow/take-v14). Memory backend, synthetic rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { folderToFlowV14, type FolderToFlowInput } from '../flow/folder-to-flow';
import { placeDraftV14 } from '../flow/place-v14';
import type { FlowDraftV14, FlowPublicV14, TakeChoiceV14 } from '../flow/types';
import { buildTakeChoiceV14, fromFlowPublic, rereadFlowPreview } from '../../../../components/flow/task-unit/import/preview-model';
import type { FlowState } from '../flow/api';
import { newFolderId, newOpId } from '../model/ids';
import { createFlowHandler, memoryFlow } from './flow-handler';
import { FlowError } from './flow-state';
import { validDraftV14 } from './flow-wire';
import { TuMemoryBackend } from './memory-backend';

const CLOCK = Date.parse('2026-12-04T01:00:00Z'), TODAY = '2026-12-04';
const owner = '00000000-0000-4000-8000-' + '7'.padStart(12, '0');
const origin = 'http://localhost:3104';
const noNetwork: typeof fetch = async () => { throw new Error('Unexpected external request'); };
const env = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_BACKEND: 'memory', FLOWME_ALPHA_STAGE: 'development', FLOWME_ALPHA_TU_PUBLIC: 'enabled',
  FLOWME_TU_MIN_READ: '3', FLOWME_TU_DATES_WRITE: 'on' };

// ───────── a synthetic folder '이사 준비' (이삿날 12/20) next to another folder whose words must never travel ─────────
const MOVE = 'folder-move-5c1e', OTHER = 'folder-other-77aa';
let order = 0;
const task = (id: string, title: string, extra: Record<string, unknown> = {}, folder = MOVE) => ({
  id, folder_id: folder, parent_id: null, title, memo: null, sort_key: 'k' + String(++order).padStart(4, '0'),
  do_unit: 'none', do_date: null, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null,
  status: 'open', percent: 0, done_on: null, owner_id: owner, ...extra,
});
const day = (date: string, extra: Record<string, unknown> = {}) => ({ do_unit: 'day', do_date: date, ...extra });
const base = (id: string, months: number, days: number) => ({ id, gap: { months, days } });
function sendDraft(): FlowDraftV14 {
  const input = {
    folder: { id: MOVE, title: '이사 준비', ext: { sections: [{ key: 'sec-before', label: '이사 전' }, { key: 'sec-after', label: '이사 후' }] } },
    tasks: [
      task('task-move', '이삿날', day('2026-12-20', { own_values: { milestone: true, section: 'sec-before' } })),
      task('task-pack', '짐 싸기', day('2026-12-06', { memo: '현관 비밀번호 1234', own_values: { base: base('task-move', 0, -14), section: 'sec-before' } })),
      task('task-books', '책 정리', { parent_id: 'task-pack', folder_id: null }),
      task('task-addr', '전입신고', day('2026-12-21', { due_date: '2027-01-03',
        own_values: { base: base('task-move', 0, 1), due_base: base('task-move', 0, 14), section: 'sec-after' } })),
      task('task-fee', '관리비 정산', day('2027-01-20', { own_values: { base: base('task-move', 1, 0), section: 'sec-after' } })),
      task('task-party', '송별회', day('2026-12-28')),
      task('task-x', 'SECRET-OTHER 다른 폴더', day('2026-12-14', { own_values: { milestone: true } }), OTHER),
    ],
    repeats: [{ id: 'rep-plant', folder_id: MOVE, title: '화분 물 주기', memo: null, time: '07:30', checklist: [], rule: { freq: 'weekly', weekdays: [2, 4] },
      start_date: '2026-12-01', ends: { kind: 'until', date: '2026-12-19' }, stopped_on: null, deleted_at: null, owner_id: owner }],
  } as unknown as FolderToFlowInput;
  return folderToFlowV14(input).draft;
}

function account() {
  const backend = new TuMemoryBackend([owner], () => CLOCK);
  const folderId = newFolderId();
  backend.handle(owner, { kind: 'apply', batch: { schema: 'flowme-tu-batch/1', epoch: 1, batchId: 'batch-' + crypto.randomUUID(), deviceId: 'device-' + crypto.randomUUID(),
    cursor: 0, commands: [{ cmdId: 'cmd-' + crypto.randomUUID(), ops: [{ kind: 'folder.put', id: folderId, opId: newOpId(), at: CLOCK, row: { title: '이사 준비', sort_key: 'A' } }] }] } } as never);
  const flow = (request: Record<string, unknown>, open = true) =>
    memoryFlow(backend, owner, { requestId: crypto.randomUUID(), epoch: 1, ...request }, CLOCK, open) as FlowState;
  return { backend, folderId, flow };
}
const refused = (reason: string) => (e: unknown) => e instanceof FlowError && e.message === reason;
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));

test('F3: a v1.4 draft saves as a private draft and reads back as it was sent (route, JSON both ways)', async () => {
  const { backend, folderId } = account();
  const draft = sendDraft();
  assert.equal(validDraftV14(draft), true);
  assert.ok(draft.anchors?.length && draft.sections?.length && draft.steps.some(s => s.repeat) && draft.steps.some(s => s.when.unit === 'fixed'));
  const handler = createFlowHandler(env, noNetwork, backend);
  const post = async (body: unknown) => {
    const r = await handler(new Request(origin + '/api/alpha/flows', { method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: 'Bearer tu-local-fixture.' + owner, 'x-flowme-tu-read': '3' } }));
    const reply = await r.json() as { ok: boolean; value: FlowState; reason?: string };
    assert.equal(r.status, 200, JSON.stringify(reply));
    return reply.value;
  };
  const created = await post({ kind: 'draft.create', requestId: crypto.randomUUID(), epoch: 1, folderId, draft });
  const listed = await post({ kind: 'list' });
  const head = listed.flows.find(f => f.id === created.flowId)!;
  assert.equal(head.published, null, 'private: nothing published');
  const { versionId: _v, number: _n, savedAt: _s, ...back } = head.draft! as unknown as FlowDraftV14 & { versionId: string; number: number; savedAt: string };
  assert.deepEqual(back, json(draft));

  // A save that drops the 묶음 drops them: 이정표 and 묶음 follow the draft saved (left out = none).
  const plainer = { ...draft, sections: undefined, steps: draft.steps.map(({ sectionKey: _k, ...s }) => s) };
  delete plainer.sections;
  const saved = await post({ kind: 'draft.save', requestId: crypto.randomUUID(), epoch: 1, flowId: head.id, base: head.seq, draft: plainer });
  const again = saved.flows.find(f => f.id === head.id)!.draft! as unknown as FlowDraftV14;
  assert.equal(again.sections, undefined);
  assert.deepEqual(again.anchors, draft.anchors);
  assert.ok(again.steps.every(s => !('sectionKey' in s)));
});

test('F3 privacy: the stored version holds only the draft F1 made (allowlisted keys, no ids, dates or other folders)', () => {
  const { backend, folderId, flow } = account();
  flow({ kind: 'draft.create', folderId, draft: json(sendDraft()) });
  const version = backend.flowSnapshot(owner).versions.find(v => v.status === 'draft')!;
  assert.deepEqual(Object.keys(version).sort(),
    ['anchor', 'author_label', 'created_at', 'ext', 'flow_id', 'id', 'number', 'published_at', 'seq', 'source', 'status', 'steps', 'summary', 'title']);
  assert.ok(Object.keys(version.ext).every(k => ['planText', 'page', 'anchors', 'sections'].includes(k)));
  const STEP_KEYS = ['id', 'title', 'description', 'completion', 'sourceUrl', 'caution', 'when', 'time', 'dueOffset', 'dueDate', 'subchecks', 'repeat', 'goal',
    'anchorKey', 'sectionKey'];
  for (const s of version.steps) assert.ok(Object.keys(s).every(k => STEP_KEYS.includes(k)), Object.keys(s).join());
  for (const a of version.ext.anchors ?? []) assert.ok(Object.keys(a).every(k => ['key', 'label', 'base'].includes(k)));
  for (const c of version.ext.sections ?? []) assert.deepEqual(Object.keys(c).sort(), ['anchorKey', 'key', 'label']);
  const content = JSON.stringify({ t: version.title, s: version.summary, a: version.anchor, st: version.steps, so: version.source, au: version.author_label, e: version.ext });
  for (const banned of [owner, folderId, MOVE, OTHER, 'task-', 'rep-', 'sec-before', 'SECRET-OTHER', '다른 폴더', '비밀번호', '1234', 'owner'])
    assert.ok(!content.includes(banned), banned);
  assert.doesNotMatch(content, /\d{4}-\d{2}-\d{2}/, 'no real dates: counted days and MM-DD only');
});

test('F3 refusals: a v1.4 draft outside the allowlist or over a limit is 400 invalid, and nothing is stored', () => {
  const { backend, folderId, flow } = account();
  const draft = sendDraft();
  const step0 = draft.steps[0];
  const anchor = (i: number) => ({ key: 'm' + i, label: '이정표 ' + i });
  const long = 'm'.repeat(41);
  const bad: [string, unknown][] = [
    ['a draft key no one knows', { ...draft, ownerId: owner }],
    ['an 이정표 with its date', { ...draft, anchors: [{ ...draft.anchors![0], date: '2026-12-20' }] }],
    ['a step key no one knows', { ...draft, steps: [{ ...step0, do_date: '2026-12-01' }, ...draft.steps.slice(1)] }],
    ['4 이정표', { ...draft, anchors: [1, 2, 3, 4].map(anchor) }],
    ['9 묶음', { ...draft, sections: Array.from({ length: 9 }, (_, i) => ({ key: 's' + i, label: '묶음 ' + i, anchorKey: null })) }],
    ['501 steps', { ...draft, steps: Array.from({ length: 501 }, (_, i) => ({ ...draft.steps[1], id: 'step-x' + i })) }],
    ['a key over 40 characters', { ...draft, anchors: [{ ...draft.anchors![0], key: long }],
      sections: draft.sections!.map(c => (c.anchorKey ? { ...c, anchorKey: long } : c)), steps: draft.steps.map(s => (s.anchorKey ? { ...s, anchorKey: long } : s)) }],
  ];
  for (const [why, d] of bad) assert.throws(() => flow({ kind: 'draft.create', folderId, draft: d }), refused('invalid'), why);
  // the dates gate closed: the v1.4 keys are unknown (as on ad7c2f0a)
  assert.throws(() => flow({ kind: 'draft.create', folderId, draft }, false), refused('invalid'), 'gate closed');
  assert.equal(backend.flowSnapshot(owner).versions.length, 0);
  // 40 characters is the most the public projection keeps, and still saves.
  const fits = 'm'.repeat(40);
  flow({ kind: 'draft.create', folderId, draft: { ...draft, anchors: [{ ...draft.anchors![0], key: fits }],
    sections: draft.sections!.map(c => (c.anchorKey ? { ...c, anchorKey: fits } : c)), steps: draft.steps.map(s => (s.anchorKey ? { ...s, anchorKey: fits } : s)) } });
  assert.equal(backend.flowSnapshot(owner).versions.length, 1);
});

function published(draft: FlowDraftV14) {
  const a = account();
  const created = a.flow({ kind: 'draft.create', folderId: a.folderId, draft: json(draft) });
  const head = created.flows.find(f => f.id === created.flowId)!;
  const pub = a.flow({ kind: 'flow.publish', flowId: head.id, base: head.seq, confirmed: true });
  return { ...a, flowId: head.id, versionId: pub.versionId as string };
}

test('F3 import: 이정표, base, due_base, 묶음, 박힌 날짜, repeat and counts as the preview places them; v1.4 imports refuse moving the anchor', () => {
  const draft = sendDraft();
  const { backend, flow, flowId, versionId } = published(draft);
  const choice: TakeChoiceV14 = { anchor: null, anchors: { m1: '2027-03-10' }, selected: draft.steps.map(s => s.id), past: { 'step-1': { action: 'done' } } };
  const took = flow({ kind: 'import.create', flowId, versionId, choice, folderName: '이사 가져옴', today: TODAY });
  assert.equal(took.affected, draft.steps.length);
  const snap = backend.flowSnapshot(owner);
  const folder = snap.folders.find(f => f.id === took.folderId)!;
  assert.equal(folder.title, '이사 가져옴');
  const tasks = snap.tasks.filter(t => t.folder_id === folder.id || snap.tasks.some(p => p.id === t.parent_id && p.folder_id === folder.id));
  const byTitle = (title: string) => { const t = tasks.find(t => t.title === title); assert.ok(t, title); return t!; };
  const own = (title: string) => byTitle(title).own_values as Record<string, unknown> | null;

  // 이정표: a task on the chosen day, in the 묶음 that leans on it
  const move = byTitle('이삿날');
  assert.equal(move.do_date, '2027-03-10');
  assert.deepEqual(own('이삿날'), { milestone: true, section: '이사 전' });
  // counted steps link to it with their gap; the 마감 too
  assert.equal(byTitle('짐 싸기').do_date, '2027-02-24');
  assert.deepEqual(own('짐 싸기'), { base: { id: move.id, gap: { months: 0, days: -14 } }, section: '이사 전' });
  assert.equal(byTitle('전입신고').do_date, '2027-03-11');
  assert.equal(byTitle('전입신고').due_date, '2027-03-24');
  assert.deepEqual(own('전입신고'), { base: { id: move.id, gap: { months: 0, days: 1 } }, due_base: { id: move.id, gap: { months: 0, days: 14 } }, section: '이사 후' });
  assert.equal(byTitle('관리비 정산').do_date, '2027-04-10');
  assert.deepEqual(own('관리비 정산'), { base: { id: move.id, gap: { months: 1, days: 0 } }, section: '이사 후' });
  // a 하위 할 일 under its step
  assert.equal(byTitle('책 정리').parent_id, byTitle('짐 싸기').id);
  // 박힌 날짜: the day placeDraftV14 gives (rule '라'), no link
  const placed = placeDraftV14(draft, choice, TODAY);
  const party = draft.steps.find(s => s.title === '송별회')!;
  assert.equal(byTitle('송별회').do_date, placed.find(p => p.id === party.id)!.date);
  assert.equal(byTitle('송별회').do_date, '2026-12-28');
  assert.equal(own('송별회'), null);
  // the repeat: from its own day (끝낸 걸로: its first day done), its count kept, no 묶음 or link on it
  const plant = snap.repeats.filter(r => r.folder_id === folder.id);
  assert.equal(plant.length, 1);
  assert.equal(plant[0].start_date, '2026-12-01');
  assert.deepEqual(plant[0].ends, { kind: 'count', count: 6 });
  assert.equal(plant[0].time, '07:30');
  assert.deepEqual(snap.occurrences.filter(o => o.repeat_id === plant[0].id).map(o => [o.day, o.status]), [['2026-12-01', 'done']]);
  // counts: 1 이정표 + 4 dated steps + 1 하위 할 일; nothing from the other folder
  assert.equal(tasks.length, 6);
  assert.ok(!tasks.some(t => t.title.includes('SECRET-OTHER')));
  // the import knows its rows (the 이정표 as '#m1') and reads as a v1.4 import
  const imp = took.imports.find(i => i.id === took.importId)!;
  assert.equal(imp.v14, true);
  assert.equal(imp.items.length, 7);
  assert.ok(imp.items.some(m => m.id === move.id && m.stepId === '#m1'));
  assert.ok(imp.items.every(m => !m.stepId.startsWith('#') || m.id === move.id));
  // its 이정표 are the folder's tasks: the import cannot move the anchor
  assert.throws(() => flow({ kind: 'import.anchor', importId: imp.id, base: imp.seq, anchor: '2027-04-01', today: TODAY }), refused('state'));
});

test('F3 import: 되돌리기 takes the whole folder back; with the dates gate closed a v1.4 Flow is not taken (dates-off)', () => {
  const draft = sendDraft();
  const { backend, flow, flowId, versionId } = published(draft);
  const plain = { anchor: '2027-03-10', selected: draft.steps.map(s => s.id), past: {} };
  assert.throws(() => flow({ kind: 'import.create', flowId, versionId, choice: plain, folderName: '닫힘', today: TODAY }, false), refused('dates-off'));
  assert.ok(!backend.flowSnapshot(owner).folders.some(f => f.title === '닫힘'));

  const took = flow({ kind: 'import.create', flowId, versionId, choice: { ...plain, anchors: { m1: '2027-03-10' } }, folderName: '이사 한번 더', today: TODAY });
  const imp = took.imports.find(i => i.id === took.importId)!;
  const undone = flow({ kind: 'import.undo', importId: imp.id, base: imp.seq });
  assert.equal(undone.affected, imp.items.length);
  const snap = backend.flowSnapshot(owner);
  assert.ok(snap.folders.find(f => f.id === took.folderId)!.deleted_at, 'the folder goes too');
  assert.ok(snap.tasks.filter(t => imp.items.some(m => m.id === t.id)).every(t => t.deleted_at));
  assert.ok(snap.repeats.filter(r => imp.items.some(m => m.id === r.id)).every(r => r.deleted_at));
});

test('FIX 3 (Codex next1 r1): the import saves a 박힌 날짜 on the year picked in the preview (choice.years); only for a step with one', () => {
  const draft = sendDraft();
  const { backend, flow, flowId, versionId } = published(draft);
  const party = draft.steps.find(s => s.title === '송별회')!;
  const base: TakeChoiceV14 = { anchor: null, anchors: { m1: '2027-03-10' }, selected: draft.steps.map(s => s.id), past: {} };
  const took = flow({ kind: 'import.create', flowId, versionId, choice: { ...base, years: { [party.id]: 2027 } }, folderName: '연도', today: TODAY });
  const row = backend.flowSnapshot(owner).tasks.find(t => t.folder_id === took.folderId && t.title === '송별회')!;
  assert.equal(row.do_date, '2027-12-28');
  const counted = draft.steps.find(s => s.title === '짐 싸기')!;
  assert.throws(() => flow({ kind: 'import.create', flowId, versionId, choice: { ...base, years: { [counted.id]: 2027 } }, folderName: '연도 2', today: TODAY }),
    refused('invalid'), 'a counted step has no year to pick');
  assert.throws(() => flow({ kind: 'import.create', flowId, versionId, choice: { ...base, years: { [party.id]: 1800 } }, folderName: '연도 3', today: TODAY }),
    refused('invalid'), 'a year out of reach');
  assert.throws(() => flow({ kind: 'import.create', flowId, versionId, choice: { ...base, years: { [party.id]: 2027 } }, folderName: '연도 4', today: TODAY }, false),
    refused('invalid'), 'gate closed: years is an unknown key, as anchors is');
});

/** What the older editors save (FlowManager pickDraft): title, words, steps and basis, no 이정표 or 묶음. */
const oldEditorSave = (d: FlowDraftV14, title: string) =>
  ({ title, summary: d.summary, authorLabel: d.authorLabel, steps: d.steps, anchor: d.anchor, source: d.source });

test('FIX 4 (Codex next1 r1): the older editor\'s title save over a v1.4 draft never drops its 이정표 or 묶음', () => {
  const { backend, folderId, flow } = account();
  const step = { id: 'step-1', title: '짐 싸기', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -3 }, time: null,
    dueOffset: null, subchecks: [], repeat: null };
  // Codex's two cases: steps leaning on the 이정표 and 묶음 (the save had been 'invalid'), and steps naming neither (it had saved, dropping both)
  const leaning = sendDraft();
  const unnamed = { ...leaning, steps: [step], anchors: [{ key: 'm1', label: '이삿날' }], sections: [{ key: 's1', label: '이사 전', anchorKey: 'm1' }] } as unknown as FlowDraftV14;
  const stored = () => backend.flowSnapshot(owner).versions.find(v => v.status === 'draft')!;
  for (const [why, draft] of [['leaning', leaning], ['naming neither', unnamed]] as const) {
    const created = flow({ kind: 'draft.create', folderId, draft: json(draft) });
    const h = created.flows.find(f => f.id === created.flowId)!;
    assert.throws(() => flow({ kind: 'draft.save', flowId: h.id, base: h.seq, draft: json(oldEditorSave(draft, '고친 제목')) }),
      (e: unknown) => e instanceof FlowError && ['v14-draft', 'invalid'].includes(e.message), why);
    assert.deepEqual(stored().ext.anchors, draft.anchors, why);
    assert.deepEqual(stored().ext.sections, draft.sections, why);
    assert.equal(stored().title, draft.title, why);
    // a v1.4 save dropping both at once is refused too; one that keeps them saves the new title
    const bare = { ...draft, anchors: undefined, sections: undefined, steps: draft.steps.map(({ anchorKey: _a, sectionKey: _s, ...s }) => s) };
    assert.throws(() => flow({ kind: 'draft.save', flowId: h.id, base: h.seq, draft: json(bare) }), refused('v14-draft'), why);
    const kept = flow({ kind: 'draft.save', flowId: h.id, base: h.seq, draft: json({ ...draft, title: '고친 제목' }) });
    const after = kept.flows.find(f => f.id === h.id)!.draft! as unknown as FlowDraftV14;
    assert.deepEqual([after.title, after.anchors, after.sections], ['고친 제목', draft.anchors, draft.sections], why);
    const now = kept.flows.find(f => f.id === h.id)!;
    flow({ kind: 'draft.discard', flowId: now.id, base: now.seq });
  }
  // the plain case says why: 'v14-draft'
  const created = flow({ kind: 'draft.create', folderId, draft: json(unnamed) });
  const h = created.flows.find(f => f.id === created.flowId)!;
  assert.throws(() => flow({ kind: 'draft.save', flowId: h.id, base: h.seq, draft: json(oldEditorSave(unnamed, 'x')) }), refused('v14-draft'));
  // a new 판 of a published v1.4 Flow from the older editor is refused the same way
  const pub = published(unnamed);
  const ph = (memoryFlow(pub.backend, owner, { kind: 'list' }, CLOCK) as FlowState).flows.find(f => f.id === pub.flowId)!;
  assert.throws(() => pub.flow({ kind: 'draft.create', folderId: pub.folderId, flowId: ph.id, base: ph.seq, draft: json(oldEditorSave(unnamed, '새 판')) }),
    refused('v14-draft'));
});

test('F3 item 5: a repeat with no day of its own (날짜 없이 순서만) publishes, and the import starts it on the import day', () => {
  const step = { id: 'step-1', title: '스트레칭', description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'none', offset: 0 }, time: '07:00',
    dueOffset: null, subchecks: [], repeat: { rule: { freq: 'daily' }, untilOffset: null, count: 10 } };
  const draft = { title: '아침 루틴', summary: '', authorLabel: '', source: { kind: 'mine', label: '', url: '' }, anchor: 'first',
    steps: [step, { ...step, id: 'step-2', title: '물 마시기', time: null, repeat: null }] } as unknown as FlowDraftV14;
  const { backend, flow, flowId, versionId } = published(draft);
  const took = flow({ kind: 'import.create', flowId, versionId, choice: { anchor: null, selected: ['step-1', 'step-2'], past: {} }, folderName: '루틴', today: TODAY });
  const snap = backend.flowSnapshot(owner);
  const [rep] = snap.repeats.filter(r => r.folder_id === took.folderId);
  assert.equal(rep.title, '스트레칭');
  assert.equal(rep.start_date, TODAY);
  assert.deepEqual(rep.ends, { kind: 'count', count: 10 });
  const water = snap.tasks.find(t => t.folder_id === took.folderId && t.title === '물 마시기')!;
  assert.equal(water.do_unit, 'none');
  assert.equal(water.do_date, null);
});

test('next14 #1: F4 open period (11/27~12/28 on 12/01) imports open with original start/due/links; expired period defaults open on today, explicit done stays done', () => {
  const f4Draft: FlowDraftV14 = {
    title: '아기 맞이',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    anchors: [{ key: 'm1', label: '출생일' }],
    steps: [
      {
        id: 'step-shot', title: '1차 접종 2가지', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: 0 }, time: null, dueOffset: 31, anchorKey: 'm1',
        subchecks: [{ id: 'sub-1', title: '예진표 작성' }], repeat: null,
      },
      {
        id: 'step-reg', title: '출생신고', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: 0 }, time: null, dueOffset: 31, anchorKey: 'm1',
        subchecks: [], repeat: null,
      },
      {
        id: 'step-rep', title: '매일 체온 기록', description: '', completion: '', sourceUrl: '', caution: '',
        when: { unit: 'day', offset: 0 }, time: null, dueOffset: null, anchorKey: 'm1',
        subchecks: [], repeat: { rule: { freq: 'daily' }, untilOffset: 10, count: null },
      },
    ],
  };

  const { backend, flowId, versionId } = published(f4Draft);
  const runAt = (today: string, request: Record<string, unknown>, seriesOpen = false) =>
    memoryFlow(backend, owner, { requestId: crypto.randomUUID(), epoch: 1, ...request }, Date.parse(today + 'T01:00:00Z'), true, seriesOpen) as FlowState;
  const pubFlow: FlowPublicV14 = { ...f4Draft, flowId, versionId, number: 1, publishedAt: '2026-12-01T00:00:00Z' };
  const baseChoice: TakeChoiceV14 = { anchor: '2026-11-27', anchors: { m1: '2026-11-27' }, selected: f4Draft.steps.map(s => s.id), past: {} };

  // 1. 2026-12-01 default submit: open period 11/27~12/28 -> open / 0 / null, original start/due/links, subcheck open; past repeat -> open on today (no done occurrence)
  const previewOpen = fromFlowPublic(pubFlow, baseChoice, '2026-12-01');
  assert.equal(previewOpen.milestones[0].pastCount, 1, 'only repeat step without due is past on 12/01');
  const sentOpen = buildTakeChoiceV14(previewOpen, baseChoice);
  assert.deepEqual(sentOpen.past, {}, 'default submit sends no implicit done');
  const tookOpen = runAt('2026-12-01', { kind: 'import.create', flowId, versionId, choice: sentOpen, folderName: '아기 맞이 1201', today: '2026-12-01' });
  const snapOpen = backend.flowSnapshot(owner);
  const openTasks = snapOpen.tasks.filter(t => t.folder_id === tookOpen.folderId || snapOpen.tasks.some(p => p.id === t.parent_id && p.folder_id === tookOpen.folderId));
  const msOpen = openTasks.find(t => t.title === '출생일')!;
  for (const title of ['1차 접종 2가지', '출생신고']) {
    const row = openTasks.find(t => t.title === title)!;
    assert.deepEqual([row.status, row.percent, row.done_on], ['open', 0, null], title);
    assert.deepEqual([row.do_date, row.due_date], ['2026-11-27', '2026-12-28'], title);
    assert.deepEqual(row.own_values, {
      base: { id: msOpen.id, gap: { months: 0, days: 0 } },
      due_base: { id: msOpen.id, gap: { months: 0, days: 31 } },
    }, title);
  }
  const subOpen = openTasks.find(t => t.title === '예진표 작성')!;
  assert.deepEqual([subOpen.status, subOpen.percent, subOpen.done_on], ['open', 0, null]);
  const repOpen = snapOpen.repeats.find(r => r.folder_id === tookOpen.folderId)!;
  assert.equal(repOpen.start_date, '2026-12-01');
  assert.equal(snapOpen.occurrences.filter(o => o.repeat_id === repOpen.id).length, 0);

  // Both 11/27 starts offer a choice while their 12/28 deadline is still ahead.
  const dueRows = previewOpen.lines.filter(line => line.id === 'step-shot' || line.id === 'step-reg');
  assert.equal(dueRows.length, 2);
  assert.ok(dueRows.every(line => line.canPickPast && !line.wasPast && !line.pastChoice));
  const selected = rereadFlowPreview(pubFlow, { ...previewOpen, lines: previewOpen.lines.map(line =>
    line.id === 'step-shot' ? { ...line, pastChoice: { action: 'done' } } : line) }, '2026-12-01', {}, baseChoice);
  assert.deepEqual(selected.choice.past, { 'step-shot': { action: 'done' } });
  const tookOne = runAt('2026-12-01', { kind: 'import.create', flowId, versionId, choice: selected.choice, folderName: '아기 맞이 접종 완료', today: '2026-12-01' });
  const pair = backend.flowSnapshot(owner).tasks.filter(t => t.folder_id === tookOne.folderId && ['1차 접종 2가지', '출생신고'].includes(t.title));
  assert.deepEqual(pair.map(row => [row.title, row.status, row.percent, row.done_on, row.do_date, row.due_date]), [
    ['1차 접종 2가지', 'done', 100, '2026-11-27', '2026-11-27', '2026-12-28'],
    ['출생신고', 'open', 0, null, '2026-11-27', '2026-12-28'],
  ]);
  const reset = rereadFlowPreview(pubFlow, { ...selected.model, lines: selected.model.lines.map(line =>
    line.id === 'step-shot' ? { ...line, pastChoice: undefined } : line) }, '2026-12-01', {}, selected.choice);
  assert.deepEqual(reset.choice.past, {});

  // 2. 2026-12-28 (due day): still open with 11/27~12/28 and both links
  const previewDueDay = fromFlowPublic(pubFlow, baseChoice, '2026-12-28');
  const sentDueDay = buildTakeChoiceV14(previewDueDay, baseChoice);
  const tookDueDay = runAt('2026-12-28', { kind: 'import.create', flowId, versionId, choice: sentDueDay, folderName: '아기 맞이 1228', today: '2026-12-28' });
  const dueDayTasks = backend.flowSnapshot(owner).tasks.filter(t => t.folder_id === tookDueDay.folderId);
  const shotDueDay = dueDayTasks.find(t => t.title === '1차 접종 2가지')!;
  assert.deepEqual([shotDueDay.status, shotDueDay.percent, shotDueDay.done_on, shotDueDay.do_date, shotDueDay.due_date],
    ['open', 0, null, '2026-11-27', '2026-12-28']);

  // 3. 2026-12-29 (day after due): expired period -> default moves to today as open; explicit done marks done on original day
  const previewExpired = fromFlowPublic(pubFlow, baseChoice, '2026-12-29');
  assert.equal(previewExpired.milestones[0].pastCount, 3);
  const sentExpired = buildTakeChoiceV14(previewExpired, baseChoice);
  assert.deepEqual(sentExpired.past, {});
  const tookExpired = runAt('2026-12-29', { kind: 'import.create', flowId, versionId, choice: sentExpired, folderName: '아기 맞이 1229 기본', today: '2026-12-29' });
  const expiredTasks = backend.flowSnapshot(owner).tasks.filter(t => t.folder_id === tookExpired.folderId);
  const shotExpired = expiredTasks.find(t => t.title === '1차 접종 2가지')!;
  assert.deepEqual([shotExpired.status, shotExpired.percent, shotExpired.done_on, shotExpired.do_date], ['open', 0, null, '2026-12-29']);

  const explicitChoice: TakeChoiceV14 = {
    ...baseChoice,
    past: { 'step-shot': { action: 'done' }, 'step-rep': { action: 'done' } },
  };
  const previewExplicit = fromFlowPublic(pubFlow, explicitChoice, '2026-12-29');
  const sentExplicit = buildTakeChoiceV14(previewExplicit, explicitChoice);
  assert.deepEqual(sentExplicit.past, { 'step-shot': { action: 'done' }, 'step-rep': { action: 'done' } });
  const tookExplicit = runAt('2026-12-29', { kind: 'import.create', flowId, versionId, choice: sentExplicit, folderName: '아기 맞이 1229 명시완료', today: '2026-12-29' });
  const snapExplicit = backend.flowSnapshot(owner);
  const explicitTasks = snapExplicit.tasks.filter(t => t.folder_id === tookExplicit.folderId || snapExplicit.tasks.some(p => p.id === t.parent_id && p.folder_id === tookExplicit.folderId));
  const shotDone = explicitTasks.find(t => t.title === '1차 접종 2가지')!;
  const subDone = explicitTasks.find(t => t.title === '예진표 작성')!;
  const regOpen = explicitTasks.find(t => t.title === '출생신고')!;
  assert.deepEqual([shotDone.status, shotDone.percent, shotDone.done_on, shotDone.do_date], ['done', 100, '2026-11-27', '2026-11-27']);
  assert.deepEqual([subDone.status, subDone.percent, subDone.done_on], ['done', 100, '2026-11-27']);
  assert.deepEqual([regOpen.status, regOpen.percent, regOpen.done_on, regOpen.do_date], ['open', 0, null, '2026-12-29']);
  const repDone = snapExplicit.repeats.find(r => r.folder_id === tookExplicit.folderId)!;
  assert.equal(repDone.start_date, '2026-11-27');
  assert.deepEqual(snapExplicit.occurrences.filter(o => o.repeat_id === repDone.id).map(o => [o.day, o.status]), [['2026-11-27', 'done']]);

  // 4. 기준 나중에 정하기 (anchor=null): all open, waiting, no past
  const laterChoice: TakeChoiceV14 = { anchor: null, anchors: { m1: null }, selected: f4Draft.steps.map(s => s.id), past: {} };
  const previewLater = fromFlowPublic(pubFlow, laterChoice, '2026-12-01');
  assert.equal(previewLater.milestones[0].pastCount, 0);
  // 날짜 미정 일정 보관 (Codex item6 r1 FIX 5): series writes closed, the repeat counted from the unset 이정표 is refused, not
  // stored as a dateless one-off task; open, it waits as a series.
  assert.throws(() => runAt('2026-12-01', { kind: 'import.create', flowId, versionId, choice: buildTakeChoiceV14(previewLater, laterChoice), folderName: 'series-off', today: '2026-12-01' }), /series-off/);
  const tookLater = runAt('2026-12-01', { kind: 'import.create', flowId, versionId, choice: buildTakeChoiceV14(previewLater, laterChoice), folderName: '아기 맞이 미정', today: '2026-12-01' }, true);
  const laterTasks = backend.flowSnapshot(owner).tasks.filter(t => t.folder_id === tookLater.folderId);
  const shotLater = laterTasks.find(t => t.title === '1차 접종 2가지')!;
  assert.deepEqual([shotLater.status, shotLater.percent, shotLater.done_on, shotLater.do_date, shotLater.due_date], ['open', 0, null, null, null]);
});
