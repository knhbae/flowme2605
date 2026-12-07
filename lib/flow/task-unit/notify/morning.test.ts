import test from 'node:test';
import assert from 'node:assert/strict';
import { koreaDay, morningText, quietHour, type MorningDay } from '../../../../supabase/functions/_shared/morning/summary.ts';
import { allowedPushEndpoint, b64url, encryptPayload, fromB64url, PUSH_HOSTS, sendPush, vapidAuthorization } from '../../../../supabase/functions/_shared/morning/webpush.ts';
import { PUSH_HOSTS as APP_PUSH_HOSTS } from '../server/push-handler';
// 시각 알림 1단계 (12/7): the same two Edge modules, without the extension (the lines above keep their baseline errors).
import { alarmScope as edgeScope, alarmUrl as edgeUrl, ledgerMessage, testMessage, timedText } from '../../../../supabase/functions/_shared/morning/summary';
import { pushOutcome, retrySeconds } from '../../../../supabase/functions/_shared/morning/webpush';
import { alarmScope, alarmUrl } from '../compute/alarm-plan';
import { alarmArrival } from '../alpha-routes';

const day = (o: Partial<MorningDay>): MorningDay => ({ total: 0, due: 0, overdue: 0, firstDue: null, firstTimed: null, titles: [], ...o });

test('morning summary: a normal day (plan §2 example 1)', () => {
  assert.deepEqual(morningText(day({ total: 4, due: 1, firstDue: '세금계산서 발행', firstTimed: { time: '14:00', title: '치과 예약' }, titles: ['세금계산서 발행', '치과 예약'] })),
    { title: '오늘 할 일 4개 · 마감 1개', body: '마감: 세금계산서 발행\n14:00 치과 예약 외 2개' });
});
test('morning summary: a day with only a due task (example 2)', () => {
  assert.deepEqual(morningText(day({ total: 1, due: 1, firstDue: '어린이집 서류 제출', titles: ['어린이집 서류 제출'] })),
    { title: '오늘 마감 1개', body: '마감: 어린이집 서류 제출' });
});
test('morning summary: tasks today with earlier unfinished work, no guilt words and no count (example 3, QA P3)', () => {
  const text = morningText(day({ total: 2, overdue: 3, titles: ['장보기', '팀 회의 자료'] }))!;
  assert.deepEqual(text, { title: '오늘 할 일 2개', body: '오늘: 장보기, 팀 회의 자료\n지난 일도 있어요. 열어서 천천히 골라요' });
  assert.ok(!/밀렸|놓쳤|못 끝|\d+개는/.test(text.title + text.body));
  assert.ok(!/지난 일 \d/.test(morningText(day({ total: 1, overdue: 9, titles: ['a'] }))!.title), 'the app badge counts repeats too: no number');
});
test('only known browser push services are ever contacted', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/QA',
    'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(allowedPushEndpoint(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x',
    'https://user:pw@fcm.googleapis.com/x', 'https://127.0.0.1/x', 'not a url']) assert.ok(!allowedPushEndpoint(bad), bad);
  let called = 0;
  await assert.rejects(sendPush({ endpoint: 'https://evil.example/x', p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }, {}, { publicKey: '', privateKey: '', subject: '' },
    (async () => { called++; return new Response(null); }) as typeof fetch), /endpoint/);
  assert.equal(called, 0);
  assert.equal(PUSH_HOSTS.source, APP_PUSH_HOSTS.source, 'the app server and the Edge Function share one list');
});
test('morning summary: an overdue-only day and an empty day send nothing', () => {
  assert.equal(morningText(day({ overdue: 5 })), null);
  assert.equal(morningText(day({})), null);
});
test('morning summary: a timed first line, long titles are shortened, at most two body lines', () => {
  const text = morningText(day({ total: 3, firstTimed: { time: '09:30:00', title: '아주 긴 제목의 회의 준비 자료 정리와 공유하기' }, titles: ['a', 'b'] }))!;
  assert.equal(text.title, '오늘 할 일 3개');
  assert.equal(text.body, '09:30 아주 긴 제목의 회의 준비 자료 정…\n그 밖에 2개');
  assert.ok(text.body.split('\n').length <= 2);
});
test('quiet hours 22:00–07:00 Korea time, and the Korean day of an instant', () => {
  assert.equal(quietHour(new Date('2026-11-22T23:00:00Z')), false, '08:00 KST');
  assert.equal(quietHour(new Date('2026-11-22T13:00:00Z')), true, '22:00 KST');
  assert.equal(quietHour(new Date('2026-11-22T21:59:00Z')), true, '06:59 KST');
  assert.equal(quietHour(new Date('2026-11-22T22:00:00Z')), false, '07:00 KST');
  assert.equal(koreaDay(new Date('2026-11-22T23:00:00Z')), '2026-11-23');
});

