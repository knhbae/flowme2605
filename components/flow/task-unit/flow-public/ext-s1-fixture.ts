// 바깥 연결 1단계 (STAGE1-v1 4·5절, 12/9 밤 확정) tests: one synthetic published v1.4 Flow with one 기준 날.
import { createRequire } from 'node:module';
import React from 'react';
import type { FlowPublicV14, FlowStepV14 } from '../../../../lib/flow/task-unit/flow/types';

export const FLOW_ID = 'flow-00000000-0000-4000-8000-0000000e5101';
export const VERSION_ID = 'fver-00000000-0000-4000-8000-0000000e5101';
export const PLAN_URL = 'https://alpha.wikiplans.com/f/' + FLOW_ID;
export const step = (id: string, title: string, offset: number, extra: Partial<FlowStepV14> = {}): FlowStepV14 => ({
  id, title, description: '', completion: '', sourceUrl: '', caution: '', when: { unit: 'day', offset }, time: null,
  dueOffset: null, subchecks: [], repeat: null, anchorKey: 'm1', ...extra,
});
export const flow: FlowPublicV14 = {
  flowId: FLOW_ID, versionId: VERSION_ID, number: 2, publishedAt: '2026-12-10T00:00:00Z',
  title: '돌잔치 준비 8주', summary: '', authorLabel: '합성 작성자', anchor: 'first',
  source: { kind: 'mine', label: '', url: 'https://example.com/original-video' },
  anchors: [{ key: 'm1', label: '돌잔치 날' }],
  steps: [step('s-venue', '장소 예약', -56), step('s-invite', '초대 문자 보내기', -21), step('s-cake', '케이크 찾기', -1)],
};
export const approved = { FLOWME_ALPHA_TU: 'enabled', FLOWME_ALPHA_TU_PUBLIC: 'enabled', FLOWME_ALPHA_TU_PUBLIC_APPROVAL: 'approved',
  FLOWME_ALPHA_TUNNEL_ORIGIN: 'https://alpha.wikiplans.com' };
export const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, '');
export const descriptions = (ics: string) => unfold(ics).split('\r\n').filter(l => l.startsWith('DESCRIPTION:'))
  .map(l => l.slice('DESCRIPTION:'.length).replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1'));

/** PublicV14Page with its CSS modules stubbed (the same loader as public-v14.test.tsx). */
export function loadPublicV14Page(): typeof import('./PublicV14Page') {
  const req = createRequire(__filename);
  const cssProxy: Record<string, unknown> = new Proxy(
    {},
    { get: (_t, key) => (key === 'default' ? cssProxy : key === '__esModule' || typeof key !== 'string' ? undefined : key) },
  );
  req.extensions['.css'] = m => { m.exports = cssProxy; };
  Object.assign(globalThis, { React });
  return req('./PublicV14Page') as typeof import('./PublicV14Page');
}
