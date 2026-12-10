import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {
  consumeShareInbox,
  isShareRecordExpired,
  parseSharePayload,
  readShareInboxRecord,
  SHARE_INBOX_DB,
  SHARE_INBOX_STORE,
  SHARE_STASH_KEY,
  SHARE_STASH_TTL_MS,
  SHARE_TEXT_MAX,
  SHARE_TITLE_MAX,
  SHARE_URL_MAX,
  stashShare,
  takeShare,
  type SharePayload,
  type ShareStashStorage,
} from './share-payload';

function createMemoryStorage(): ShareStashStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); },
  };
}

test('extracts a single http(s) link embedded in text when url is empty', () => {
  assert.deepEqual(
    parseSharePayload({
      title: '  [예시몰]  ',
      text: '[예시몰] 아기 물티슈 100매 x 10팩 https://shop.example/p/123',
      url: '',
    }),
    {
      title: '[예시몰]',
      text: '[예시몰] 아기 물티슈 100매 x 10팩',
      url: 'https://shop.example/p/123',
    },
  );

  // Link in the middle of text (single link)
  assert.deepEqual(
    parseSharePayload({ text: '이거 확인해 봐 https://shop.example/p/123 오늘까지야' }),
    { title: '', text: '이거 확인해 봐 오늘까지야', url: 'https://shop.example/p/123' },
  );

  // Link on its own line inside multi-line Korean text
  assert.deepEqual(
    parseSharePayload({ text: '원룸 이사 체크리스트\nhttps://blog.example/post/1\n주말에 확인' }),
    { title: '', text: '원룸 이사 체크리스트\n주말에 확인', url: 'https://blog.example/post/1' },
  );

  // Multiple links: move trailing link when text ends with it, keep text intact otherwise
  assert.deepEqual(
    parseSharePayload({ text: '이전 https://a.example/1 참고\nhttps://b.example/2' }),
    { title: '', text: '이전 https://a.example/1 참고', url: 'https://b.example/2' },
  );
  assert.deepEqual(
    parseSharePayload({ text: '비교 https://a.example/1 그리고 https://b.example/2 확인' }),
    { title: '', text: '비교 https://a.example/1 그리고 https://b.example/2 확인', url: null },
  );
});

test('handles empty, nullish, and malformed inputs without throwing', () => {
  assert.deepEqual(parseSharePayload({}), { title: '', text: '', url: null });
  assert.deepEqual(parseSharePayload({ title: null, text: null, url: null }), { title: '', text: '', url: null });
  assert.deepEqual(parseSharePayload({ title: '   ', text: '\n\t  ', url: '  ' }), { title: '', text: '', url: null });
  assert.deepEqual(parseSharePayload(undefined), { title: '', text: '', url: null });
  assert.deepEqual(parseSharePayload(null), { title: '', text: '', url: null });
  assert.deepEqual(
    parseSharePayload({ title: 123 as unknown as string, text: {} as unknown as string, url: [] as unknown as string }),
    { title: '', text: '', url: null },
  );
});

test('rejects javascript:, non-http(s), and non-absolute URLs, and returns parsed absolute href', () => {
  for (const bad of [
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'ftp://example.com/a',
    '/alpha/relative',
    '//example.test/path',
    'https:example.test',
    'HTTPS:example.test/a',
    'http:example.test',
    'https:/example.test',
    'https://',
  ]) {
    assert.deepEqual(
      parseSharePayload({ title: '제목', text: '본문', url: bad }),
      { title: '제목', text: '본문', url: null },
      bad,
    );
  }
  // javascript: inside text is never extracted as a URL
  assert.deepEqual(
    parseSharePayload({ text: '클릭 javascript:alert(1)' }),
    { title: '', text: '클릭 javascript:alert(1)', url: null },
  );
  // Valid http and https URLs are normalized via new URL(s).href
  assert.equal(parseSharePayload({ url: 'http://example.com/path?a=1' }).url, 'http://example.com/path?a=1');
  assert.equal(parseSharePayload({ url: 'https://example.com/path' }).url, 'https://example.com/path');
  assert.equal(parseSharePayload({ url: 'https://example.test' }).url, 'https://example.test/');
  assert.equal(parseSharePayload({ url: 'HTTPS://Example.Test/Path?q=1' }).url, 'https://example.test/Path?q=1');
  assert.equal(
    parseSharePayload({ text: '링크 HTTPS://Shop.Example' }).url,
    'https://shop.example/',
  );
});

