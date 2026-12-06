import { defineConfig } from 'vitest/config';

// 文件服务的性能基准（需求 0031）：量 host 端的延迟和事件循环阻塞，要独占机器，所以不进 pnpm test 和任何门禁，
// 由 pnpm test:perf 在机器空闲时跟画布帧率一起跑（docs/testing.md「性能测试」）
export default defineConfig({
  test: {
    name: 'perf',
    include: ['apps/host/src/**/*.perf.ts'],
    environment: 'node',
    allowOnly: false,
    fileParallelism: false,
    // 量到的数记在用例的注解里，verbose 才把过了的用例的注解也打出来
    reporters: ['verbose'],
  },
});
