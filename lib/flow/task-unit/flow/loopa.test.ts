// 따라 하기 고리 A (REQ-v1 v1.2.3 순서 1·4·5): switches off by default, the assumptions in one place, and the shared rules.
// Synthetic names and links only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FLOW_NOTES_PUBLIC, FLOW_NOTES_WRITE, LOOPA_ASSUME, LOOPA_CREATOR, channelPlace, channelUrl, creatorLine, flowStepOf, hasPii,
  appendReviewPage, creatorSuggestions, lastCreatorFields, notesPublicOn, ownerLine, peopleLine, piiPieces, readPublicNotes, stripPii, withCreator,
} from './loopa';
import { cleanSource } from './source';

test('every new switch is off, and the public switch is never on without the write switch', () => {
  assert.equal(LOOPA_CREATOR, false);
  assert.equal(FLOW_NOTES_WRITE, false);
  assert.equal(FLOW_NOTES_PUBLIC, false);
  assert.equal(notesPublicOn(), false);
  assert.equal(notesPublicOn(false, true), false, 'public alone opens nothing');
  assert.equal(notesPublicOn(true, true), true);
});

test('★9~★13 are assumed as recommended, in one object', () => {
  assert.deepEqual(LOOPA_ASSUME, {
    followCountedByDefault: true, outsideAi: true, hideByOperatorOnly: false, editedVersionSameAddress: true, earlierVersionNotesShow: true,
  });
});

test('(a) the maker line: name and channel, only one, https only, place read from the address', () => {
  assert.equal(channelPlace('https://www.youtube.com/@sora'), '유튜브');
  assert.equal(channelPlace('https://youtu.be/abc'), '유튜브');
  assert.equal(channelPlace('https://instagram.com/sora'), '인스타그램');
  assert.equal(channelPlace('https://m.blog.naver.com/sora'), '네이버 블로그');
  assert.equal(channelPlace('https://sora.tistory.com/1'), '티스토리');
  assert.equal(channelPlace('https://example.org/x'), 'example.org');
  assert.equal(channelUrl('http://example.org'), null, 'http is not taken');
  assert.equal(channelUrl('javascript:alert(1)'), null);
  assert.equal(channelUrl('https://a:b@example.org'), null);
  assert.deepEqual(creatorLine({ authorLabel: '소라', source: { kind: 'mine', url: 'https://www.youtube.com/@sora' } }),
    { name: '소라', channel: { url: 'https://www.youtube.com/@sora', place: '유튜브' } });
  assert.deepEqual(creatorLine({ authorLabel: '소라', source: { kind: 'mine', url: '' } }), { name: '소라', channel: null });
  assert.deepEqual(creatorLine({ authorLabel: '', source: { kind: 'mine', url: 'https://example.org/c' } }),
    { name: '', channel: { url: 'https://example.org/c', place: 'example.org' } });
  assert.equal(creatorLine({ authorLabel: '', source: { kind: 'mine', url: '' } }), null, 'both empty: the page as it was');
  assert.equal(creatorLine({ authorLabel: '', source: { kind: 'official', url: 'https://example.org' } }), null, 'another source kind is not a channel');
});

test('(a) withCreator: all empty leaves the draft as it is; values go to authorLabel, source, page.warn', () => {
  const draft = { title: 't', summary: '', authorLabel: '', source: { kind: 'mine' as const, label: '', url: '' }, anchor: 'first' as const, steps: [] };
  assert.equal(withCreator(draft, { name: ' ', channel: '', warn: '' }), draft);
  const out = withCreator(draft, { name: '소라', channel: 'https://www.youtube.com/@sora', warn: '3주차가 가장 힘들어요' });
  assert.equal(out.authorLabel, '소라');
  assert.deepEqual(out.source, { kind: 'mine', label: '', url: 'https://www.youtube.com/@sora' });
  assert.equal((out as { page?: { warn: string } }).page?.warn, '3주차가 가장 힘들어요');
  assert.equal(withCreator(draft, { name: '', channel: 'http://x.org', warn: '' }), draft, 'a refused address is nothing');
  assert.equal(withCreator(draft, { name: '가'.repeat(30), channel: '', warn: '' }).authorLabel.length, 20);
});