test('enforces length caps on title, text, and url', () => {
  const longTitle = '가'.repeat(SHARE_TITLE_MAX + 50);
  const longText = '나'.repeat(SHARE_TEXT_MAX + 120);
  const okUrl = 'https://example.com/' + 'a'.repeat(SHARE_URL_MAX - 'https://example.com/'.length);
  const tooLongUrl = okUrl + 'b';
  // Non-ASCII URL whose raw length <= 2000 but percent-encoded href exceeds 2000
  const expandedUrl = 'https://example.com/' + '가'.repeat(300);

  const ok = parseSharePayload({ title: longTitle, text: longText, url: okUrl });
  assert.equal(ok.title.length, SHARE_TITLE_MAX);
  assert.equal(ok.text.length, SHARE_TEXT_MAX);
  assert.equal(ok.url, okUrl);

  assert.equal(parseSharePayload({ url: tooLongUrl }).url, null);
  assert.equal(parseSharePayload({ url: expandedUrl }).url, null);
});

test('preserves Korean text with newlines', () => {
  const body = '12/18(금)까지 송년회 회비 3만 원 입금 부탁드려요\r\n계좌는 공지 사진 참고\n\n감사합니다';
  const result = parseSharePayload({ title: '단톡 공지', text: body });
  assert.deepEqual(result, {
    title: '단톡 공지',
    text: '12/18(금)까지 송년회 회비 3만 원 입금 부탁드려요\n계좌는 공지 사진 참고\n\n감사합니다',
    url: null,
  });
});

test('stashShare and takeShare return payload once and delete it without re-running link extraction', () => {
  const storage = createMemoryStorage();
  const t0 = Date.UTC(2026, 11, 10, 6, 0, 0);

  const payload = parseSharePayload({ title: '장소', text: '가상동 해오름식당 https://map.example/abc' });
  stashShare(payload, storage, t0);
  assert.ok(storage.map.has(SHARE_STASH_KEY));

  assert.deepEqual(takeShare(storage, t0 + 1000), payload);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);
  assert.equal(takeShare(storage, t0 + 2000), null);

  // Rejected javascript: url with an HTTPS link in text must NOT move the text link into url on stash/take
  const rejectedUrlPayload = parseSharePayload({
    title: '공유',
    text: '본문 링크 https://safe.example/doc',
    url: 'javascript:alert(1)',
  });
  assert.deepEqual(rejectedUrlPayload, {
    title: '공유',
    text: '본문 링크 https://safe.example/doc',
    url: null,
  });
  stashShare(rejectedUrlPayload, storage, t0);
  assert.deepEqual(takeShare(storage, t0 + 1000), rejectedUrlPayload);

  // Invalid shapes are rejected by stashShare and takeShare
  stashShare({ title: 123, text: 'x', url: null } as unknown as SharePayload, storage, t0);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);
  stashShare({ title: 'a', text: 'b', url: 'javascript:alert(1)' }, storage, t0);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);

  for (const badPayload of [
    { title: 123, text: 'x', url: null },
    { title: 'a', text: null, url: null },
    { title: 'a', text: 'b', url: 42 },
    { title: 'a', text: 'b', url: 'https:example.test' },
    { title: 'a', text: 'b', url: 'javascript:alert(1)' },
  ]) {
    storage.setItem(SHARE_STASH_KEY, JSON.stringify({ payload: badPayload, savedAt: t0 }));
    assert.equal(takeShare(storage, t0 + 1000), null);
    assert.equal(storage.map.has(SHARE_STASH_KEY), false);
  }
});

test('takeShare expires entries older than 10 minutes and deletes them', () => {
  const storage = createMemoryStorage();
  const payload = parseSharePayload({ title: '회비', text: '화요일까지 회비 2만 원 보내 줘' });
  const t0 = Date.UTC(2026, 11, 10, 6, 0, 0);

  // Exactly 10 minutes is still valid
  stashShare(payload, storage, t0);
  assert.deepEqual(takeShare(storage, t0 + SHARE_STASH_TTL_MS), payload);

  // Older than 10 minutes returns null and removes the entry
  stashShare(payload, storage, t0);
  assert.equal(takeShare(storage, t0 + SHARE_STASH_TTL_MS + 1), null);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);

  // Corrupted storage value returns null and is cleaned up
  storage.setItem(SHARE_STASH_KEY, '{not-json');
  assert.equal(takeShare(storage, t0), null);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);
});

