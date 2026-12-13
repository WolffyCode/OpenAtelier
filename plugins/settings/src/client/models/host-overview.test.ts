import { testMarketPlugin, testPluginList } from '@openatelier/protocol/testing';
import { expect, test } from 'vitest';
import { backendsOf } from './host-overview.ts';

// 「主机 › 概览」跑着的后台（需求 0288）：主机侧有东西的、装着的系统插件
test('跑着的后台：只列装着的、主机侧有东西的系统插件', () => {
  const list = testPluginList({
    plugins: [
      testMarketPlugin({
        id: 'openatelier.files',
        kind: 'system',
        hasHost: true,
        state: 'running',
      }),
      testMarketPlugin({ id: 'openatelier.canvas', kind: 'system', hasHost: false }),
      testMarketPlugin({ id: 'alice.notes', kind: 'official', hasHost: true }),
    ],
  });
  expect(backendsOf(list).map(({ id, state }) => ({ id, state }))).toEqual([
    { id: 'openatelier.files', state: 'running' },
  ]);
  expect(backendsOf(undefined)).toEqual([]);
});