test('(a) only the last nickname fills a new send. Suggestions require an explicit choice', () => {
  const flows = [
    { link: true as const, published: { authorLabel: '옛 이름', source: { kind: 'mine', url: '' }, page: null, publishedAt: '2026-12-01T00:00:00Z' } },
    { link: true as const, published: { authorLabel: '소라', source: { kind: 'mine', url: 'https://example.org/c' }, page: { warn: '물 많이' }, publishedAt: '2026-12-10T00:00:00Z' } },
    { published: { authorLabel: '링크 아님', source: { kind: 'mine', url: '' }, page: null, publishedAt: '2026-12-11T00:00:00Z' } },
  ];
  assert.deepEqual(lastCreatorFields(flows), { name: '소라', channel: '', warn: '' });
  assert.deepEqual(creatorSuggestions(flows), { name: '소라', channel: 'https://example.org/c', warn: '물 많이' });
  assert.equal(creatorSuggestions(flows, '본문 https://shop.example.org/x). 다음 줄').channel, 'https://shop.example.org/x');
  assert.equal(creatorSuggestions([], 'http://example.org/').channel, '');
  assert.equal(channelUrl('https://example.org/ https://example.org/two'), null);
  assert.deepEqual(lastCreatorFields(undefined), { name: '', channel: '', warn: '' });
});

test('(a) never treat an official or licensed source as the sender’s channel', () => {
  for (const kind of ['official', 'permission'] as const) {
    const draft = { source: { kind, label: '원저자', url: 'https://example.org/book' }, authorLabel: '글쓴이' };
    assert.equal(withCreator(draft, { name: '내 별명', channel: 'https://example.org/me', warn: '주의' }), draft);
    assert.deepEqual(lastCreatorFields([{ link: true, published: draft }]), { name: '', channel: '', warn: '' });
  }
});

test('review paging joins one step once, validates its cursor and preserves other steps and public counts', () => {
  const notes = Array.from({ length: 43 }, (_, i) => ({ id: 'n' + i, month: '2026-12', body: '후기 ' + i, earlierVersion: i === 42 }));
  const read = (offset: number) => readPublicNotes({ ok: true, steps: [
    { id: 's', notes: notes.slice(offset, offset + 20), total: 43, nextAfter: notes[offset + 19]?.id },
    ...(offset ? [] : [{ id: 't', notes: [notes[0]], total: 1 }]),
  ], people: { count: offset ? 8 : 6 } })!;
  const a = read(0), b = read(20), c = read(40);
  assert.equal(appendReviewPage(a, 't', 'n19', b), null);
  assert.equal(appendReviewPage(a, 's', 'n18', b), null);
  const second = appendReviewPage(a, 's', 'n19', b)!;
  assert.equal(appendReviewPage(second, 's', 'n19', b), null);
  const all = appendReviewPage(second, 's', 'n39', c)!;
  assert.equal(all.notes, 44);
  assert.equal(all.people.count, 6);
  assert.deepEqual(all.steps[0].notes, notes);
  assert.equal(all.steps[0].nextAfter, undefined);
  assert.equal(all.steps[1], a.steps[1]);
});

test('(e) phone and address shapes are found and stripped; dates and times are not', () => {
  assert.deepEqual(piiPieces('여기로 연락 010-1234-5678 주세요'), ['010-1234-5678']);
  assert.ok(hasPii('0212345678로 전화'));
  assert.ok(hasPii('sora@example.org'));
  assert.ok(hasPii('행복동 101호 앞'));
  assert.ok(hasPii('테헤란로 12 건물'));
  assert.ok(hasPii('계좌 110-123-4567890'));
  assert.equal(hasPii('12.11에 1:02:30부터 했어요'), false);
  assert.equal(hasPii('3주차에 막혔어요'), false);
  // Gemini 12/12: links, @아이디, messenger ids.
  assert.ok(hasPii('자세한 건 https://example.org/x 참고'));
  assert.ok(hasPii('www.example.org 들어가 보세요'));
  assert.ok(hasPii('인스타 @sora_synthetic 로 물어봐요'));
  assert.ok(hasPii('카톡 아이디 sora123'));
  assert.ok(hasPii('오픈채팅: abc_99'));
  assert.equal(stripPii('문의는 @sora_synthetic 로'), '문의는 로');
  assert.equal(stripPii('연락 010-1234-5678 주세요'), '연락 주세요');
});

