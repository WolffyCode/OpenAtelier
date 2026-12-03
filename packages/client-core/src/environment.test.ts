import { expect, test } from 'vitest';

// 守住"纯逻辑的测试在浏览器项目里跑"：被挪进 Node 项目时这里会失败
test('核心包的测试跑在浏览器里', () => {
  expect('document' in globalThis).toBe(true);
});
