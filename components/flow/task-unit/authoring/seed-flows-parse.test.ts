/**
 * next48a: parse all seed texts in seed-topics/flows through the existing v1.4 parser:
 * milestone date asked once, relative dates resolve, bundles/notes/criteria/cautions/sources kept,
 * and FlowDraftV14 / PasteImportSheet / putV14Ops all succeed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readPlanText } from '../../../../lib/flow/task-unit/flow/read/plan';
import { buildPreview } from '../../../../lib/flow/task-unit/flow/read/preview';
import { pastedV14Read } from '../../../../lib/flow/task-unit/flow/paste-v14';
import { validDraftV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import { putV14Ops } from '../../../../lib/flow/task-unit/flow/put-v14';
import { buildTakeChoiceV14, fromPastedText, rereadPastePreview, updateMilestoneDate } from '../import/preview-model';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };

const SEED_DIR = 'D:\\flowme-claude-scratch\\planning\\20261117-talk\\seed-topics\\flows';
const TODAY = '2026-12-13';
const MILESTONE_DATE = '2027-06-15';

type SeedExpectation = {
  file: string;
  title: string;
  milestone: string;
  sections: string[];
  minSteps: number;
  undatedFirstStep?: string;
  sampleDates: [string, string][];
};

const SEEDS: SeedExpectation[] = [
  {
    file: '01-hanguksa-simhwa-4w.txt',
    title: '한국사능력검정시험 심화 — 4주 계획',
    milestone: '시험일',
    sections: ['큰 흐름', '시대별 개념', '기출 회독과 오답', '시험 직전'],
    minSteps: 17,
    undatedFirstStep: '접수 일정 확인하고 신청하기',
    sampleDates: [
      ['시험 구성과 목표 급수 정하기', '2027-05-18'], // 4주 전 (-28d)
      ['선사 시대와 고대 정리', '2027-05-20'],        // 26일 전
      ['준비물 챙기기', '2027-06-14'],                 // 전날
      ['시험 보기', '2027-06-15'],                     // 당일
    ],
  },
  {
    file: '02-sqld-2w.txt',
    title: 'SQLD — 2주 계획',
    milestone: '시험일',
    sections: ['준비', '1과목 데이터 모델링의 이해', '2과목 SQL 기본과 활용', '회독과 오답'],
    minSteps: 17,
    undatedFirstStep: '접수 일정 확인하고 신청하기',
    sampleDates: [
      ['시험 구성과 합격 기준 확인하기', '2027-06-01'], // 2주 전 (-14d)
      ['GROUP BY와 집계와 HAVING', '2027-06-08'],       // 1주 전 (-7d)
      ['준비물 챙기기', '2027-06-14'],                  // 전날
      ['시험 보기', '2027-06-15'],                      // 당일
    ],
  },
  {
    file: '03-first-half-marathon-12w.txt',
    title: '첫 하프 마라톤 — 12주 준비',
    milestone: '대회일',
    sections: ['시작 전 점검', '훈련 주간', '대회 주간'],
    minSteps: 21,
    sampleDates: [
      ['건강 확인하고 시작하기', '2027-03-23'], // 12주 전 (-84d)
      ['마지막 주 — 짧고 가볍게', '2027-06-08'], // 1주 전 (-7d)
      ['완주하기', '2027-06-15'],               // 당일
      ['회복하기', '2027-06-16'],               // 다음 날
    ],
  },
  {
    file: '04-wedding-1y.txt',
    title: '결혼 준비 — 예식 1년 전부터',
    milestone: '예식일',
    sections: ['큰 틀 정하기', '예약과 계약', '청첩장과 마무리'],
    minSteps: 19,
    sampleDates: [
      ['예산과 분담 정하기', '2026-06-15'],             // 1년 전 (-12m)
      ['예식장 후보 방문하고 견적 받기', '2026-07-15'], // 11개월 전 (-11m)
      ['예식 하는 날', '2027-06-15'],                   // 당일
      ['혼인신고 하기', '2027-06-29'],                  // 2주 뒤 (+14d)
    ],
  },
];

for (const seed of SEEDS) {
  test(`seed text parses cleanly: ${seed.file}`, () => {
    const raw = fs.readFileSync(path.join(SEED_DIR, seed.file), 'utf8');
    const rawLines = raw.split(/\r?\n/);

    // 1. readPlanText + buildPreview: milestone asked once, zero asks, zero drops, bundles kept
    const plan = readPlanText(raw);
    assert.equal(plan.asks.length, 0, 'no limit asks');
    assert.equal(plan.milestones.length, 1, 'milestone date asked once');
    assert.equal(plan.milestones[0].name, seed.milestone);
    assert.deepEqual(plan.sections.map((s) => s.name), seed.sections);
    assert.ok(plan.steps.length >= seed.minSteps, `expected >= ${seed.minSteps} steps, got ${plan.steps.length}`);

    const preview = buildPreview(plan, { today: TODAY, milestoneDates: { m1: MILESTONE_DATE } });
    assert.equal(preview.droppedLines.length, 0, `unexpected dropped lines: ${JSON.stringify(preview.droppedLines)}`);
    assert.equal(preview.counts.repeats, 0, 'title duration words (4주/2주 계획) do not trigger repeat rules');

    if (seed.undatedFirstStep) {
      assert.equal(preview.steps[0].title, seed.undatedFirstStep);
      assert.equal(preview.steps[0].kind, 'none');
      assert.equal(preview.steps[0].date, null);
    }

    for (const [title, expectedDate] of seed.sampleDates) {
      const found = preview.steps.find((s) => s.title === title);
      assert.ok(found, `step "${title}" should exist in ${seed.file}`);
      assert.equal(found.date, expectedDate, `step "${title}" date mismatch`);
    }

    // 2. pastedV14Read + validDraftV14: title, anchors, sections, notes, subchecks, criteria, cautions, sources kept
    const v14 = pastedV14Read(raw);
    assert.ok(v14.draft && v14.body, 'pastedV14Read produced a draft');
    assert.equal(v14.notice, undefined);
    assert.equal(v14.draft.title, seed.title);
    assert.equal(validDraftV14(v14.draft), true, 'draft passes validDraftV14');
    assert.deepEqual(v14.draft.anchors, [{ key: 'm1', label: seed.milestone }]);
    assert.deepEqual(v14.draft.sections?.map((s) => s.label), seed.sections);

    const allDesc = v14.draft.steps.map((s) => s.description).join('\n');
    const allSubchecks = v14.draft.steps.flatMap((s) => s.subchecks.map((c) => c.title));

    const expectedSubchecks = rawLines.filter((l) => /^>\s*-\s+/.test(l)).length;
    const expectedCriteria = rawLines.filter((l) => /^>\s*완료 기준:/.test(l)).length;
    const expectedCautions = rawLines.filter((l) => /^※/.test(l)).length;
    const expectedSources = rawLines.filter((l) => /^>\s*출처:\s*https?:\/\//.test(l)).length;

    assert.equal(allSubchecks.length, expectedSubchecks, 'all "> -" subchecks kept');
    assert.equal((allDesc.match(/^완료 기준:/gm) ?? []).length, expectedCriteria, 'all completion criteria kept');
    assert.equal((allDesc.match(/^※/gm) ?? []).length, expectedCautions, 'all ※ cautions kept');
    assert.equal((allDesc.match(/^출처:\s*https?:\/\//gm) ?? []).length, expectedSources, 'all source URLs kept');

    // Every non-empty plain note line (> ..., excluding > -, > 완료 기준:, > 출처:) is kept in step descriptions
    for (const line of rawLines) {
      if (/^>\s+/.test(line) && !/^>\s*(?:-\s+|완료 기준:|출처:)/.test(line)) {
        const expected = line.replace(/^>\s*/, '').trim();
        assert.ok(allDesc.includes(expected), `note line missing: ${expected}`);
      }
    }

    // 3. PasteImportSheet preview model + rereadPastePreview + putV14Ops (both undated & dated milestone)
    const pasteModel0 = fromPastedText(v14.body, {
      today: TODAY,
      folder: { id: null, name: seed.title, color: 'slate', isNew: true },
    });
    assert.equal(pasteModel0.flowShapeDetected, true);
    assert.equal(pasteModel0.milestones.length, 1);
    assert.equal(pasteModel0.milestones[0].date, null);

    const undatedPut = putV14Ops(
      { folders: [], tasks: [], repeats: [], series: [] },
      { draft: v14.draft, choice: buildTakeChoiceV14(pasteModel0), folderName: seed.title, today: TODAY },
    );
    assert.equal(undatedPut.milestones, 1);
    assert.equal(undatedPut.placed, v14.draft.steps.length);

    const pasteModelDated = rereadPastePreview(v14.body, updateMilestoneDate(pasteModel0, 'm1', MILESTONE_DATE), TODAY);
    assert.equal(pasteModelDated.milestones[0].date, MILESTONE_DATE);
    for (const [title, expectedDate] of seed.sampleDates) {
      const line = pasteModelDated.lines.find((l) => l.title === title);
      assert.ok(line, `paste line "${title}" exists`);
      assert.equal(line.date, expectedDate, `paste line "${title}" resolves to ${expectedDate}`);
    }

    const datedPut = putV14Ops(
      { folders: [], tasks: [], repeats: [], series: [] },
      { draft: v14.draft, choice: buildTakeChoiceV14(pasteModelDated), folderName: seed.title, today: TODAY },
    );
    assert.equal(datedPut.milestones, 1);
    assert.equal(datedPut.placed, v14.draft.steps.length);
  });
}
