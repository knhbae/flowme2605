import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {
  parseSharePayload,
  SHARE_STASH_KEY,
  SHARE_STASH_TTL_MS,
  SHARE_TEXT_MAX,
  SHARE_TITLE_MAX,
  SHARE_URL_MAX,
  stashShare,
  takeShare,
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

test('rejects javascript: and other non-http(s) URLs', () => {
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:void(0)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://example.com/a', '/alpha/relative']) {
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
  // http and https are accepted
  assert.equal(parseSharePayload({ url: 'http://example.com/path?a=1' }).url, 'http://example.com/path?a=1');
  assert.equal(parseSharePayload({ url: 'https://example.com/path' }).url, 'https://example.com/path');
});

test('enforces length caps on title, text, and url', () => {
  const longTitle = '가'.repeat(SHARE_TITLE_MAX + 50);
  const longText = '나'.repeat(SHARE_TEXT_MAX + 120);
  const okUrl = 'https://example.com/' + 'a'.repeat(SHARE_URL_MAX - 'https://example.com/'.length);
  const tooLongUrl = okUrl + 'b';

  const ok = parseSharePayload({ title: longTitle, text: longText, url: okUrl });
  assert.equal(ok.title.length, SHARE_TITLE_MAX);
  assert.equal(ok.text.length, SHARE_TEXT_MAX);
  assert.equal(ok.url, okUrl);

  const rejected = parseSharePayload({ url: tooLongUrl });
  assert.equal(rejected.url, null);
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

test('stashShare and takeShare return payload once and delete it', () => {
  const storage = createMemoryStorage();
  const payload = parseSharePayload({ title: '장소', text: '가상동 해오름식당 https://map.example/abc' });
  const t0 = Date.UTC(2026, 11, 10, 6, 0, 0);

  stashShare(payload, storage, t0);
  assert.ok(storage.map.has(SHARE_STASH_KEY));

  assert.deepEqual(takeShare(storage, t0 + 1000), payload);
  assert.equal(storage.map.has(SHARE_STASH_KEY), false);
  assert.equal(takeShare(storage, t0 + 2000), null);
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

test('public/alpha/sw.js handles only same-origin POST /alpha/share and leaves other requests untouched', async () => {
  const swSource = readFileSync(new URL('../../../../public/alpha/sw.js', import.meta.url), 'utf8');
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const stored = new Map<string, unknown>();

  const fakeIndexedDB = {
    open(name: string) {
      assert.equal(name, 'flowme-share');
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        const stores = new Set<string>();
        const db = {
          objectStoreNames: { contains: (s: string) => stores.has(s) },
          createObjectStore: (s: string) => { stores.add(s); },
          transaction(storeName: string) {
            assert.equal(storeName, 'inbox');
            const tx: Record<string, unknown> = {};
            return {
              objectStore: () => ({
                put: (value: unknown, key: string) => {
                  stored.set(key, value);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                },
              }),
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

  // Same-origin POST /alpha/share stores normalized payload in IndexedDB and redirects 303
  const fd = new FormData();
  fd.set('title', '  쇼핑  ');
  fd.set('text', '물티슈 10팩 https://shop.example/p/123');
  fd.set('url', '');
  let responsePromise: Promise<{ status: number; location: string }> | null = null;
  onFetch({
    request: { method: 'POST', url: 'https://alpha.example.test/alpha/share', formData: async () => fd },
    respondWith: (p: Promise<{ status: number; location: string }>) => { responsePromise = p; },
  });
  assert.ok(responsePromise);
  assert.deepEqual(await responsePromise, { status: 303, location: '/alpha?from=share' });
  const saved = stored.get('latest') as { title: string; text: string; url: string | null; savedAt: number };
  assert.equal(saved.title, '쇼핑');
  assert.equal(saved.text, '물티슈 10팩');
  assert.equal(saved.url, 'https://shop.example/p/123');
  assert.equal(typeof saved.savedAt, 'number');
});
