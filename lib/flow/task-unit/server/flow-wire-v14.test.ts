// v1.4 D4' Flow checks (TECH-DESIGN §1): milestones, 묶음, calendar days and calendar 마감; the old checks stay as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowDraftV14, TakeChoiceV14 } from '../flow/types';
import {
  choiceFitsDraft, isFlowFixedDate, lenientPublic, lenientPublicV14, validDraft, validDraftV14, validPublic, validPublicV14, validTakeChoiceV14,
} from './flow-wire';

const step = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `할 일 ${id}`, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset: -7 }, time: null,
  dueOffset: null, subchecks: [], repeat: null, ...extra,
});
const plain = { title: '출산 준비', summary: '', authorLabel: 'FlowMe', source: { kind: 'mine', label: '', url: '' }, anchor: 'first', steps: [step('s1')] };
const v14 = (): FlowDraftV14 => JSON.parse(JSON.stringify({
  ...plain,
  anchors: [
    { key: 'due', label: '출산 예정일' },
    { key: 'birth', label: '출생일', base: { key: 'due', months: 0, days: 0 } },
    { key: 'home', label: '조리원 퇴소', base: { key: 'birth', months: 0, days: 14 } },
  ],
  sections: [{ key: 'docs', label: '서류·지원금', anchorKey: 'birth' }, { key: 'bag', label: '출산 가방', anchorKey: null }],
  steps: [
    step('s1', { anchorKey: 'due', sectionKey: 'bag', when: { unit: 'day', offset: -30 } }),
    step('s2', { anchorKey: 'birth', sectionKey: 'docs', when: { unit: 'day', offset: 14 } }),
    step('s3', { when: { unit: 'fixed', offset: 0, date: '12-24' }, time: '10:00' }),
    step('s4', { when: { unit: 'fixed', offset: 0, date: '2027-01-02' }, dueDate: '01-31' }),
    step('s5', { when: { unit: 'fixed', offset: 0, date: '01-05' }, dueOffset: { months: 0, days: -14 }, anchorKey: 'due' }),
    step('s6', { when: { unit: 'none', offset: 0 }, sectionKey: 'docs' }),
  ],
})) as FlowDraftV14;
const pub = (d: object) => ({ ...d, flowId: 'flow-00000000-0000-4000-8000-000000000001', versionId: 'fver-00000000-0000-4000-8000-000000000002', number: 1, publishedAt: '2026-12-03T00:00:00Z' });
const edit = (f: (d: any) => void) => { const d = v14(); f(d); return d; };

test('the old checks refuse every v1.4 key, so a v1.4 Flow never reaches the old import and screens', () => {
  assert.ok(validDraft(plain));
  assert.ok(!validDraft(v14()));
  assert.ok(!validDraft({ ...plain, anchors: v14().anchors }));
  assert.ok(!validDraft({ ...plain, sections: v14().sections }));
  for (const extra of [{ anchorKey: 'due' }, { sectionKey: 'docs' }, { dueDate: '01-31' }, { when: { unit: 'fixed', offset: 0, date: '12-24' } }])
    assert.ok(!validDraft({ ...plain, steps: [step('s1', extra)] }), JSON.stringify(extra));
  assert.equal(lenientPublic(pub(v14())), null);
  assert.ok(!validPublic(pub(v14())));
});

test('validDraftV14 takes milestones, 묶음, calendar days with a time, calendar and linked 마감; an old draft too', () => {
  assert.ok(validDraftV14(v14()));
  assert.ok(validDraftV14(plain));
  assert.ok(validPublicV14(pub(v14())));
  assert.ok(validDraftV14(edit(d => { delete d.anchors; d.sections[0].anchorKey = null; d.steps = d.steps.filter((s: any) => !s.anchorKey); })));
});

test('limits: milestones 1–3, 묶음 1–8, steps 500; an empty list is left out, not sent', () => {
  assert.ok(!validDraftV14(edit(d => d.anchors.push({ key: 'x', label: '넷째' }))));
  assert.ok(validDraftV14(edit(d => { for (let i = 2; i < 8; i++) d.sections.push({ key: `c${i}`, label: `묶음 ${i}`, anchorKey: null }); })));
  assert.ok(!validDraftV14(edit(d => { for (let i = 2; i < 9; i++) d.sections.push({ key: `c${i}`, label: `묶음 ${i}`, anchorKey: null }); })));
  assert.ok(!validDraftV14(edit(d => { d.anchors = []; })));
  assert.ok(!validDraftV14(edit(d => { d.sections = []; })));
  assert.ok(validDraftV14({ ...plain, steps: Array.from({ length: 500 }, (_, i) => step(`s${i}`)) }));
  assert.ok(!validDraftV14({ ...plain, steps: Array.from({ length: 501 }, (_, i) => step(`s${i}`)) }));
  assert.ok(!validDraftV14(edit(d => { d.anchors[0].label = '  '; })));
  assert.ok(!validDraftV14(edit(d => { d.sections[0].label = 'a\nb'; })));
});

