import { describe, expect, test } from 'vitest';
import { testProductManifestOf, testRegistrationsOf } from './testing/product-manifest.ts';
import { pluginEntrySchema } from './plugin-entry.ts';
import {
  firstDuplicatePluginFile,
  isPluginFilePath,
  productManifestSchema,
  sourceManifestSchema,
  unknownManifestFields,
} from './plugin-manifest.ts';

// 设计第 13 节回声卡的源清单，按第 2 版写
const echoCardSource = {
  formatVersion: 2,
  id: 'openatelier.test-echo-card',
  name: { 'zh-CN': '回声卡', en: 'Echo card' },
  categories: ['cards'],
  requires: {
    services: {
      'openatelier.test-echo/echo': '1.0',
      'openatelier.shell/app-update': { version: '1.0', optional: true },
    },
    extensionPoints: { 'openatelier.test-echo/greeters': '1.0' },
  },
  provides: {
    extensionPoints: [
      {
        name: 'openatelier.test-echo-card/badges',
        version: '1.0',
        side: 'page',
        cardinality: 'multiple',
      },
    ],
  },
  contributes: {
    components: [{ type: 'openatelier.test-echo-card/card' }],
    cardTypes: [
      {
        id: 'openatelier.test-echo-card/card',
        title: '回声卡',
        icon: 'timer',
        color: 'blue',
        defaultSize: { w: 6, h: 4 },
        component: 'openatelier.test-echo-card/card',
      },
    ],
    extensions: { 'openatelier.test-echo/greeters': [{ id: 'star', label: '星' }] },
  },
};