// RFC 8291: decrypt what encryptPayload made, as a browser would, with the subscription's private key.
test('web push payload encrypts to aes128gcm the receiver can open', async () => {
  const subtle = globalThis.crypto.subtle;
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const uaPublic = new Uint8Array(await subtle.exportKey('raw', ua.publicKey)), auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const message = JSON.stringify({ title: '오늘 마감 1개', body: '마감: 서류' });
  const sealed = await encryptPayload({ p256dh: b64url(uaPublic), auth: b64url(auth) }, new TextEncoder().encode(message));
  const salt = sealed.slice(0, 16), rs = new DataView(sealed.buffer).getUint32(16), idlen = sealed[20], keyid = sealed.slice(21, 21 + idlen);
  assert.deepEqual([rs, idlen, keyid[0]], [4096, 65, 4]);
  const asKey = await subtle.importKey('raw', keyid, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const hkdf = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) => new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: s, info }, await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const te = new TextEncoder();
  const ikm = await hkdf(auth, shared, new Uint8Array([...te.encode('WebPush: info\0'), ...uaPublic, ...keyid]), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), sealed.slice(21 + idlen)));
  assert.equal(plain.at(-1), 2, 'last-record delimiter');
  assert.equal(new TextDecoder().decode(plain.slice(0, -1)), message);
  await assert.rejects(encryptPayload({ p256dh: 'AAAA', auth: b64url(auth) }, new Uint8Array(1)), /subscription keys/);
});

test('VAPID authorization is an ES256 JWT for the push service origin that verifies with the public key', async () => {
  const subtle = globalThis.crypto.subtle;
  // An ephemeral key pair for this test only; never stored.
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = await subtle.exportKey('jwk', pair.privateKey), pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', { publicKey: b64url(pub), privateKey: jwk.d!, subject: 'mailto:ops@example.invalid' }, Date.UTC(2026, 10, 23));
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
  assert.ok(m);
  assert.equal(m[4], b64url(pub));
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(m[2])));
  assert.deepEqual([claims.aud, claims.sub, claims.exp], ['https://fcm.googleapis.com', 'mailto:ops@example.invalid', Date.UTC(2026, 10, 23) / 1000 + 12 * 3600]);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromB64url(m[3]), new TextEncoder().encode(m[1] + '.' + m[2])));
});

// ---- 시각 알림 1단계 (12/7)
const owner = '00000000-0000-4000-8000-0000000000a1';
test('the Edge copy of the scope and the link is the app\'s, and the app reads the link back', () => {
  for (const o of [owner, '00000000-0000-4000-8000-0000000000a2', 'x']) assert.equal(edgeScope(o), alarmScope(o));
  assert.match(alarmScope(owner), /^[0-9a-f]{8}$/);
  assert.ok(!alarmScope(owner).includes(owner.slice(-8)), 'never the id itself');
  for (const [kind, id, day] of [['task', 't-1', '2026-12-07'], ['repeat', 'r_9.x:1', '2026-12-31']] as const) {
    const url = edgeUrl(owner, kind, id, day);
    assert.equal(url, alarmUrl(owner, kind, id, day));
    assert.deepEqual(alarmArrival(new URL(url, 'https://a.example').searchParams), { from: 'timed', kind, id, day, scope: alarmScope(owner) });
  }
});

test('시작 전 알림 says the time and title, and how soon it starts', () => {
  assert.deepEqual(timedText({ title: '치과 예약', time: '14:00:00', lead: 10 }), { title: '14:00 치과 예약', body: '10분 뒤 시작해요' });
  assert.equal(timedText({ title: 'a', time: '09:00', lead: 60 }).body, '1시간 뒤 시작해요');
  assert.equal(timedText({ title: 'a', time: '09:00', lead: 90 }).body, '1시간 30분 뒤 시작해요');
  assert.equal(timedText({ title: 'a', time: '09:00', lead: 0 }).body, '지금 시작해요', 'an older 0-minute setting');
  assert.equal(timedText({ title: '', time: '09:00', lead: 5 }).title, '09:00 제목 없음');
  assert.ok(timedText({ title: '가'.repeat(80), time: '09:00', lead: 5 }).title.length <= 6 + 41);
});

