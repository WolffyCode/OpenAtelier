import { testMarketPlugin, testPluginList } from '@openatelier/protocol/testing';
import { expect, test } from 'vitest';
import { backendsOf } from './host-overview.ts';

// 「主机 › 概览」跑着的后台（需求 0288）：主机侧有东西的、装着的系统插件
test('跑着的后台：只列装着的、主机侧有东西的系统插件；状态跟「界面插件」卡片同一种写法，正常在跑是 null（0288 一审 S2）', () => {
  const list = testPluginList({
    plugins: [
      testMarketPlugin({
        id: 'openatelier.files',
        kind: 'system',
        hasHost: true,
        state: 'running',
      }),
      testMarketPlugin({
        id: 'openatelier.git',
        kind: 'system',
        hasHost: true,
        state: 'safe-mode',
      }),
      testMarketPlugin({ id: 'openatelier.canvas', kind: 'system', hasHost: false }),
      testMarketPlugin({ id: 'alice.notes', kind: 'official', hasHost: true }),
    ],
  });
  expect(backendsOf(list).map(({ id, status }) => ({ id, status }))).toEqual([
    { id: 'openatelier.files', status: null },
    { id: 'openatelier.git', status: 'safe-mode' },
  ]);
  expect(backendsOf(undefined)).toEqual([]);
});
