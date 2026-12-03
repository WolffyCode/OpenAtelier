import { expect, test } from 'vitest';

const MINIMUM_NODE_MAJOR = 24;

// 守住"Node 项目跑在 Node 里，版本跟 Electron 自带的同一代"
test('Node 项目跑在 Node 24 或更高版本里', () => {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  expect(nodeMajor).toBeGreaterThanOrEqual(MINIMUM_NODE_MAJOR);
});
