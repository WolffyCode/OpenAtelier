import { describe, expect, test } from 'vitest';
import { isPluginLinkUsable, pluginLinkOf, type PluginLink } from './plugin-link.ts';
import type { PluginInfo } from '@openatelier/protocol';

const plugin: PluginInfo = {
  id: 'alice.counter',
  name: '计数',
  version: '0.0.0-alpha',
  role: 'third-party',
  state: 'running',
  hasClient: true,
  hasHost: true,
  components: [],
  diagnostics: [],
  failures: 0,
};

describe('插件两半的对接结果', () => {
  test('老 host 未知；明确空表未安装；不把别的插件当成目标', () => {
    expect(pluginLinkOf(null, plugin.id, 1)).toBe('unknown');
    expect(pluginLinkOf([], plugin.id, undefined)).toBe('not-installed');
    expect(pluginLinkOf([plugin], 'bob.other', 1)).toBe('not-installed');
  });
  test.each(['disabled', 'failed', 'waiting', 'incompatible', 'safe-mode', 'future-state'])(
    '状态 %s 先判没运行，不误报契约不匹配',
    (state) => {
      expect(pluginLinkOf([{ ...plugin, state, contract: 2 }], plugin.id, 1)).toBe('not-running');
      expect(pluginLinkOf([{ ...plugin, state }], plugin.id, undefined)).toBe('not-running');
    },
  );
  test('只有双方都有契约才比较；不比较版本号', () => {
    expect(pluginLinkOf([{ ...plugin, contract: 1 }], plugin.id, 1)).toBe('linked');
    expect(pluginLinkOf([{ ...plugin, contract: 2 }], plugin.id, 1)).toBe('contract-mismatch');
    expect(pluginLinkOf([{ ...plugin, contract: 2 }], plugin.id, undefined)).toBe('linked');
    expect(pluginLinkOf([plugin], plugin.id, 1)).toBe('linked');
    expect(pluginLinkOf([plugin], plugin.id, undefined)).toBe('linked');
  });
});

test.each<[PluginLink, boolean]>([
  ['linked', true],
  ['unknown', true],
  ['not-installed', false],
  ['not-running', false],
  ['contract-mismatch', false],
])('对接结果 %s 的可用性为 %s', (link, expected) => {
  expect(isPluginLinkUsable(link)).toBe(expected);
});
