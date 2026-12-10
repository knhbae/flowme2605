import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { alphaWorkspaceRoute, shareArrival } from '../../task-unit/alpha-routes';
import { alphaRouteDecision } from '../alpha-route-guard';
import { SHARE_ARRIVAL, SHARE_FAILED, shareFallbackHeaders, shareFallbackPage, shareFallbackScript, shareStashValue } from './fallback';
import { ALPHA_MANIFEST_PATH, alphaManifest, SHARE_ACTION } from './manifest';
import { isEmptyShare, SHARE_STASH_KEY, takeShare } from './share-payload';
import { shareView, shortLink } from './share-view';
import { SHARE_TARGET_ON } from './switch';
import { readIncoming } from '../../task-unit/flow/incoming';
import { setTitle } from '../../task-unit/authoring/plan-doc';
import { buildPlanView } from '../../task-unit/authoring/plan-view';

// 2026-12-10 is a Thursday. Every sentence, shop and link below is made up.
const TODAY = '2026-12-10';
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const memory = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
};

test('스위치: 기본은 꺼짐이고, 꺼지면 manifest에 share_target이 없다', () => {
  assert.equal(SHARE_TARGET_ON, false);
  assert.equal('share_target' in alphaManifest(false), false);
  const on = alphaManifest(true);
  assert.deepEqual(on.share_target, { action: '/alpha/share', method: 'POST', enctype: 'multipart/form-data',
    params: { title: 'title', text: 'text', url: 'url' } });
  assert.equal('files' in on.share_target!.params, false, 'no images until 글자 읽기 is decided');
  const { share_target: _drop, ...rest } = on;
  assert.deepEqual(rest, alphaManifest(false), 'the switch changes nothing else');
});

test('manifest 주소는 그대로이고, 정적 파일 대신 스위치를 읽는 경로가 같은 주소로 낸다', () => {
  assert.equal(ALPHA_MANIFEST_PATH, '/alpha/manifest.webmanifest');
  assert.equal(existsSync(new URL('../../../../public/alpha/manifest.webmanifest', import.meta.url)), false,
    'a public file at the same path would win over the route');
  const route = read('../../../../app/alpha/manifest.webmanifest/route.ts');
  assert.match(route, /alphaManifest\(SHARE_TARGET_ON\)/);
  assert.match(route, /force-static/);
  assert.match(route, /application\/manifest\+json/);
  assert.equal(alphaRouteDecision(ALPHA_MANIFEST_PATH), 'allow');
});

