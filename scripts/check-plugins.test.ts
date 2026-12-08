import { chmodSync, mkdtempDisposableSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';
import { scanPlugins } from './lib/plugin-repository.ts';
import { comparePluginBaseline } from './lib/plugin-baseline.ts';

function fixture(files: Readonly<Record<string, string>> = {}) {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-compliance-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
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
  return [root, Object.keys(contents)] as const;
}

function rulesOf(files: Readonly<Record<string, string>>) {
  return scanPlugins(...fixture(files)).map((problem) => problem.rule);
}

describe.each(['plugins', 'tests/fixtures/plugins'])('插件目录识别：%s', (parent) => {
  test.each(['.DS_Store', 'tsconfig.tsbuildinfo', 'build.log', '.env.local'])(
    '只有依赖和被忽略的 %s 时不算插件',
    (artifact) => {
      const [root, files] = fixture();
      const directory = join(root, parent, 'leftover');
      mkdirSync(join(directory, 'node_modules'), { recursive: true });
      writeFileSync(join(directory, artifact), '');
      expect(scanPlugins(root, files)).toEqual([]);
    },
  );
  test.each(['dist', '.cache', '.turbo', 'src'])('没有仓库文件的 %s 目录不算插件', (entry) => {
    const [root, files] = fixture();
    // Git 不记录空目录，所以空 src 也不能作为插件存在的依据。
    mkdirSync(join(root, parent, 'leftover', entry), { recursive: true });
    expect(scanPlugins(root, files)).toEqual([]);
  });
  test('文件表里没有的路径不算仓库文件，即使磁盘上有软链', () => {
    // node_modules/ 的忽略规则不匹配软链；真实 Git 会列出它，此例只验证注入文件表的语义。
    const [root, files] = fixture();
    const directory = join(root, parent, 'leftover');
    mkdirSync(directory, { recursive: true });
    symlinkSync(join(root, 'plugins/sample'), join(directory, 'node_modules'), 'dir');
    expect(scanPlugins(root, files)).toEqual([]);
  });
  test.each([false, true])('读不了的目录按仓库文件清单判断，是否有文件：%s', (hasFiles) => {
    const [root, files] = fixture();
    const directory = `${parent}/unreadable`;
    mkdirSync(join(root, directory), { recursive: true });
    chmodSync(join(root, directory), 0);
    try {
      const problems = scanPlugins(root, hasFiles ? [...files, `${directory}/README.md`] : files);
      expect(problems.map(({ rule }) => rule)).toEqual(hasFiles ? ['manifest', 'package'] : []);
    } finally {
      chmodSync(join(root, directory), 0o700);
    }
  });
  test.each(['src/index.ts', 'package.json', 'README.md', '.DS_Store'])(
    '存在仓库文件 %s 时即使有依赖残留也仍报缺清单',
    (entry) => {
      const directory = `${parent}/unfinished`;
      const [root, files] = fixture({ [`${directory}/${entry}`]: '{}' });
      mkdirSync(join(root, directory, 'node_modules'));
      expect(scanPlugins(root, files)).toContainEqual(
        expect.objectContaining({ rule: 'manifest', path: `${directory}/plugin.json` }),
      );
    },
  );
  test('相邻目录的仓库文件不能让残留目录被当成插件', () => {
    const [root, files] = fixture({ [`${parent}/leftover-next/README.md`]: '' });
    mkdirSync(join(root, parent, 'leftover'), { recursive: true });
    expect(scanPlugins(root, files).map(({ path }) => path)).toEqual([
      `${parent}/leftover-next/plugin.json`,
      `${parent}/leftover-next/package.json`,
    ]);
  });
  test('只有坏清单仍检查清单和缺少的包声明', () => {
    const directory = `${parent}/broken`;
    const workspace = fixture({ [`${directory}/plugin.json`]: '{' });
    expect(scanPlugins(...workspace)).toEqual([
      expect.objectContaining({ rule: 'manifest', path: `${directory}/plugin.json` }),
      expect.objectContaining({ rule: 'package', path: `${directory}/package.json` }),
    ]);
  });
});

describe('插件合规', () => {
  test('合法的最小插件没有问题', () => {
    expect(scanPlugins(...fixture())).toEqual([]);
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
    const problems = scanPlugins(
      ...fixture({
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
    const problems = scanPlugins(
      ...fixture({
        'plugins/sample/src/client/models/card.ts':
          'const { fs: files } = ctx; ctx.effect(() => {});',
      }),
    );
    expect(problems).toEqual([
      expect.objectContaining({ rule: 'inject-missing', message: expect.stringContaining('fs') }),
    ]);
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
  test('packages 下 migrations 目录里的数据迁移能写插件 id；挪到外面、或在 apps 下照样报', () => {
    const step = `const renamed = new Map([['alice.old/card', 'alice.sample/card']]);`;
    expect(
      rulesOf({
        'packages/client-core/src/storage/migrations/v2-rename.ts': step,
        'packages/sdk/src/migrations/keybindings/v2-rename.ts': step,
      }),
    ).toEqual([]);
    expect(rulesOf({ 'packages/client-core/src/storage/v2-rename.ts': step })).toEqual([
      'public-plugin',
    ]);
    expect(rulesOf({ 'apps/web/src/migrations/v2-rename.ts': step })).toEqual(['public-plugin']);
    // 目录名要正好是 migrations
    for (const path of [
      'packages/client-core/src/storage/migration/v2-rename.ts',
      'packages/client-core/src/storage/old-migrations/v2-rename.ts',
      'packages/client-core/src/storage/migrations-v2.ts',
    ]) {
      expect(rulesOf({ [path]: step })).toEqual(['public-plugin']);
    }
    // 只豁免认插件这一条：迁移里照样不许 import 插件包
    expect(
      rulesOf({
        'packages/client-core/src/storage/migrations/v2-rename.ts': `import '@openatelier/plugin-sample';`,
      }),
    ).toEqual(['public-plugin']);
  });
  test('migrations 目录外面只能 import 目录入口，不许 import 某一步', () => {
    for (const entry of ['./migrations', './migrations/index', './migrations/index.ts']) {
      expect(rulesOf(schemaImporting(entry))).toEqual([]);
    }
    for (const step of [
      './migrations/v2-rename.ts',
      './migrations/v2-rename',
      '../storage/migrations/v2-rename.ts',
    ]) {
      expect(rulesOf(schemaImporting(step))).toEqual(['migration-import']);
    }
    expect(
      rulesOf({
        'apps/web/src/storage/open.ts': `import { renamed } from '@openatelier/client-core/src/storage/migrations/v2-rename.ts';`,
      }),
    ).toContain('migration-import');
    // 目录里面不查：入口 import 各步是它的本分，子目录的入口、后一步借前一步也是；说明符里都带着 migrations/
    expect(
      rulesOf({
        'packages/client-core/src/storage/migrations/index.ts': `import { rename } from '../migrations/v2-rename.ts';`,
        'packages/sdk/src/migrations/keybindings/v3-again.ts': `import { rename } from '../../migrations/keybindings/v2-rename.ts';`,
      }),
    ).toEqual([]);
    // 测试帮手不在公共层检查里：testing/ 下的假迁移步骤写插件 id、直接 import 某一步都不报
    expect(
      rulesOf({
        'packages/client-core/src/storage/testing/fake-steps.ts': `import { rename } from '../migrations/v2-rename.ts'; const id = 'alice.sample/card';`,
      }),
    ).toEqual([]);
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

/** schema.ts 从 `specifier` import 迁移。 */
function schemaImporting(specifier: string) {
  return {
    'packages/client-core/src/storage/schema.ts': `import { STORAGE_MIGRATIONS } from '${specifier}';`,
  };
}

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
    const problems = scanPlugins(
      ...fixture({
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
    const problems = scanPlugins(...fixture({ [configPath]: source }));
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
    expect(scanPlugins(...fixture(files))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'config 要在 src/shared/index.ts 按名字导出' }),
      ]),
    );
  });
});

describe('审核回归：每条规则独立生效', () => {
  const entryPath = 'plugins/sample/src/client/index.ts';
  test('存量入口每个额外导出各占一处；增加 name 后基线失效', () => {
    const source =
      'export const inject = [];\nexport function apply(ctx) {}\nexport const first = 1;\nexport const second = 2;\nexport const third = 3;';
    const baseline = { [`entry-exports|${entryPath}`]: 3 };
    const found = scanPlugins(...fixture({ [entryPath]: source }));
    expect(
      found.filter((problem) => problem.rule === 'entry-exports').map((problem) => problem.line),
    ).toEqual([3, 4, 5]);
    expect(comparePluginBaseline(found, baseline).failures).toEqual([]);
    const added = scanPlugins(
      ...fixture({
        [entryPath]: `${source}\nexport const name = 'alice.sample';\nexport default {};`,
      }),
    );
    expect(added.filter((problem) => problem.rule === 'entry-exports')).toHaveLength(5);
    expect(comparePluginBaseline(added, baseline).failures).toHaveLength(1);
  });
  test('出厂项必须指向 plugins 下存在且 id 相同的清单', () => {
    expect(
      rulesOf({
        'plugins/bundled.json': JSON.stringify({
          formatVersion: 1,
          plugins: [{ id: 'openatelier.missing', role: 'builtin', update: 'separate' }],
        }),
      }),
    ).toContain('bundled-plugin');
  });
  test('第一次送 beta 前插件版本只能是 0.0.0', () => {
    expect(
      rulesOf({
        'plugins/sample/plugin.json': JSON.stringify({ ...VALID_MANIFEST, version: '0.1.0' }),
      }),
    ).toContain('initial-version');
  });
  test.each([
    "const id = 'alice.sample';",
    "const type = 'alice.sample/card';",
    "import '@openatelier/plugin-sample';",
  ])('公共层独立拦截 %s', (source) => {
    expect(rulesOf({ 'packages/workbench/src/shell.ts': source })).toEqual(['public-plugin']);
  });
  test('自己前缀但未写入清单的模型类型也失败', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/models/card.ts':
          "defineModel({ type: 'alice.sample/undeclared' });",
      }),
    ).toEqual(['component-type']);
  });
  test('defineModel 的裸 type 失败，MIME 不当成组件', () => {
    expect(
      rulesOf({ 'plugins/sample/src/client/models/card.ts': "defineModel({ type: 'bare' });" }),
    ).toEqual(['component-type']);
    expect(
      rulesOf({
        'plugins/sample/src/client/attachment.ts': "new Blob([text], { type: 'text/plain' });",
      }),
    ).toEqual([]);
  });
  test('后台半只认适用的服务；声明错半边服务仍报错', () => {
    expect(
      rulesOf({
        'plugins/sample/src/host/index.ts':
          'export const inject = []; export function apply(ctx) { ctx.fs.read(); }',
      }),
    ).toEqual([]);
    expect(
      rulesOf({
        'plugins/sample/src/host/index.ts':
          "export const inject = ['components']; export function apply(ctx) {}",
      }),
    ).toEqual(['inject-unknown']);
    expect(
      rulesOf({
        'plugins/sample/src/host/index.ts':
          "export const inject = ['remote']; export function apply(ctx) { ctx.remote.provide(service); }",
      }),
    ).toEqual([]);
  });
  test.each([
    ['export const inject = [];', 'entry-exports'],
    ['export function apply(ctx) {}', 'entry-exports'],
    ['export const inject = []; export function apply() {}', 'apply-parameters'],
    ['export const inject = []; export function apply(ctx, ...rest) {}', 'apply-parameters'],
    ['export const inject = []; export function apply(...ctx) {}', 'apply-parameters'],
  ])('缺导出和参数形状独立拦截 %s', (source, rule) => {
    expect(rulesOf({ [entryPath]: source })).toContain(rule);
  });
  test('基础方法不算服务，ctx 可选链仍需要注入', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/service.ts': 'ctx.effect(() => {}); ctx.on(event, listener);',
      }),
    ).toEqual([]);
    const found = scanPlugins(
      ...fixture({
        'plugins/sample/src/client/service.ts': 'ctx?.fs.read(); ctx.effect(() => {});',
      }),
    );
    expect(found).toEqual([
      expect.objectContaining({ rule: 'inject-missing', message: expect.stringContaining('fs') }),
    ]);
  });
  test('过高接口级别失败；示例目录不能冒用已有出厂身份', () => {
    expect(
      rulesOf({
        'plugins/sample/plugin.json': JSON.stringify({ ...VALID_MANIFEST, engines: { api: 999 } }),
      }),
    ).toContain('manifest');
    expect(
      rulesOf({
        'plugins/bundled.json': JSON.stringify({
          formatVersion: 1,
          plugins: [{ id: 'openatelier.other', role: 'builtin', update: 'separate' }],
        }),
        'tests/fixtures/plugins/other/plugin.json': JSON.stringify({
          ...VALID_MANIFEST,
          id: 'openatelier.other',
        }),
        'tests/fixtures/plugins/other/package.json': '{}',
      }),
    ).toContain('reserved-namespace');
  });
  test.each(['packages/testkit/src/helper.ts', 'packages/workbench/src/shell.test.ts'])(
    '公共层排除 %s',
    (path) => {
      expect(rulesOf({ [path]: "import '@openatelier/plugin-sample';" })).toEqual([]);
    },
  );
  test.each([
    ['navigator?.clipboard.writeText(text);', 'clipboard'],
    ['navigator?.platform;', 'platform'],
    ['navigator?.userAgent;', 'platform'],
    ['globalThis?.openatelierDesktop;', 'entry-global'],
  ])('可选链不绕过能力检查 %s', (source, rule) => {
    expect(rulesOf({ 'plugins/sample/src/client/access.ts': source })).toEqual([rule]);
  });
  test('嵌套同名 inject 和 apply 不影响顶层声明，支持带类型的箭头函数', () => {
    expect(
      rulesOf({
        [entryPath]:
          'function helper() { const inject = 1; function apply() {} } export const inject = []; export const apply: Apply = (ctx) => {};',
      }),
    ).toEqual([]);
  });
  test('入口导出分别定位，缺注入指向声明行并说明使用位置', () => {
    const found = scanPlugins(
      ...fixture({
        [entryPath]: '// 入口\nexport const inject = [];\nexport function apply(ctx) {}',
        'plugins/sample/src/client/models/card.ts': '// 模型\nctx.fs.read();',
      }),
    );
    expect(found).toEqual([
      expect.objectContaining({
        rule: 'inject-missing',
        line: 2,
        message: expect.stringContaining('models/card.ts:2'),
      }),
    ]);
  });
});

describe('复审回归：带泛型的类型注解', () => {
  test('入口泛型中的逗号不是另一个声明', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/index.ts':
          'export const inject = []; export const apply: Handler<Context, void> = (ctx) => {};',
      }),
    ).toEqual([]);
  });
  test('配置泛型中的逗号不丢失 config 导出', () => {
    expect(
      rulesOf({
        'plugins/sample/src/shared/index.ts':
          "export const config: ConfigDefinition<A, B> = defineConfig({ category: 'alice.sample' });",
      }),
    ).toEqual([]);
  });
  test('缺包声明的诊断不带重复 Error 前缀', () => {
    const problems = scanPlugins(...fixture({ 'plugins/sample/package.json': 'null' }));
    expect(problems).toEqual([
      expect.objectContaining({ rule: 'package', message: '包声明读不出来：包声明要是对象' }),
    ]);
  });
});