describe('源清单第 2 版（需求 0238）', () => {
  test('回声卡的源清单读得通；口子的角色不写就是 contribution；条目的静态字段原样留着', () => {
    const manifest = sourceManifestSchema.parse(echoCardSource);
    expect(manifest.provides?.extensionPoints?.[0]?.role).toBe('contribution');
    expect(manifest.contributes?.extensions?.['openatelier.test-echo/greeters']?.[0]).toEqual({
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
      { requires: { services: { 'openatelier.test-echo/echoService': '1.0' } } },
    ],
    ['版本不是 大.小', { requires: { services: { 'openatelier.test-echo/echo': '1' } } }],
    ['kind 写了 official', { kind: 'official' }],
    ['用保留的 id', { id: 'openatelier.shell' }],
    ['系统插件的 id 不是我们的前缀', { id: 'alice.x', kind: 'system' }],
    [
      '提供别人名下的服务',
      {
        provides: {
          services: [
            { name: 'openatelier.engine/agents', version: '1.0', side: 'host', title: 'x' },
          ],
        },
      },
    ],
    [
      '开别人名下的口子',
      {
        provides: {
          extensionPoints: [
            {
              name: 'openatelier.canvas/modes',
              version: '1.0',
              side: 'page',
              cardinality: 'single',
            },
          ],
        },
      },
    ],
    ['组件在别人名下', { contributes: { components: [{ type: 'openatelier.chat/chat' }] } }],
    ['写了保留字段 dependencies', { dependencies: {} }],
    [
      '第三方插件往设置的系统组开页（需求 0270）',
      {
        contributes: {
          components: [{ type: 'openatelier.test-echo-card/settings' }],
          settingsTabs: [
            {
              id: 'openatelier.test-echo-card/settings',
              place: { kind: 'page', group: 'system' },
              title: '回声',
              content: 'openatelier.test-echo-card/settings',
            },
          ],
        },
      },
    ],
    [
      '第三方插件往设置的页里插一节（需求 0270）',
      {
        contributes: {
          settingsTabs: [
            {
              id: 'openatelier.test-echo-card/section',
              place: { kind: 'section', page: 'openatelier.settings/general' },
              title: '回声',
              content: 'openatelier.test-echo-card/section',
            },
          ],
        },
      },
    ],
    [
      '条目的 takes 不是插件 id',
      {
        contributes: {
          extensions: { 'openatelier.test-echo/greeters': [{ id: 'a', takes: 42 }] },
        },
      },
    ],
    [
      '主题的令牌文件跑出包外',
      { contributes: { themes: [{ id: 'dark', title: '深色', tokens: '../x.css' }] } },
    ],
    ['不是系统插件却担界面角色（需求 0265）', { uiRole: 'canvas' }],
    [
      '不是系统插件却提供页面侧的服务（需求 0265）',
      {
        provides: {
          services: [
            { name: 'openatelier.test-echo-card/clock', version: '1.0', side: 'page', title: '钟' },
          ],
        },
      },
    ],
    ['担的角色不认识', { kind: 'system', uiRole: 'toolbar' }],
    [
      '同一个服务页面侧和 host 侧各声明一份（需求 0265）',
      {
        kind: 'system',
        provides: {
          services: [
            { name: 'openatelier.test-echo-card/clock', version: '1.0', side: 'page', title: '钟' },
            { name: 'openatelier.test-echo-card/clock', version: '1.0', side: 'host', title: '钟' },
          ],
        },
      },
    ],
  ])('%s：不收', (_name, patch) => {
    expect(sourceManifestSchema.safeParse({ ...echoCardSource, ...patch }).success).toBe(false);
  });
});

test('系统插件能担界面角色、提供页面侧的服务（需求 0265）', () => {
  const system = {
    ...echoCardSource,
    kind: 'system',
    uiRole: 'canvas',
    provides: {
      services: [
        {
          name: 'openatelier.test-echo-card/canvases',
          version: '1.0',
          side: 'page',
          title: '画布',
        },
      ],
    },
  };
  expect(sourceManifestSchema.parse(system).uiRole).toBe('canvas');
});

test('产物清单在源清单上加打包时算的字段，文件指纹是 sha256', () => {
  const echoRegistrations = testRegistrationsOf({
    components: [{ type: 'openatelier.test-echo-card/card' }],
  });
  const product = testProductManifestOf({
    ...echoCardSource,
    registrations: echoRegistrations,
    activation: ['component:openatelier.test-echo-card/card'],
    imports: { page: { react: ['useState'] }, host: {} },
    files: { 'page.js': 'a'.repeat(64) },
    fingerprint: 'f1',
    version: '0.1.0',
    build: { commit: 'abc', committedAt: '2026-12-10T00:00:00Z' },
  });
  expect(productManifestSchema.safeParse(product).success).toBe(true);
  expect(productManifestSchema.safeParse({ ...product, files: { 'page.js': 'xyz' } }).success).toBe(
    false,
  );
  expect(
    productManifestSchema.safeParse({ ...product, files: { '../page.js': 'a'.repeat(64) } })
      .success,
  ).toBe(false);
  const othersService = {
    name: 'openatelier.engine/agents',
    version: '1.0',
    side: 'host',
    title: 'x',
    contract: { name: 'openatelier.engine/agents', version: '1.0', methods: {}, topics: {} },
  };
  const registrations = { ...echoRegistrations, services: [othersService] };
  expect(productManifestSchema.safeParse({ ...product, registrations }).success).toBe(false);
  const othersProvides = {
    services: [{ name: 'openatelier.engine/agents', version: '1.0', side: 'host', title: 'x' }],
  };
  expect(productManifestSchema.safeParse({ ...product, provides: othersProvides }).success).toBe(
    false,
  );
  const othersComponents = { components: [{ type: 'openatelier.chat/chat' }] };
  expect(
    productManifestSchema.safeParse({ ...product, contributes: othersComponents }).success,
  ).toBe(false);
});

test('总清单的插件条目逐条解析：不认识的 kind 只让这一条读不通（需求 0238）', () => {
  const entry = {
    version: '0.1.0',
    commit: 'abc',
    tag: 'plugin-openatelier.test-echo-card-v0.1.0',
    publishedAt: '2026-12-10T00:00:00Z',
    files: { any: { name: 'demo.oaplugin', size: 1, sha256: 'a'.repeat(64), fingerprint: 'f1' } },
    kind: 'official',
    name: '回声卡',
    categories: ['cards'],
    pluginApi: { page: 2 },
    minApp: '1.0.0-beta',
    requires: {
      services: {},
      plugins: { 'openatelier.test-echo': { minVersion: '0.1.0', optional: false } },
    },
    provides: { services: [], extensionPoints: [] },
    hasNative: false,
    hasPage: true,
    hasHost: false,
    capabilities: [],
    changes: [],
  };
  expect(pluginEntrySchema.safeParse(entry).success).toBe(true);
  expect(pluginEntrySchema.safeParse({ ...entry, kind: 'community' }).success).toBe(false);
});

describe('包里的文件路径（需求 0238）', () => {
  test.each(['page.js', 'chunks/a-1.js', '中文 目录/文件 名.css', 'assets/.keep'])(
    '能过：%s',
    (path) => {
      expect(isPluginFilePath(path)).toBe(true);
    },
  );

  test.each([
    ['往上跳', '../x.js'],
    ['中间往上跳', 'a/../../x.js'],
    ['绝对路径', '/etc/passwd'],
    ['反斜杠', 'a\\b.js'],
    ['空段', 'a//b.js'],
    ['点段', './a.js'],
    ['控制字符', 'a\u0000b.js'],
    ['不是 NFC', 'e\u0301.js'],
    ['C1 控制字符', 'a\u0085b.js'],
    ['行分隔符', 'a\u2028b.js'],
    ['空串', ''],
  ])('不过：%s', (_name, path) => {
    expect(isPluginFilePath(path)).toBe(false);
  });
});

test('x- 开头的自定义字段不算不认识的；别的多出来的字段打包报、装的时候不管，用同一个判断', () => {
  const manifest = sourceManifestSchema.parse({ ...echoCardSource, 'x-note': 1, extra: 2 });
  expect(unknownManifestFields(manifest, productManifestSchema)).toEqual(['extra']);
});

test('包里的文件按 NFC 加不分大小写算重名，报字典序上后出现的那个（需求 0239）', () => {
  expect(firstDuplicatePluginFile(['page.js', 'assets/a.svg'])).toBeUndefined();
  expect(firstDuplicatePluginFile(['page.js', 'PAGE.js'])).toBe('page.js');
  expect(firstDuplicatePluginFile(['caf\u00e9.js', 'cafe\u0301.js'])).toBe('caf\u00e9.js');
});
