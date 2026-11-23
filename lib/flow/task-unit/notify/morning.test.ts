import test from 'node:test';
import assert from 'node:assert/strict';
import { koreaDay, morningText, quietHour, type MorningDay } from '../../../../supabase/functions/_shared/morning/summary.ts';
import { b64url, encryptPayload, fromB64url, vapidAuthorization } from '../../../../supabase/functions/_shared/morning/webpush.ts';

const day = (o: Partial<MorningDay>): MorningDay => ({ total: 0, due: 0, overdue: 0, firstDue: null, firstTimed: null, titles: [], ...o });

test('morning summary: a normal day (plan §2 example 1)', () => {
  assert.deepEqual(morningText(day({ total: 4, due: 1, firstDue: '세금계산서 발행', firstTimed: { time: '14:00', title: '치과 예약' }, titles: ['세금계산서 발행', '치과 예약'] })),
    { title: '오늘 할 일 4개 · 마감 1개', body: '마감: 세금계산서 발행\n14:00 치과 예약 외 2개' });
});
test('morning summary: a day with only a due task (example 2)', () => {
  assert.deepEqual(morningText(day({ total: 1, due: 1, firstDue: '어린이집 서류 제출', titles: ['어린이집 서류 제출'] })),
    { title: '오늘 마감 1개', body: '마감: 어린이집 서류 제출' });
});
test('morning summary: tasks today with earlier unfinished work, no guilt words (example 3)', () => {
  const text = morningText(day({ total: 2, overdue: 3, titles: ['장보기', '팀 회의 자료'] }))!;
  assert.deepEqual(text, { title: '오늘 할 일 2개 · 지난 일 3개', body: '오늘: 장보기, 팀 회의 자료\n지난 일 3개는 열어서 천천히 골라요' });
  assert.ok(!/밀렸|놓쳤|못 끝/.test(text.title + text.body));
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
