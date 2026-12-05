import { defineConfig } from 'vitest/config';

// 引擎契约测试（需求 0017）和对话主链路的无头验收（需求 0021）：真实引擎、本机真实的 claude 和 codex、
// 脚本化假接口，几分钟才跑完，所以不进默认的 pnpm test，用 pnpm check:engine 跑。每个文件起自己的引擎，
// 文件之间不并行：几个引擎加 CLI 一起抢 CPU 时回合会慢到超时
const TEST_TIMEOUT_MS = 180_000;

export default defineConfig({
  test: {
    name: 'engine-contract',
    include: ['plugins/engine/contract/**/*.test.ts', 'tests/chain/**/*.test.ts'],
    environment: 'node',
    allowOnly: false,
    fileParallelism: false,
    testTimeout: TEST_TIMEOUT_MS,
    hookTimeout: TEST_TIMEOUT_MS,
  },
});