test('서버 폴백 /alpha/share: 꺼지면 404, POST만, 본문을 기록하지 않는다', () => {
  assert.equal(alphaRouteDecision(SHARE_ACTION), 'allow');
  const route = read('../../../../app/alpha/share/route.ts');
  assert.match(route, /if \(!SHARE_TARGET_ON\) return notFound\(\);/);
  assert.match(route, /export function GET\(\): Response \{\s*return notFound\(\);/);
  assert.doesNotMatch(route + read('./fallback.ts'), /console\.|logger|insert|upsert|fetch\(/, 'nothing written, logged or fetched');
});

test('서버 폴백 응답 헤더: no-store, no-referrer, 그 페이지의 스크립트 한 줄만 허용하는 CSP', () => {
  const route = read('../../../../app/alpha/share/route.ts');
  assert.match(route, /headers: shareFallbackHeaders\(stash\)/, 'the page and its headers come from the same stash');
  for (const stash of [shareStashValue({ text: '우유\n계란\n두부' }), shareStashValue(null)]) {
    const h = shareFallbackHeaders(stash);
    assert.equal(h['Cache-Control'], 'no-store');
    assert.equal(h['Referrer-Policy'], 'no-referrer');
    assert.equal(h['X-Robots-Tag'], 'noindex');
    assert.equal(h['X-Content-Type-Options'], 'nosniff');
    assert.equal(h['Content-Type'], 'text/html; charset=utf-8');
    const csp = h['Content-Security-Policy'];
    const page = shareFallbackPage(stash);
    const script = page.slice(page.indexOf('<script>') + 8, page.indexOf('</script>'));
    assert.equal(script, shareFallbackScript(stash));
    const hash = createHash('sha256').update(script, 'utf8').digest('base64');
    assert.equal(csp, `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|nonce-|https?:|\*/, 'nothing but that one script');
    assert.equal(page.split('<script').length, 2, 'one script element');
  }
});

test('서버 폴백 페이지: 정리한 공유를 이 탭 sessionStorage에 넣고 /alpha?from=share로, takeShare가 한 번 읽는다', () => {
  const now = Date.parse('2026-12-10T03:00:00Z');
  const stash = shareStashValue({ title: '', text: '화요일까지 회비 2만 원 보내 줘 https://pay.example/x', url: '' }, now);
  assert.ok(stash);
  const page = shareFallbackPage(stash);
  assert.ok(page.includes(JSON.stringify(SHARE_ARRIVAL)));
  // Run the page's script against a stand-in storage and location.
  const script = page.slice(page.indexOf('<script>') + 8, page.indexOf('</script>'));
  const storage = memory();
  let went = '';
  new Function('sessionStorage', 'location', script)(storage, { replace: (u: string) => { went = u; } });
  assert.equal(went, SHARE_ARRIVAL);
  assert.ok(storage.m.has(SHARE_STASH_KEY));
  assert.deepEqual(takeShare(storage, now + 1000), { title: '', text: '화요일까지 회비 2만 원 보내 줘', url: 'https://pay.example/x' });
  assert.equal(takeShare(storage, now + 2000), null, 'read once');
});

test('서버 폴백 페이지: 글 속 </script>가 스크립트를 끊지 못하고 글자 그대로 돌아오며, 폼을 못 읽으면 s= 로 간다', () => {
  const now = Date.parse('2026-12-10T03:00:00Z');
  const nasty = '</script><script>alert(1)</script>\n<!-- 주석 -->\n</SCRIPT >\n"따옴표" & \\ 역슬래시\u2028줄\u2029단락 ${x}';
  const page = shareFallbackPage(shareStashValue({ title: '</script>제목', text: nasty }, now));
  assert.equal(page.split('</script>').length, 2, 'only the page own closing tag');
  assert.equal(page.toLowerCase().split('</script').length, 2, 'no other closing tag in any case');
  assert.doesNotMatch(page, /<!--|\u2028|\u2029/);
  const script = page.slice(page.indexOf('<script>') + 8, page.indexOf('</script>'));
  const storage = memory();
  let went = '';
  new Function('sessionStorage', 'location', script)(storage, { replace: (u: string) => { went = u; } });
  assert.equal(went, SHARE_ARRIVAL);
  assert.deepEqual(takeShare(storage, now + 1000), { title: '</script>제목', text: nasty, url: null }, 'the words come back as they were');

  const failed = shareFallbackPage(shareStashValue(null));
  const failScript = failed.slice(failed.indexOf('<script>') + 8, failed.indexOf('</script>'));
  let failWent = '';
  new Function('sessionStorage', 'location', failScript)(null, { replace: (u: string) => { failWent = u; } });
  assert.equal(failWent, SHARE_FAILED);
  assert.ok(!failed.includes('sessionStorage'));
});

test('세 칸이 모두 빈 공유: 빈 시트 대신 실패 주소로 (폴백), 받는 쪽도 실패로 본다', () => {
  for (const form of [{}, { title: '', text: '', url: '' }, { title: '  ', text: '\n \n', url: '  ' }, { url: 'javascript:alert(1)' }]) {
    assert.equal(shareStashValue(form), null, JSON.stringify(form));
    const page = shareFallbackPage(shareStashValue(form));
    const script = page.slice(page.indexOf('<script>') + 8, page.indexOf('</script>'));
    let went = '';
    new Function('sessionStorage', 'location', script)(null, { replace: (u: string) => { went = u; } });
    assert.equal(went, SHARE_FAILED);
  }
  assert.equal(isEmptyShare({ title: '', text: '', url: null }), true);
  assert.equal(isEmptyShare({ title: '', text: '', url: 'https://a.example/' }), false, 'a link alone is a share');
  assert.equal(isEmptyShare({ title: '제목', text: '', url: null }), false);
  assert.match(read('../../../../components/flow/task-unit/share/share-inbox.ts'), /payload && !isEmptyShare\(payload\) \? \{ ok: true, payload \} : \{ ok: false \}/);
});

test('alpha-routes: from=share 세 모양만 새 화면으로, 다른 키나 이상한 s는 예전 경로', () => {
  const p = (q: string) => new URLSearchParams(q);
  assert.deepEqual(shareArrival(p('from=share&s=1b4e28ba-2fa1-11d2-883f-0016d3cca427')), { id: '1b4e28ba-2fa1-11d2-883f-0016d3cca427' });
  assert.deepEqual(shareArrival(p('from=share&s=')), { id: '' });
  assert.deepEqual(shareArrival(p('from=share')), { id: null });
  for (const q of ['from=share&s=a&s=b', 'from=share&text=hi', 'from=share&s=<x>', 'from=share&from=share', 'from=shared'])
    assert.equal(shareArrival(p(q)), null, q);
  const route = (q: string) => alphaWorkspaceRoute('/alpha', p(q), true, true);
  assert.deepEqual(route('from=share&s=abc-123'), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.deepEqual(route('from=share'), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.deepEqual(route('from=share&s='), { kind: 'rewrite', pathname: '/alpha/tu' });
  assert.equal(route('from=share&text=hi').kind, 'redirect');
});

test('선택 시트 기본: 목록 3줄+이나 날짜 말 2줄+이면 Flow, 아니면 할 일. 붙여 넣기와 같게 읽는다', () => {
  const list = shareView({ title: '원룸 이사 체크리스트', text: '- 박스 구하기 2주 전\n- 책 싸기 1주 전\n- 전입신고 1주 뒤', url: 'https://blog.example/move' }, TODAY);
  assert.equal(list.draft.pick, 'flow');
  assert.deepEqual(list.preview, ['원룸 이사 체크리스트', '- 박스 구하기 2주 전', '- 책 싸기 1주 전']);
  assert.equal(list.link, 'blog.example/move');
  assert.equal(list.linkOnly, false);
  assert.equal(list.listText, '- 박스 구하기 2주 전\n- 책 싸기 1주 전\n- 전입신고 1주 뒤');
  assert.equal(list.title, '원룸 이사 체크리스트');
  // The Flow choice: the title on the plan's title line, the list lines as they came (plan-doc setTitle).
  const planText = setTitle(list.listText, list.title);
  assert.equal(planText.split('\n')[0], '원룸 이사 체크리스트');
  assert.equal(buildPlanView(planText, { today: TODAY, anchorDate: null, on: [], picks: {} }).title, '원룸 이사 체크리스트');
  assert.equal(shareView({ title: 'https://blog.example/move', text: '- a\n- b\n- c', url: null }, TODAY).title, '');
  const ask = shareView({ title: '', text: '12/18(금)까지 송년회 회비 3만 원 입금 부탁드려요\n계좌는 공지 사진 참고', url: null }, TODAY);
  assert.equal(ask.draft.pick, 'task');
  assert.deepEqual(ask.draft.task, { title: '송년회 회비 3만 원 입금', due: '2026-12-18', memo: '계좌는 공지 사진 참고' });
  const text = '12/18(금)까지 송년회 회비 3만 원 입금 부탁드려요\n계좌는 공지 사진 참고';
  assert.deepEqual(ask.draft, readIncoming({ text, from: 'paste' }, TODAY), '수락 기준 3: the same as a paste');
});

test('링크만 오면 Flow를 고를 수 없고 안내 + [글 열기], 제목은 미리 보기에 남는다', () => {
  const v = shareView({ title: '[예시블로그] 원룸 이사 체크리스트', text: '', url: 'https://blog.example/p/42?utm=x' }, TODAY);
  assert.equal(v.linkOnly, true);
  assert.equal(v.draft.pick, 'task');
  assert.deepEqual(v.preview, ['[예시블로그] 원룸 이사 체크리스트']);
  assert.deepEqual(v.draft.links, ['https://blog.example/p/42?utm=x']);
  assert.equal(shortLink('https://shop.example/' + 'a'.repeat(60)).length, 40);
});

test('앱 쪽: 스위치가 꺼지면 오늘 화면은 공유 코드를 불러오지 않는다', () => {
  const today = read('../../../../components/flow/task-unit/today/TuToday.tsx');
  assert.match(today, /const ShareEntry=SHARE_TARGET_ON\?lazy\(\(\)=>import\('\.\.\/share\/ShareEntry'\)\):null;/);
  const inbox = read('../../../../components/flow/task-unit/share/share-inbox.ts');
  assert.match(inbox, /history\.replaceState\(history\.state, '', '\/alpha'\)/, 'the address is cleaned before the read');
  assert.match(inbox, /display-mode: standalone/, 'the worker is kept only in the installed app');
});
