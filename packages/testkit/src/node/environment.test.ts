import { expect, test } from 'vitest';

// 守住「testkit 的 Node 半边在 Node 项目里跑」：被挪回浏览器项目时，这里拿不到 Node 的进程信息
test('testkit 的 Node 半边跑在 Node 里，没有 DOM', () => {
  expect(process.versions.node).toBeTypeOf('string');
  expect('document' in globalThis).toBe(false);
});
