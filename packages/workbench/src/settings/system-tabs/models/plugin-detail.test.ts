import type { LatestPlugin } from '@openatelier/protocol';
import {
  testAvailablePlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import { pluginDetailOf } from './plugin-detail.ts';

const AT = '2026-12-11T08:00:00.000Z';
const LATEST: LatestPlugin = {
  version: '0.2.0-beta',
  publishedAt: AT,
  size: 1,
  minApp: '1.0.0-beta',
  changes: [],
  capabilities: [],
  isInstallable: true,
};
const SERVICE = testMarketPlugin({
  id: 'openatelier.demo-service',
  kind: 'system',
  version: '0.1.0-beta',
  hasHost: true,
  contributes: {
    cardTypes: [],
    commands: 0,
    services: ['openatelier.demo/echo'],
    extensionPoints: [],
    extensions: {},
  },
});
const CARD = testMarketPlugin({
  id: 'openatelier.demo-card',
  previousVersion: '0.0.9-beta',
  hasUpdate: true,
  latest: LATEST,
  requires: {
    services: {
      'openatelier.demo/echo': { version: '1.0', optional: false },
      'x.missing/y': { version: '1.0', optional: true },
      'openatelier.shell/config': { version: '1.0', optional: false },
    },
    extensionPoints: {},
    plugins: { 'openatelier.demo-service': { minVersion: '0.2.0-beta', optional: false } },
  },
  capabilities: [
    { text: '低', risk: 'low' },
    { text: '高', risk: 'high' },
    { text: '中', risk: 'mid' },
  ],
});
const GREETER = testMarketPlugin({ id: 'tester.greeter-new', kind: 'personal', hasHost: true });
const LIST = testPluginList({ plugins: [SERVICE, CARD, GREETER] });

describe('一个插件的详情（需求 0257，设置定稿第 4.4.6 节）', () => {
  test('要求：要的系统插件版本够不够、要的服务有没有人提供（内核服务一直有），可选的标出来', () => {
    expect(pluginDetailOf(LIST, CARD.id)?.requirements).toEqual([
      { kind: 'plugin', name: SERVICE.id, wanted: '0.2.0-beta', isOptional: false, isMet: false },
      {
        kind: 'service',
        name: 'openatelier.demo/echo',
        wanted: '1.0',
        isOptional: false,
        isMet: true,
      },
      { kind: 'service', name: 'x.missing/y', wanted: '1.0', isOptional: true, isMet: false },
      {
        kind: 'service',
        name: 'openatelier.shell/config',
        wanted: '1.0',
        isOptional: false,
        isMet: true,
      },
    ]);
  });

  test('谁在用它：要它的系统插件、要它提供的服务的', () => {
    expect(pluginDetailOf(LIST, SERVICE.id)?.usedBy).toEqual([CARD.name]);
  });

  test('能力按风险排；信任说明按有哪几部分、是不是官方', () => {
    const detail = pluginDetailOf(LIST, CARD.id);
    expect(detail?.capabilities.map(({ risk }) => risk)).toEqual(['high', 'mid', 'low']);
    expect(detail?.trust).toEqual(['page-code']);
    expect(pluginDetailOf(LIST, GREETER.id)?.trust).toEqual([
      'page-code',
      'host-code',
      'not-official',
    ]);
  });

  test('能点的：系统插件不能停用、卸载；有上一个能回去；有新版本能更新；在做操作时什么都不能点；没装的能装', () => {
    expect(pluginDetailOf(LIST, SERVICE.id)?.actions).toMatchObject({
      canToggle: false,
      canUninstall: false,
    });
    expect(pluginDetailOf(LIST, CARD.id)?.actions).toMatchObject({
      canToggle: true,
      canUninstall: true,
      canRollback: true,
      canUpdate: true,
      canInstall: false,
    });
    const busy = testPluginList({
      plugins: [{ ...CARD, operation: { id: 'op', kind: 'queued' } }],
    });
    expect(Object.values(pluginDetailOf(busy, CARD.id)?.actions ?? {})).not.toContain(true);
    const available = testPluginList({ plugins: [testAvailablePlugin({ latest: LATEST })] });
    expect(pluginDetailOf(available, 'tester.plugin')?.actions).toMatchObject({
      canInstall: true,
      canUninstall: false,
    });
  });

  test('不在列表里了：null', () => {
    expect(pluginDetailOf(LIST, 'tester.gone')).toBeNull();
  });
});
