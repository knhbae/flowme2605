// 바깥 연결 1단계 (STAGE1-v1 5절): per-Flow link preview words and page metadata. Synthetic fixtures only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PUBLIC_FLOW_GENERIC_TITLE, publicFlowOg, publicOgOrigin } from '../../../../lib/flow/task-unit/flow/public-og';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { validPublicV14 } from '../../../../lib/flow/task-unit/server/flow-wire';
import { approved, flow, FLOW_ID } from './ext-s1-fixture';
import { publicFlowMetadata } from './og-metadata';

test('fixture is a valid published v1.4 Flow', () => {
  assert.equal(validPublicV14(flow), true);
});

test('link preview words: title with task count, 기준 날 line, generic words when there is no readable Flow', () => {
  assert.deepEqual(publicFlowOg(flow), { title: '돌잔치 준비 8주 · 할 일 3개', description: '돌잔치 날만 넣으면 내 날짜로 바뀌어요' });
  assert.deepEqual(publicFlowOg(flow, '가족끼리 식사로 한 돌잔치, 맞벌이'),
    { title: '돌잔치 준비 8주 · 할 일 3개', description: '가족끼리 식사로 한 돌잔치, 맞벌이 · 돌잔치 날만 넣으면 내 날짜로 바뀌어요' });
  const twoRoots = { ...flow, anchors: [{ key: 'm1', label: '돌잔치 날' }, { key: 'm2', label: '사진 촬영 날' }] };
  assert.equal(publicFlowOg(twoRoots).description, '날짜만 넣으면 내 날짜로 바뀌어요');
  assert.equal(publicFlowOg({ ...flow, anchors: undefined }).description, null);
  assert.deepEqual(publicFlowOg(null), { title: PUBLIC_FLOW_GENERIC_TITLE, description: null });
  assert.deepEqual(publicFlowOg({ ...flow, title: '  ' }), { title: PUBLIC_FLOW_GENERIC_TITLE, description: null });
  assert.equal(publicOgOrigin({ FLOWME_ALPHA_TUNNEL_ORIGIN: 'http://alpha.wikiplans.com' }), null);
  assert.equal(publicOgOrigin({})?.href, undefined);
});

test('page metadata: an open Flow gets its own preview over the fixed picture; off, private or another version stays generic', async () => {
  let reads = 0;
  const reader = async () => { reads++; return flow; };
  const open = await publicFlowMetadata(FLOW_ID, {}, approved, reader);
  assert.equal(reads, 1);
  assert.equal(open.title, '돌잔치 준비 8주 · 할 일 3개');
  assert.equal(open.description, '돌잔치 날만 넣으면 내 날짜로 바뀌어요');
  assert.equal(open.metadataBase?.href, 'https://alpha.wikiplans.com/');
  assert.deepEqual(open.openGraph, { type: 'website', siteName: 'FlowMe', title: '돌잔치 준비 8주 · 할 일 3개',
    description: '돌잔치 날만 넣으면 내 날짜로 바뀌어요', images: [{ url: '/alpha/flow-share.png', width: 1200, height: 630, alt: 'FlowMe' }] });
  assert.deepEqual(open.robots, { index: false, follow: false });
  assert.equal(open.referrer, 'no-referrer');

  const generic = (m: Awaited<ReturnType<typeof publicFlowMetadata>>) => {
    assert.equal(m.title, PUBLIC_FLOW_GENERIC_TITLE);
    assert.equal(m.description, undefined);
    assert.equal(m.openGraph, undefined);
    assert.equal(JSON.stringify(m).includes('돌잔치'), false);
  };
  generic(await publicFlowMetadata(FLOW_ID, {}, approved, async () => null)); // off or private: the RPC answers nothing
  generic(await publicFlowMetadata(FLOW_ID, {}, { ...approved, FLOWME_ALPHA_TU_PUBLIC_APPROVAL: '' }, reader));
  generic(await publicFlowMetadata(FLOW_ID, { version: 'fver-00000000-0000-4000-8000-0000000e5199' }, approved, reader));
  generic(await publicFlowMetadata(FLOW_ID, {}, approved, async () => ({ ...flow, privateMemo: '비밀' } as unknown as FlowPublicV14)));
  // No https origin configured: words still go, the picture does not (it needs an absolute address).
  const noOrigin = await publicFlowMetadata(FLOW_ID, {}, { ...approved, FLOWME_ALPHA_TUNNEL_ORIGIN: '' }, reader);
  assert.equal(noOrigin.metadataBase, undefined);
  assert.equal((noOrigin.openGraph as { images?: unknown }).images, undefined);
});
