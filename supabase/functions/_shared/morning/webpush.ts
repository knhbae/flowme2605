// Web Push without a library: VAPID (RFC 8292, ES256 JWT) and message encryption (RFC 8291, aes128gcm), WebCrypto only.
// Runs in the Supabase Edge runtime (Deno) and in Node 20+ for the unit tests. No imports.

export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };

const enc = new TextEncoder();
export function b64url(bytes: Uint8Array): string {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(text: string): Uint8Array {
  const s = text.replace(/-/g, '+').replace(/_/g, '/'), pad = s.length % 4 ? '='.repeat(4 - s.length % 4) : '';
  const raw = atob(s + pad), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const subtle = () => globalThis.crypto.subtle;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** RFC 8291 §3–4: one record, aes128gcm, the sender's public key as keyid. */
export async function encryptPayload(sub: Pick<PushSubscriptionKeys, 'p256dh' | 'auth'>, payload: Uint8Array,
  seed?: { sender: CryptoKeyPair; salt: Uint8Array }): Promise<Uint8Array> {
  const uaPublic = fromB64url(sub.p256dh), authSecret = fromB64url(sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new RangeError('subscription keys');
  const sender = seed?.sender ?? await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await subtle().exportKey('raw', sender.publicKey));
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, sender.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = seed?.salt ?? globalThis.crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21); header.set(salt, 0); new DataView(header.buffer).setUint32(16, 4096); header[20] = 65;
  return concat(header, asPublic, sealed);
}

/** RFC 8292: "vapid t=<jwt>, k=<public key>" for the push service's origin, valid 12 hours. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): Promise<string> {
  const pub = fromB64url(keys.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new RangeError('vapid public key');
  const jwk = { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true };
  const signer = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  const signature = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, enc.encode(head + '.' + claims)));
  return 'vapid t=' + head + '.' + claims + '.' + b64url(signature) + ', k=' + keys.publicKey;
}

/** Known browser push services only (same list as lib/flow/task-unit/server/push-handler.ts PUSH_HOSTS). */
export const PUSH_HOSTS = /^(fcm\.googleapis\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function allowedPushEndpoint(endpoint: string): boolean {
  try { const url = new URL(endpoint); return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.test(url.hostname); }
  catch { return false; }
}
export type PushResult = { endpoint: string; status: number; gone: boolean; retryAfter?: string | null };
/**
 * 시각 알림 1단계 (RFC 8030 §5.2–5.3): TTL and Urgency per kind. Default: the 11/23 morning send (4 hours, normal).
 * timeoutMs aborts a push service that does not answer; the caller counts that as "unknown" (it may have been accepted).
 */
export type SendOptions = { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; timeoutMs?: number };
/**
 * r4 원칙 2: the push service was never called. permanent: this subscription can never be sent to (an endpoint outside the
 * known push services, broken keys); otherwise (our VAPID keys, signing) it may work on the next try.
 */
export class PushNotSent extends RangeError {
  readonly permanent: boolean;
  constructor(permanent: boolean, message: string) { super(message); this.permanent = permanent; }
}
/** One push request, encrypted and signed, not sent yet. */
export type PushRequest = { endpoint: string; url: string; headers: Record<string, string>; body: Uint8Array; timeoutMs?: number };
/** Everything before the push service is called; throws PushNotSent. Unknown hosts are never contacted. */
export async function buildPush(sub: PushSubscriptionKeys, message: unknown, keys: VapidKeys, options: SendOptions = {}): Promise<PushRequest> {
  if (!allowedPushEndpoint(sub.endpoint)) throw new PushNotSent(true, 'endpoint');
  const url = new URL(sub.endpoint);
  let body: Uint8Array, authorization: string;
  try { body = await encryptPayload(sub, enc.encode(JSON.stringify(message))); }
  catch { throw new PushNotSent(true, 'subscription keys'); }
  try { authorization = await vapidAuthorization(url.href, keys); }
  catch { throw new PushNotSent(false, 'vapid'); }
  const ttl = Math.max(0, Math.min(4 * 3600, Math.floor(options.ttl ?? 4 * 3600)));
  return { endpoint: sub.endpoint, url: url.href, body, timeoutMs: options.timeoutMs, headers: { Authorization: authorization,
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: options.urgency ?? 'normal' } };
}
/** The push service call itself. Anything it throws may have reached the service. */
export async function postPush(request: PushRequest, fetcher: typeof fetch = fetch): Promise<PushResult> {
  const response = await fetcher(request.url, { method: 'POST', redirect: 'error', headers: request.headers, body: request.body,
    ...(request.timeoutMs ? { signal: AbortSignal.timeout(request.timeoutMs) } : {}) });
  await response.body?.cancel();
  return { endpoint: request.endpoint, status: response.status, gone: response.status === 404 || response.status === 410,
    retryAfter: response.headers.get('retry-after') };
}
/** Sends one message. 404/410 mean the subscription is gone and should be deleted. */
export async function sendPush(sub: PushSubscriptionKeys, message: unknown, keys: VapidKeys, fetcher: typeof fetch = fetch,
  options: SendOptions = {}): Promise<PushResult> {
  return postPush(await buildPush(sub, message, keys, options), fetcher);
}

/** Seconds a Retry-After header asks for (delta-seconds or an HTTP date); null when absent or unreadable. */
export function retrySeconds(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim());
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}
export type PushOutcome = 'accepted' | 'gone' | 'retry' | 'failed' | 'unknown';
/**
 * How a ledger row is closed (flowme_tu_alarm_finish_v1): 2xx accepted, 404/410 gone, 429 with Retry-After ≤ 30 s while
 * the notice is still valid: retry once, other refusals failed, 5xx unknown (it may have been taken: never sent twice).
 */
export function pushOutcome(status: number, retryAfter: string | null | undefined, now = Date.now(), expiresAt = Infinity): PushOutcome {
  if (status >= 200 && status < 300) return 'accepted';
  if (status === 404 || status === 410) return 'gone';
  if (status === 429) { const wait = retrySeconds(retryAfter, now); return wait !== null && wait <= 30 && now + wait * 1000 < expiresAt ? 'retry' : 'failed'; }
  return status >= 500 ? 'unknown' : 'failed';
}

/** 시각 알림 r3 규칙 5 (Codex r2 P1-6): rows taken per take, all sent at once. */
export const DISPATCH_BATCH = 16;
/** Stop taking new rows after this long (pg_net gives up on the call at 30 s; a send has 8 s at most). */
export const DISPATCH_BUDGET_MS = 12_000;
export type DispatchPort = {
  /** flowme_tu_alarm_take_v1: the tokens leased under this claim; null when the reply was lost or refused. */
  take(claim: string): Promise<readonly { token: string }[] | null>;
  /** prepare → send → finish for one row; resolves with how it ended. */
  sendOne(token: string): Promise<string>;
  newClaim(): string;
  now(): number;
};
/** Results that never reached the push service (r4 원칙 2): the row went back to the queue or was not ours to send. */
const NOT_SENT = new Set(['unsent', 'skipped', 'error']);
/**
 * One dispatch call (r3 규칙 5): take 16 rows and send them all at once; take again while less than budgetMs has passed.
 * At 7.6 s a send that is two rounds, 32 rows in about 16 s. r3 규칙 3: a take whose reply was lost is asked again with the
 * same claim, which hands back the rows it already leased (nothing waits out a 20 s lease); r4 원칙 2: 03 makes the second
 * take wait for the first (one lock per claim), so it never takes another batch beside them. A round where no row reached
 * the push service (all went back to the queue) ends the call instead of taking the same rows again at once.
 */
export async function dispatchLoop(port: DispatchPort, budgetMs = DISPATCH_BUDGET_MS): Promise<Record<string, number>> {
  const started = port.now(), counts: Record<string, number> = {};
  while (port.now() - started < budgetMs) {
    const claim = port.newClaim();
    let taken = await port.take(claim).catch(() => null);
    if (taken === null) taken = await port.take(claim).catch(() => null);
    if (!taken || !taken.length) break;
    const results = await Promise.allSettled(taken.map(row => port.sendOne(row.token)));
    const keys = results.map(r => r.status === 'fulfilled' ? r.value : 'error');
    for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
    if (keys.every(key => NOT_SENT.has(key))) break;
  }
  return counts;
}

/** A row prepare handed out (flowme_tu_alarm_prepare_v1): what to say and the one device's keys. */
export type PreparedRow = { kind: string; item: string; day: string; startMin: number; owner: string; expiresAt: string; content: unknown;
  sub: PushSubscriptionKeys };
export type LedgerOutcome = PushOutcome | 'unsent';
export type LedgerPort = {
  /** flowme_tu_alarm_prepare_v1; null or a throw: no usable answer. */
  prepare(token: string): Promise<PreparedRow | null>;
  /** flowme_tu_alarm_sending_v1: true only when the row is now marked as being sent (the last step before the service). */
  sending(token: string): Promise<boolean>;
  finish(token: string, outcome: LedgerOutcome): Promise<unknown>;
  /** The message the worker shows (summary.ts ledgerMessage); null: nothing to say. */
  message(row: PreparedRow): { kind: string } | null;
  build(sub: PushSubscriptionKeys, message: unknown, options: SendOptions): Promise<PushRequest>;
  post(request: PushRequest): Promise<PushResult>;
  now(): number;
};
/**
 * One ledger row (r4 원칙 2: a row is sent only when the push service took it). prepare re-checks everything and hands
 * out the keys; the request is encrypted and signed; sending marks the row; then the service is called once. Anything
 * that fails before the mark (no answer from prepare, our keys, the mark's answer lost, the Edge stopping) leaves the
 * row to go out again: 'unsent' puts it back at once, and a row whose Edge stopped comes back when its 20 s lease ends.
 * Only a subscription that can never work (outside the push services, broken keys) closes as failed. After the mark
 * nothing is sent twice; 03 records the day as sent (last_sent_on) only for 'accepted'.
 */
export async function ledgerSend(token: string, port: LedgerPort): Promise<string> {
  const finish = (outcome: LedgerOutcome, shown: string = outcome) => port.finish(token, outcome).then(() => shown, () => shown === 'accepted' ? 'accepted' : 'unrecorded');
  const prepared = await port.prepare(token).catch(() => null);
  if (!prepared || !prepared.sub) return finish('unsent', 'skipped');
  const message = port.message(prepared);
  if (!message) return finish('failed');
  const expires = Date.parse(prepared.expiresAt), left = Math.floor((expires - port.now()) / 1000);
  if (!(left >= 1)) return finish('unsent');
  let request: PushRequest;
  try {
    request = await port.build(prepared.sub, message, { ttl: left, urgency: message.kind === 'morning' ? 'normal' : 'high', timeoutMs: 8000 });
  } catch (e) {
    return finish(e instanceof PushNotSent && e.permanent ? 'failed' : 'unsent');
  }
  if (!(await port.sending(token).catch(() => false) === true)) return finish('unsent');
  let result: PushResult;
  try { result = await port.post(request); }
  catch { return finish('unknown'); } // it may have reached the service: never sent again
  return finish(pushOutcome(result.status, result.retryAfter, port.now(), expires));
}

/** The 08:00 daily call: no new round after this long (the 11/23 cron's pg_net waits 60 s; a round can take 12 s more). */
export const DAILY_LIMIT_MS = 40_000;
export type DailyState = { added: number; left: number; waitMs: number };
export type DailyPort = {
  /** flowme_tu_alarm_legacy_enqueue_v1: queue today's 08:00 devices (08:00–08:05, once), put never-tried rows back, count what is left. */
  enqueue(): Promise<DailyState | null>;
  dispatch(budgetMs: number): Promise<Record<string, number>>;
  now(): number;
  sleep(ms: number): Promise<void>;
};
/**
 * r4 원칙 2 (Codex r3 P0-2): the daily call sends again while rows are left — a lost reply, a lease to wait out, a 429 —
 * until none is left, 08:05 (cutoff) or its own limit. Rows left at the end make the answer not ok (503 with left), so a
 * morning that did not go out is never reported as sent. A failed enqueue still sends what is already queued.
 */
export async function dailyLoop(port: DailyPort, cutoff: number, limitMs = DAILY_LIMIT_MS): Promise<Record<string, number | boolean>> {
  const stop = Math.min(port.now() + limitMs, cutoff), counts: Record<string, number> = {};
  let state = await port.enqueue().catch(() => null);
  while (port.now() < stop && !(state && state.left === 0)) {
    const round = await port.dispatch(Math.min(DISPATCH_BUDGET_MS, stop - port.now()));
    for (const [key, n] of Object.entries(round)) counts[key] = (counts[key] ?? 0) + n;
    state = await port.enqueue().catch(() => null);
    if (state && state.left === 0) break;
    const wait = Math.min(state ? Math.max(state.waitMs, 1_000) : 2_000, stop - port.now());
    if (wait > 0) await port.sleep(wait);
  }
  // Not ok unless the last count came back and nothing is left (queued, leased or being sent without an answer).
  const left = state ? state.left : -1;
  return { ok: left === 0, left, ...counts };
}
