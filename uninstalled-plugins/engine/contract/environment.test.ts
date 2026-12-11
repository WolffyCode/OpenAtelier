import { expect, test } from 'vitest';

// 守住「引擎契约测试只在自己的测试项目里跑」：被挪进默认的 pnpm test 时，项目名就不是这个了
test('引擎契约测试跑在 engine-contract 项目里，不进默认的 pnpm test', ({ task }) => {
  expect(task.file.projectName).toBe('engine-contract');
  expect(process.versions.node).toBeTypeOf('string');
});
