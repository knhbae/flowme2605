// 따라 하기 고리 A (REQ-v1 v1.2.3 순서 1·4·5) screens: with every switch off nothing on the receiving page, the send sheet or
// the finish bar differs; with (d)+(e) on, someone else's line never shows without its 신고 button. Synthetic names only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicNotes } from '../../../../lib/flow/task-unit/flow/loopa';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { flow as baseFlow, loadPublicV14Page } from '../flow-public/ext-s1-fixture';

const { PublicV14Page } = loadPublicV14Page();
const req = createRequire(__filename);
const { FlowSendSheet } = req('../flows/FlowSendSheet') as typeof import('../flows/FlowSendSheet');
const { FlowContext } = req('../flows/FlowContext') as typeof import('../flows/FlowContext');

const TODAY = '2026-12-12';
// The maker filled all three (as a Flow sent with (a) on would carry them) — and the page must still look as next26 while off.
const flow: FlowPublicV14 = {
  ...baseFlow, authorLabel: '소라', source: { kind: 'mine', label: '', url: 'https://www.youtube.com/@sora-synthetic' },
  page: { check: '', warn: '첫 주 장소 예약이 제일 급해요', where: '', left: '', checkedOn: null, cover: null },
};
const notes = (count: number | null): PublicNotes => ({
  notes: 2,
  steps: [{ id: 's-venue', total: 2, notes: [{ id: '00000000-0000-4000-8000-00000000a001', month: '2026-12', body: '평일 저녁이 비어 있었어요' },
    { id: '00000000-0000-4000-8000-00000000a002', month: '2026-11', folded: true }] }],
  people: { any: true, count, finished: null },
});
const render = (props: Partial<Parameters<typeof PublicV14Page>[0]> = {}) =>
  renderToStaticMarkup(React.createElement(PublicV14Page, { flow, today: TODAY, userAgent: 'Mozilla/5.0 (iPhone)', ...props })).replace(/<!-- -->/g, '');

test('off (the default): the page is the same as with every loopa switch passed off, and shows nothing new', () => {
  const plain = render();
  assert.equal(plain, render({ loopa: { creator: false, notes: false, initialNotes: notes(7) } }), 'the switches off change nothing');
  assert.doesNotMatch(plain, /data-loopa/);
  assert.doesNotMatch(plain, /평일 저녁이 비어 있었어요/, "someone else's line never shows while FLOW_NOTES_PUBLIC is off");
  assert.doesNotMatch(plain, /먼저 알아 둘 점|첫 주 장소 예약/, 'page.warn stays unseen');
  assert.doesNotMatch(plain, /따라 하는 사람|신고/);
  // As next26: the name in the meta line, the source link with its old rel.
  assert.match(plain, /data-v14-summary="">소라 · /);
  assert.match(plain, /rel="noopener noreferrer"[^>]*>원문 ↗/);
});