test('references hold: step, 묶음 and chain keys name listed milestones/묶음; keys are unique; a chain never loops', () => {
  assert.ok(!validDraftV14(edit(d => { d.steps[0].anchorKey = 'nope'; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[0].sectionKey = 'nope'; })));
  assert.ok(!validDraftV14(edit(d => { d.sections[0].anchorKey = 'nope'; })));
  assert.ok(!validDraftV14(edit(d => { d.anchors[1].base.key = 'nope'; })));
  assert.ok(!validDraftV14(edit(d => { d.anchors[1].base.key = 'birth'; })), 'itself');
  assert.ok(!validDraftV14(edit(d => { d.anchors[0].base = { key: 'home', months: 0, days: 0 }; })), 'due → home → birth → due');
  assert.ok(!validDraftV14(edit(d => { d.anchors[2].key = 'birth'; })), 'duplicate key');
  assert.ok(!validDraftV14(edit(d => { d.sections[1].key = 'docs'; })));
  assert.ok(!validDraftV14(edit(d => { d.anchors[1].base.extra = 1; })));
  assert.ok(!validDraftV14(edit(d => { d.anchors[1].base.months = 1.5; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[1].id = 's1'; })));
});

test("calendar days: 'MM-DD' (02-29 is a day) or a real 'YYYY-MM-DD'; offset 0; a 마감 is a date or an offset, not both", () => {
  assert.deepEqual(['02-29', '12-31', '2028-02-29', '01-01'].map(isFlowFixedDate), [true, true, true, true]);
  assert.deepEqual(['02-30', '13-01', '00-10', '2027-02-29', '2-9', '12/24', '1224', 1224].map(isFlowFixedDate), Array(8).fill(false));
  // a repeat with no day of its own starts on the import day, so it may keep a time; a plain dayless step may not
  assert.ok(validDraftV14(edit(d => { d.steps[5].repeat = { rule: { freq: 'daily' }, untilOffset: null, count: null }; d.steps[5].time = '23:00'; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[5].time = '23:00'; })));
  assert.ok(!validDraft({ ...plain, steps: [step('s1', { when: { unit: 'none', offset: 0 }, time: '23:00', repeat: { rule: { freq: 'daily' }, untilOffset: null, count: null } })] }));
  assert.ok(!validDraftV14(edit(d => { d.steps[2].when.offset = 3; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[2].when.extra = true; })));
  assert.ok(!validDraftV14(edit(d => { delete d.steps[2].when.date; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[3].dueOffset = 5; })), 'dueDate and dueOffset both');
  assert.ok(!validDraftV14(edit(d => { d.steps[3].dueDate = '02-30'; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[2].time = '25:00'; })));
  assert.ok(!validDraftV14(edit(d => { d.steps[0].when = { unit: 'year', offset: 1 }; })));
});

test('lenientPublicV14: a bad 묶음 list costs the groups only; bad milestones still refuse; plan text leniency as before', () => {
  const badSections = lenientPublicV14(pub(edit(d => { d.sections[0].anchorKey = 'nope'; d.planText = ''; })));
  assert.ok(badSections);
  assert.equal(badSections!.sections, undefined);
  assert.ok(badSections!.steps.every(s => s.sectionKey === undefined));
  assert.equal(badSections!.planText, undefined);
  assert.equal(badSections!.anchors?.length, 3);
  assert.equal(lenientPublicV14(pub(edit(d => { d.anchors[0].base = { key: 'home', months: 0, days: 0 }; }))), null);
  assert.deepEqual(lenientPublicV14(pub(v14())), pub(v14()));
});

test('take choice: a date or null per root milestone, chained ones counted; only the version 묶음 left out', () => {
  const c: TakeChoiceV14 = { anchor: null, selected: ['s1', 's2'], past: {}, anchors: { due: '2027-03-10' }, sections: ['bag'] };
  assert.ok(validTakeChoiceV14(c));
  assert.ok(validTakeChoiceV14({ anchor: '2027-03-10', selected: ['s1'], past: {} }), 'an old choice');
  assert.ok(validTakeChoiceV14({ ...c, anchors: { due: null }, sections: [] }));
  assert.ok(!validTakeChoiceV14({ ...c, anchors: {} }));
  assert.ok(!validTakeChoiceV14({ ...c, anchors: { a: null, b: null, c: null, d: null } }));
  assert.ok(!validTakeChoiceV14({ ...c, anchors: { due: '2027-02-30' } }));
  assert.ok(!validTakeChoiceV14({ ...c, sections: ['bag', 'bag'] }));
  assert.ok(!validTakeChoiceV14({ ...c, extra: 1 }));
  assert.ok(!validTakeChoiceV14({ ...c, selected: [] }));
  assert.ok(choiceFitsDraft(c, v14()));
  assert.ok(!choiceFitsDraft({ ...c, anchors: { due: '2027-03-10', birth: '2027-03-08' } }, v14()), 'a chained one is counted');
  assert.ok(!choiceFitsDraft({ ...c, anchors: undefined }, v14()), 'every root milestone gets a date or null');
  assert.ok(!choiceFitsDraft({ ...c, sections: ['nope'] }, v14()));
  assert.ok(choiceFitsDraft({ anchor: '2027-03-10', selected: ['s1'], past: {} }, plain as FlowDraftV14));
  assert.ok(!choiceFitsDraft({ ...c, sections: [] }, plain as FlowDraftV14), 'no milestones, no anchors');
});
