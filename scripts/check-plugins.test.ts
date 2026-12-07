import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { checkPlugins } from './check-plugins.ts';

function fixture(files: Readonly<Record<string, string>> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'openatelier-compliance-'));
  const contents = {
    'plugins/bundled.json': JSON.stringify({ formatVersion: 1, plugins: [] }),
    'plugins/sample/plugin.json': JSON.stringify({
      formatVersion: 1,
      id: 'alice.sample',
      version: '0.0.0',
      name: '示例',
      engines: { api: 1 },
      contributes: { components: [{ type: 'alice.sample/card' }] },
    }),
    'plugins/sample/package.json': JSON.stringify({ name: '@openatelier/plugin-sample' }),
    'plugins/sample/src/client/index.ts': `export const inject = ['components'];
export function apply(ctx: Context) { ctx.components.register(card); }`,
    ...files,
  };
  for (const [path, content] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function rulesOf(files: Readonly<Record<string, string>>) {
  return checkPlugins(fixture(files)).map((problem) => problem.rule);
}

describe('插件合规', () => {
  test('合法的最小插件没有问题', () => {
    expect(checkPlugins(fixture())).toEqual([]);
  });
  test.each(['localStorage', 'sessionStorage', 'indexedDB'])('阻止 %s，忽略注释和文案', (name) => {
    expect(rulesOf({ 'plugins/sample/src/client/store.ts': `${name}.getItem('key');` })).toContain(
      'storage',
    );
    expect(
      rulesOf({ 'plugins/sample/src/client/text.ts': `// ${name}\nconst label = '${name}';` }),
    ).not.toContain('storage');
  });
  test('剪贴板、平台信息、入口全局都报到真实的使用行', () => {
    const problems = checkPlugins(
      fixture({
        'plugins/sample/src/client/platform.ts':
          '\nnavigator.clipboard.writeText(text);\nnavigator.platform;\nglobalThis.openatelierDesktop;',
      }),
    );
    expect(problems.filter((problem) => problem.rule === 'clipboard')[0]?.line).toBe(2);
    expect(problems.map((problem) => problem.rule)).toEqual(
      expect.arrayContaining(['clipboard', 'platform', 'entry-global']),
    );
  });
  test('注入覆盖模型和 ctx 解构，基础方法不误报', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/models/card.ts':
          'const { fs: files } = ctx; ctx.effect(() => {});',
      }),
    ).toContain('inject-missing');
  });
  test.each([
    ['export const name = "sample";', 'entry-exports'],
    ['export const inject = services; export function apply(ctx) {}', 'inject-literal'],
    ['export const inject = []; export function apply(ctx, options) {}', 'apply-parameters'],
    ['export const inject = ["invented"]; export function apply(ctx) {}', 'inject-unknown'],
  ])('检查入口 %s', (source, rule) => {
    expect(rulesOf({ 'plugins/sample/src/client/index.ts': source })).toContain(rule);
  });
  test('模型 type 字面量必须在自己的清单里', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/models/card.ts': `defineModel({ type: 'other.sample/card' });`,
      }),
    ).toContain('component-type');
  });
  test.each(['general', 'appearance', 'bob.sample'])('配置分类 %s 不能冒用', (category) => {
    expect(
      rulesOf({
        'plugins/sample/src/shared/index.ts': `export const config = defineConfig({ category: '${category}', version: 1 });`,
      }),
    ).toContain('config-category');
  });
  test('配置分类直接等于插件 id 可用，重导出也检查', () => {
    expect(
      rulesOf({
        'plugins/sample/src/shared/index.ts': `export const config = defineConfig({ category: 'alice.sample' });`,
      }),
    ).not.toContain('config-category');
    expect(
      rulesOf({
        'plugins/sample/src/shared/index.ts': `export { sampleConfig as config } from './config.ts';`,
        'plugins/sample/src/shared/config.ts': `export const sampleConfig = defineConfig({ category: 'general' });`,
      }),
    ).toContain('config-category');
  });
  test('公共层检查实际插件 id 和包导入，不扫测试、注释和核心 id', () => {
    expect(
      rulesOf({
        'packages/workbench/src/shell.ts': `const type = 'alice.sample/card'; import '@openatelier/plugin-sample';`,
      }),
    ).toContain('public-plugin');
    expect(
      rulesOf({
        'packages/workbench/src/shell.ts': `// alice.sample\nconst core = 'openatelier.core/canvas'; const prefix = 'openatelier.';`,
        'apps/web/src/testing/entry.ts': `import '@openatelier/plugin-sample';`,
      }),
    ).not.toContain('public-plugin');
  });
  test('缺约定入口、包写版本和深路径都报错', () => {
    expect(
      rulesOf({
        'plugins/sample/src/host/service.ts': '',
        'plugins/sample/package.json': '{"version":"0.0.0"}',
        'plugins/sample/src/client/import.ts': `import { a } from '@openatelier/sdk/src/internal.ts';`,
      }),
    ).toEqual(expect.arrayContaining(['entry-missing', 'package-version', 'deep-import']));
  });
});

const VALID_MANIFEST = {
  formatVersion: 1,
  id: 'alice.sample',
  version: '0.0.0',
  name: '示例',
  engines: { api: 1 },
};

