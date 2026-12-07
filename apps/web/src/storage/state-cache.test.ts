import { hostIdSchema } from '@openatelier/sdk';
import { afterEach, expect, test, vi } from 'vitest';
import { createStateCache } from './state-cache.ts';

const HOST_A = hostIdSchema.parse('host-a');
const HOST_B = hostIdSchema.parse('host-b');
const KEY = { hostId: HOST_A, pluginId: 'alice.tree', name: 'recent' } as const;

function refuse(): never {
  throw new DOMException('不让存', 'QuotaExceededError');
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test('留一份、下次打开还读得到；按 host、插件、状态名分开存，互不相干', () => {
  const cache = createStateCache();
  cache.write(KEY, { version: 1, value: ['a'] });
  cache.write(
    { hostId: HOST_B, pluginId: 'alice.tree', name: 'recent' },
    { version: 1, value: ['b'] },
  );
  cache.write(
    { hostId: HOST_A, pluginId: 'bob.other', name: 'recent' },
    { version: 1, value: ['c'] },
  );
  const reopened = createStateCache();
  expect(reopened.read(KEY)).toEqual({ version: 1, value: ['a'] });
  expect(reopened.read({ hostId: HOST_B, pluginId: 'alice.tree', name: 'recent' })).toEqual({
    version: 1,
    value: ['b'],
  });
  expect(reopened.read({ hostId: HOST_A, pluginId: 'alice.tree', name: 'other' })).toBeUndefined();
});

// 「上次跟着的本机 host」在 localStorage 里的键：这份实现跟下一次打开的自己对得上靠它
const LAST_HOST_KEY = 'openatelier:state:last-host';

test('记着上次跟着的本机 host；没记过是 undefined，记坏了也当没记过', () => {
  const cache = createStateCache();
  expect(cache.lastHostId()).toBeUndefined();
  cache.setLastHostId(HOST_A);
  expect(createStateCache().lastHostId()).toBe(HOST_A);
  cache.setLastHostId(HOST_B);
  expect(createStateCache().lastHostId()).toBe(HOST_B);
  // hostId 只要求是非空的字符串；空的就是记坏了
  localStorage.setItem(LAST_HOST_KEY, '');
  expect(createStateCache().lastHostId()).toBeUndefined();
});

test('留着的坏了、浏览器不让存：当没留过，不抛错', () => {
  const cache = createStateCache();
  cache.write(KEY, { version: 1, value: ['a'] });
  const key = localStorage.key(0);
  if (key === null) {
    throw new Error('没存进去');
  }
  localStorage.setItem(key, '{ "version": 1');
  expect(cache.read(KEY)).toBeUndefined();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
  expect(() => cache.write(KEY, { version: 1, value: [] })).not.toThrow();
  expect(() => cache.setLastHostId(HOST_A)).not.toThrow();
  expect(cache.read(KEY)).toBeUndefined();
  expect(cache.lastHostId()).toBeUndefined();
});

// 守住缓存里不存 revision：它只能来自这次连接里 host 给的快照
test('存下来的只有声明的版本和值，没有 revision', () => {
  const cache = createStateCache();
  cache.write(KEY, { version: 3, value: { limit: 5 } });
  const key = localStorage.key(0);
  if (key === null) {
    throw new Error('没存进去');
  }
  expect(JSON.parse(localStorage.getItem(key) ?? 'null')).toEqual({
    version: 3,
    value: { limit: 5 },
  });
});
