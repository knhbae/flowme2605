/**
 * Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 1·2·3번): 내 Flow 카드, '+ 만들기' 시트, 공개 전 확인, 미리보기 모델.
 * Rendered with react-dom/server like put-choice-rows.test.tsx.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import catalog from '../../../../lib/flow/task-unit/authoring/catalog-v62.json';
import { mergeMyFlows } from '../../../../lib/flow/task-unit/compute/flow-hub';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import type { FlowDraft } from '../../../../lib/flow/task-unit/flow/types';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { publishBlock, publishLinks, publishModel, renamedAnchorText } from './publish-model';

const req = createRequire(__filename); req.extensions['.css'] = (m) => { m.exports = {}; };
(globalThis as { React?: typeof React }).React = React;
const { FlowHubStart, folderStartDay, startDayLabel } = req('./PlanAuthoring') as typeof import('./PlanAuthoring');
const { PublishConfirm, FlowPreviewScreen } = req('./FlowPublishScreens') as typeof import('./FlowPublishScreens');
const TODAY = '2026-12-02';
const NOW = Date.parse('2026-12-02T10:00:00+09:00');
const text = (id: string) => (catalog as unknown as { id: string; text: string }[]).find((x) => x.id === id)!.text;

function step(id: string, title: string, offset: number, over: Partial<FlowDraft['steps'][number]> = {}): FlowDraft['steps'][number] {
  return { id, title, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset }, time: null, dueOffset: null,
    subchecks: [], repeat: null, ...over };
}
const race: FlowDraft = {
  title: '10km 대회 8주 준비', summary: '처음 10km를 뛰는 사람을 위한 8주 계획', authorLabel: '준호',
  source: { kind: 'official', label: '러닝 크루 안내', url: 'https://example.org/run' }, anchor: 'last',
  steps: [step('s1', '러닝화 점검', -56, { sourceUrl: 'https://example.org/shoes' }), step('s2', '거리 늘리기', -42), step('s3', '템포 달리기', -28),
    step('s4', '몸 풀기 주간', -14), step('s5', '대회 날', 0, { subchecks: [{ id: 'c1', title: '번호표' }] })],
};
function owned(id: string, draft: FlowDraft | null, published = false): OwnedFlow {
  const base = race;
  return { id, folderId: 'f-' + id, seq: 3, archived: false,
    draft: draft ? { ...draft, versionId: 'v-' + id, number: 1, savedAt: '2026-12-01T01:00:00Z' } : null,
    published: published ? { ...base, flowId: id, versionId: 'pv-' + id, number: 1, publishedAt: '2026-11-28T01:00:00Z' } : null };
}
const hub = (over: Partial<Parameters<typeof FlowHubStart>[0]> = {}) => renderToStaticMarkup(React.createElement(FlowHubStart, {
  tab: 'mine', onTab: () => {}, catalog: [], failed: false, today: TODAY, readOnly: false, canUseFlows: true,
  myFlows: mergeMyFlows({ owned: [owned('flow-a', race), owned('flow-b', null, true)], today: TODAY, nowMs: NOW }),
  onClose: () => {}, onNewBlank: () => {}, onMakeFromFolder: () => {}, onExample: () => {}, onEditMyFlow: () => {}, onReuseMyFlow: () => {},
  onOpenMyFlow: () => {}, onPublish: () => {}, onCopyLink: () => {}, ...over,
}));

test('내 Flow 카드: 비공개면 [공개하기], 공개 중이면 [링크 복사], 늘 [고치기]와 ⋯; 위쪽 새로 만들기 카드는 없다', () => {
  const html = hub();
  assert.ok(!html.includes('새로 만들기') && !html.includes('data-flow-make-blank'), 'the two big cards are gone; 만들기 is in the sheet');
  assert.match(html, /data-flow-hub-add="">\+ 만들기</);
  assert.match(html, /data-flow-status="private">비공개</);
  assert.match(html, /data-flow-status="published">공개 중</);
  assert.match(html, /data-flow-my-publish="server:flow-a"[^>]*>\s*공개하기/);
  assert.match(html, /data-flow-my-link="server:flow-b"[^>]*>\s*링크 복사/);
  assert.equal((html.match(/data-flow-my-edit=/g) ?? []).length, 2);
  assert.equal((html.match(/data-flow-my-more=/g) ?? []).length, 2);
  assert.ok(html.includes('내가 만든 Flow 2'));
  assert.ok(html.includes('11/28 공개 · 5단계'), 'a published-only Flow says when it went public');
});

test("'+ 만들기' 시트: 빈 계획에서 / 내 폴더에서 두 줄, 읽기 전용이면 폴더 줄이 꺼진다", () => {
  const html = hub({ initialMakeOpen: true });
  assert.match(html, /data-flow-make-sheet=""/);
  assert.ok(html.includes('빈 계획에서 만들기') && html.includes('처음부터 쓰거나 글을 붙여 넣어요'));
  assert.ok(html.includes('내 폴더에서 만들기') && html.includes('이미 해 본 할 일을 단계로 묶어요'));
  assert.match(hub({ initialMakeOpen: true, readOnly: true }), /disabled=""[^>]*data-flow-make-folder=""/);
});

test('⋯ 메뉴: 새 폴더로 쓰기, 공개 중인데 고친 초안이 있으면 고친 내용 공개하기', () => {
  const both: OwnedFlow = { ...owned('flow-c', race, true) };
  const items = mergeMyFlows({ owned: [owned('flow-a', race), both], today: TODAY, nowMs: NOW });
  const a = hub({ myFlows: items, initialMenuFor: 'server:flow-a' });
  assert.ok(a.includes('새 폴더로 쓰기') && !a.includes('고친 내용 공개하기'), a);
  const c = hub({ myFlows: items, initialMenuFor: 'server:flow-c' });
  assert.ok(c.includes('새 폴더로 쓰기') && c.includes('고친 내용 공개하기'));
  assert.match(c, /data-flow-my-link="server:flow-c"/);
  assert.match(hub({ myFlows: items, readOnly: true }), /disabled=""[^>]*data-flow-my-more="server:flow-a"/);
});

test('미리보기 모델: 기준일 이름으로 묻고, 출처는 고른 링크만, 반복·단계 수', () => {
  const m = publishModel(race, TODAY);
  assert.equal(m.anchorName, '대회 날');
  assert.equal(m.anchorEditable, false, 'no plan text: the name is shown, not edited');
  assert.deepEqual(m.rows.map((r) => r.when), ['56일 전', '42일 전', '28일 전', '14일 전', '대회 날']);
  assert.equal(m.rows[4].count, 2);
  assert.deepEqual(m.links, [{ label: '러닝 크루 안내', url: 'https://example.org/run' }, { label: 'example.org', url: 'https://example.org/shoes' }]);
  assert.deepEqual(publishLinks({ source: { kind: 'mine', label: 'x', url: 'https://x.org' }, steps: [step('a', 'a', 0, { sourceUrl: 'javascript:alert(1)' })] }), []);

  const planned = publishModel({ ...race, planText: text('C-01') }, TODAY);
  assert.equal(planned.title, '초등학교 입학 준비');
  assert.equal(planned.anchorName, '입학식 날');
  assert.equal(planned.anchorEditable, true);
  assert.ok(planned.rows.length >= 3 && planned.rows[0].when === '3개월 전', JSON.stringify(planned.rows[0]));
  assert.ok(planned.taskCount > planned.rows.length);
});

test('기준일 이름 바로 고치기: 정해진 날 계획만, 시작이 든 이름은 거절', () => {
  const t = '대회 준비\n기준 날: 첫날\n\n  러닝화 점검';
  assert.equal(renamedAnchorText(t, ' 대회   날 '), '대회 준비\n기준 날: 대회 날\n\n  러닝화 점검');
  assert.equal(renamedAnchorText(t, '첫날'), null);
  assert.equal(renamedAnchorText(t, '훈련 시작하는 날'), null);
  assert.equal(renamedAnchorText('걷기\n기준 날: 시작하는 날\n\n  주 3회 걷기', '다른 날'), null);
  assert.equal(publishBlock({ hasDraft: true, publishing: true, readOnly: false, canUseFlows: true }), null);
  assert.match(publishBlock({ hasDraft: true, publishing: false, readOnly: false, canUseFlows: true }) ?? '', /공개는 아직/);
  assert.match(publishBlock({ hasDraft: false, publishing: true, readOnly: false, canUseFlows: true }) ?? '', /초안이 없어요/);
});

test('공개 전 확인: 독자 화면 미리보기(앞 2단계 + 펼치기), 2열 공개 정보, 아래 [돌아가기] [확인하고 공개하기]', () => {
  const html = renderToStaticMarkup(React.createElement(PublishConfirm, { model: publishModel(race, TODAY), busy: false, blocked: null,
    onBack: () => {}, onConfirm: () => {}, onEditWords: () => {}, onRenameAnchor: async () => null }));
  assert.ok(html.includes('남에게는 이렇게 보여요'));
  assert.ok(html.includes('내 날짜 넣어 보기 · 보는 사람이 넣는 칸'));
  assert.ok(html.includes('나머지 3단계 펼치기'), 'the phone preview shows two steps first');
  for (const words of ['공개 정보', '제목', '보이는 이름', '준호', '기준일 이름', '대회 날', '5단계 · 할 일 5개', '반복', '없음', '고른 링크 2개',
    '링크가 있는 누구나', '안 보이는 것', '내 메모, 기록, 끝낸 날', '돌아가기', '확인하고 공개하기', '준호가 정리'])
    assert.ok(html.includes(words), words);
  assert.equal((html.match(/data-flow-publish-edit=""/g) ?? []).length, 1, 'one 고치기 for the words');
  assert.ok(html.indexOf('돌아가기') < html.indexOf('확인하고 공개하기'));
  const blocked = renderToStaticMarkup(React.createElement(PublishConfirm, { model: publishModel(race, TODAY), busy: false, blocked: '공개는 아직 열려 있지 않아요.',
    onBack: () => {}, onConfirm: () => {}, onEditWords: null, onRenameAnchor: async () => null }));
  assert.match(blocked, /disabled=""[^>]*data-flow-publish-confirm-go=""/);
  assert.ok(!blocked.includes('data-flow-publish-edit'));
});

test('미리보기 화면: 공개 중이면 [링크 복사], 아니면 [공개하기]', () => {
  const view = (published: boolean) => renderToStaticMarkup(React.createElement(FlowPreviewScreen, { model: publishModel(race, TODAY), onBack: () => {},
    actions: { published, publishBlocked: null, onPublish: () => {}, onCopyLink: () => {}, onEdit: () => {}, editDisabled: false } }));
  assert.match(view(false), /data-flow-preview-publish="">공개하기/);
  assert.match(view(true), /data-flow-preview-link="">링크 복사/);
  assert.ok(!view(false).includes('펼치기'), 'the preview screen shows every step');
});

test('공개가 닫혀 있으면 (초안 전용 · LISTING 꺼짐) 카드와 미리보기의 [공개하기]는 꺼진 버튼, 안내 한 줄이 늘 보인다 (Codex next8 r1 FIX 7)', () => {
  const LINE = '공개는 아직 열려 있지 않아요. 초안만 만들고 고칠 수 있어요.';
  const both: OwnedFlow = { ...owned('flow-c', race, true) };
  const items = mergeMyFlows({ owned: [owned('flow-a', race), both], today: TODAY, nowMs: NOW });
  const closed = hub({ myFlows: items, publishing: false });
  assert.match(closed, /<button[^>]*disabled=""[^>]*aria-describedby="flow-my-closed-server:flow-a"[^>]*data-flow-my-publish="server:flow-a"/);
  assert.match(closed, new RegExp('id="flow-my-closed-server:flow-a"[^>]*data-flow-publish-closed="">' + LINE + '<'));
  assert.equal((closed.match(/data-flow-publish-closed=""/g) ?? []).length, 1, 'the published card keeps [링크 복사], no line');
  assert.ok(!hub({ myFlows: items, publishing: false, initialMenuFor: 'server:flow-c' }).includes('고친 내용 공개하기'), 'no 공개 in the ⋯ menu either');
  // open: as before
  const open = hub({ myFlows: items });
  assert.ok(!open.includes('data-flow-publish-closed') && !open.includes(LINE));
  assert.doesNotMatch(open, /disabled=""[^>]*data-flow-my-publish="server:flow-a"/);
  // the preview: the same disabled button and line, not a toast after a click
  const view = (closedLine: string | null) => renderToStaticMarkup(React.createElement(FlowPreviewScreen, { model: publishModel(race, TODAY), onBack: () => {},
    actions: { published: false, publishBlocked: closedLine, onPublish: () => {}, onCopyLink: () => {}, onEdit: () => {}, editDisabled: false, closedLine } }));
  assert.match(view(LINE), /<button[^>]*disabled=""[^>]*aria-describedby="flow-preview-publish-closed"[^>]*data-flow-preview-publish="">공개하기/);
  assert.match(view(LINE), new RegExp('id="flow-preview-publish-closed"[^>]*data-flow-publish-closed="">' + LINE + '<'));
  assert.doesNotMatch(view(null), /disabled=""[^>]*data-flow-preview-publish|data-flow-publish-closed/);
});

test('할 일 넣은 뒤: 폴더의 첫날', () => {
  const task = (id: string, day: string | null, over: Partial<TuTask> = {}) => ({ id, folder_id: 'f1', parent_id: null, deleted_at: null, do_date: day, ...over }) as TuTask;
  const tasks = [task('a', '2027-01-20'), task('b', '2027-01-18'), task('c', '2027-01-01', { folder_id: 'f2' }), task('d', '2027-01-10', { parent_id: 'a' }), task('e', null)];
  assert.equal(folderStartDay('f1', tasks, [{ folder_id: 'f1', start_date: '2027-01-19', deleted_at: null }]), '2027-01-18');
  assert.equal(folderStartDay('f1', tasks, [{ folder_id: 'f1', start_date: '2027-01-17', deleted_at: null }]), '2027-01-17');
  assert.equal(folderStartDay('f9', tasks, []), null);
  assert.equal(startDayLabel('2027-01-18'), '1/18 월요일');
});
