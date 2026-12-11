import { describe, expect, test } from 'vitest';
import { pluginEntrySchema } from './plugin-entry.ts';
import { productManifestSchema, sourceManifestSchema } from './plugin-manifest.ts';

// 设计第 13 节演示卡的源清单，按第 2 版写
const demoCardSource = {
  formatVersion: 2,
  id: 'openatelier.demo-card',
  name: { 'zh-CN': '演示卡', en: 'Demo card' },
  categories: ['cards'],
  requires: {
    services: {
      'openatelier.demo-service/echo': '1.0',
      'openatelier.shell/app-update': { version: '1.0', optional: true },
    },
    extensionPoints: { 'openatelier.demo-service/greeters': '1.0' },
  },
  provides: {
    extensionPoints: [
      {
        name: 'openatelier.demo-card/badges',
        version: '1.0',
        side: 'page',
        cardinality: 'multiple',
      },
    ],
  },
  contributes: {
    components: [{ type: 'openatelier.demo-card/card' }],
    cardTypes: [
      {
        id: 'demo',
        title: '演示',
        icon: 'sparkles',
        color: 'blue',
        defaultSize: { w: 6, h: 4 },
        component: 'openatelier.demo-card/card',
      },
    ],
    extensions: { 'openatelier.demo-service/greeters': [{ id: 'star', label: '星' }] },
  },
};

describe('源清单第 2 版（需求 0238）', () => {
  test('演示卡的源清单读得通；口子的角色不写就是 contribution；条目的静态字段原样留着', () => {
    const manifest = sourceManifestSchema.parse(demoCardSource);
    expect(manifest.provides?.extensionPoints?.[0]?.role).toBe('contribution');
    expect(manifest.contributes?.extensions?.['openatelier.demo-service/greeters']?.[0]).toEqual({
      id: 'star',
      label: '星',
    });
  });

  test.each([
    ['第 1 版', { formatVersion: 1 }],
    ['分类不在表里', { categories: ['themes'] }],
    ['分类超过两个', { categories: ['cards', 'chat', 'dev'] }],
    [
      '要的服务名是小驼峰',
      { requires: { services: { 'openatelier.demo-service/echoService': '1.0' } } },
    ],
    ['版本不是 大.小', { requires: { services: { 'openatelier.demo-service/echo': '1' } } }],
    ['kind 写了 official', { kind: 'official' }],
  ])('%s：不收', (_name, patch) => {
    expect(sourceManifestSchema.safeParse({ ...demoCardSource, ...patch }).success).toBe(false);
  });
});

test('产物清单在源清单上加打包时算的字段，文件指纹是 sha256', () => {
  const product = {
    ...demoCardSource,
    pluginApi: { page: 2 },
    parts: ['page'],
    registrations: {
      components: [{ type: 'openatelier.demo-card/card' }],
      cardTypes: [],
      services: [],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: ['component:openatelier.demo-card/card'],
    inject: { page: [], host: [] },
    imports: { page: { react: ['useState'] }, host: {} },
    native: false,
    formats: {},
    files: { 'page.js': 'a'.repeat(64) },
    fingerprint: 'f1',
    version: '0.1.0',
    build: { commit: 'abc', committedAt: '2026-12-10T00:00:00Z' },
    changes: [],
  };
  expect(productManifestSchema.safeParse(product).success).toBe(true);
  expect(productManifestSchema.safeParse({ ...product, files: { 'page.js': 'xyz' } }).success).toBe(
    false,
  );
});

test('总清单的插件条目逐条解析：不认识的 kind 只让这一条读不通（需求 0238）', () => {
  const entry = {
    version: '0.1.0',
    commit: 'abc',
    tag: 'plugin/openatelier.demo-card@0.1.0',
    publishedAt: '2026-12-10T00:00:00Z',
    files: { any: { name: 'demo.oaplugin', size: 1, sha256: 'a'.repeat(64), fingerprint: 'f1' } },
    kind: 'official',
    name: '演示卡',
    categories: ['cards'],
    pluginApi: { page: 2 },
    minApp: '1.0.0-beta',
    requires: {
      services: {},
      plugins: { 'openatelier.demo-service': { minVersion: '0.1.0', optional: false } },
    },
    provides: { services: [], extensionPoints: [] },
    native: false,
    hasPage: true,
    hasHost: false,
    capabilities: [],
    changes: [],
  };
  expect(pluginEntrySchema.safeParse(entry).success).toBe(true);
  expect(pluginEntrySchema.safeParse({ ...entry, kind: 'community' }).success).toBe(false);
});
