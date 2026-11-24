import test from 'node:test';
import assert from 'node:assert/strict';
import catalogJson from '../catalog-v62.json';
import type { CatalogItem } from '../catalog';
import { buildPlanView } from '../plan-view';
import { buildPreviewModel, type PreviewModel } from './model';
import {
  buildCsv, buildIcs, buildMemoText, buildNotionMarkdown, calendarMonths, calendarWeeks, csvCell, icsFold, memoPreview,
  monthGrid, notionPreview, tableModel, weekGrid, TENTATIVE_NOTE,
} from './export';

const catalog = catalogJson as CatalogItem[];
const TODAY = '2026-11-24';
const STAMP = '2026-11-24T03:04:05.678Z';

function modelOf(id: string): PreviewModel {
  const item = catalog.find((x) => x.id === id);
  assert.ok(item, id);
  return buildPreviewModel(buildPlanView(item.text, { today: TODAY, anchorDate: null, on: [], picks: {} }), TODAY);
}

const utf8 = (s: string) => Buffer.byteLength(s, 'utf8');
/** Unfolds an .ics (RFC 5545 3.1) into its logical lines. */
const unfold = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n');
function events(ics: string): string[][] {
  const out: string[][] = [];
  let cur: string[] | null = null;
  for (const line of unfold(ics)) {
    if (line === 'BEGIN:VEVENT') cur = [];
    else if (line === 'END:VEVENT') { out.push(cur!); cur = null; }
    else if (cur) cur.push(line);
  }
  return out;
}

test('C-01 calendar: months with their counts, December drawn as a band, agenda by period words', () => {
  const m = modelOf('C-01');
  const months = calendarMonths(m);
  assert.equal(months[0].label, '2026년 12월');
  assert.equal(months[0].sub, '일정 3건');
  assert.ok(months.some((o) => o.label === '2027년 1월' && o.sub === '일정 없음'));
  assert.equal(months[months.length - 1].label, '2027년 3월');

  const dec = monthGrid(m, { y: 2026, m: 12 });
  assert.equal(dec.title, '2026년 12월');
  assert.equal(dec.countText, '이 달 일정 3건');
  assert.deepEqual(dec.weekdays, ['월', '화', '수', '목', '금', '토', '일']);
  assert.equal(dec.cells.length % 7, 0);
  assert.equal(dec.cells[0].date, '2026-11-30', 'Monday first');
  const inDec = dec.cells.filter((c) => c.inMonth);
  assert.equal(inDec.length, 31);
  // The three 12월 tasks are one period: a band on every day, no dots.
  assert.ok(inDec.every((c) => c.band && c.points === 0 && c.has));
  assert.ok(inDec[0].band!.start && !inDec[0].band!.end);
  assert.ok(inDec[30].band!.end);
  // A band opens again at each Monday and closes each Sunday.
  for (const c of inDec) {
    const col = dec.cells.indexOf(c) % 7;
    if (col === 0) assert.ok(c.band!.start, c.date);
    if (col === 6) assert.ok(c.band!.end, c.date);
  }
  assert.equal(dec.agenda.length, 3);
  assert.ok(dec.agenda.every((a) => a.period && a.meta === '12/1~12/31 · 기간 안에'));

  // February has repeat dots (매일) and a period; a day never holds titles, only dots or "N개".
  const feb = monthGrid(m, { y: 2027, m: 2 });
  assert.ok(feb.cells.some((c) => c.inMonth && c.points > 0));
  assert.ok(feb.cells.every((c) => !('title' in c)));
  assert.equal(feb.countText, '이 달 일정 24건');
  assert.ok(feb.agenda.length <= 12);
  assert.match(feb.moreText, /^외 \d+건이 더 있어요\.$/);

  // Picking a day narrows the agenda to it.
  const day = feb.cells.find((c) => c.inMonth && c.points > 0)!;
  const picked = monthGrid(m, { y: 2027, m: 2 }, day.date);
  assert.ok(picked.agenda.length < feb.agenda.length + 1);
  assert.ok(picked.agenda.some((a) => a.meta.startsWith('2/' + Number(day.date.slice(8)) + '(')));
  assert.equal(m.hasTimed, false, 'no 주 시간표 switch for C-01');
});

