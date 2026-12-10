// 바깥 연결 1단계 v1.2 (SCENARIOS-v1 v1.2, 12/10 사용자 "추천대로 ㄱ"): 고르는 건 링크에서 로그인 없이(줄·단계 빼기, 기준 날),
// 쓰는 건 FlowMe에서. 맞춘 내용은 주소 '#' 뒤에만. Synthetic fixtures only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  cleanPublicUrl,
  fitOffSets,
  fitPositions,
  phoneUserAgent,
  publicReturnPlace,
  PUBLIC_RETURN_KEY,
  PUBLIC_RETURN_MS,
  readPublicFit,
  readPublicReturn,
  rememberPublicReturn,
  writePublicFit,
} from '../../../../lib/flow/task-unit/flow/public-fit';
import { buildPublicV14Calendar, buildPublicV14View, publicV14HashDate } from '../../../../lib/flow/task-unit/flow/public-v14';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { descriptions, flow, FLOW_ID, loadPublicV14Page, PLAN_URL, step } from './ext-s1-fixture';

const { PublicV14Page, buildV14ImportHandoff, writeFitHash } = loadPublicV14Page();
const TODAY = '2026-12-10';
const KAKAO = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 KAKAOTALK 10.9.0';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 이사: 단계 둘(짐 싸기, 이사 뒤) + 묶음 없는 줄 하나. 5 lines.
const move: FlowPublicV14 = {
  ...flow,
  title: '이사 준비',
  anchors: [{ key: 'm1', label: '이삿날' }],
  sections: [{ key: 'pack', label: '짐 싸기', anchorKey: null }, { key: 'after', label: '이사 뒤', anchorKey: null }],
  steps: [
    step('a-van', '이사 업체 고르기', -30),
    step('a-box', '박스 구하기', -14, { sectionKey: 'pack' }),
    step('a-book', '책 싸기', -7, { sectionKey: 'pack' }),
    step('a-pet', '반려동물 맡기기', -1),
    step('a-addr', '전입신고', 7, { sectionKey: 'after' }),
  ],
};
const render = (props: Record<string, unknown>) =>
  renderToStaticMarkup(React.createElement(PublicV14Page, { flow: move, today: TODAY, userAgent: PHONE, ...props })).replace(/<!-- -->/g, '');

test('맞춘 내용은 주소 # 뒤 한 곳: d·off·c·i를 읽고 쓰며, 모르는 키나 잘못된 값이면 우리 해시가 아니다', () => {
  assert.deepEqual(readPublicFit('#d=2027-02-27&off=3.7.9.s2'), { dates: ['2027-02-27'], ver: null, off: [3, 7, 9], offSections: [2], count: null, resume: false });
  assert.deepEqual(readPublicFit('#off=s1.4.4&c=8&i=1&v=0a1b2c3d'), { dates: [], ver: '0a1b2c3d', off: [4], offSections: [1], count: 8, resume: true });
  // Codex 5f749037 FIX 2: one date per independent 기준 날, '_' for one not picked
  assert.deepEqual(readPublicFit('#d=_.2027-03-10')?.dates, [null, '2027-03-10']);
  assert.equal(writePublicFit({ dates: ['2027-02-27', null, null], ver: null, off: [], offSections: [], count: null, resume: false }), '#d=2027-02-27');
  assert.equal(writePublicFit({ dates: [null, '2027-03-10'], ver: 'abcdef01', off: [], offSections: [], count: null, resume: false }), '#d=_.2027-03-10&v=abcdef01');
  assert.equal(writePublicFit({ dates: [], ver: 'abcdef01', off: [], offSections: [], count: null, resume: false }), '', 'v never goes alone');
  for (const bad of ['', '#', '#d=2027-02-30', '#d=2027-03-14._', '#d=_', '#d=2027-01-01.2027-01-02.2027-01-03.2027-01-04', '#v=ABCDEF01', '#v=1234', '#d=2027-03-14&v=0a1b2c3d&v=0a1b2c3d', '#d=2027-03-14&x=1', '#off=', '#off=0', '#off=a', '#c=0', '#i=2', '#d=2027-03-14&d=2027-03-15', '#section-2', '#flowme/flow/x'])
    assert.equal(readPublicFit(bad), null, bad);
  assert.equal(writePublicFit({ dates: ['2027-02-27'], ver: '0a1b2c3d', off: [9, 3], offSections: [2], count: 8, resume: true }), '#d=2027-02-27&off=3.9.s2&c=8&i=1&v=0a1b2c3d');
  assert.equal(writePublicFit({ dates: [], ver: null, off: [], offSections: [], count: null, resume: false }), '');
  // The old one-date hash still reads, and a date with lines left out still fills the 기준 날.
  assert.deepEqual(publicV14HashDate('#d=2027-03-14', flow), { key: 'm1', date: '2027-03-14' });
  assert.deepEqual(publicV14HashDate('#d=2027-03-14&off=2', flow), { key: 'm1', date: '2027-03-14' });
  // Positions ↔ ids: a 단계 left out whole takes its lines with it and is written once as s<n>.
  const sets = fitOffSets(move, { off: [4], offSections: [1] });
  assert.deepEqual([...sets.steps].sort(), ['a-book', 'a-box', 'a-pet']);
  assert.deepEqual([...sets.sections], ['pack']);
  assert.deepEqual(fitPositions(move, sets.steps, sets.sections), { off: [4], offSections: [1] });
  assert.deepEqual(fitOffSets(move, { off: [99], offSections: [9] }).steps.size, 0);
});