test('(c) a task from a received Flow step is found; my own task and a 하위 할 일 are not', () => {
  const imports = [{ folderId: 'f1', undone: false, flow: { flowId: 'flow-x', title: '컴활 2급 3주', steps: [{ id: 's1', title: '개념' }, { id: 's2', title: '기출 1회 풀기' }] },
    items: [{ id: 't1', stepId: 's1' }, { id: 't2', stepId: 's2' }, { id: 't3', stepId: 's2', parentId: 't2' }] }];
  assert.deepEqual(flowStepOf(imports, { id: 't2', folder_id: 'f1', parent_id: null }),
    { flowId: 'flow-x', stepId: 's2', flowTitle: '컴활 2급 3주', stepIndex: 2, stepCount: 2, stepTitle: '기출 1회 풀기' });
  assert.equal(flowStepOf(imports, { id: 't3', folder_id: 'f1', parent_id: 't2' }), null);
  assert.equal(flowStepOf(imports, { id: 'mine', folder_id: 'f1', parent_id: null }), null);
  assert.equal(flowStepOf([{ ...imports[0], undone: true }], { id: 't2', folder_id: 'f1', parent_id: null }), null, 'an undone import is not followed');
});

test('(d) the public read: under 6 people no number, even if a reply carried one; notes read strictly', () => {
  const r = readPublicNotes({ ok: true, notes: 2, steps: [{ id: 's1', total: 2, notes: [{ id: 'n1', month: '2026-12', body: '3일째 막힘' }, { id: 'n2', month: '2026-11', folded: true }, { id: 3 }] }],
    people: { any: true, count: 5, finished: 4 } });
  assert.ok(r);
  assert.equal(r!.people.count, null, 'the page cuts again below 6');
  assert.equal(peopleLine(r!.people), null);
  assert.deepEqual(r!.steps[0].notes, [{ id: 'n1', month: '2026-12', body: '3일째 막힘' }, { id: 'n2', month: '2026-11', folded: true }]);
  assert.equal(peopleLine({ any: true, count: 7, finished: 2 }), '따라 하는 사람 7명 · 끝까지 한 사람 2명');
  assert.equal(peopleLine(readPublicNotes({ ok: true, steps: [], people: { any: true, count: 7, finished: 2 } })!.people), '따라 하는 사람 7명', 'under 3 finished: the first number only');
  assert.equal(readPublicNotes({ ok: false, reason: 'not-found' }), null);
  assert.equal(ownerLine({ people: 4, finished: 1, calendar: 12, notes: 3, notesWeek: 2 }),
    '내가 만든 Flow예요 · 따라 하는 사람 4명 · 끝까지 1명 · (나만 보여요) · 캘린더 파일 요청 12건 (사람 수와 따로 세요) · 지난 7일 후기 2개');
});

test('(a) saving: a "내가 만든 글" source keeps its one https channel only while LOOPA_CREATOR is on (off: dropped, as before)', () => {
  const src = { kind: 'mine' as const, label: '남는 이름', url: 'https://www.youtube.com/@synthetic-sora' };
  assert.deepEqual(cleanSource(src), { kind: 'mine', label: '', url: '' }, 'the default (switch off): as next26');
  assert.deepEqual(cleanSource(src, true), { kind: 'mine', label: '', url: 'https://www.youtube.com/@synthetic-sora' });
  assert.equal(cleanSource({ ...src, url: 'http://example.org/x' }, true).url, '', 'https only');
  assert.equal(cleanSource({ ...src, url: 'javascript:alert(1)' }, true).url, '');
  assert.deepEqual(cleanSource({ kind: 'official', label: '공식', url: 'https://example.org/a' }, true), { kind: 'official', label: '공식', url: 'https://example.org/a' });
  assert.deepEqual(cleanSource({ kind: 'other' as never, label: 'x', url: 'https://example.org/a' }, true), { kind: 'mine', label: '', url: '' }, 'an unknown kind carries nothing');
});
test('12/12 사용자: the loop says 후기, never 한 줄, on every screen it draws (internal names stay)', async () => {
  const m = await import('./loopa');
  const words = JSON.stringify([m.FLOW_LINE_COPY, m.WHAT_IS_PUBLIC, m.FLOW_NOTE_PEN, m.FLOW_NOTE_PUBLIC_LABEL, m.FLOW_NOTE_PUBLIC_WIDE, m.FLOW_NOTE_SAVE_PUBLIC,
    m.FOLDED_NOTE, m.REPORT_SENT, m.REPORT_SENT_FOLDED, m.ownerLine({ people: 1, finished: 1, calendar: 1, notes: 1, notesWeek: 1 })]);
  // '주의할 점 한 줄' is the maker's caution line, not a 후기.
  const rest = words.split('주의할 점 한 줄').join('');
  assert.doesNotMatch(rest, /한 줄/, rest.match(/.{0,20}한 줄.{0,20}/)?.[0]);
  assert.equal(m.FLOW_NOTE_SAVE_PUBLIC, '공개로 저장');
  assert.equal(m.FLOW_NOTE_PEN, '✎ 후기 남기기');
});