test('a plan in order only is laid one a day from today and says so', () => {
  const m = modelOf('v6-move');
  assert.equal(m.tentative, true);
  const g = monthGrid(m);
  assert.equal(g.title, '2026년 11월');
  assert.equal(g.countText, '이 달 일정 7건');
  assert.equal(g.agenda[0].meta, '11/24(화) · 하루 종일');
  assert.ok(TENTATIVE_NOTE.includes('오늘부터 하루씩 임시로'));
  const months = calendarMonths(m);
  assert.deepEqual(months.map((o) => o.sub), ['이전 달', '일정 7건', '다음 달']);
  const ics = buildIcs(m, STAMP);
  assert.equal(events(ics).length, 7);
  assert.ok(unfold(ics).includes('DTSTART;VALUE=DATE:20261124'));
  assert.ok(unfold(ics).includes('DTSTART;VALUE=DATE:20261130'));
});

test('walk3 (주 3회, no days): one 매주 안에 week a week as stored, all-day weekly events, no time or alarm (v7.8)', () => {
  const m = modelOf('v6-walk3');
  assert.equal(m.occurrences.length, 6);
  assert.ok(m.occurrences.every((o) => o.period));
  assert.equal(m.hasTimed, false);
  const evs = events(buildIcs(m, STAMP));
  assert.equal(evs.length, 3);
  for (const ev of evs) {
    assert.ok(ev.includes('RRULE:FREQ=WEEKLY;COUNT=2'));
    assert.ok(ev.some((l) => l.startsWith('DTSTART;VALUE=DATE:')));
    assert.ok(!ev.some((l) => /시각|VALARM/.test(l)));
  }
  const mg = monthGrid(m, { y: 2026, m: 12 });
  assert.ok(mg.cells.filter((c) => c.inMonth && c.band).length >= 28, 'week bands across December');
});

test('talk: a week timetable with time bars inside the track', () => {
  const m = modelOf('v6-talk');
  assert.equal(m.hasTimed, true);
  const wk = weekGrid(m);
  assert.ok(wk.bars.flat().length >= 1);
  assert.ok(wk.hours.length >= 5);
  assert.ok(wk.bars.flat().every((b) => b.topRem >= 0 && b.topRem + b.heightRem <= wk.trackRem));
  assert.ok(calendarWeeks(m).length >= 4);
});

test('talk .ics: a TZID timed event with LOCATION and VALARM; CRLF, folded at 75 octets, stable UIDs', () => {
  const m = modelOf('v6-talk');
  const ics = buildIcs(m, STAMP);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF only');
  for (const raw of ics.split('\r\n')) assert.ok(utf8(raw) <= 75, raw);
  const lines = unfold(ics);
  assert.ok(lines.includes('X-WR-CALNAME:한 달 발표 준비'));
  assert.ok(lines.includes('X-WR-TIMEZONE:Asia/Seoul'));
  const evs = events(ics);
  const arrive = evs.find((ev) => ev.includes('SUMMARY:30분 전 도착해서 화면 연결 확인하기'))!;
  assert.ok(arrive);
  assert.ok(arrive.includes('DTSTART;TZID=Asia/Seoul:20261224T093000'));
  assert.ok(arrive.includes('DTEND;TZID=Asia/Seoul:20261224T100000'));
  assert.ok(arrive.includes('LOCATION:대강당'));
  assert.ok(arrive.includes('BEGIN:VALARM'));
  assert.ok(arrive.includes('TRIGGER:-PT30M'));
  assert.ok(evs.every((ev) => ev.includes('DTSTAMP:20261124T030405Z')));
  const uids = evs.map((ev) => ev.find((l) => l.startsWith('UID:'))!);
  assert.equal(new Set(uids).size, uids.length);
  assert.deepEqual(uids, events(buildIcs(m, STAMP)).map((ev) => ev.find((l) => l.startsWith('UID:'))!), 'same UIDs on a second build');
  // An all-day task is a DATE with the next day as its end.
  const first = evs.find((ev) => ev.includes('SUMMARY:발표 주제와 대상 청중 한 줄로 정하기'))!;
  assert.ok(first.includes('DTSTART;VALUE=DATE:20261124') && first.includes('DTEND;VALUE=DATE:20261125'));
});

