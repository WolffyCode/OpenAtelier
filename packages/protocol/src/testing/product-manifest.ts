import type { Registrations } from '../plugin-manifest.ts';

/** 测试用的静态登记：什么都没登记，`overrides` 浅覆盖（需求 0262：产物清单、注册表条目的测试都从它起，不各写一份）。 */
export function testRegistrationsOf(overrides: Partial<Registrations> = {}): Registrations {
  return {
    components: [],
    cardTypes: [],
    services: [],
    extensionPoints: [],
    extensions: {},
    commands: [],
    themes: [],
    settingsTabs: [],
    ...overrides,
  };
}

/**
 * 测试用的产物清单（需求 0241）：一个只有前端部分、什么都没登记的插件，`overrides` 浅覆盖。核包、插件仓、条目、清单 schema
 * 的测试都从它起，不各写一份。不经打包命令，`files`、`fingerprint` 照覆盖写的算。
 */
export function testProductManifestOf(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    formatVersion: 2,
    id: 'tester.product',
    name: { 'zh-CN': '测试插件', en: 'Test plugin' },
    categories: ['cards'],
    // 写死页面侧的接口级别：protocol 不依赖 sdk，拿不到 PLUGIN_API_LEVELS；sdk 的级别涨了这里跟着改
    pluginApi: { page: 3 },
    parts: ['page'],
    registrations: testRegistrationsOf(),
    activation: [],
    inject: { page: [], host: [] },
    imports: { page: {}, host: {} },
    hasNative: false,
    formats: {},
    files: {},
    fingerprint: 'fp-test',
    version: '0.1.0-beta',
    build: { commit: 'abcd1234', committedAt: '2026-12-11T00:00:00Z' },
    changes: [],
    ...overrides,
  };
}