test('id-based inbox helpers read target once, reject empty/expired ids, and prune expired records', () => {
  const t0 = Date.UTC(2026, 11, 10, 6, 0, 0);
  const freshEntries: Array<[string, unknown]> = [
    ['id-old', { title: '이전', text: '만료됨', url: null, savedAt: t0 - SHARE_STASH_TTL_MS - 1 }],
    ['id-corrupt', { title: '손상', text: 'savedAt 없음', url: null }],
    ['id-other', { title: '다른탭', text: '아직 유효', url: 'https://other.example/', savedAt: t0 - 1000 }],
    ['id-target', { title: '현재', text: '링크 https://keep-in-text.example/1', url: null, savedAt: t0 }],
  ];

  // Reads target by id without re-extracting links, deletes target + expired/corrupt others, keeps fresh sibling
  const hit = consumeShareInbox('id-target', freshEntries, t0 + 1000);
  assert.deepEqual(hit.payload, {
    title: '현재',
    text: '링크 https://keep-in-text.example/1',
    url: null,
  });
  assert.deepEqual(hit.deleteKeys, ['id-old', 'id-corrupt', 'id-target']);

  // Exactly 10 minutes is still valid for target while older sibling (t0 - 1000) is pruned
  const atBoundary = consumeShareInbox('id-target', freshEntries, t0 + SHARE_STASH_TTL_MS);
  assert.deepEqual(atBoundary.payload, {
    title: '현재',
    text: '링크 https://keep-in-text.example/1',
    url: null,
  });
  assert.deepEqual(atBoundary.deleteKeys, ['id-old', 'id-corrupt', 'id-other', 'id-target']);

  // Empty or missing id (failed POST redirect /alpha?from=share&s=) never opens an older fresh record
  const emptyId = consumeShareInbox('', freshEntries, t0 + 1000);
  assert.equal(emptyId.payload, null);
  assert.deepEqual(emptyId.deleteKeys, ['id-old', 'id-corrupt']);

  // Expired target returns null and still marks itself for deletion
  const expiredTarget = consumeShareInbox('id-old', freshEntries, t0);
  assert.equal(expiredTarget.payload, null);
  assert.deepEqual(expiredTarget.deleteKeys, ['id-old', 'id-corrupt']);

  // Direct record helpers enforce TTL and shape
  assert.equal(isShareRecordExpired({ savedAt: t0 }, t0 + SHARE_STASH_TTL_MS), false);
  assert.equal(isShareRecordExpired({ savedAt: t0 }, t0 + SHARE_STASH_TTL_MS + 1), true);
  assert.equal(isShareRecordExpired(null, t0), true);
  assert.equal(
    readShareInboxRecord({ title: 'a', text: 'b', url: 'https:example.test', savedAt: t0 }, t0),
    null,
  );
  assert.deepEqual(
    readShareInboxRecord({ title: 'a', text: 'b', url: 'https://example.test/', savedAt: t0 }, t0),
    { title: 'a', text: 'b', url: 'https://example.test/' },
  );
});

