import { afterEach, expect, test, vi } from 'vitest';
import { createConfigCache } from './config-cache.ts';

function refuse(): never {
  throw new DOMException('不让存', 'QuotaExceededError');
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test('留一份、下次打开还读得到；几类互不相干', () => {
  createConfigCache().write('general', { language: 'en' });
  const reopened = createConfigCache();
  expect(reopened.read('general')).toEqual({ language: 'en' });
  expect(reopened.read('keybindings')).toBeUndefined();
});

test('留着的坏了、浏览器不让存：当没留过，不抛错', () => {
  const cache = createConfigCache();
  cache.write('general', { language: 'en' });
  const key = localStorage.key(0);
  if (key === null) {
    throw new Error('没存进去');
  }
  localStorage.setItem(key, '{ "language"');
  expect(cache.read('general')).toBeUndefined();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
  expect(() => cache.write('general', {})).not.toThrow();
  expect(cache.read('general')).toBeUndefined();
});