test('수락 기준 1: 줄을 빼면 캘린더 파일·가져오기에서 빠지고, 화면의 "N개를 넣어요"가 파일 일정 수와 같다', () => {
  const off = { steps: new Set(['a-pet']), sections: new Set(['pack']) };
  const dates = { m1: '2027-02-27' };
  const cal = buildPublicV14Calendar(move, dates, TODAY, { planUrl: PLAN_URL, off });
  assert.equal(cal.eventCount, 2);
  assert.equal(cal.omittedOff, 3);
  const titles = descriptions(cal.text).length;
  assert.equal(titles, 2);
  assert.ok(!cal.text.includes('박스 구하기') && !cal.text.includes('반려동물'));
  // Each memo's link carries the date, the lines left out and how many events the file holds.
  for (const memo of descriptions(cal.text)) assert.equal(memo.split('\n')[1], PLAN_URL + '#d=2027-02-27&off=4.s1&c=2&v=00000000');
  // Import takes only the lines still in.
  const handoff = buildV14ImportHandoff(move, dates, TODAY, undefined, off);
  assert.deepEqual(handoff.choice.selected, ['a-van', 'a-addr']);
  const view = buildPublicV14View(move, dates, TODAY, off);
  assert.equal(view.summary.offCount, 3);
  assert.equal(view.groups.find(g => g.key === 'pack')?.off, true);

  const html = render({ initialHash: '#d=2027-02-27&off=4.s1' });
  assert.ok(html.includes('할 일 5개 중 2개를 넣어요 · 3개 뺌'), 'count line');
  assert.ok(html.includes('내 캘린더에 넣기 · 2개'), 'button count');
  assert.match(html, /data-v14-section-off="1"/);
  // v1.3: a check per line and per 단계 title, all checked at first; unchecked lines stay on the page, dimmed.
  const box = (attr: string) => (html.match(new RegExp(`<input[^>]*${attr}[^>]*>`)) ?? [''])[0];
  assert.ok(box('data-v14-step-check="a-pet"') && !box('data-v14-step-check="a-pet"').includes('checked'));
  assert.ok(box('data-v14-section-check="pack"') && !box('data-v14-section-check="pack"').includes('checked'));
  assert.ok(!box('data-v14-step-check="a-box"').includes('checked'), 'a line inside an unchecked 단계 is unchecked');
  assert.ok(box('data-v14-step-check="a-van"').includes('checked=""'));
  assert.ok(box('data-v14-section-check="after"').includes('checked=""'));
  assert.match(html, /data-v14-step-off="1"[^>]*data-v14-step="a-pet"/);
  assert.match(html, /data-v14-step-off="1"[^>]*data-v14-step="a-box"/);
  // No ✕, no 통째로 빼기, no 되살리기 links any more.
  assert.doesNotMatch(html, /data-v14-(step|section)-(x|restore)=|단계 통째로 빼기|되살리기/);
  // Past lines count too: on 2/1 the 업체 line (1/28) is past.
  const later = render({ initialHash: '#d=2027-02-27&off=4.s1', today: '2027-02-01' });
  assert.ok(later.includes('할 일 5개 중 1개를 넣어요 · 3개 뺌 · 지난 1개 뺌'));
});