test('(d)+(e) on: every line carries its 신고 button; a folded line shows no words; the foot has 신고 and 무엇이 공개되나', () => {
  const html = render({ loopa: { notes: true, initialNotes: notes(7), signed: null } });
  const li = html.slice(html.indexOf('data-loopa-note="00000000-0000-4000-8000-00000000a001"'));
  assert.match(li.slice(0, 600), /평일 저녁이 비어 있었어요[\s\S]*12월[\s\S]*data-loopa-report="00000000-0000-4000-8000-00000000a001"/);
  assert.equal((html.match(/data-loopa-note="/g) ?? []).length, 1, 'the open line only');
  assert.doesNotMatch(html, /data-loopa-more|00000000a002/, 'a folded line is left out and not counted (Gemini 12/12)');
  assert.match(html, /data-loopa-report-flow="">이 Flow 신고/);
  assert.equal(html.split('문제 있는 후기 알리기').length, 2);
  assert.match(html, /data-loopa-what="">무엇이 공개되나요\?/);
  assert.match(html, /data-loopa-people="">따라 하는 사람 7명</);
  assert.doesNotMatch(html, /data-loopa-op-hide/, 'not an operator: no 숨기기');
  assert.doesNotMatch(html, /data-loopa-creator/, '(a) has its own switch');
  // Every line drawn has a 신고 button right with it (no line without 신고).
  for (const li of html.split('<li class="note"').slice(1).map(s => s.slice(0, s.indexOf('</li>')))) {
    const id = /data-loopa-note="([^"]+)"/.exec(li)?.[1];
    if (!/noteFolded/.test(li)) assert.ok(li.includes(`data-loopa-report="${id}"`), 'line ' + id + ' has no 신고');
  }
});

test('sent Flow links to all visible reviews, not only the past week', () => {
  const { SentCounts } = req('../sent-list/SentListPanel') as typeof import('../sent-list/SentListPanel');
  const stats = { people: 1, finished: 0, calendar: 0, notes: 3, notesWeek: 1 };
  const html = renderToStaticMarkup(<SentCounts stats={stats} href="/f/example" />);
  assert.match(html, /따라 하는 사람 1명/);
  assert.match(html, /href="\/f\/example#reviews"[^>]*>후기 3개/);
  assert.doesNotMatch(renderToStaticMarkup(<SentCounts stats={stats} />), /href=/, 'withdrawn link');
  assert.match(renderToStaticMarkup(<SentCounts stats={{ ...stats, notes: 0 }} href="/f/example" />), /후기 0개/);
});

for (const unavailable of [false, true]) test(unavailable
  ? 'a failed stats refresh after hide and restore keeps the current maker controls'
  : 'maker hide and restore refresh the owner stats without remounting the page', async () => {
  const { usePageLoop } = req('./PageLoop') as typeof import('./PageLoop');
  let count = 1, reads = 0;
  const signed: import('./notes-client').FlowNotesCall = async r => {
    if (r.kind === 'stats' && ++reads > 1 && unavailable) return { ok: false, reason: 'unavailable' };
    if (r.kind === 'stats') return { ok: true, people: 2, finished: 1, notes: count, notesWeek: count };
    if (r.kind === 'maker.hide') count = r.hide ? 0 : 1;
    return { ok: true, notes: [] };
  };
  const props = { on: true, makerOn: true, flowId: flow.flowId, signed, anon: async () => ({ ok: true, ...notes(null) }) };
  // Persist hook state and run effects only when their dependencies change.
  const react = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const slots: unknown[] = [];
  const renderLoop = () => {
    const previous = react.H;
    let index = 0;
    const slot = (initial: unknown) => {
      const i = index++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (next: unknown) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    };
    react.H = {
      useState: slot, useMemo: (fn: () => unknown) => slot(fn())[0], useCallback: (fn: unknown) => fn,
      useEffect: (fn: () => void, deps: unknown[]) => {
        const prior = slots[index] as unknown[] | undefined;
        slots[index++] = deps;
        if (!prior || deps.some((d,i) => d !== prior[i])) fn();
      },
    };
    try { return usePageLoop(props); } finally { react.H = previous; }
  };
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  renderLoop(); await flush();
  for (const hide of [true, false]) {
    assert.equal(await renderLoop().makerHide('note', hide), true);
    renderLoop(); await flush();
    assert.equal(renderLoop().maker, true);
    assert.equal(renderLoop().stats?.notesWeek, hide && !unavailable ? 0 : 1);
  }
  assert.equal(reads, 3);
});

test('(d) people: 5 or fewer shows no number on the page', () => {
  const html = render({ loopa: { notes: true, initialNotes: notes(null), signed: null } });
  assert.doesNotMatch(html, /data-loopa-people/);
  assert.match(html, /평일 저녁이 비어 있었어요/);
});

test('(d) a line folded by a report is left out for everyone else: no words, no month, no trace (Gemini 12/12)', () => {
  const folded: PublicNotes = { ...notes(null), steps: [{ id: 's-venue', total: 1, notes: [{ id: '00000000-0000-4000-8000-00000000a002', month: '2026-11', folded: true }] }] };
  const html = render({ loopa: { notes: true, initialNotes: folded, signed: null } });
  assert.doesNotMatch(html, /data-loopa-step-notes|가렸어요|11월/);
  assert.doesNotMatch(html, /data-loopa-report="00000000-0000-4000-8000-00000000a002"/, 'nothing to report again');
});

test('(a) on: "만든 사람 소라 · 유튜브 ↗" with nofollow ugc, the caution line, and the name leaves the meta line', () => {
  const html = render({ loopa: { creator: true } });
  assert.match(html, /data-loopa-creator="">만든 사람 <b>소라<\/b> · <a href="https:\/\/www.youtube.com\/@sora-synthetic" target="_blank" rel="nofollow ugc noopener"/);
  assert.match(html, />유튜브 ↗<\/a>/);
  assert.match(html, /data-loopa-warn="">먼저 알아 둘 점: 첫 주 장소 예약이 제일 급해요/);
  assert.doesNotMatch(html, /data-v14-summary="">소라/);
  assert.doesNotMatch(html, />원문 ↗/, 'the channel is not drawn twice');
  // All three empty: the same page as off.
  const empty = { ...flow, authorLabel: '', source: { kind: 'mine' as const, label: '', url: '' }, page: null };
  assert.equal(render({ flow: empty, loopa: { creator: true } }), render({ flow: empty }));
});

// ───────── the send sheet (a) ─────────
const F = 'folder-loopa-0001';
const sendTask = (id: string, title: string, date: string) => ({ id, folder_id: F, parent_id: null, title, memo: null, sort_key: id, do_unit: 'day' as const,
  do_date: date, do_time: null, due_date: null, deleted_at: null, own_values: {}, repeat_from: null });
const sheet = (creator?: boolean, flows: unknown[] = []) => renderToStaticMarkup(
  React.createElement(FlowContext.Provider, { value: { state: { flows } } as never },
    React.createElement(FlowSendSheet, { folder: { id: F, title: '제주 3박 4일', ext: {} }, tasks: [sendTask('j1', '공항 수속', '2026-12-12'), sendTask('j2', '우도 배편', '2026-12-13')],
      close: () => {}, ...(creator === undefined ? {} : { creator }) })),
).replace(/<!-- -->/g, '');

test('the send sheet: only the nickname is filled. The other two suggestions each have a 쓰기 button', () => {
  const off = sheet();
  assert.equal(off, sheet(false));
  assert.doesNotMatch(off, /data-loopa/);
  const last = [{ link: true, published: { authorLabel: '소라', source: { kind: 'mine', url: 'https://example.org/sora' }, page: { warn: '물 많이' }, publishedAt: '2026-12-10T00:00:00Z' } }];
  const on = sheet(true, last);
  assert.match(on, /data-loopa-creator-fields=""/);
  assert.match(on, /value="소라"[^>]*data-loopa-name=""|data-loopa-name=""[^>]*value="소라"|aria-label="별명"[^>]*value="소라"/);
  assert.doesNotMatch(on, /value="https:\/\/example.org\/sora"|value="물 많이"/);
  for (const key of ['channel', 'warn']) assert.match(on, new RegExp('data-loopa-use="' + key + '"[^>]*>쓰기<'));
  assert.match(on, /별명·채널·주의할 점은 링크를 연 누구나 봐요\./);
});

test('the month marks only an older public review; folded and current reviews do not get the label', () => {
  const initialNotes = notes(null);
  initialNotes.steps[0].notes[0].earlierVersion = true;
  assert.match(render({ loopa: { notes: true, initialNotes } }), /12월 · 앞 판 기록/);
  initialNotes.steps[0].notes[0].earlierVersion = false;
  assert.doesNotMatch(render({ loopa: { notes: true, initialNotes } }), /앞 판/);
});
