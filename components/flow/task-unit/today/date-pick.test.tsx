import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const req = createRequire(__filename);
req.extensions['.css'] = (m) => { m.exports = {}; };
Object.assign(globalThis, { React });

const { YearMonthGrid, DateQuickChips } = req('./DatePick') as typeof import('./DatePick');
const { PhoneCalendarSheet } = req('./PhoneCalendarSheet') as typeof import('./PhoneCalendarSheet');

const TODAY = '2026-12-01';

test('해·달 고르기: 해 줄(‹ 4년 ›) + 12달, 보고 있는 해·달에 ✓(aria-pressed), 이번 달은 aria-current', () => {
  const html = renderToStaticMarkup(<YearMonthGrid month="2027-03-01" today={TODAY} onPick={() => {}} />);
  assert.ok(html.includes('aria-label="앞 해들"') && html.includes('aria-label="뒤 해들"'));
  for (const y of [2026, 2027, 2028, 2029]) assert.ok(html.includes('data-dp-year="' + y + '"'));
  assert.ok(!html.includes('data-dp-year="2030"'));
  assert.match(html, /data-dp-year="2027" aria-pressed="true"/);
  assert.match(html, /data-dp-year="2026" aria-pressed="false" aria-current="date"/);
  assert.equal((html.match(/data-dp-month=/g) ?? []).length, 12);
  assert.match(html, /data-dp-month="2027-03-01" aria-pressed="true"/);
  assert.ok(html.includes('aria-label="2027년 12월 보기"'));
  // A far year opens on its own row: 2031 sits in 2030–2033.
  const far = renderToStaticMarkup(<YearMonthGrid month="2031-07-01" today={TODAY} onPick={() => {}} />);
  assert.ok(far.includes('data-dp-year="2030"') && far.includes('data-dp-year="2033"') && !far.includes('data-dp-year="2029"'));
});

test('빠른 칩: 오늘 · 내일 · 다음 주 · 다음 달, 고른 날 ✓, 기준일 뒤는 못 누름, 일부만 고르기', () => {
  const html = renderToStaticMarkup(<DateQuickChips today={TODAY} value="2026-12-08" onPick={() => {}} />);
  assert.deepEqual([...html.matchAll(/data-dp-chip="([^"]+)"/g)].map(m => m[1]), ['today', 'tomorrow', 'next-week', 'next-month']);
  assert.match(html, /data-dp-chip="next-week" aria-pressed="true"/);
  assert.match(html, /data-dp-chip="today" aria-pressed="false"/);
  const capped = renderToStaticMarkup(<DateQuickChips today={TODAY} value={null} maxDay="2026-12-10" onPick={() => {}} keys={['next-week', 'next-month']} />);
  assert.ok(!capped.includes('data-dp-chip="today"'));
  assert.match(capped, /data-dp-chip="next-month" aria-pressed="false" disabled=""/);
  assert.doesNotMatch(capped, /data-dp-chip="next-week"[^>]*disabled/);
  const css = fs.readFileSync(path.join(__dirname, 'DatePick.module.css'), 'utf8');
  assert.match(css, /\.chip\.chip\.chip\[aria-pressed="true"\] \{[^}]*box-shadow: inset 0 0 0 1\.5px/);
  assert.match(css, /\[aria-pressed="true"\]::before \{ content: "✓ "/);
  assert.match(css, /\.chip\.chip \{[^}]*min-height: 44px/);
});

test("PhoneCalendarSheet: 고르기·가기 시트의 달 머리는 '2027년 3월 ▾' 버튼, 칸 고르기(bucket)는 글자 그대로", () => {
  const base = { today: TODAY, hasDot: () => false, onConfirm: () => {}, onClose: () => {} };
  const pick = renderToStaticMarkup(<PhoneCalendarSheet {...base} initial="2027-03-14" mode="pick" />);
  assert.match(pick, /<button type="button"[^>]*data-dp-ym-title=""[^>]*aria-expanded="false"[^>]*aria-label="2027년 3월, 해와 달 고르기">2027년 3월 <span aria-hidden="true">▾<\/span><\/button>/);
  assert.ok(pick.includes('data-v4-cal-day="2027-03-14"'), 'days show until the title is pressed');
  const jump = renderToStaticMarkup(<PhoneCalendarSheet {...base} initial="2026-12-20" mode="jump" />);
  assert.ok(jump.includes('data-dp-ym-title=""'));
  const bucket = renderToStaticMarkup(<PhoneCalendarSheet {...base} initial="2026-12-04" mode="bucket" onWriteMonth={() => {}} />);
  assert.ok(!bucket.includes('data-dp-ym-title') && bucket.includes('<span>12월</span>'));
});

test("next14d 5: 달을 넘기는 화살표는 '다음 달 보기·지난달 보기', 날짜를 바로 정하는 칩은 '한 달 뒤' — 같은 이름이 둘 없다", () => {
  // 평가 3회 A: the chip and the arrow were both '다음 달', and a press meant to page the calendar saved 1/1.
  const names = (html: string) => [...html.matchAll(/<button[^>]*?(?:aria-label="([^"]*)"[^>]*)?>([^<]*)/g)].map(m => m[1] || m[2]).filter(Boolean);
  const chips = renderToStaticMarkup(<DateQuickChips today={TODAY} value={null} onPick={() => {}} keys={['next-week', 'next-month']} />);
  assert.ok(chips.includes('data-dp-chip="next-month"') && chips.includes('>한 달 뒤<'));
  assert.ok(!chips.includes('>다음 달<'));
  const { D4Calendar } = req('./D4Parts') as typeof import('./D4Parts');
  const cal = renderToStaticMarkup(<D4Calendar value={TODAY} pick={() => {}} />);
  assert.ok(cal.includes('aria-label="지난달 보기"') && cal.includes('aria-label="다음 달 보기"'));
  const base = { today: TODAY, hasDot: () => false, onConfirm: () => {}, onClose: () => {} };
  for (const mode of ['pick', 'jump', 'bucket'] as const) {
    const html = renderToStaticMarkup(<PhoneCalendarSheet {...base} initial="2026-12-04" mode={mode} onWriteMonth={() => {}} />);
    assert.ok(html.includes('aria-label="지난달 보기"') && html.includes('aria-label="다음 달 보기"'), mode);
    const list = names(html);
    assert.equal(list.length, new Set(list).size, mode + ': every button has its own name');
  }
  const src = fs.readFileSync(path.join(__dirname, '../line/DateSheet.tsx'), 'utf8');
  assert.ok(src.includes('aria-label="지난달 보기"') && src.includes('aria-label="다음 달 보기"'));
  assert.ok(!src.includes('aria-label="다음 달"'));
});

test('DateSheet: 미리보기에서만 해·달 버튼과 다음 주·다음 달 칩, 둘 다 v4 parts에서 (첫 화면 크기 그대로)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../line/DateSheet.tsx'), 'utf8');
  assert.ok(src.includes("const YearMonthGrid = v4Part('YearMonthGrid');") && src.includes("const DateQuickChips = v4Part('DateQuickChips');"));
  assert.ok(!src.includes("from '../today/DatePick'"), 'DateSheet is on the first load: no static import of DatePick');
  assert.ok(src.includes("{preview && !dayOnly && <DateQuickChips today={today} keys={['next-week','next-month']}"));
  assert.ok(src.includes('{preview && ym ? <YearMonthGrid'));
});