test('period tasks span their days; 매년 plans repeat yearly', () => {
  const evs = events(buildIcs(modelOf('C-01'), STAMP));
  const dec = evs.find((ev) => ev.includes('SUMMARY:학교 홈페이지에서 입학 안내 보기'))!;
  assert.ok(dec.includes('DTSTART;VALUE=DATE:20261201') && dec.includes('DTEND;VALUE=DATE:20270101'));
  const car = events(buildIcs(modelOf('C-21'), STAMP));
  assert.ok(car.length > 0 && car.every((ev) => ev.includes('RRULE:FREQ=YEARLY')));
});

test('icsFold never splits a character and keeps short lines', () => {
  assert.equal(icsFold('SUMMARY:짧은 줄'), 'SUMMARY:짧은 줄');
  const long = 'DESCRIPTION:' + '가'.repeat(60);
  const folded = icsFold(long);
  for (const part of folded.split('\r\n')) assert.ok(utf8(part) <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});

test('csv: BOM, CRLF, empty columns dropped, ISO dates, 단계 column', () => {
  const csv = buildCsv(modelOf('C-01'));
  assert.ok(csv.startsWith('﻿'));
  const rows = csv.slice(1).split('\r\n');
  assert.equal(rows[0], '단계,할 일,날짜,준비물,메모');
  assert.equal(rows.length, 1 + 9 + 1);
  assert.equal(rows[rows.length - 1], '');
  assert.ok(rows[1].includes('2026-12-01~2026-12-31'));
  const walk = buildCsv(modelOf('v6-walk3')).slice(1).split('\r\n')[0];
  // 기록 종류 v3 (Codex 24g P2): 요일 없는 주 3회 counts the week, so its 목표 (3회) is a column.
  assert.equal(walk, '단계,할 일,날짜,목표,준비물,메모');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
});

test('table: phone shows 할 일 | 날짜, wide adds the non-empty columns; a shared phase date sits on the phase row', () => {
  const t = tableModel(modelOf('C-01'));
  assert.deepEqual(t.columns.filter((c) => !c.wideOnly).map((c) => c.label), ['할 일', '날짜']);
  assert.deepEqual(t.columns.filter((c) => c.wideOnly).map((c) => c.label), ['준비물', '메모']);
  const g = t.groups[0];
  assert.equal(g.title, '취학통지서·예비소집 챙기기');
  assert.equal(g.sharedDate, '12/1~12/31');
  for (const r of g.rows) {
    const date = r.cells.find((c) => c.key === 'date')!;
    assert.equal(date.text, '');
    assert.equal(date.sameAsPhase, true);
    assert.equal(date.ariaLabel, '12/1~12/31');
  }
  assert.equal(t.groups[2].sharedDate, '');
  assert.equal(t.hint, '총 9개 할 일 · 넓은 화면이나 표 파일(.csv)에는 모든 열이 나와요.');

  const talk = tableModel(modelOf('v6-talk'));
  assert.deepEqual(talk.columns.map((c) => c.label), ['할 일', '날짜', '시각', '목표', '장소', '준비물', '메모']);
  // An undated task in a dated plan shows a dash.
  const move = tableModel(modelOf('v6-move'));
  assert.ok(move.groups.every((g2) => g2.rows.every((r) => r.cells.find((c) => c.key === 'date')!.text === '—')));
});

test('memo: preview shows task lines only and ends with the 복사한 글 line; the copied text keeps everything', () => {
  const m = modelOf('C-01');
  const lines = memoPreview(m);
  assert.equal(lines[0].kind, 'head');
  assert.equal(lines[0].text, '■ 취학통지서·예비소집 챙기기 · 12/1~12/31');
  assert.equal(lines[1].text, '☐ 취학통지서 확인하고 예비소집 참석하기');
  assert.ok(!lines.some((l) => l.text.includes('초등학교 입학 준비')), 'no title line');
  const last = lines[lines.length - 1];
  assert.equal(last.kind, 'note');
  assert.match(last.text, /^복사한 글에는 준비물·메모 \d+줄과 제목·날짜도 들어가요\.$/);

  const text = buildMemoText(m);
  const tl = text.split('\n');
  assert.equal(tl[0], '[초등학교 입학 준비] (입학식 날짜: 2027-03-02 (화))');
  assert.ok(tl.includes('☐ 12/1~12/31 취학통지서 확인하고 예비소집 참석하기'));
  assert.ok(tl.includes('  · 준비물: 취학통지서, 배정 학교 안내 서류'));
  assert.ok(tl.includes('  · 확인: 횡단보도 신호 기다리는 위치 확인하기'));
  const n = Number(/메모 (\d+)줄/.exec(last.text)![1]);
  assert.equal(tl.filter((l) => l.startsWith('  · ')).length, n);

  const talk = buildMemoText(modelOf('v6-talk')).split('\n');
  assert.ok(talk.includes('☐ 12/21(월) 14:00~15:30 소리 내어 리허설하고 시간 재기'));
});

test('notion: # 제목, > 기준 날, ## 단계, - [ ] 할 일, indented details', () => {
  const md = buildNotionMarkdown(modelOf('C-01')).split('\n');
  assert.equal(md[0], '# 초등학교 입학 준비');
  assert.equal(md[1], '> 입학식 날짜: 2027-03-02 (화)');
  assert.equal(md[2], '');
  assert.equal(md[3], '## 취학통지서·예비소집 챙기기');
  assert.equal(md[4], '- [ ] 12/1~12/31 취학통지서 확인하고 예비소집 참석하기');
  assert.equal(md[5], '  - 준비물: 취학통지서, 배정 학교 안내 서류');
  assert.ok(md.includes('  - [ ] 횡단보도 신호 기다리는 위치 확인하기'));
  assert.equal(buildNotionMarkdown(modelOf('C-21')).split('\n')[1], '> 매년 달력');
  assert.equal(buildNotionMarkdown(modelOf('v6-move')).split('\n')[1], '> 순서만 있는 계획');
  const pv = notionPreview(modelOf('v6-talk'));
  assert.equal(pv.title, '한 달 발표 준비');
  const rehearsal = pv.groups.flatMap((g) => g.items).find((it) => it.title === '소리 내어 리허설하고 시간 재기')!;
  assert.equal(rehearsal.badge, '12/21(월) · 14:00~15:30');
});

test('every catalog example builds every shape and file without throwing', () => {
  assert.equal(catalog.length, 99);
  for (const item of catalog) {
    const m = buildPreviewModel(buildPlanView(item.text, { today: TODAY, anchorDate: null, on: [], picks: {} }), TODAY);
    const memo = buildMemoText(m);
    const md = buildNotionMarkdown(m);
    const ics = buildIcs(m, STAMP);
    const csv = buildCsv(m);
    assert.ok(memo.length && md.startsWith('# '), item.id);
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'), item.id);
    for (const raw of ics.split('\r\n')) assert.ok(utf8(raw) <= 75, item.id + ': ' + raw);
    assert.equal(events(ics).length, m.items.length, item.id + ' one event per task');
    assert.ok(csv.startsWith('﻿'), item.id);
    assert.equal(csv.slice(1).split('\r\n').length, m.items.length + 2, item.id);
    monthGrid(m);
    calendarMonths(m);
    tableModel(m);
    memoPreview(m);
    notionPreview(m);
    if (m.hasTimed) { weekGrid(m); calendarWeeks(m); }
  }
});