test('each push has its own tag and event id: two 14:00 tasks stay two notices, a retried delivery is the same one', () => {
  const row = (o: Record<string, unknown>) => ({ kind: 'task', item: 't-1', day: '2026-12-07', startMin: 840, owner, content: { title: '치과 예약', time: '14:00', lead: 10 }, ...o });
  const a = ledgerMessage(row({}))!, b = ledgerMessage(row({ item: 't-2', content: { title: '약 먹기', time: '14:00', lead: 10 } }))!;
  const scope = alarmScope(owner);
  assert.equal(a.kind, 'timed');
  assert.match(a.tag, new RegExp('^task:task-' + scope + '-[0-9a-f]{8}:2026-12-07T14:00$'));
  assert.notEqual(a.tag, b.tag);
  assert.equal(a.eventId, ledgerMessage(row({}))!.eventId, 'stable for the same row');
  assert.equal(a.url, alarmUrl(owner, 'task', 't-1', '2026-12-07'));
  // A repeat and a task with the same id are different notices; a moved start (16:00) is a new one.
  assert.notEqual(ledgerMessage(row({ kind: 'repeat' }))!.tag, a.tag);
  assert.notEqual(ledgerMessage(row({ startMin: 960, content: { title: '치과 예약', time: '16:00', lead: 10 } }))!.eventId, a.eventId);
  assert.ok(!a.tag.includes('t-1') && !a.eventId.includes(owner), 'no raw id or account in the tag');
  const morning = ledgerMessage({ kind: 'morning', item: '', day: '2026-12-07', startMin: -1, owner, content: { total: 2, due: 0, overdue: 0, firstDue: null, firstTimed: null, titles: ['a', 'b'] } })!;
  assert.deepEqual([morning.kind, morning.tag, morning.url], ['morning', 'morning:' + scope + ':2026-12-07', '/alpha?from=morning']);
  assert.equal(ledgerMessage({ kind: 'morning', item: '', day: '2026-12-07', startMin: -1, owner, content: { total: 0, due: 0 } }), null, 'nothing to say');
  assert.equal(ledgerMessage(row({ kind: 'folder' })), null);
  const t = testMessage('0f8c2a1e-5b7d-4c3e-9a10-123456789abc');
  assert.deepEqual([t.kind, t.title, t.body, t.url, t.tag], ['test', 'FlowMe 알림이 잘 와요', '이 팝업이 뜨면 준비 끝이에요', '/alpha?from=push-test', 'test:0f8c2a1e-5b7d-4c3e-9a10-123456789abc']);
});

test('work that fell in 알리지 않는 시간 joins the next morning summary', () => {
  assert.deepEqual(morningText(day({ quietExtra: 2, firstQuiet: '약 먹기' })), { title: '알리지 않는 시간에 있던 할 일 2개', body: '약 먹기 외 1개' });
  assert.deepEqual(morningText(day({ quietExtra: 1, firstQuiet: '약 먹기' })), { title: '알리지 않는 시간에 있던 할 일 1개', body: '약 먹기' });
  assert.deepEqual(morningText(day({ total: 2, titles: ['장보기', '회의'], quietExtra: 1, firstQuiet: '약 먹기' })),
    { title: '오늘 할 일 2개', body: '오늘: 장보기, 회의\n알리지 않는 시간에 있던 할 일 1개도 있어요' });
  // The 11/23 claim has no quiet fields: as before.
  assert.deepEqual(morningText(day({ total: 2, titles: ['장보기', '회의'] })), { title: '오늘 할 일 2개', body: '오늘: 장보기, 회의' });
});

test('how a push service answer closes the ledger row: accepted, gone, one short retry, failed, unknown', () => {
  const now = Date.UTC(2026, 11, 7, 5, 0, 0);
  assert.equal(pushOutcome(201, null, now), 'accepted');
  assert.equal(pushOutcome(404, null, now), 'gone');
  assert.equal(pushOutcome(410, null, now), 'gone');
  assert.equal(pushOutcome(429, '30', now, now + 120_000), 'retry');
  assert.equal(pushOutcome(429, '31', now, now + 120_000), 'failed', 'longer than 30 s: this notice ends');
  assert.equal(pushOutcome(429, '20', now, now + 10_000), 'failed', 'it would arrive after its deadline');
  assert.equal(pushOutcome(429, null, now), 'failed');
  assert.equal(pushOutcome(429, new Date(now + 10_000).toUTCString(), now, now + 120_000), 'retry');
  assert.equal(pushOutcome(500, null, now), 'unknown', 'it may have been taken: never sent twice');
  assert.equal(pushOutcome(503, '5', now), 'unknown');
  assert.equal(pushOutcome(400, null, now), 'failed');
  assert.equal(pushOutcome(413, null, now), 'failed');
  assert.deepEqual([retrySeconds('12'), retrySeconds(null), retrySeconds('soon')], [12, null, null]);
});

test('sendPush gives the 시작 전 TTL and Urgency, and reads Retry-After', async () => {
  const subtle = globalThis.crypto.subtle;
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const vapid = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: b64url(new Uint8Array(await subtle.exportKey('raw', ua.publicKey))), auth: b64url(globalThis.crypto.getRandomValues(new Uint8Array(16))) };
  const keys = { publicKey: b64url(new Uint8Array(await subtle.exportKey('raw', vapid.publicKey))), privateKey: (await subtle.exportKey('jwk', vapid.privateKey)).d!, subject: 'mailto:ops@example.invalid' };
  const seen: Headers[] = [];
  const fetcher = (async (_u: string, init: RequestInit) => { seen.push(new Headers(init.headers)); return new Response(null, { status: 429, headers: { 'retry-after': '7' } }); }) as unknown as typeof fetch;
  const result = await sendPush(sub, { title: 'x' }, keys, fetcher, { ttl: 540.9, urgency: 'high', timeoutMs: 8000 });
  assert.deepEqual([seen[0].get('ttl'), seen[0].get('urgency'), result.status, result.retryAfter, result.gone], ['540', 'high', 429, '7', false]);
  await sendPush(sub, { title: 'x' }, keys, fetcher);
  assert.deepEqual([seen[1].get('ttl'), seen[1].get('urgency')], [String(4 * 3600), 'normal'], 'the morning send as before');
});
