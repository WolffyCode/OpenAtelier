import { ENGINE_STOP_BUDGET_MS } from '@openatelier/plugin-engine/host';
import { expect, test } from 'vitest';
import { STOP_TIMEOUT_MS } from './run-host.ts';

test('内置插件停下要的时间在 host 的超时之内：超了 host 会先宣布退出，把引擎留成孤儿接着写数据目录', () => {
  expect(ENGINE_STOP_BUDGET_MS).toBeLessThan(STOP_TIMEOUT_MS);
});