test('public/alpha/sw.js uses per-POST random ids, falls back to empty s on failure, and matches parseSharePayload', async () => {
  const swSource = readFileSync(new URL('../../../../public/alpha/sw.js', import.meta.url), 'utf8');
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const stored = new Map<string, unknown>();
  let failOpen = false;

  const fakeIndexedDB = {
    open(name: string) {
      assert.equal(name, SHARE_INBOX_DB);
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (failOpen) {
          (req.onerror as (() => void) | undefined)?.();
          return;
        }
        const stores = new Set<string>();
        const db = {
          objectStoreNames: { contains: (s: string) => stores.has(s) },
          createObjectStore: (s: string) => { stores.add(s); },
          transaction(storeName: string) {
            assert.equal(storeName, SHARE_INBOX_STORE);
            const tx: Record<string, unknown> = {};
            return {
              objectStore: () => ({
                put: (value: unknown, key: string) => {
                  stored.set(key, value);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                },
              }),
              abort: () => undefined,
              set oncomplete(fn: () => void) { tx.oncomplete = fn; },
              set onerror(fn: () => void) { tx.onerror = fn; },
              set onabort(fn: () => void) { tx.onabort = fn; },
            };
          },
          close: () => undefined,
        };
        req.result = db;
        (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };

  const FakeResponse = {
    redirect: (location: string, status: number) => ({ status, location }),
  };

  const sandbox = {
    self: {
      location: { origin: 'https://alpha.example.test' },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      skipWaiting: () => undefined,
      clients: { claim: () => undefined },
    },
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    crypto,
    Response: FakeResponse,
    indexedDB: fakeIndexedDB,
  };
  vm.runInNewContext(swSource, sandbox);

  const fetchHandlers = listeners.get('fetch') ?? [];
  assert.equal(fetchHandlers.length, 1);
  const onFetch = fetchHandlers[0];

  // Unrelated requests must NOT call respondWith
  for (const req of [
    { method: 'GET', url: 'https://alpha.example.test/alpha/share' },
    { method: 'POST', url: 'https://alpha.example.test/api/alpha/tasks' },
    { method: 'POST', url: 'https://other.example.test/alpha/share' },
    { method: 'GET', url: 'https://alpha.example.test/alpha' },
  ]) {
    let called = false;
    onFetch({ request: req, respondWith: () => { called = true; } });
    assert.equal(called, false, `${req.method} ${req.url}`);
  }

  const postShare = async (form: { title?: string; text?: string; url?: string } | 'throw') => {
    let responsePromise: Promise<{ status: number; location: string }> | null = null;
    onFetch({
      request: {
        method: 'POST',
        url: 'https://alpha.example.test/alpha/share',
        formData: async () => {
          if (form === 'throw') throw new Error('broken body');
          const fd = new FormData();
          if (form.title !== undefined) fd.set('title', form.title);
          if (form.text !== undefined) fd.set('text', form.text);
          if (form.url !== undefined) fd.set('url', form.url);
          return fd;
        },
      },
      respondWith: (p: Promise<{ status: number; location: string }>) => { responsePromise = p; },
    });
    assert.ok(responsePromise);
    return responsePromise;
  };

  // Same-origin POST /alpha/share stores under a fresh random id (not 'latest') and redirects to /alpha?from=share&s=<id>
  const res1 = await postShare({ title: '  쇼핑  ', text: '물티슈 10팩 https://shop.example/p/123', url: '' });
  assert.equal(res1.status, 303);
  const id1 = new URL(res1.location, 'https://alpha.example.test').searchParams.get('s') ?? '';
  assert.ok(id1.length > 0);
  assert.notEqual(id1, 'latest');
  assert.equal(stored.has('latest'), false);
  const saved1 = stored.get(id1) as { title: string; text: string; url: string | null; savedAt: number };
  assert.equal(saved1.title, '쇼핑');
  assert.equal(saved1.text, '물티슈 10팩');
  assert.equal(saved1.url, 'https://shop.example/p/123');
  assert.equal(typeof saved1.savedAt, 'number');

  // Second POST gets a distinct id
  const res2 = await postShare({ title: '둘째', text: '본문', url: 'https://example.test' });
  assert.equal(res2.status, 303);
  const id2 = new URL(res2.location, 'https://alpha.example.test').searchParams.get('s') ?? '';
  assert.ok(id2.length > 0 && id2 !== id1);
  assert.equal((stored.get(id2) as SharePayload).url, 'https://example.test/');

  // formData failure redirects to /alpha?from=share&s= (empty s)
  const resFormFail = await postShare('throw');
  assert.deepEqual(resFormFail, { status: 303, location: '/alpha?from=share&s=' });

  // IndexedDB open failure redirects to /alpha?from=share&s= (empty s)
  failOpen = true;
  const resIdbFail = await postShare({ title: '실패', text: '저장불가', url: '' });
  assert.deepEqual(resIdbFail, { status: 303, location: '/alpha?from=share&s=' });
  failOpen = false;

  // Normalization parity between sw.js and share-payload.ts
  const parityCases = [
    { title: '  제목  ', text: '본문 https://shop.example/p/123', url: '' },
    { title: 't', text: 'b', url: 'https:example.test' },
    { title: 't', text: 'b', url: 'HTTPS://Example.Test/a?b=1' },
    { title: 't', text: '참고 https://safe.example/1', url: 'javascript:alert(1)' },
    { title: 't', text: '이전 https://a.example/1 참고\nhttps://b.example/2', url: '' },
    { title: 't', text: '비교 https://a.example/1 그리고 https://b.example/2 확인', url: '' },
    { title: '단톡', text: '첫줄\r\nhttps://blog.example/1\r\n셋째줄', url: '' },
    { title: '긴주소', text: '', url: 'https://example.com/' + '가'.repeat(300) },
  ];
  for (const input of parityCases) {
    const res = await postShare(input);
    const id = new URL(res.location, 'https://alpha.example.test').searchParams.get('s') ?? '';
    const saved = stored.get(id) as { title: string; text: string; url: string | null };
    assert.deepEqual(
      { title: saved.title, text: saved.text, url: saved.url },
      parseSharePayload(input),
      JSON.stringify(input),
    );
  }
});
