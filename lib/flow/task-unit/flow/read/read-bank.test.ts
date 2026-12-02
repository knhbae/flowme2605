// The 52 stress plans (C1–C6 39, C7 pasted notices 7, U11 phone-typo copies 6) read line by line against the simulator's
// round-2 reading; every difference must be one of the listed v1.4 rule changes (read-bank.fixture.json `deviations`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPlanText } from './plan';
import { buildPreview } from './preview';
import { lineSignature, loadBank } from './read-bank.fixture';

const bank = loadBank();

test('bank: every line reads as the simulator did, or differs only by a listed v1.4 rule', () => {
  let lines = 0, same = 0;
  for (const it of bank.items) {
    const plan = readPlanText(it.text);
    const devs = new Map((bank.deviations[it.id] ?? []).map(d => [d.line, d]));
    bank.sim[it.id].forEach((sim, i) => {
      lines++;
      const now = lineSignature(plan, i + 1), dev = devs.get(i + 1);
      if (dev) {
        assert.ok(dev.why, `${it.id}:${i + 1} deviation without a reason`);
        assert.equal(dev.sim, sim, `${it.id}:${i + 1} fixture drift`);
        assert.equal(now, dev.now, `${it.id}:${i + 1} '${it.text.split(/\r?\n/)[i]}' (${dev.why})`);
      } else {
        assert.equal(now, sim, `${it.id}:${i + 1} '${it.text.split(/\r?\n/)[i]}'`);
        same++;
      }
    });
  }
  assert.equal(bank.items.length, 52);
  assert.equal(lines - same, Object.values(bank.deviations).flat().length);
  assert.ok(same / lines > 0.96, `${same}/${lines}`);
});

test('bank U11: every phone-typo line reads like its clean original (§11; the simulator missed 12 of 62)', () => {
  let changed = 0;
  for (const v of bank.items.filter(x => x.variantOf)) {
    const o = bank.items.find(x => x.id === v.variantOf)!;
    const po = readPlanText(o.text), pv = readPlanText(v.text);
    const a = o.text.split(/\r?\n/), b = v.text.split(/\r?\n/);
    assert.equal(a.length, b.length, v.id);
    for (let i = 0; i < a.length; i++) {
      if (a[i].trim() === b[i].trim()) continue;
      changed++;
      assert.equal(lineSignature(pv, i + 1), lineSignature(po, i + 1), `${v.id}:${i + 1} '${b[i].trim()}'`);
      const st = pv.steps.find(s => s.lineNo === i + 1);
      if (st?.fixes.length) assert.ok(st.checks.includes('typo'), `${v.id}:${i + 1} typo check`);
    }
  }
  assert.equal(changed, 62);
});

test('bank C7: dated lines are right, periods carry their 마감, noise never becomes a dated task', () => {
  const today = '2026-12-02';
  let dated = 0, right = 0;
  const wrongNoise: string[] = [];
  for (const it of bank.items.filter(x => x.lineTruth)) {
    const plan = readPlanText(it.text);
    const dates: Record<string, string> = {};
    for (const m of plan.milestones) dates[m.key] = '2027-01-22';
    const pv = buildPreview(plan, { today, milestoneDates: dates });
    it.lineTruth!.forEach((want, i) => {
      const l = plan.lines[i];
      const st = l?.kind === 'step' ? pv.steps.find(s => s.key === l.stepKey)! : null;
      if (want === 'drop') {
        if (st && (st.date || st.kind === 'repeat')) wrongNoise.push(`${it.id}:${i + 1}`);
        return;
      }
      const m = /^(fixed|range):(\d{4}-\d{2}-\d{2})(?:~(\d{4}-\d{2}-\d{2}))?$/.exec(want);
      if (want === 'rel' || want === 'repeat' || m) dated++;
      // '※ 실기고사 세부 시간은 1/8(금) …' is a note now (§11): a memo of the line above, by design
      if (m && l?.kind === 'memo') { right++; return; }
      if (want === 'rel') { if (st && (st.kind === 'linked' || st.checks.includes('no-base'))) right++; return; }
      if (want === 'repeat') { if (st?.kind === 'repeat') right++; return; }
      if (!m) return;
      assert.ok(st, `${it.id}:${i + 1} ${want}`);
      const [, kind, a, b] = m;
      // Q5 (12/3): a line with only 'B까지' is the period 'import day ~ B' ('서류 제출 마감: 2027. 1. 4.(월) 17:00까지')
      if (plan.steps.find(s => s.key === l!.stepKey)!.when.kind === 'today') {
        assert.deepEqual([st!.date, st!.due], [a < today ? a : today, a], `${it.id}:${i + 1} B까지`);
        right++;
        return;
      }
      assert.equal(st!.date, a < today ? today : a, `${it.id}:${i + 1} date`);
      if (kind === 'range') {
        assert.equal(st!.due, b, `${it.id}:${i + 1} 마감`);
        assert.equal(st!.startMoved, a < today, `${it.id}:${i + 1} start moved`);
      }
      right++;
    });
  }
  assert.deepEqual(wrongNoise, []);
  // the simulator: 35 dated lines, 33 right, 5 periods lost their end; now every dated line is right
  assert.equal(dated, 35);
  assert.equal(right, dated);
});