describe('清单和源码边界', () => {
  test.each([
    { ...VALID_MANIFEST, formatVersion: undefined },
    { ...VALID_MANIFEST, surprise: true },
    { ...VALID_MANIFEST, engines: { api: 1, typo: true } },
    { ...VALID_MANIFEST, permissions: [] },
    { ...VALID_MANIFEST, dependencies: [] },
    { ...VALID_MANIFEST, requires: [] },
    { ...VALID_MANIFEST, version: '0.0.0-alpha' },
    { ...VALID_MANIFEST, contributes: { components: ['alice.sample/card'] } },
    { ...VALID_MANIFEST, contributes: { invented: [] } },
    { ...VALID_MANIFEST, categories: ['invented'] },
  ])('严格清单拒绝未知和非法声明 %j', (manifest) => {
    expect(rulesOf({ 'plugins/sample/plugin.json': JSON.stringify(manifest) })).toContain(
      'manifest',
    );
  });
  test('自定义字段可以保留，目录和命名空间分别核对', () => {
    expect(
      rulesOf({
        'plugins/sample/plugin.json': JSON.stringify({ ...VALID_MANIFEST, 'x-custom': true }),
      }),
    ).not.toContain('manifest');
    expect(
      rulesOf({
        'plugins/sample/plugin.json': JSON.stringify({ ...VALID_MANIFEST, id: 'alice.other' }),
      }),
    ).toContain('directory-id');
    expect(
      rulesOf({
        'plugins/sample/plugin.json': JSON.stringify({
          ...VALID_MANIFEST,
          id: 'openatelier.sample',
        }),
      }),
    ).toContain('reserved-namespace');
  });
  test('公开子路径按 exports 允许；只是文案不当成导入', () => {
    expect(
      rulesOf({
        'packages/sdk/package.json':
          '{"exports":{".":"./src/index.ts","./shortcut":"./src/shortcut.ts"}}',
        'plugins/sample/src/client/imports.ts': `import '@openatelier/sdk/shortcut'; const docs = '@openatelier/sdk/src/internal.ts';`,
      }),
    ).not.toContain('deep-import');
  });
  test('方括号访问剪贴板和全局也被拦下', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/access.ts': `navigator['clipboard'].writeText('x'); globalThis['openatelierDesktop'];`,
      }),
    ).toEqual(expect.arrayContaining(['clipboard', 'entry-global']));
  });
  test('ctx.app 的解构仍然算 app 服务；只声明不用是警告', () => {
    const problems = checkPlugins(
      fixture({
        'plugins/sample/src/client/index.ts': `export const inject = ['app', 'fs']; export function apply(ctx) { const { version } = ctx.app; }`,
      }),
    );
    expect(problems.filter((problem) => problem.rule === 'inject-unused')).toEqual([
      expect.objectContaining({ severity: 'warning', message: expect.stringContaining('fs') }),
    ]);
  });
});

describe('配置声明的静态边界', () => {
  const configPath = 'plugins/sample/src/shared/index.ts';
  test.each([
    "const CATEGORY = 'alice.sample' as const; export const config = defineConfig({ category: CATEGORY, schema: z.object({ category: z.string() }) });",
    'const config = defineConfig({ category: `alice.sample` }); export { config };',
    "const own = defineConfig({ category: 'alice.sample' }); export { own as config };",
    "export const config = defineConfig({ category: 'alice.sample' as const });",
  ])('支持直接声明和同文件常量 %s', (source) => {
    expect(rulesOf({ [configPath]: source })).not.toContain('config-category');
  });
  test('按名字 import 再导出可以解析；无配置的契约不误报 category 字段', () => {
    expect(
      rulesOf({
        [configPath]: "import { own as config } from './definition.ts'; export { config };",
        'plugins/sample/src/shared/definition.ts':
          "export const own = defineConfig({ category: 'alice.sample' });",
      }),
    ).not.toContain('config-category');
    expect(
      rulesOf({ [configPath]: 'export const schema = z.object({ category: z.string() });' }),
    ).not.toContain('config-category');
  });
  test.each([
    "export const config = factory({ category: 'alice.sample' });",
    "export const config = defineConfig({ category: 'alice.sample' + suffix });",
    'export const config = defineConfig({ category: `alice.${name}` });',
    "import { CATEGORY } from './name.ts'; export const config = defineConfig({ category: CATEGORY });",
    "export { generalConfig as config } from '@openatelier/sdk';",
    "export { config } from '../client/config.ts';",
    "export const config = defineConfig({ schema: { category: 'alice.sample' } });",
    "export const config = defineConfig({ category: 'alice.sample', ...other });",
  ])('不能静态核对就报错 %s', (source) => {
    const problems = checkPlugins(fixture({ [configPath]: source }));
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'config-category',
          message: expect.stringContaining('无法静态核对 config'),
        }),
      ]),
    );
  });
  test('非 shared 声明、重复分类和漏导出入口都报错', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/config.ts':
          "const config = defineConfig({ category: 'alice.sample' });",
      }),
    ).toContain('config-category');
    expect(
      rulesOf({
        [configPath]:
          "export const config = defineConfig({ category: 'alice.sample' }); const second = defineConfig({ category: 'alice.sample' });",
      }),
    ).toContain('config-category');
    const files = {
      [configPath]: "export * from './definition.ts';",
      'plugins/sample/src/shared/definition.ts':
        "export const config = defineConfig({ category: 'alice.sample' });",
    };
    expect(checkPlugins(fixture(files))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'config 要在 src/shared/index.ts 按名字导出' }),
      ]),
    );
  });
});
