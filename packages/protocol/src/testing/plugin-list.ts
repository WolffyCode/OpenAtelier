import {
  hostIdSchema,
  type ConfirmCard,
  type LatestPlugin,
  type MarketPlugin,
  type PluginList,
} from '@openatelier/protocol';

/**
 * 测试用的插件列表里的一条（需求 0257）：一个装着、在跑、只有前端部分、什么都没加的官方插件，`overrides` 浅覆盖。页面这一侧的
 * 市场服务、「界面插件」页签的模型和视图都从它起，不各写一份。
 */
export function testMarketPlugin(overrides: Partial<MarketPlugin> = {}): MarketPlugin {
  return {
    id: 'tester.plugin',
    name: { 'zh-CN': '测试插件', en: 'Test plugin' },
    description: { 'zh-CN': '测试用的插件', en: 'A plugin for tests' },
    categories: ['cards'],
    kind: 'official',
    origin: 'market',
    version: '0.1.0-beta',
    isTrial: false,
    bundledVersion: null,
    latest: null,
    hasUpdate: false,
    state: 'running',
    activation: 'active',
    isEnabled: true,
    hasPage: true,
    hasHost: false,
    hasNative: false,
    contributes: { cardTypes: [], commands: 0, services: [], extensionPoints: [], extensions: {} },
    requires: { services: {}, extensionPoints: {}, plugins: {} },
    capabilities: [],
    changes: [],
    ...overrides,
  };
}

/** 测试用的总清单里最新的一版：0.2.0-beta，能装，什么都不要，`overrides` 浅覆盖。 */
export function testLatestPlugin(overrides: Partial<LatestPlugin> = {}): LatestPlugin {
  return {
    version: '0.2.0-beta',
    publishedAt: '2026-12-11T08:00:00.000Z',
    size: 1,
    minApp: '1.0.0-beta',
    changes: [],
    capabilities: [],
    isInstallable: true,
    requires: { plugins: {} },
    ...overrides,
  };
}

/**
 * 测试用的插件列表里没装的一条：总清单里看得到的、卸载过的（没有 `version`、`origin`），`overrides` 浅覆盖。
 */
export function testAvailablePlugin(overrides: Partial<MarketPlugin> = {}): MarketPlugin {
  const { version: _version, origin: _origin, ...available } = testMarketPlugin();
  return { ...available, ...overrides };
}

/** 测试用的一台主机的插件列表：拉到过一次总清单，`overrides` 浅覆盖。 */
export function testPluginList(overrides: Partial<PluginList> = {}): PluginList {
  return {
    hostId: hostIdSchema.parse('host-a'),
    app: {
      version: '1.0.0-beta',
      pluginApi: { host: { level: 2, minLevel: 2 }, page: { level: 3, minLevel: 3 } },
    },
    index: { fetchedAt: '2026-12-11T08:00:00.000Z', sequence: 1, isChecking: false },
    source: 'github.com/WolffyCode/OpenAtelier',
    plugins: [],
    notices: [],
    ...overrides,
  };
}

/** 测试用的一张确认卡：装一个插件，什么问题都没有，`overrides` 浅覆盖。 */
export function testConfirmCard(overrides: Partial<ConfirmCard> = {}): ConfirmCard {
  return {
    id: 'card-1',
    operationId: 'operation-1',
    items: [
      {
        reason: 'asked',
        change: 'install',
        plugin: {
          id: 'tester.plugin',
          name: { 'zh-CN': '测试插件', en: 'Test plugin' },
          kind: 'official',
          version: '0.1.0-beta',
          parts: ['page'],
        },
        trust: ['page-code'],
        capabilities: [],
        changes: [],
        resets: [],
      },
    ],
    breaks: [],
    problems: [],
    canTrashData: false,
    ...overrides,
  };
}
