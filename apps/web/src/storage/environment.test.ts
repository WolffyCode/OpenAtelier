import { expect, test } from 'vitest';

// 需求 0004 技术验证第一项：编辑锁和存储依赖的能力，在本机的 http 地址上都有
test('本机的 http 地址上是安全上下文，有 Web Locks 和 IndexedDB', () => {
  expect(location.protocol).toBe('http:');
  expect(isSecureContext).toBe(true);
  expect('locks' in navigator).toBe(true);
  expect(typeof indexedDB.open).toBe('function');
});