test('수락 기준 3: [링크 복사]는 # 뒤를 뗀 주소, [주소 복사](다른 브라우저로 옮기기)만 맞춘 주소', () => {
  assert.equal(cleanPublicUrl('https://alpha.wikiplans.com/f/' + FLOW_ID + '#d=2027-02-27&off=3'), 'https://alpha.wikiplans.com/f/' + FLOW_ID);
  assert.equal(cleanPublicUrl(PLAN_URL), PLAN_URL);
  const html = render({ initialHash: '#d=2027-02-27&off=4' });
  assert.match(html, /data-v14-copy-link=""/);
  assert.match(html, /data-v14-copy-address=""/);
  const src = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  assert.match(src, /async function handleCopyLink\(\) \{\s*const ok = await copyText\(cleanPublicUrl\(window\.location\.href\)\);/);
  assert.match(src, /async function handleCopyAddress\(\) \{\s*const ok = await copyText\(window\.location\.href\);/);
});

test('수락 기준 3·F3: 메모 링크로 다시 오면 맨 위에 넣었던 날짜와 뺀 수가 보이고 주 버튼이 [FlowMe로 가져오기]', () => {
  const html = render({ initialHash: '#d=2027-02-27&off=4&c=4' });
  assert.ok(html.includes('2/27 토 기준, 1개 빼고 일정 4개를 넣었던 계획이에요.'), html.slice(html.indexOf('data-v14-returned'), html.indexOf('data-v14-returned') + 200));
  assert.match(html, /data-v14-returned-date=""/);
  assert.ok(html.indexOf('data-v14-import-btn') < html.indexOf('data-v14-ics-btn'), 'FlowMe first');
  assert.match(html, /class="btn btnP btnW"[^>]*data-v14-import-btn/);
  assert.doesNotMatch(html, /data-v14-returned-moved/);
  // The 기준 날 changed (S6): the old events stay in the calendar; say so.
  const moved = render({ initialHash: '#d=2027-02-27&off=4&c=4', initialDates: { m1: '2027-03-06' } });
  assert.ok(moved.includes('캘린더에 있는 2/27 토 기준 일정 4개는 그대로 있어요.'));
  // Nowhere does the page promise that taking the file again changes the old events.
  assert.doesNotMatch(moved, /옛 일정이 바뀌|바뀐 날짜로 고쳐져/);
});

test('버튼 순서: 처음 온 폰은 캘린더가 앞, PC는 FlowMe가 앞, 쓰는 맞추기(F7)는 FlowMe 안내를 띄운다', () => {
  const phone = render({});
  assert.ok(phone.indexOf('data-v14-ics-btn') < phone.indexOf('data-v14-import-btn'));
  assert.match(phone, /class="btn btnP btnW"[^>]*data-v14-ics-btn/);
  const pc = render({ userAgent: PC });
  assert.ok(pc.indexOf('data-v14-import-btn') < pc.indexOf('data-v14-ics-btn'));
  assert.equal(phoneUserAgent(PC), false);
  assert.equal(phoneUserAgent(PHONE), true);
  assert.equal(phoneUserAgent(KAKAO), true);
  assert.match(phone, /data-v14-write="add"[^>]*>\+ 할 일 더하기/);
  assert.match(phone, /data-v14-write="edit"[^>]*>고쳐 쓰기·하루 개수/);
  const src = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  assert.match(src, /const flowFirst = writeAsked \|\| returned !== null \|\| \(pc && !askInfo\);/);
  assert.match(src, /이건 FlowMe에서 돼요\. 지금까지 맞춘 건 그대로 가져가요\./);
  // v1.3: the note also offers the calendar as fitted now, writing later.
  assert.match(src, /지금 맞춘 대로 캘린더에 넣고, 고쳐 쓰기는 나중에 해도 돼요\./);
  assert.match(src, /data-v14-write-calendar=""\s*onClick=\{handleDownloadIcs\}/);
  // Checking one line back inside an unchecked 단계 opens the 단계 and keeps its other lines out.
  assert.match(src, /if \(key && sections\.has\(key\)\) \{[\s\S]{0,200}sections\.delete\(key\);\s*for \(const st of previewFlow\.steps\) if \(st\.sectionKey === key\) steps\.add\(st\.id\);\s*steps\.delete\(id\);/);
});

test('F1: 앱 안 브라우저에서 [FlowMe로 가져오기]는 로그인 시트 대신 "여기선 로그인이 안 돼요"와 다른 브라우저로 열기', () => {
  const kakao = render({ userAgent: KAKAO, initialSheet: 'elsewhere' });
  assert.match(kakao, /data-v14-elsewhere-sheet="kakaotalk"/);
  assert.ok(kakao.includes('여기선 로그인이 안 돼요'));
  assert.ok(kakao.includes('오른쪽 위 ⋯ → 다른 브라우저로 열기를 눌러 주세요.'));
  assert.match(kakao, /data-v14-elsewhere-copy=""/);
  assert.doesNotMatch(kakao, /data-v14-login-sheet/);
  const src = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  assert.match(src, /if \(!owner && inApp\) \{\s*writeFitHash\(previewFlow, anchorDates, off, \{ count: returned\?\.count \?\? null, resume: true \}\);\s*setSheet\('elsewhere'\);/);
  // The other browser opens with 'i=1' and continues into FlowMe: the login sheet (or the in-app note again).
  const chrome = render({ initialHash: '#d=2027-02-27&off=4&i=1' });
  assert.match(chrome, /data-v14-login-sheet=""/);
  const again = render({ userAgent: KAKAO, initialHash: '#d=2027-02-27&i=1' });
  assert.match(again, /data-v14-elsewhere-sheet="kakaotalk"/);
});

test('F2: 로그인은 같은 탭에서, 돌아올 곳(/f 주소 + 맞춘 해시 + i=1)은 이 탭 저장소에 30분, 한 번만', () => {
  const html = render({ initialSheet: 'login' });
  assert.match(html, /href="\/alpha\/login"[^>]*data-v14-login-link=""/);
  assert.doesNotMatch(html, /target="_blank"[^>]*data-v14-login-link/);
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const place = '/f/' + FLOW_ID + '#d=2027-02-27&off=4.s1&i=1';
  assert.equal(rememberPublicReturn(storage, place, 1000), true);
  assert.equal(readPublicReturn(storage, 2000, false), place, 'peek');
  assert.equal(readPublicReturn(storage, 2000, true), place, 'take');
  assert.equal(readPublicReturn(storage, 3000, true), null, 'once');
  rememberPublicReturn(storage, place, 1000);
  assert.equal(readPublicReturn(storage, 1000 + PUBLIC_RETURN_MS + 1, true), null, 'too old');
  for (const bad of ['/alpha', 'https://evil.example/f/x', '/f/x/../../alpha', '/f/' + FLOW_ID + '#x=1', '//evil.example/f/x', '/f/' + FLOW_ID + '#d=2027-02-27&i=1&off=4'])
    assert.equal(publicReturnPlace(bad), false, bad);
  assert.equal(rememberPublicReturn(storage, '/alpha/app', 1000), false);
  assert.equal(store.has(PUBLIC_RETURN_KEY), false);
  assert.equal(publicReturnPlace('/alpha/f/' + FLOW_ID), true);
  // The sign-in lands there: peeked on /alpha/login, taken on the callback, never over a recovery or a program place.
  const panel = fs.readFileSync(path.join(__dirname, '../../integrated-poc/AlphaAuthPanel.tsx'), 'utf8');
  assert.match(panel, /if\(loginOnly&&!callback\)\{const back=readPublicReturn\(tabStorage\(\),Date\.now\(\),false\);if\(back\)landing\.current=back;\}/);
  assert.match(panel, /const publicBack=readPublicReturn\(tabStorage\(\),Date\.now\(\),true\);\s*if\(loginOnly&&!place&&publicBack&&!outcome\.recovery\)landing\.current=publicBack;/);
  // Back on the page signed in, the login sheet turns into the import sheet (same date and lines from the hash).
  const src = fs.readFileSync(path.join(__dirname, 'PublicV14Page.tsx'), 'utf8');
  assert.match(src, /if \(owner && sheet === 'login'\) setSheet\('import'\);/);
  // Codex 5f749037 FIX 1 + 부탁 링크: the way back keeps `?version=` and the ask mark, nothing else of the query.
  assert.match(src, /rememberPublicReturnInTab\(window\.location\.pathname \+ publicPlaceQuery\(window\.location\.search, !!askInfo\) \+ fitHashWith\(\{ resume: true \}\)\);/);
});

test('주소 쓰기: 빼기·날짜가 바뀌면 # 뒤를 새로 쓰고(기록 추가 없음), 메모 링크의 c는 남긴다', () => {
  const calls: string[] = [];
  const fake = (hash: string) => ({
    location: { hash, pathname: '/f/' + FLOW_ID, search: '' },
    history: { state: null, replaceState: (_s: unknown, _u: string, url?: string | URL | null) => { calls.push(String(url)); } },
  });
  writeFitHash(move, { m1: '2027-02-27' }, { steps: new Set(['a-pet']), sections: new Set(['pack']) }, { count: 4 }, fake('#d=2027-02-27&c=4'));
  assert.equal(calls.pop(), '/f/' + FLOW_ID + '#d=2027-02-27&off=4.s1&c=4&v=00000000');
  writeFitHash(move, { m1: null }, { steps: new Set(), sections: new Set() }, {}, fake('#d=2027-02-27&off=4'));
  assert.equal(calls.pop(), '/f/' + FLOW_ID);
  writeFitHash(move, { m1: null }, { steps: new Set(), sections: new Set() }, {}, fake('#section-2'));
  assert.equal(calls.length, 0);
});
