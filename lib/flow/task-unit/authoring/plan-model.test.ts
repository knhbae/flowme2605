import test from 'node:test';
import assert from 'node:assert/strict';
import catalogJson from './catalog-v62.json';
import { canonSearch, featured, indexCatalog, searchCatalog, type CatalogItem } from './catalog';
import { draftBox, isBlankPlanText, type DraftStorage, type PlanDraft } from './drafts';
import {
  addPhase, addTask, deleteTask, moveTask, parsePlan, setField, setKind, setPhaseName, setPhaseToken, setTaskName,
  setTaskOptional, setTaskToken, setTitle, splitLines,
} from './plan-doc';
import { buildPlanView, type PlanSettings } from './plan-view';
import { previewImport } from './to-import';

const catalog = catalogJson as CatalogItem[];
const TODAY = '2026-11-23';
const base: PlanSettings = { today: TODAY, anchorDate: null, on: [], picks: {} };
const byId = (id: string) => catalog.find((x) => x.id === id)!;

/** Lines that differ between two texts (by index, after an edit that keeps the line count). */
function changedLines(a: string, b: string): number[] {
  const x = splitLines(a), y = splitLines(b);
  const out: number[] = [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push(i);
  return out;
}

test('catalog: 96 CONTENT-v2 plans plus the 3 hand-written ones, 4 featured', () => {
  assert.equal(catalog.length, 99);
  assert.deepEqual(featured(catalog).map((x) => x.title), ['초등학교 입학 준비', '주 3회 걷기 6주', '내 차 연간 정비·검사 달력', '이사 준비']);
});

test('every example opens: optional items off, nothing dated in the past, N matches the shown tasks', () => {
  for (const item of catalog) {
    const view = buildPlanView(item.text, base);
    assert.ok(view.taskCount > 0, item.id);
    const optionalOn = [...view.loose, ...view.phases.flatMap((p) => p.tasks)].filter((t) => t.optional && t.included);
    assert.equal(optionalOn.length, 0, item.id + ' optional task on');
    assert.equal(view.phases.filter((p) => p.optional && p.included).length, 0, item.id + ' optional phase on');
    const tasks = [...view.loose, ...view.phases.flatMap((p) => p.tasks)].filter((t) => t.included);
    assert.equal(view.entryCount, view.kind === 'none' ? tasks.length : tasks.reduce((n, t) => n + t.entries, 0), item.id);
    if (view.kind === 'date' || view.kind === 'repeat') {
      for (const t of tasks) {
        const w = t.when;
        const start = w.kind === 'day' ? w.date : w.kind === 'range' || w.kind === 'repeat' || w.kind === 'weekly' ? w.start : null;
        if (start) assert.ok(start >= TODAY, item.id + ' starts ' + start);
      }
    }
    if (view.kind === 'calendar') {
      for (const t of tasks) {
        const w = t.when;
        const end = w.kind === 'day' ? w.date : w.kind === 'range' ? w.end : null;
        if (end) assert.ok(end >= TODAY, item.id + ' ends ' + end);
      }
    }
  }
});

test('walk example: 18 entries by default, 20 with the optional weekend walk; starts next Monday', () => {
  const walk = byId('v6-walk3');
  const view = buildPlanView(walk.text, base);
  assert.equal(view.kind, 'repeat');
  assert.equal(view.anchorDate, '2026-11-30');
  assert.equal(view.anchorLabel, '시작하는 날');
  assert.equal(view.entryCount, 18);
  const optional = view.phases.flatMap((p) => p.tasks).find((t) => t.optional)!;
  assert.equal(buildPlanView(walk.text, { ...base, on: [optional.optionKey] }).entryCount, 20);
});

test('school entry example: 입학식 날짜, changing the date recomputes, deleting two tasks drops N', () => {
  const school = byId('C-01');
  const view = buildPlanView(school.text, base);
  assert.equal(view.anchorLabel, '입학식 날짜');
  assert.equal(view.entryCount, 29);
  const moved = buildPlanView(school.text, { ...base, anchorDate: '2027-03-03' });
  const firstDay = (v: typeof view) => v.phases.flatMap((p) => p.tasks).map((t) => t.when).find((w) => w.kind === 'day');
  assert.notDeepEqual(firstDay(moved), firstDay(view));
  const dayTasks = view.phases.flatMap((p) => p.tasks).filter((t) => t.when.kind === 'day');
  let text = deleteTask(school.text, dayTasks[1].lineIndex);
  text = deleteTask(text, buildPlanView(text, base).phases.flatMap((p) => p.tasks).filter((t) => t.when.kind === 'day')[1].lineIndex);
  assert.equal(buildPlanView(text, base).entryCount, 27);
  assert.equal(buildPlanView(school.text, base).mixedPhaseDates, false);
});

test('calendar example: each month is the coming one', () => {
  const car = byId('C-21');
  const view = buildPlanView(car.text, base);
  assert.equal(view.kind, 'calendar');
  assert.equal(view.anchorDate, null);
  const days = [...view.loose, ...view.phases.flatMap((p) => p.tasks)].map((t) => t.when).filter((w) => w.kind === 'range' || w.kind === 'day');
  assert.ok(days.length > 0);
  assert.ok(days.some((w) => (w.kind === 'range' ? w.start : w.kind === 'day' ? w.date : '').startsWith('2027-')));
});

test('pasted markdown: 출발일 field name, every task dated, round trip unchanged', () => {
  const pasted = ['해외 출장 준비', '## 출발 2주 전', '- 비자 확인', '- 항공권 예약', '## 출발 1주 전', '- 환전', '## 전날', '- 짐 싸기'].join('\n');
  const view = buildPlanView(pasted, base);
  assert.equal(view.kind, 'date');
  assert.equal(view.anchorLabel, '출발일');
  assert.deepEqual(view.phases.map((p) => p.title), ['출발 2주 전', '출발 1주 전', '전날']);
  assert.equal(view.undatedCount, 0);
  assert.equal(setTitle(pasted, '해외 출장 준비'), pasted);
});

test('round trip: no edit and same-value edits leave every example byte-identical', () => {
  for (const item of catalog) {
    const doc = parsePlan(item.text);
    assert.equal(setTitle(item.text, doc.title), item.text, item.id);
    for (const task of doc.tasks.slice(0, 3)) {
      const view = buildPlanView(item.text, base);
      const t = [...view.loose, ...view.phases.flatMap((p) => p.tasks)].find((x) => x.lineIndex === task.lineIndex)!;
      assert.equal(setTaskName(item.text, task.lineIndex, t.name), item.text, item.id + ' ' + task.text);
    }
    for (const phase of doc.phases) {
      const p = buildPlanView(item.text, base).phases.find((x) => x.lineIndex === phase.lineIndex)!;
      assert.equal(setPhaseName(item.text, phase.lineIndex, p.name), item.text, item.id + ' ' + phase.text);
    }
  }
});

test('edits touch only their own lines', () => {
  const talk = byId('v6-talk').text;
  const doc = parsePlan(talk);
  const t0 = doc.tasks[0];
  const renamed = setTaskName(talk, t0.lineIndex, '발표 주제 정하기');
  assert.deepEqual(changedLines(talk, renamed), [t0.lineIndex]);
  assert.equal(splitLines(renamed)[t0.lineIndex], '  D-30 발표 주제 정하기');
  const chip = setTaskToken(talk, t0.lineIndex, '2주 전');
  assert.equal(splitLines(chip)[t0.lineIndex], '  2주 전 발표 주제와 대상 청중 한 줄로 정하기');
  assert.deepEqual(changedLines(talk, chip), [t0.lineIndex]);
  const mid = '시험\n기준 날: 시험 날\n\n  시험 전날 암기 복습';
  assert.equal(splitLines(setTaskToken(mid, 3, '12월 16일'))[3], '  12월 16일 시험 전날 암기 복습');
  assert.equal(splitLines(setTaskOptional(talk, t0.lineIndex, true))[t0.lineIndex], '  [선택] D-30 발표 주제와 대상 청중 한 줄로 정하기');
});

test('direct writing: name → tasks in order → phases → phase date → repeat → details', () => {
  let text = setKind(setTitle('', '기말고사'), 'none');
  assert.equal(text, '기말고사\n기준 없음');
  let r = addTask(text, '강의노트 정리');
  text = r.text;
  text = addTask(text, '기출 풀기').text;
  let view = buildPlanView(text, base);
  assert.equal(view.kind, 'none');
  assert.deepEqual(view.loose.map((t) => t.title), ['강의노트 정리', '기출 풀기']);
  assert.equal(view.entryCount, 2);
  // Tapping a date chip turns it into a 정해진 날 plan.
  text = setKind(text, 'date');
  text = setTaskToken(text, buildPlanView(text, base).loose[1].lineIndex, '전날');
  view = buildPlanView(text, { ...base, anchorDate: '2026-12-21' });
  assert.equal(view.kind, 'date');
  assert.equal(view.anchorLabel, '시험일');
  assert.deepEqual(view.loose[1].when, { kind: 'day', date: '2026-12-20', relative: '전날' });
  // "단계로 나누기" wraps the tasks written so far, with no warning; a phase date anchors its tasks.
  r = addPhase(text, '운영체제');
  text = setPhaseToken(r.text, r.lineIndex, '12월 14일', true);
  assert.equal(splitLines(text)[r.lineIndex], '운영체제 · 12월 14일');
  view = buildPlanView(text, { ...base, anchorDate: '2026-12-21' });
  assert.equal(view.phases[0].ownDate, '2026-12-14');
  assert.deepEqual(view.phases[0].tasks[1].when, { kind: 'day', date: '2026-12-13', relative: '전날' });
  assert.equal(view.mixedPhaseDates, false);
  const second = addPhase(text, '데이터베이스');
  text = addTask(second.text, '요약 노트', { phaseLine: second.lineIndex }).text;
  view = buildPlanView(text, { ...base, anchorDate: '2026-12-21' });
  assert.deepEqual(view.phases.map((p) => p.tasks.map((t) => t.title)), [['강의노트 정리', '기출 풀기'], ['요약 노트']]);
  // One repeat sheet: "반복:" with weekdays and weeks; details go under the task.
  const task = view.phases[1].tasks[0];
  text = setField(text, task.lineIndex, 'repeat', '주 3회 (월·수·금) · 2주');
  text = setField(text, task.lineIndex, 'place', '도서관');
  text = setField(text, task.lineIndex, 'place', '집');
  view = buildPlanView(text, { ...base, anchorDate: '2026-12-21' });
  const t = view.phases[1].tasks[0];
  assert.equal(t.when.kind, 'weekly');
  assert.equal(t.entries, 6);
  assert.deepEqual(t.details.map((d) => [d.label, d.value]), [['반복', '주 3회 (월·수·금) · 2주'], ['장소', '집']]);
  text = setField(text, t.lineIndex, 'place', null);
  assert.equal(buildPlanView(text, base).phases[1].tasks[0].details.length, 1);
});

test('phase dates mixed with the plan date show the note; deleting and moving keep details with their task', () => {
  const text = ['기말', '기준 날: 시험 날', '', '운영체제 · 12월 14일', '  전날 복습', '공통', '  D-3 범위 확인', '    장소: 도서관', '  D-1 일찍 자기'].join('\n');
  assert.equal(buildPlanView(text, { ...base, anchorDate: '2026-12-21' }).mixedPhaseDates, true);
  const moved = moveTask(text, 8, -1);
  assert.deepEqual(splitLines(moved).slice(6), ['  D-1 일찍 자기', '  D-3 범위 확인', '    장소: 도서관']);
  const removed = deleteTask(text, 6);
  assert.deepEqual(splitLines(removed).slice(5), ['공통', '  D-1 일찍 자기']);
});

test('import plan: one folder, included tasks only, entry count equals the button N', () => {
  const walk = byId('v6-walk3');
  const view = buildPlanView(walk.text, base);
  const plan = previewImport(view, TODAY);
  assert.equal(plan.folderName, '주 3회 걷기 6주');
  assert.deepEqual(plan.anchor, { label: '시작하는 날', date: '2026-11-30' });
  assert.equal(plan.calendarCount, 18);
  assert.deepEqual(plan.entries.map((e) => [e.unit, e.date, e.repeat, e.phase]), [
    ['week', '2026-11-30', '매주 안에', '가볍게 걷기 습관 들이기'], ['week', '2026-12-14', '매주 안에', '보폭 넓혀 빠르게 걷기'],
    ['week', '2026-12-28', '매주 안에', '40분 꾸준히 완주하기'],
  ]);
  assert.ok(plan.request.draft.steps[0].description.includes('준비물: 편한 운동화, 가벼운 겉옷'));
});

test('search: body text and everyday wordings', () => {
  const index = indexCatalog(catalog);
  assert.equal(searchCatalog(index, '주 3회 걷기')[0].id, 'v6-walk3');
  const sameWords = searchCatalog(index, '일주일에 세 번');
  assert.ok(sameWords.length >= 3);
  assert.ok(sameWords.some((x) => x.id === 'v6-walk3'));
  assert.ok(searchCatalog(index, '수험표').length >= 1);
  assert.equal(canonSearch('일주일에 세 번 걷기'), canonSearch('주 3회 걷기'));
  assert.equal(canonSearch('한 달 루틴'), canonSearch('4주 루틴'));
  assert.equal(canonSearch('해마다'), '매년');
  assert.equal(canonSearch('14주'), '14주');
  assert.deepEqual(searchCatalog(index, '자동차', '매년 돌아오는 일').map((x) => x.cat).filter((c) => c !== '매년 돌아오는 일'), []);
  assert.equal(searchCatalog(index, '없는말없는말').length, 0);
});

function memoryStorage(initial: Record<string, string> = {}): DraftStorage & { data: Record<string, string>; full?: boolean } {
  const data = { ...initial };
  const s = {
    data,
    full: false,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => { if (s.full) throw new Error('QuotaExceededError'); data[k] = v; },
  };
  return s;
}

const draft = (id: string, text: string, at: number): PlanDraft => ({ id, text, anchorDate: null, on: [], picks: {}, from: null, createdAt: at, updatedAt: at });

test('drafts: kept per device key, newest first, reopened exactly; failures never overwrite', () => {
  const storage = memoryStorage({ unrelated: 'x' });
  const a = draftBox(storage, 'dev-a'), b = draftBox(storage, 'dev-b');
  assert.equal(a.save(draft('p1', '기말\n기준 없음\n\n  할 일', 1)), true);
  assert.equal(a.save(draft('p2', '여행', 2)), true);
  assert.deepEqual(a.list().map((d) => d.id), ['p2', 'p1']);
  assert.equal(b.list().length, 0);
  assert.equal(a.get('p1')!.text, '기말\n기준 없음\n\n  할 일');
  assert.equal(storage.data.unrelated, 'x');
  storage.full = true;
  assert.equal(a.save(draft('p1', 'changed', 3)), false);
  assert.equal(a.get('p1')!.text, '기말\n기준 없음\n\n  할 일');
  storage.full = false;
  const broken = memoryStorage({ 'flowme-plan-drafts/1:dev-a': '{not json' });
  assert.equal(draftBox(broken, 'dev-a').save(draft('p3', 'x', 1)), false);
  assert.equal(broken.data['flowme-plan-drafts/1:dev-a'], '{not json');
  const future = memoryStorage({ 'flowme-plan-drafts/1:dev-a': JSON.stringify([{ id: 'p9', schema: 2 }]) });
  assert.equal(draftBox(future, 'dev-a').save(draft('p4', 'x', 1)), true);
  assert.equal(JSON.parse(future.data['flowme-plan-drafts/1:dev-a']).length, 2);
  assert.equal(a.remove('p1'), true);
  assert.deepEqual(a.list().map((d) => d.id), ['p2']);
  assert.equal(isBlankPlanText('\n기준 없음'), true);
  assert.equal(isBlankPlanText('기말'), false);
});
